<?php
/** Painel administrativo: indicadores, usuários e moderação de músicas. */
declare(strict_types=1);
defined('APP_ROOT') || exit;

function music_storage_bytes(): int
{
    $total = 0;
    foreach (glob(APP_ROOT . '/' . MUSIC_DIR . '/*.mp3') ?: [] as $f) {
        $total += (int)@filesize($f);
    }
    return $total;
}

route('admin_dashboard', function (): void {
    $users = q_all('SELECT u.id AS user_id, u.username, u.full_name, u.email, u.is_admin, u.avatar_path, u.created_at,
                           COUNT(s.id) AS song_count, COALESCE(SUM(s.play_count), 0) AS plays
                    FROM users u LEFT JOIN songs s ON s.user_id = u.id
                    GROUP BY u.id ORDER BY song_count DESC, u.username');
    $pending = q_all('SELECT s.id, s.title, s.artist, s.visibility_status, s.uploaded_at, s.duration, u.username, u.full_name
                      FROM songs s LEFT JOIN users u ON u.id = s.user_id WHERE s.visibility_status IN (0, 2) ORDER BY s.uploaded_at DESC');
    $base = base_url();
    $top = q_all('SELECT id, title, artist, play_count FROM songs ORDER BY play_count DESC, title LIMIT 8');
    $weekly = q_all("SELECT DATE_SUB(DATE(uploaded_at), INTERVAL WEEKDAY(uploaded_at) DAY) AS starts, COUNT(*) AS n
                     FROM songs WHERE uploaded_at >= CURDATE() - INTERVAL 12 WEEK GROUP BY starts ORDER BY starts");
    $agg = q_one('SELECT COUNT(*) AS songs, COALESCE(SUM(duration), 0) AS seconds, COALESCE(SUM(play_count), 0) AS plays,
                         SUM(uploaded_at >= NOW() - INTERVAL 30 DAY) AS new30 FROM songs');
    $prayer = q_one('SELECT COALESCE(SUM(minutes), 0) AS minutes, COUNT(DISTINCT user_id) AS people FROM prayer_logs WHERE log_date >= CURDATE() - INTERVAL 30 DAY');

    ok([
        'totals' => [
            'users'   => count($users),
            'songs'   => (int)$agg['songs'],
            'pending' => count(array_filter($pending, static fn($p) => (int)$p['visibility_status'] === 0)),
            'private' => count(array_filter($pending, static fn($p) => (int)$p['visibility_status'] === 2)),
        ],
        'insights' => [
            'library_hours'       => round((float)$agg['seconds'] / 3600, 1),
            'total_plays'         => (int)$agg['plays'],
            'new_last_30_days'    => (int)$agg['new30'],
            'storage_mb'          => round(music_storage_bytes() / 1048576),
            'prayer_minutes_30d'  => (int)$prayer['minutes'],
            'prayer_people_30d'   => (int)$prayer['people'],
            'top_tracks'          => array_map(static fn($t) => ['id' => (int)$t['id'], 'titulo' => $t['title'], 'artista' => $t['artist'], 'play_count' => (int)$t['play_count']], $top),
            'uploads_per_week'    => array_map(static fn($w) => ['week_start' => $w['starts'], 'count' => (int)$w['n']], $weekly),
        ],
        'users' => array_map(static fn($r) => [
            'user_id'    => (int)$r['user_id'],
            'username'   => $r['username'],
            'nome'       => $r['full_name'] ?: $r['username'],
            'email'      => $r['email'],
            'is_admin'   => (bool)$r['is_admin'],
            'avatar'     => absolute_url($r['avatar_path']),
            'song_count' => (int)$r['song_count'],
            'plays'      => (int)$r['plays'],
            'created_at' => $r['created_at'],
        ], $users),
        'pending_songs' => array_map(static fn($p) => [
            'id'                => (int)$p['id'],
            'titulo'            => $p['title'],
            'artista'           => $p['artist'],
            'duracao'           => (float)$p['duration'],
            'visibility_status' => (int)$p['visibility_status'],
            'username'          => $p['username'],
            'uploader_name'     => $p['full_name'] ?: ($p['username'] ?: 'Desconhecido'),
            'url_stream'        => "$base/api.php?action=track_stream&id=" . (int)$p['id'],
            'artwork_seed'      => sprintf('%08x', artwork_seed((string)$p['artist'], (string)$p['title'])),
            'uploaded_at'       => $p['uploaded_at'],
        ], $pending),
    ]);
}, ['admin' => true]);

/** Capas e Letras: todas as músicas (inclusive pendentes e privadas), com a situação de capa e letra. */
route('admin_media_list', function (): void {
    $rows = q_all(track_select_sql() . ' ORDER BY s.artist ASC, s.title ASC, s.id ASC', [Ctx::$userId]);
    $tracks = array_map('format_track', $rows);
    ok([
        'tracks' => $tracks,
        'totals' => [
            'all'       => count($tracks),
            'no_cover'  => count(array_filter($tracks, static fn($t) => !$t['cover_art'])),
            'no_lyrics' => count(array_filter($tracks, static fn($t) => !$t['tem_letra'])),
        ],
    ]);
}, ['admin' => true]);

/** Texto comparável: sem acentos, maiúsculas, pontuação e espaços repetidos ("Ozéias" = "Ozeias"). */
function dup_key(string $s): string
{
    $s = Normalizer::normalize(mb_strtolower(trim($s)), Normalizer::FORM_D) ?: mb_strtolower(trim($s));
    $s = preg_replace('/\p{Mn}+/u', '', $s) ?? $s;
    return trim(preg_replace('/[^a-z0-9]+/', ' ', $s) ?? $s);
}

/**
 * Músicas duplicadas, em grupos.
 *  mode=artist (padrão): mesmo título e mesmo artista, ou arquivo MP3 idêntico.
 *  mode=title: mesmo título, de qualquer artista (pode ser outra versão/intérprete).
 */
route('admin_duplicates', function (): void {
    $mode = query_str('mode', 'artist', 10) === 'title' ? 'title' : 'artist';
    $rows = q_all(str_replace('FROM songs s', ', s.filepath, u.username, u.full_name FROM songs s', track_select_sql()) . ' ORDER BY s.uploaded_at ASC, s.id ASC', [Ctx::$userId]);

    $info = [];
    $groups = [];   // chave => [ids]
    $reasons = [];  // chave => motivo
    $bySize = [];
    foreach ($rows as $r) {
        $id = (int)$r['id'];
        $file = resolve_media_path((string)$r['filepath']);
        $size = $file ? (int)@filesize($file) : 0;
        $info[$id] = ['row' => $r, 'file' => $file, 'size' => $size];
        $key = $mode === 'title' ? 't:' . dup_key((string)$r['title']) : 'ta:' . dup_key((string)$r['title']) . '|' . dup_key((string)$r['artist']);
        $groups[$key][] = $id;
        $reasons[$key] = $mode === 'title' ? 'Mesmo título' : 'Mesmo título e artista';
        if ($size > 0) {
            $bySize[$size][] = $id;
        }
    }
    // Arquivos idênticos (mesmo conteúdo), mesmo com nomes diferentes: compara só os de mesmo tamanho.
    if ($mode === 'artist') {
        foreach ($bySize as $ids) {
            if (count($ids) < 2) continue;
            $byHash = [];
            foreach ($ids as $id) {
                if ($h = @md5_file($info[$id]['file'])) $byHash[$h][] = $id;
            }
            foreach ($byHash as $h => $same) {
                if (count($same) < 2) continue;
                // Junta ao grupo de título/artista se já existir um; senão cria o grupo do arquivo.
                $key = null;
                foreach ($groups as $k => $g) {
                    if (count($g) > 1 && array_intersect($g, $same)) { $key = $k; break; }
                }
                $key ??= "f:$h";
                $groups[$key] = array_values(array_unique(array_merge($groups[$key] ?? [], $same)));
                $reasons[$key] = isset($reasons[$key]) && !str_starts_with($key, 'f:') ? $reasons[$key] . ' • arquivo idêntico' : 'Arquivo MP3 idêntico';
                foreach ($groups as $k => $g) {
                    if ($k !== $key && count($g) === 1 && in_array($g[0], $same, true)) unset($groups[$k]);
                }
            }
        }
    }

    $out = [];
    foreach ($groups as $key => $ids) {
        $ids = array_values(array_unique($ids));
        if (count($ids) < 2) continue;
        $tracks = array_map(static function (int $id) use ($info) {
            $r = $info[$id]['row'];
            return format_track($r) + [
                'size_bytes' => $info[$id]['size'],
                'missing'    => !$info[$id]['file'],
                'uploader'   => $r['full_name'] ?: ($r['username'] ?: null),
            ];
        }, $ids);
        $first = $tracks[0];
        $out[] = ['key' => $key, 'reason' => $reasons[$key], 'title' => $first['titulo'], 'artist' => $mode === 'title' ? null : $first['artista'], 'tracks' => $tracks];
    }
    usort($out, static fn($a, $b) => strnatcasecmp((string)$a['title'], (string)$b['title']));
    ok(['mode' => $mode, 'groups' => $out, 'total_songs' => count($rows)]);
}, ['admin' => true]);

route('get_dashboard_stats', fn() => ok(q_all('SELECT u.id AS user_id, u.username, COUNT(s.id) AS song_count FROM users u LEFT JOIN songs s ON s.user_id = u.id GROUP BY u.id ORDER BY song_count DESC')), ['admin' => true]);

route('get_all_users', function (): void {
    ok(array_map(static fn($r) => ['id' => (int)$r['id'], 'username' => $r['username'], 'full_name' => $r['full_name'], 'email' => $r['email'], 'is_admin' => (bool)$r['is_admin']],
        q_all('SELECT id, username, full_name, email, is_admin FROM users ORDER BY id')));
}, ['admin' => true]);

route('get_all_users_for_masquerade', fn() => ok(q_all('SELECT id, username, full_name FROM users WHERE id <> ? ORDER BY username', [Ctx::realUserId()])), ['admin' => true]);

route('get_songs_by_user', function (): void {
    $uid = query_int('user_id');
    $ids = array_column(q_all('SELECT id FROM songs WHERE user_id = ? ORDER BY uploaded_at DESC, id DESC', [$uid]), 'id');
    $out = [];
    foreach ($ids as $id) {
        if ($row = find_track((int)$id, false)) {
            $t = format_track($row);
            // Campos antigos mantidos para compatibilidade.
            $out[] = $t + ['title' => $t['titulo'], 'artist' => $t['artista'], 'duration' => $t['duracao'], 'visibility_status' => $t['visibilidade']];
        }
    }
    ok($out);
}, ['admin' => true]);

route('get_pending_songs', fn() => ok(q_all('SELECT s.id, s.title, s.artist, s.visibility_status, u.username FROM songs s LEFT JOIN users u ON u.id = s.user_id WHERE s.visibility_status IN (0, 2) ORDER BY s.uploaded_at DESC')), ['admin' => true]);

route('update_song_visibility', function (): void {
    $id = input_int('song_id');
    $status = input_int('status', -1);
    if ($id <= 0 || !in_array($status, [0, 1, 2], true)) {
        fail('Dados inválidos.', 422);
    }
    if (q_exec('UPDATE songs SET visibility_status = ? WHERE id = ?', [$status, $id]) === 0 && !q_val('SELECT 1 FROM songs WHERE id = ?', [$id])) {
        fail('Música não encontrada.', 404);
    }
    ok(['id' => $id, 'visibility_status' => $status], [
        0 => 'Música enviada para revisão (pendente).',
        1 => 'Música aprovada e publicada!',
        2 => 'Música marcada como privada.',
    ][$status]);
}, ['admin' => true, 'methods' => ['POST']]);

function admin_user_payload(bool $creating): array
{
    $username = input_str('username', '', null, 50);
    $email = input_str('email', '', null, 255);
    $fullName = input_str('full_name', '', null, 255);
    $password = (string)input('password', '');
    if (!preg_match('/^[A-Za-z0-9_.\-]{3,50}$/', $username)) {
        fail('Usuário deve ter 3–50 caracteres (letras, números, ponto, hífen ou sublinhado).', 422);
    }
    if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) {
        fail('E-mail inválido.', 422);
    }
    if ($creating || $password !== '') {
        validate_new_password($password);
    }
    return [$username, $email ?: null, $fullName, $password, filter_var(input('is_admin', false), FILTER_VALIDATE_BOOLEAN) ? 1 : 0];
}

route('create_user', function (): void {
    [$username, $email, $fullName, $password, $isAdmin] = admin_user_payload(true);
    if (q_val('SELECT 1 FROM users WHERE username = ?', [$username])) {
        fail('Este nome de usuário já existe.', 409);
    }
    $id = q_insert('INSERT INTO users (username, full_name, email, password_hash, is_admin) VALUES (?, ?, ?, ?, ?)',
        [$username, $fullName, $email, password_hash($password, PASSWORD_DEFAULT), $isAdmin]);
    ok(['id' => $id], 'Usuário criado com sucesso.');
}, ['admin' => true, 'methods' => ['POST']]);

route('update_user', function (): void {
    $uid = input_int('user_id');
    if (!q_val('SELECT 1 FROM users WHERE id = ?', [$uid])) {
        fail('Usuário não encontrado.', 404);
    }
    [$username, $email, $fullName, $password, $isAdmin] = admin_user_payload(false);
    if (q_val('SELECT 1 FROM users WHERE username = ? AND id <> ?', [$username, $uid])) {
        fail('Este nome de usuário já existe.', 409);
    }
    if ($uid === Ctx::realUserId() && !$isAdmin) {
        fail('Você não pode remover seu próprio acesso de administrador.', 422);
    }
    q_exec('UPDATE users SET username = ?, full_name = ?, email = ?, is_admin = ? WHERE id = ?', [$username, $fullName, $email, $isAdmin, $uid]);
    if ($password !== '') {
        q_exec('UPDATE users SET password_hash = ? WHERE id = ?', [password_hash($password, PASSWORD_DEFAULT), $uid]);
        q_exec('DELETE FROM api_tokens WHERE user_id = ?', [$uid]);
    }
    ok(['id' => $uid], 'Usuário atualizado com sucesso.');
}, ['admin' => true, 'methods' => ['POST']]);

route('delete_user', function (): void {
    $uid = input_int('user_id');
    if ($uid === Ctx::realUserId() || $uid === Ctx::$userId) {
        fail('Você não pode excluir a conta em uso.', 422);
    }
    if (q_exec('DELETE FROM users WHERE id = ?', [$uid]) === 0) {
        fail('Usuário não encontrado.', 404);
    }
    ok(['id' => $uid], 'Usuário excluído. As músicas enviadas por ele continuam na biblioteca.');
}, ['admin' => true, 'methods' => ['POST', 'DELETE']]);

/* --- Backups ------------------------------------------------------------- */
function ini_bytes(string $k): int
{
    $v = trim((string)ini_get($k));
    $n = (int)$v;
    return match (strtolower(substr($v, -1))) { 'g' => $n * 1073741824, 'm' => $n * 1048576, 'k' => $n * 1024, default => $n ?: 2097152 };
}

route('backup_list', function (): void {
    $all = backup_all();
    ok([
        'backups'    => array_map('backup_public', $all),
        'running'    => ($r = backup_running()) ? backup_public($r) : null,
        'limit'      => BACKUP_MAX,
        'disk_free'  => (int)@disk_free_space(backup_dir()),
        'used'       => array_sum(array_map(static fn($m) => (int)($m['size'] ?? 0), $all)),
        'restore'    => restore_state(),
        'chunk_size' => min(8 * 1048576, max(1048576, (int)(min(ini_bytes('upload_max_filesize'), ini_bytes('post_max_size')) * 0.8))),
    ]);
}, ['admin' => true]);

route('backup_create', function (): void {
    if ($r = backup_running()) {
        fail('Já existe um backup em andamento.', 409, backup_public($r));
    }
    if (!function_exists('exec')) {
        fail('O servidor não permite iniciar tarefas em segundo plano (exec desativado).', 503);
    }
    $id = 'bkp_' . date('Ymd_His') . '_' . bin2hex(random_bytes(3));
    $me = user_row(Ctx::realUserId());
    $meta = [
        'id' => $id, 'status' => 'running', 'percent' => 0, 'step' => 'Preparando...',
        'note' => mb_substr(trim(input_str('note', '', null, 200)), 0, 200),
        'created_at' => date('c'), 'created_by' => Ctx::realUserId(),
        'created_by_name' => $me['full_name'] ?? $me['username'] ?? null,
        'version' => APP_VERSION,
    ];
    backup_write($meta);
    $log = backup_dir() . "/.$id.log";
    exec('nohup ' . escapeshellarg(php_cli_path()) . ' ' . escapeshellarg(APP_ROOT . '/bin/backup.php') . ' ' . escapeshellarg($id)
        . ' > ' . escapeshellarg($log) . ' 2>&1 &');
    ok(backup_public($meta), 'Backup iniciado. Você pode continuar usando o app.');
}, ['admin' => true, 'methods' => ['POST']]);

route('backup_status', function (): void {
    $m = backup_read(query_str('id', '', 40)) ?? fail('Backup não encontrado.', 404);
    ok(backup_public($m));
}, ['admin' => true]);

route('backup_delete', function (): void {
    $id = input_str('id', '', null, 40);
    $m = backup_read($id) ?? fail('Backup não encontrado.', 404);
    if ($m['status'] === 'running') {
        fail('Aguarde o backup terminar para excluí-lo.', 409);
    }
    backup_delete($id);
    @unlink(backup_dir() . "/.$id.log");
    ok(['id' => $id], 'Backup excluído.');
}, ['admin' => true, 'methods' => ['POST', 'DELETE']]);

route('backup_download', function (): void {
    $m = backup_read(query_str('id', '', 40)) ?? fail('Backup não encontrado.', 404);
    $file = backup_zip_path($m['id']);
    if ($m['status'] !== 'done' || !is_file($file)) {
        fail('Este backup não está disponível para download.', 409);
    }
    set_time_limit(0);
    db()->close();
    send_file($file, 'application/zip', backup_public($m)['filename'], 'private, no-store');
}, ['admin' => true, 'binary' => true, 'methods' => ['GET']]);

/* --- Restauração ---------------------------------------------------------- */
route('backup_restore', function (): void {
    $id = input_str('id', '', null, 40);
    $m = backup_read($id) ?? fail('Backup não encontrado.', 404);
    if ($m['status'] !== 'done' || !is_file(backup_zip_path($id))) {
        fail('Este backup não pode ser restaurado.', 409);
    }
    if (backup_running() || (restore_state()['status'] ?? '') === 'running') {
        fail('Já existe um backup ou uma restauração em andamento.', 409);
    }
    if (input_str('confirm', '', null, 20) !== 'RESTAURAR') {
        fail('Confirmação inválida.', 422);
    }
    if (!function_exists('exec')) {
        fail('O servidor não permite iniciar tarefas em segundo plano (exec desativado).', 503);
    }
    $me = user_row(Ctx::realUserId());
    restore_write(['status' => 'running', 'percent' => 0, 'step' => 'Iniciando...', 'backup_id' => $id,
        'backup_created_at' => $m['created_at'], 'started_at' => date('c'), 'by' => Ctx::realUserId(), 'by_name' => $me['full_name'] ?? $me['username'] ?? null]);
    exec('nohup ' . escapeshellarg(php_cli_path()) . ' ' . escapeshellarg(APP_ROOT . '/bin/restore.php') . ' ' . escapeshellarg($id)
        . ' > ' . escapeshellarg(backup_dir() . '/.restore.log') . ' 2>&1 &');
    ok(restore_state(), 'Restauração iniciada.');
}, ['admin' => true, 'methods' => ['POST']]);

route('restore_status', fn() => ok(restore_state()), ['admin' => true]);

/** Envio de um backup do computador em partes (contorna o limite de upload do servidor). */
route('backup_upload', function (): void {
    $uid = preg_replace('/[^a-f0-9]/', '', input_str('upload_id', '', null, 32));
    $offset = (int)input('offset', 0);
    $final = filter_var(input('final', false), FILTER_VALIDATE_BOOLEAN);
    if (strlen($uid) !== 32) {
        fail('Envio inválido.', 422);
    }
    $part = backup_dir() . "/.upload-$uid.part";
    $have = is_file($part) ? filesize($part) : 0;
    if ($offset !== $have) {
        fail('Parte fora de ordem; reenvie a partir de ' . $have . ' bytes.', 409, ['offset' => $have]);
    }
    $chunk = $_FILES['chunk']['tmp_name'] ?? '';
    if ($chunk === '' || !is_uploaded_file($chunk)) {
        fail('Parte do arquivo não recebida.', 422);
    }
    file_put_contents($part, file_get_contents($chunk), FILE_APPEND | LOCK_EX);
    if (!$final) {
        ok(['offset' => filesize($part)]);
    }
    $zip = new ZipArchive();
    if ($zip->open($part, ZipArchive::CHECKCONS) !== true || $zip->locateName('_backup/banco-de-dados.sql') === false) {
        @unlink($part);
        fail('Este arquivo não é um backup válido do player (precisa conter _backup/banco-de-dados.sql).', 422);
    }
    $songs = 0;
    $files = $zip->numFiles;
    $zip->close();
    $id = 'bkp_' . date('Ymd_His') . '_' . bin2hex(random_bytes(3));
    rename($part, backup_zip_path($id));
    $me = user_row(Ctx::realUserId());
    $name = mb_substr(basename(input_str('name', 'backup.zip', null, 200)), 0, 120);
    backup_write(['id' => $id, 'status' => 'done', 'percent' => 100, 'step' => 'Enviado', 'note' => "Enviado do computador ($name)",
        'created_at' => date('c'), 'finished_at' => date('c'), 'created_by' => Ctx::realUserId(), 'created_by_name' => $me['full_name'] ?? $me['username'] ?? null,
        'size' => filesize(backup_zip_path($id)), 'files' => $files, 'songs' => $songs, 'origin' => 'upload',
        'version' => backup_zip_version(backup_zip_path($id))]);
    backup_prune();
    ok(backup_public(backup_read($id)), 'Backup enviado. Agora você pode restaurá-lo.');
}, ['admin' => true, 'methods' => ['POST']]);

/** Botão "Corrigir permissão": ajusta o que o PHP consegue e devolve o comando para o resto. */
route('backup_fix_permissions', function (): void {
    $fixed = [];
    $uid = function_exists('posix_geteuid') ? posix_geteuid() : null;
    foreach (['', '/config', '/storage', '/uploads', '/temp'] as $rel) {
        $p = APP_ROOT . $rel;
        if (!is_dir($p)) {
            if ($rel === '/storage' && @mkdir($p, 0775)) { $fixed[] = 'storage/ criada'; }
            continue;
        }
        // Só o dono pode mudar permissões; o PHP ajusta as pastas que pertencem a ele.
        if (!is_writable($p) && $uid !== null && @fileowner($p) === $uid && @chmod($p, 0775)) {
            clearstatcache(true, $p);
            $fixed[] = ($rel === '' ? 'pasta do site' : ltrim($rel, '/') . '/') . ' liberada para gravação';
        }
    }
    try {
        $dir = backup_dir();
    } catch (ApiError $e) {
        fail('Não foi possível corrigir automaticamente: os arquivos pertencem a outro usuário do servidor. Rode o comando abaixo no Terminal do seu sistema (uma vez) e tente de novo.', 500,
            ['permission' => true, 'fixed' => $fixed, 'user' => php_run_user(), 'command' => permission_fix_command()]);
    }
    $where = str_contains($dir, '/uploads/') ? 'uploads/' : 'storage/';
    ok(['fixed' => $fixed, 'location' => $where], 'Permissões corrigidas. A pasta de backups está pronta (' . $where . ').');
}, ['admin' => true, 'methods' => ['POST']]);

/* --- Atualizar (enviar pacote louvor-player-x.x.x.zip) ------------------------ */
function update_busy(): bool
{
    return backup_running() || (restore_state()['status'] ?? '') === 'running' || (update_state()['status'] ?? '') === 'running';
}

route('update_info', function (): void {
    $s = update_state();
    // O processo da atualização roda pelo terminal; o cache de código do PHP do site é limpo aqui.
    if (($s['status'] ?? '') === 'done' && empty($s['opcache_cleared'])) {
        if (function_exists('opcache_reset')) @opcache_reset();
        $s['opcache_cleared'] = true;
        update_write($s);
    }
    if (($s['status'] ?? '') === 'ready' && !is_file(update_zip_path())) {
        $s = null;
    }
    $dbVersion = (string)q_val('SELECT VERSION()');
    ok([
        'current'    => APP_VERSION,
        'php'        => PHP_VERSION,
        'db'         => preg_replace('/-.*$/', '', $dbVersion) . (stripos($dbVersion, 'mariadb') !== false ? ' (MariaDB)' : ' (MySQL)'),
        'server'     => php_uname('s') . ' • usuário do PHP: ' . php_run_user(),
        'zip'        => class_exists('ZipArchive'),
        'exec'       => function_exists('exec'),
        'busy'       => update_busy() && ($s['status'] ?? '') !== 'running',
        'chunk_size' => min(8 * 1048576, max(1048576, (int)(min(ini_bytes('upload_max_filesize'), ini_bytes('post_max_size')) * 0.8))),
        'state'      => update_public($s),
    ]);
}, ['admin' => true]);

/** Envio do pacote em partes (contorna o limite de upload do servidor). */
route('update_upload', function (): void {
    if ((update_state()['status'] ?? '') === 'running') {
        fail('Já existe uma atualização em andamento.', 409);
    }
    $uid = preg_replace('/[^a-f0-9]/', '', input_str('upload_id', '', null, 32));
    $offset = (int)input('offset', 0);
    $final = filter_var(input('final', false), FILTER_VALIDATE_BOOLEAN);
    if (strlen($uid) !== 32) {
        fail('Envio inválido.', 422);
    }
    $part = backup_dir() . "/.update-$uid.part";
    $have = is_file($part) ? filesize($part) : 0;
    if ($offset !== $have) {
        fail('Parte fora de ordem; reenvie a partir de ' . $have . ' bytes.', 409, ['offset' => $have]);
    }
    $chunk = $_FILES['chunk']['tmp_name'] ?? '';
    if ($chunk === '' || !is_uploaded_file($chunk)) {
        fail('Parte do arquivo não recebida.', 422);
    }
    if ($have + filesize($chunk) > 200 * 1048576) {
        @unlink($part);
        fail('Arquivo grande demais para ser um pacote do Louvor Player.', 422);
    }
    file_put_contents($part, file_get_contents($chunk), FILE_APPEND | LOCK_EX);
    if (!$final) {
        ok(['offset' => filesize($part)]);
    }
    try {
        $pkg = update_inspect($part);
    } catch (RuntimeException $e) {
        @unlink($part);
        fail($e->getMessage(), 422);
    }
    rename($part, update_zip_path());
    $me = user_row(Ctx::realUserId());
    $name = mb_substr(basename(input_str('name', 'pacote.zip', null, 200)), 0, 120);
    $blocked = update_blocked($pkg['files']);
    update_write([
        'status' => 'ready', 'version' => $pkg['version'], 'name' => $name, 'size' => filesize(update_zip_path()),
        'files_count' => count($pkg['files']), 'changelog' => $pkg['changelog'],
        'uploaded_at' => date('c'), 'by' => Ctx::realUserId(), 'by_name' => $me['full_name'] ?? $me['username'] ?? null,
        'blocked' => $blocked, 'command' => $blocked ? permission_fix_command() : null,
    ]);
    ok(update_public(update_state()), "Pacote da versão {$pkg['version']} recebido. Confira as informações e clique em Atualizar agora.");
}, ['admin' => true, 'methods' => ['POST']]);

route('update_apply', function (): void {
    $s = update_state();
    if (($s['status'] ?? '') !== 'ready' || !is_file(update_zip_path())) {
        fail('Envie o pacote de atualização primeiro.', 409);
    }
    if (update_busy()) {
        fail('Existe um backup, restauração ou atualização em andamento. Aguarde terminar.', 409);
    }
    if (!function_exists('exec')) {
        fail('O servidor não permite iniciar tarefas em segundo plano (exec desativado).', 503);
    }
    try {
        $pkg = update_inspect(update_zip_path());
    } catch (RuntimeException $e) {
        fail($e->getMessage(), 422);
    }
    if ($blocked = update_blocked($pkg['files'])) {
        update_write(['blocked' => $blocked, 'command' => permission_fix_command()] + $s);
        fail('Sem permissão para gravar: ' . implode(', ', $blocked) . '. Rode o comando no Terminal do seu sistema e tente de novo.', 500,
            ['permission' => true, 'command' => permission_fix_command(), 'user' => php_run_user()]);
    }
    $me = user_row(Ctx::realUserId());
    update_write(['status' => 'running', 'percent' => 0, 'step' => 'Iniciando...', 'started_at' => date('c'),
        'with_backup' => filter_var(input('backup', true), FILTER_VALIDATE_BOOLEAN), 'blocked' => [], 'command' => null,
        'by' => Ctx::realUserId(), 'by_name' => $me['full_name'] ?? $me['username'] ?? null] + $s);
    exec('nohup ' . escapeshellarg(php_cli_path()) . ' ' . escapeshellarg(APP_ROOT . '/bin/update.php')
        . ' > ' . escapeshellarg(backup_dir() . '/.update.log') . ' 2>&1 &');
    ok(update_public(update_state()), 'Atualização iniciada.');
}, ['admin' => true, 'methods' => ['POST']]);

route('update_cancel', function (): void {
    $s = update_state();
    if (($s['status'] ?? '') === 'running') {
        fail('A atualização já está em andamento.', 409);
    }
    @unlink(update_zip_path());
    @unlink(update_state_path());
    ok(null, ($s['status'] ?? '') === 'ready' ? 'Pacote descartado.' : 'Pronto.');
}, ['admin' => true, 'methods' => ['POST']]);

/* --- Ajustes do sistema (restrições e funcionalidades) ----------------------- */
route('settings_get', fn() => ok(['settings' => app_settings_public()]), ['admin' => true]);

route('settings_save', function (): void {
    $key = input_str('key', '', null, 64);
    $value = app_setting_set($key, input('value'), Ctx::realUserId());
    $def = app_settings_defs()[$key];
    $msg = $def['type'] === 'bool' ? ($def['label'] . ($value ? ': ativado.' : ': desativado.')) : 'Ajuste salvo.';
    ok(['key' => $key, 'value' => $value], $msg);
}, ['admin' => true, 'methods' => ['POST']]);
