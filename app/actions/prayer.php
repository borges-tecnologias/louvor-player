<?php
/** Tempo de oração (histórico, metas, sequência) e salas sincronizadas "Orar Juntos". */
declare(strict_types=1);
defined('APP_ROOT') || exit;

function prayer_stats(int $userId, int $goal = 60): array
{
    $today = date('Y-m-d');
    $todayMin = (int)q_val('SELECT COALESCE(SUM(minutes), 0) FROM prayer_logs WHERE user_id = ? AND log_date = ?', [$userId, $today]);

    $dates = array_column(q_all('SELECT DISTINCT log_date FROM prayer_logs WHERE user_id = ? AND log_date <= ? ORDER BY log_date DESC LIMIT 400', [$userId, $today]), 'log_date');
    $streak = 0;
    if ($dates && ($dates[0] === $today || $dates[0] === date('Y-m-d', strtotime('-1 day')))) {
        $expected = new DateTimeImmutable($dates[0]);
        foreach ($dates as $d) {
            if ($d !== $expected->format('Y-m-d')) {
                break;
            }
            $streak++;
            $expected = $expected->modify('-1 day');
        }
    }

    // Últimos 7 dias + heatmap de 12 semanas
    $from = date('Y-m-d', strtotime('-83 days'));
    $map = [];
    foreach (q_all('SELECT log_date, SUM(minutes) AS m FROM prayer_logs WHERE user_id = ? AND log_date BETWEEN ? AND ? GROUP BY log_date', [$userId, $from, $today]) as $r) {
        $map[$r['log_date']] = (int)$r['m'];
    }
    $labels = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
    $week = [];
    $weekTotal = 0;
    for ($i = 6; $i >= 0; $i--) {
        $ts = strtotime("-$i days");
        $d = date('Y-m-d', $ts);
        $weekTotal += $map[$d] ?? 0;
        $week[] = ['date' => $d, 'label' => $labels[(int)date('w', $ts)], 'minutes' => $map[$d] ?? 0];
    }
    $heat = [];
    for ($i = 83; $i >= 0; $i--) {
        $d = date('Y-m-d', strtotime("-$i days"));
        $heat[] = ['date' => $d, 'minutes' => $map[$d] ?? 0];
    }
    $totals = q_one('SELECT COALESCE(SUM(minutes),0) AS total, COUNT(DISTINCT log_date) AS days FROM prayer_logs WHERE user_id = ?', [$userId]);
    $best = (int)q_val('SELECT COALESCE(MAX(t), 0) FROM (SELECT SUM(minutes) t FROM prayer_logs WHERE user_id = ? GROUP BY log_date) x', [$userId]);

    return [
        'today_minutes'      => $todayMin,
        'daily_goal_minutes' => $goal,
        'streak_days'        => $streak,
        'week_total_minutes' => $weekTotal,
        'weekly_days'        => $week,
        'heatmap'            => $heat,
        'total_minutes'      => (int)$totals['total'],
        'total_days'         => (int)$totals['days'],
        'best_day_minutes'   => $best,
    ];
}

route('prayer_stats', function (): void {
    $goal = query_int('goal', 60);
    ok(prayer_stats(Ctx::$userId, $goal > 0 && $goal <= 1440 ? $goal : 60));
});

route('prayer_log', function (): void {
    $minutes = input_int('minutes');
    if ($minutes <= 0 || $minutes > 1440) {
        fail('Quantidade de minutos inválida.', 422);
    }
    $date = input_str('date', date('Y-m-d'), null, 10);
    // Data inválida, futura ou com mais de 7 dias: recusa (antes, caía em "hoje" e inflava o dia atual).
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $date) || $date > date('Y-m-d', strtotime('+1 day'))) {
        fail('Data inválida.', 422);
    }
    if ($date < date('Y-m-d', strtotime('-7 days'))) {
        fail('Só é possível registrar oração dos últimos 7 dias.', 422);
    }
    q_insert('INSERT INTO prayer_logs (user_id, minutes, log_date) VALUES (?, ?, ?)', [Ctx::$userId, $minutes, $date]);
    ok(prayer_stats(Ctx::$userId), 'Tempo de oração registrado.');
}, ['methods' => ['POST']]);

/* --- Orar Juntos ---------------------------------------------------------- */
function room_code(): string
{
    $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for ($i = 0; $i < 20; $i++) {
        $code = 'ORAR-' . (string)random_int(100, 999);
        if ($i > 8) {
            $code = 'ORAR-' . implode('', array_map(static fn() => $alphabet[random_int(0, strlen($alphabet) - 1)], range(1, 4)));
        }
        if (!q_val('SELECT 1 FROM prayer_rooms WHERE code = ? AND is_active = 1', [$code])) {
            q_exec('DELETE FROM prayer_rooms WHERE code = ? AND is_active = 0', [$code]);
            return $code;
        }
    }
    return 'ORAR-' . strtoupper(bin2hex(random_bytes(3)));
}

route('prayer_room_create', function (): void {
    $playlist = input_int('playlist_id') ?: null;
    if ($playlist && !user_owns_playlist($playlist)) {
        $playlist = null;
    }
    $song = input_int(['current_song_id', 'track_id']) ?: null;
    $timer = input('timer_remaining_seconds');
    $timer = $timer !== null ? max(0, min(86400, (int)$timer)) : null;
    // Um anfitrião mantém só uma sala ativa por vez.
    q_exec('UPDATE prayer_rooms SET is_active = 0 WHERE host_user_id = ? AND is_active = 1', [Ctx::$userId]);
    $code = room_code();
    $roomId = q_insert('INSERT INTO prayer_rooms (code, host_user_id, playlist_id, current_song_id, position_seconds, is_playing, timer_remaining_seconds, is_active) VALUES (?, ?, ?, ?, 0, 0, ?, 1)',
        [$code, Ctx::$userId, $playlist, $song, $timer]);
    q_exec('INSERT INTO prayer_room_members (room_id, user_id, last_seen_at) VALUES (?, ?, NOW()) ON DUPLICATE KEY UPDATE last_seen_at = NOW()', [$roomId, Ctx::$userId]);
    ok(['room_id' => $roomId, 'code' => $code, 'host_user_id' => Ctx::$userId, 'playlist_id' => $playlist, 'current_song_id' => $song,
        'position_seconds' => 0.0, 'is_playing' => false, 'timer_remaining_seconds' => $timer], 'Sala de oração criada.');
}, ['methods' => ['POST']]);

route('prayer_room_sync', function (): void {
    $isPost = ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST';
    $code = strtoupper(query_str('code', '', 16) ?: input_str('code', '', null, 16));
    if ($code === '') {
        fail('Código da sala é obrigatório.', 400);
    }
    $room = q_one('SELECT * FROM prayer_rooms WHERE code = ? AND is_active = 1 LIMIT 1', [$code]) ?? fail('Sala de oração não encontrada ou encerrada.', 404);
    $roomId = (int)$room['id'];
    $hostId = (int)$room['host_user_id'];

    if ($isPost) {
        if ($hostId !== Ctx::$userId && !Ctx::$isRealAdmin) {
            fail('Apenas o anfitrião pode controlar a reprodução da sala.', 403);
        }
        $b = body();
        $song = array_key_exists('current_song_id', $b) ? ((int)$b['current_song_id'] ?: null) : ($room['current_song_id'] !== null ? (int)$room['current_song_id'] : null);
        $pos = isset($b['position_seconds']) ? max(0.0, (float)$b['position_seconds']) : (float)$room['position_seconds'];
        $playing = isset($b['is_playing']) ? (bool)$b['is_playing'] : (bool)$room['is_playing'];
        $timer = array_key_exists('timer_remaining_seconds', $b) ? ($b['timer_remaining_seconds'] !== null ? max(0, (int)$b['timer_remaining_seconds']) : null) : ($room['timer_remaining_seconds'] !== null ? (int)$room['timer_remaining_seconds'] : null);
        $active = isset($b['is_active']) ? (bool)$b['is_active'] : true;
        q_exec('UPDATE prayer_rooms SET current_song_id = ?, position_seconds = ?, is_playing = ?, timer_remaining_seconds = ?, is_active = ?, updated_at = NOW() WHERE id = ?',
            [$song, $pos, $playing, $timer, $active, $roomId]);
        $room = array_merge($room, ['current_song_id' => $song, 'position_seconds' => $pos, 'is_playing' => $playing ? 1 : 0, 'timer_remaining_seconds' => $timer, 'updated_at' => date('Y-m-d H:i:s')]);
        if (!$active) {
            ok(['code' => $code, 'is_active' => false], 'Sala encerrada.');
        }
    }

    q_exec('INSERT INTO prayer_room_members (room_id, user_id, last_seen_at) VALUES (?, ?, NOW()) ON DUPLICATE KEY UPDATE last_seen_at = NOW()', [$roomId, Ctx::$userId]);

    // Compensa o tempo decorrido desde a última atualização do anfitrião.
    $elapsed = max(0, time() - strtotime((string)$room['updated_at']));
    $pos = (float)$room['position_seconds'];
    $timer = $room['timer_remaining_seconds'] !== null ? (int)$room['timer_remaining_seconds'] : null;
    if (!empty($room['is_playing'])) {
        $pos += $elapsed;
        $timer = $timer !== null ? max(0, $timer - $elapsed) : null;
    }
    $track = null;
    if ($room['current_song_id']) {
        $row = find_track((int)$room['current_song_id'], false);
        if ($row) {
            $track = format_track($row);
            if ($track['duracao'] > 0) {
                $pos = min($pos, $track['duracao']);
            }
        }
    }
    $members = q_all('SELECT u.id, u.username, u.full_name, u.avatar_path FROM prayer_room_members m INNER JOIN users u ON u.id = m.user_id
                      WHERE m.room_id = ? AND m.last_seen_at >= NOW() - INTERVAL 45 SECOND ORDER BY (u.id = ?) DESC, u.full_name, u.username', [$roomId, $hostId]);
    ok([
        'room_id'                 => $roomId,
        'code'                    => $room['code'],
        'host_user_id'            => $hostId,
        'is_host'                 => $hostId === Ctx::$userId,
        'playlist_id'             => $room['playlist_id'] ? (int)$room['playlist_id'] : null,
        'current_track'           => $track,
        'position_seconds'        => round($pos, 2),
        'is_playing'              => (bool)$room['is_playing'],
        'timer_remaining_seconds' => $timer,
        'members_count'           => count($members),
        'members'                 => array_map(static fn($m) => ['id' => (int)$m['id'], 'username' => $m['username'], 'nome' => $m['full_name'] ?: $m['username'],
            'avatar' => absolute_url($m['avatar_path']), 'is_host' => (int)$m['id'] === $hostId], $members),
        'server_time'             => date('c'),
        'server_ts'               => microtime(true),
    ]);
}, ['methods' => ['GET', 'POST']]);

route('prayer_room_leave', function (): void {
    $code = strtoupper(input_str('code', '', null, 16));
    $room = q_one('SELECT id, host_user_id FROM prayer_rooms WHERE code = ? AND is_active = 1', [$code]);
    if ($room) {
        if ((int)$room['host_user_id'] === Ctx::$userId) {
            q_exec('UPDATE prayer_rooms SET is_active = 0 WHERE id = ?', [(int)$room['id']]);
        } else {
            q_exec('DELETE FROM prayer_room_members WHERE room_id = ? AND user_id = ?', [(int)$room['id'], Ctx::$userId]);
        }
    }
    ok(null, 'Você saiu da sala.');
}, ['methods' => ['POST']]);
