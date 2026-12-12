<?php
/** Streaming de áudio, arte das capas, upload de músicas e importação do YouTube. */
declare(strict_types=1);
defined('APP_ROOT') || exit;

/**
 * Envia um arquivo com suporte a Range (206), ETag/If-None-Match, If-Range e HEAD.
 * Essencial para o seek instantâneo e para o cache offline do Service Worker.
 */
function send_file(string $file, string $mime, ?string $downloadName = null, string $cache = 'private, max-age=604800'): never
{
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    $size = filesize($file);
    $mtime = filemtime($file);
    $etag = '"' . dechex($mtime) . '-' . dechex($size) . '"';

    header('Content-Type: ' . $mime);
    header('Accept-Ranges: bytes');
    header('Cache-Control: ' . $cache);
    header('ETag: ' . $etag);
    header('Last-Modified: ' . gmdate('D, d M Y H:i:s', $mtime) . ' GMT');
    header('X-Content-Type-Options: nosniff');
    if ($downloadName !== null) {
        $ascii = preg_replace('/[^\x20-\x7E]/', '_', $downloadName) ?? 'audio.mp3';
        header('Content-Disposition: attachment; filename="' . str_replace('"', '', $ascii) . '"; filename*=UTF-8\'\'' . rawurlencode($downloadName));
    }

    if (trim((string)($_SERVER['HTTP_IF_NONE_MATCH'] ?? '')) === $etag && !isset($_SERVER['HTTP_RANGE'])) {
        http_response_code(304);
        exit;
    }

    $start = 0;
    $end = $size - 1;
    $range = $_SERVER['HTTP_RANGE'] ?? '';
    $ifRange = trim((string)($_SERVER['HTTP_IF_RANGE'] ?? ''));
    if ($range !== '' && ($ifRange === '' || $ifRange === $etag) && preg_match('/^bytes=(\d*)-(\d*)$/', trim($range), $m)) {
        if ($m[1] === '' && $m[2] !== '') {
            $start = max(0, $size - (int)$m[2]);
        } else {
            $start = (int)$m[1];
            $end = $m[2] !== '' ? min((int)$m[2], $size - 1) : $size - 1;
        }
        if ($start > $end || $start >= $size) {
            http_response_code(416);
            header("Content-Range: bytes */$size");
            exit;
        }
        http_response_code(206);
        header("Content-Range: bytes $start-$end/$size");
    } else {
        http_response_code(200);
    }
    $length = $end - $start + 1;
    header('Content-Length: ' . $length);

    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'HEAD') {
        exit;
    }
    set_time_limit(0);
    $fp = fopen($file, 'rb');
    if ($fp) {
        fseek($fp, $start);
        $left = $length;
        while ($left > 0 && !feof($fp) && !connection_aborted()) {
            $chunk = fread($fp, (int)min(262144, $left));
            if ($chunk === false || $chunk === '') {
                break;
            }
            echo $chunk;
            flush();
            $left -= strlen($chunk);
        }
        fclose($fp);
    }
    exit;
}

$stream = function (): void {
    global $action;
    $id = query_int('id');
    $song = q_one('SELECT s.id, s.title, s.artist, s.filepath, s.user_id, s.visibility_status, u.is_admin AS owner_admin
                   FROM songs s LEFT JOIN users u ON u.id = s.user_id WHERE s.id = ? LIMIT 1', [$id]) ?? fail('Faixa não encontrada.', 404);
    $allowed = (int)$song['visibility_status'] === 1 || (int)$song['user_id'] === Ctx::$userId || Ctx::$isAdmin || Ctx::$isRealAdmin
        || (bool)q_val('SELECT 1 FROM playlist_songs ps INNER JOIN playlists p ON p.id = ps.playlist_id WHERE ps.song_id = ? AND p.user_id = ? LIMIT 1', [$id, Ctx::$userId]);
    if (!$allowed) {
        fail('Acesso negado.', 403);
    }
    $file = resolve_media_path((string)$song['filepath']) ?? fail('Arquivo de áudio não encontrado.', 404);
    db()->close();
    $name = $action === 'track_download' ? trim($song['artist'] . ' - ' . $song['title']) . '.mp3' : null;
    send_file($file, 'audio/mpeg', $name);
};
route('track_stream', $stream, ['binary' => true, 'methods' => ['GET']]);
route('track_download', $stream, ['binary' => true, 'methods' => ['GET']]);

/** Capa generativa em PNG (pública e imutável: depende só da semente). */
route('artwork', function (): void {
    $seedHex = query_str('seed', '', 8);
    if (!preg_match('/^[0-9a-f]{8}$/', $seedHex)) {
        $row = q_one('SELECT title, artist FROM songs WHERE id = ?', [query_int('id')]) ?? fail('Capa não encontrada.', 404);
        $seed = artwork_seed((string)$row['artist'], (string)$row['title']);
    } else {
        $seed = (int)hexdec($seedHex);
    }
    $file = artwork_png($seed, query_int('s', 512));
    send_file($file, 'image/png', null, 'public, max-age=31536000, immutable');
}, ['auth' => false, 'binary' => true, 'methods' => ['GET']]);

/* --- Upload de música ----------------------------------------------------- */
route('upload_track', function (): void {
    $key = isset($_FILES['audio']) ? 'audio' : (isset($_FILES['musicFile']) ? 'musicFile' : null);
    $err = $key ? ($_FILES[$key]['error'] ?? UPLOAD_ERR_NO_FILE) : UPLOAD_ERR_NO_FILE;
    if ($err !== UPLOAD_ERR_OK) {
        fail(match ($err) {
            UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE => 'Arquivo maior que o limite do servidor (' . ini_get('upload_max_filesize') . ').',
            UPLOAD_ERR_PARTIAL => 'O envio foi interrompido. Tente novamente.',
            default => 'Nenhum arquivo de áudio válido enviado.',
        }, 400);
    }
    $file = $_FILES[$key];
    $ext = strtolower(pathinfo((string)$file['name'], PATHINFO_EXTENSION));
    if (!in_array($ext, AUDIO_EXTENSIONS, true)) {
        fail("Formato não suportado: .$ext", 415);
    }
    $base = pathinfo((string)$file['name'], PATHINFO_FILENAME);
    $title = input_str(['titulo', 'title'], '', null, 250);
    $artist = input_str(['artista', 'artist'], '', null, 250);
    if ($title === '' && str_contains($base, ' - ')) {
        [$artist, $title] = array_map('trim', explode(' - ', $base, 2)) + ['', ''];
    }
    $title = $title !== '' ? $title : $base;
    $artist = $artist !== '' ? $artist : 'Artista Desconhecido';
    $lyrics = input_str(['letra', 'lyrics'], '', null, 60000);
    $playlistId = input_int('playlist_id');
    [$catId, $catName] = resolve_category(input_int(['categoria_id', 'category_id']) ?: null, input_str(['categoria', 'category'], '', null, 100));

    $tmp = ensure_dir('temp') . '/up_' . bin2hex(random_bytes(6)) . '.' . $ext;
    if (!move_uploaded_file($file['tmp_name'], $tmp)) {
        fail('Falha ao salvar o arquivo temporário.', 500);
    }
    [$relative, $absolute] = unique_path(MUSIC_DIR, safe_basename("$artist - $title"), 'mp3');
    // MP3 já válido é mantido como está (sem perda); demais formatos são convertidos.
    $isMp3 = $ext === 'mp3' && probe_duration($tmp) > 0;
    $okFile = $isMp3 ? rename($tmp, $absolute) : convert_to_mp3($tmp, $absolute);
    @unlink($tmp);
    if (!$okFile) {
        @unlink($absolute);
        fail('Não foi possível processar este arquivo de áudio.', 422);
    }
    $analysis = analyze_audio($absolute);
    $visibility = (Ctx::$isAdmin || Ctx::$isRealAdmin) ? 1 : 0;

    $id = db_transaction(function () use ($title, $artist, $catName, $catId, $relative, $analysis, $visibility, $lyrics, $playlistId) {
        $id = q_insert(
            'INSERT INTO songs (title, artist, album, category, category_id, filepath, duration, loudness, intro_end, outro_start, analyzed_at, user_id, visibility_status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?, ?)',
            [$title, $artist, 'Single', $catName, $catId, $relative, $analysis['duration'], $analysis['loudness'], $analysis['intro_end'], $analysis['outro_start'], Ctx::$userId, $visibility]
        );
        if ($lyrics !== '') {
            q_exec('INSERT INTO lyrics (song_id, lyric_text) VALUES (?, ?)', [$id, $lyrics]);
        }
        if ($playlistId > 0 && user_owns_playlist($playlistId)) {
            playlist_append($playlistId, [$id]);
        }
        return $id;
    });
    $row = find_track($id, false);
    ok(format_track($row), $visibility ? 'Música enviada com sucesso!' : 'Música enviada! Ela ficará visível para todos após aprovação do administrador.');
}, ['methods' => ['POST']]);

/* --- YouTube -------------------------------------------------------------- */
function yt_log_path(string $jobId): string
{
    return PRIVATE_DIR . '/yt/' . $jobId . '.log';
}

function load_job_for_user(string $jobId): array
{
    $job = q_one('SELECT * FROM youtube_jobs WHERE id = ? LIMIT 1', [$jobId]) ?? fail('Job não encontrado.', 404);
    if ((int)$job['user_id'] !== Ctx::$userId && !Ctx::$isRealAdmin) {
        fail('Job não encontrado.', 404);
    }
    return $job;
}

function format_job(array $j): array
{
    return [
        'job_id'     => $j['id'],
        'url'        => $j['url'],
        'status'     => $j['status'],
        'percent'    => (int)$j['percent'],
        'title'      => $j['title'],
        'artist'     => $j['artist'],
        'track_id'   => $j['track_id'] ? (int)$j['track_id'] : null,
        'playlist_id' => $j['playlist_id'] ? (int)$j['playlist_id'] : null,
        'error'      => $j['error_message'],
        'created_at' => $j['created_at'],
        'updated_at' => $j['updated_at'],
        // Órfão: ainda "em andamento", mas o processo parou de dar sinal (servidor reiniciado, worker morto...).
        'stale'      => job_is_stale($j),
    ];
}

const YT_ACTIVE = ['queued', 'downloading', 'converting'];

function job_is_stale(array $j): bool
{
    return in_array($j['status'], YT_ACTIVE, true) && strtotime((string)$j['updated_at']) < time() - 600;
}

/** Remove registros do histórico (e seus logs). Jobs em andamento de verdade são preservados. */
function delete_jobs(array $rows): int
{
    $n = 0;
    foreach ($rows as $j) {
        if (in_array($j['status'], YT_ACTIVE, true) && !job_is_stale($j)) {
            continue;
        }
        $n += q_exec('DELETE FROM youtube_jobs WHERE id = ?', [$j['id']]);
        @unlink(yt_log_path((string)$j['id']));
    }
    return $n;
}

route('youtube_import', function (): void {
    $urls = input('urls');
    $urls = is_array($urls) ? $urls : [input('url', '')];
    $valid = [];
    foreach ($urls as $u) {
        $u = trim((string)$u);
        if ($u !== '' && preg_match('#^https?://([a-z0-9-]+\.)*(youtube\.com|youtu\.be|music\.youtube\.com)/#i', $u)) {
            $valid[$u] = $u;
        }
    }
    if (!$valid) {
        fail('Informe pelo menos um link válido do YouTube.', 422);
    }
    if (count($valid) > 20) {
        fail('Envie no máximo 20 links por vez.', 422);
    }
    $active = (int)q_val("SELECT COUNT(*) FROM youtube_jobs WHERE user_id = ? AND status IN ('queued','downloading','converting') AND updated_at > NOW() - INTERVAL 30 MINUTE", [Ctx::$userId]);
    if ($active + count($valid) > 25) {
        fail('Muitas importações em andamento. Aguarde algumas terminarem.', 429);
    }
    $catId = input_int(['categoria_id', 'category_id']) ?: null;
    $plId = input_int('playlist_id') ?: null;
    if ($plId && !user_owns_playlist($plId)) {
        $plId = null;
    }

    @mkdir(PRIVATE_DIR . '/yt', 0700, true);
    $php = php_cli_path();
    $worker = APP_ROOT . '/bin/yt_worker.php';
    $jobs = [];
    foreach (array_values($valid) as $url) {
        $jobId = 'ytj_' . bin2hex(random_bytes(10));
        q_exec("INSERT INTO youtube_jobs (id, user_id, url, category_id, playlist_id, status, percent) VALUES (?, ?, ?, ?, ?, 'queued', 0)", [$jobId, Ctx::$userId, $url, $catId, $plId]);
        $log = yt_log_path($jobId);
        @file_put_contents($log, '[' . date('H:i:s') . "] Na fila: $url\n");
        exec('nohup ' . escapeshellarg($php) . ' ' . escapeshellarg($worker) . ' ' . escapeshellarg($jobId) . ' >> ' . escapeshellarg($log) . ' 2>&1 &');
        $jobs[] = ['job_id' => $jobId, 'url' => $url, 'status' => 'queued', 'percent' => 0, 'title' => null, 'artist' => null, 'track_id' => null, 'error' => null];
    }
    ok(['job_id' => $jobs[0]['job_id'], 'jobs' => $jobs], count($jobs) > 1 ? count($jobs) . ' importações iniciadas.' : 'Importação iniciada.');
}, ['methods' => ['POST']]);

route('youtube_status', function (): void {
    $ids = array_filter(array_map(static fn($s) => preg_replace('/[^A-Za-z0-9_\-]/', '', $s), explode(',', query_str('job_id', '', 2000))));
    if (!$ids) {
        fail('job_id é obrigatório.', 400);
    }
    if (count($ids) === 1) {
        ok(format_job(load_job_for_user((string)reset($ids))));
    }
    $rows = q_all('SELECT * FROM youtube_jobs WHERE id IN (' . placeholders(count($ids)) . ') AND (user_id = ? OR ?)', array_merge(array_values($ids), [Ctx::$userId, Ctx::$isRealAdmin ? 1 : 0]));
    ok(array_map('format_job', $rows));
});

route('youtube_jobs', function (): void {
    $rows = q_all('SELECT * FROM youtube_jobs WHERE user_id = ? AND created_at > NOW() - INTERVAL 3 DAY ORDER BY created_at DESC LIMIT 30', [Ctx::$userId]);
    ok(array_map('format_job', $rows));
});

route('youtube_job_delete', function (): void {
    $jobId = preg_replace('/[^A-Za-z0-9_\-]/', '', input_str('job_id', '', null, 60)) ?: fail('job_id inválido.', 400);
    $job = load_job_for_user($jobId);
    if (!delete_jobs([$job])) {
        fail('Esta importação ainda está em andamento.', 409);
    }
    ok(['job_id' => $jobId], 'Removida do histórico.');
}, ['methods' => ['POST', 'DELETE']]);

route('youtube_jobs_clear', function (): void {
    $n = delete_jobs(q_all('SELECT * FROM youtube_jobs WHERE user_id = ?', [Ctx::$userId]));
    $active = (int)q_val('SELECT COUNT(*) FROM youtube_jobs WHERE user_id = ? AND created_at > NOW() - INTERVAL 3 DAY', [Ctx::$userId]);
    ok(['removed' => $n, 'kept_active' => $active], $n ? "Histórico limpo ($n " . ($n === 1 ? 'item' : 'itens') . ').' : 'Nada para limpar.');
}, ['methods' => ['POST']]);

route('youtube_job_log', function (): void {
    $jobId = preg_replace('/[^A-Za-z0-9_\-]/', '', query_str('job_id', '', 60)) ?: fail('job_id inválido.', 400);
    $job = load_job_for_user($jobId);
    $file = yt_log_path($jobId);
    $log = is_file($file) ? (string)file_get_contents($file) : (string)($job['log_tail'] ?? 'Aguardando o processamento...');
    ok(['job_id' => $jobId, 'log' => mb_substr($log, -20000), 'updated_at' => date('H:i:s')]);
});

route('download_from_youtube', fn() => fail('Este método foi substituído por youtube_import.', 410), ['methods' => ['POST']]);
route('get_download_progress', fn() => fail('Este método foi substituído por youtube_status.', 410));
