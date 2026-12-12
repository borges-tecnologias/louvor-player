<?php
/**
 * Worker de importação do YouTube (executado em segundo plano pelo endpoint youtube_import).
 * Uso: php bin/yt_worker.php <job_id>
 *
 * Etapas: metadados → download do melhor áudio + miniatura → MP3 192k →
 * análise (loudness/silêncios) → capa quadrada → registro no banco.
 */
declare(strict_types=1);
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require dirname(__DIR__) . '/app/bootstrap.php';
set_time_limit(0);

$jobId = preg_replace('/[^A-Za-z0-9_\-]/', '', (string)($argv[1] ?? ''));
if ($jobId === '') {
    exit(1);
}

$ytDir = PRIVATE_DIR . '/yt';
@mkdir($ytDir, 0700, true);
$logFile = "$ytDir/$jobId.log";

function job_log(string $line): void
{
    global $logFile;
    @file_put_contents($logFile, '[' . date('H:i:s') . "] $line\n", FILE_APPEND);
}

function job_update(string $jobId, string $status, int $percent, array $extra = []): void
{
    global $logFile;
    $tail = is_file($logFile) ? mb_substr((string)file_get_contents($logFile), -8000) : null;
    q_exec(
        'UPDATE youtube_jobs SET status = ?, percent = ?, title = COALESCE(?, title), artist = COALESCE(?, artist),
                track_id = COALESCE(?, track_id), error_message = ?, log_tail = ? WHERE id = ?',
        [$status, $percent, $extra['title'] ?? null, $extra['artist'] ?? null, $extra['track_id'] ?? null, $extra['error'] ?? null, $tail, $jobId]
    );
}

/** Remove marcações de vídeo do título e normaliza CAIXA ALTA. */
function clean_title(string $s): string
{
    $s = preg_replace('/[\(\[]\s*(official|oficial|clipe|v[ií]deo|video|lyric|lyrics|letra|audio|áudio|visualizer|hd|4k|mv)[^\)\]]*[\)\]]/iu', '', $s) ?? $s;
    $s = preg_replace('/\b(clipe|v[ií]deo|[áa]udio)\s+oficial\b/iu', '', $s) ?? $s;
    $s = preg_replace('/\s*#\S+/u', '', $s) ?? $s;
    $s = trim(preg_replace('/\s{2,}/u', ' ', $s) ?? $s, " \t-–—|┃_.");
    if ($s !== '' && mb_strtoupper($s) === $s && preg_match('/\p{L}{3,}/u', $s)) {
        $s = mb_convert_case(mb_strtolower($s), MB_CASE_TITLE);
        $s = preg_replace_callback('/(?<=\s)(De|Da|Do|Das|Dos|E|A|O|As|Os|Em|No|Na|Nos|Nas|Para|Pra|Por|Com|Ao|À)(?=\s)/u', fn($m) => mb_strtolower($m[1]), $s) ?? $s;
    }
    return $s;
}

/** Descobre artista e título a partir dos metadados do YouTube. */
function split_artist_title(array $meta): array
{
    $norm = static fn(string $x): string => mb_strtolower(preg_replace('/[^\p{L}\p{N}]+/u', '', $x) ?? $x);
    // Todos os nomes que o YouTube associa ao vídeo ("Todah Music, Valesca Mayssa", canal, uploader...).
    $names = [];
    foreach (['artist', 'creator', 'channel', 'uploader'] as $k) {
        foreach (preg_split('/\s*(?:,|&|\bfeat\.?|\bft\.?|\be\b)\s*/iu', (string)($meta[$k] ?? '')) ?: [] as $n) {
            $n = trim((string)preg_replace('/\s*-\s*Topic$|\s*VEVO$|\s*Oficial$|\s*Official$/i', '', $n));
            if ($n !== '' && !in_array($n, $names, true)) {
                $names[] = $n;
            }
        }
    }
    $primary = $names[0] ?? 'Artista Desconhecido';
    if (!empty($meta['track'])) {
        return [clean_title((string)($meta['artist'] ?? $primary)), clean_title((string)$meta['track'])];
    }
    $isName = static function (string $side) use ($names, $norm): bool {
        $s = $norm($side);
        if (mb_strlen($s) < 3) {
            return false;
        }
        foreach ($names as $n) {
            $c = $norm($n);
            if ($c !== '' && ($s === $c || str_contains($s, $c) || str_contains($c, $s))) {
                return true;
            }
        }
        return false;
    };
    $raw = trim((string)($meta['title'] ?? 'Áudio importado'));
    foreach ([' - ', ' – ', ' — ', '┃', ' | ', '|'] as $sep) {
        if (!str_contains($raw, $sep)) {
            continue;
        }
        [$a, $b] = array_map('trim', explode($sep, $raw, 2));
        $a2 = clean_title($a);
        $b2 = clean_title($b);
        // Se um dos lados bate com um dos nomes do canal/criadores, esse lado é o artista.
        if ($isName($a2) && !$isName($b2)) {
            return [$a2, $b2];
        }
        if ($isName($b2) && !$isName($a2)) {
            return [$b2, $a2];
        }
        // Convenção mais comum (inclusive em gravadoras gospel): "Artista - Título" / "Artista | Título".
        return [$a2, $b2];
    }
    return [clean_title($primary), clean_title($raw)];
}

$job = q_one('SELECT j.*, u.is_admin FROM youtube_jobs j INNER JOIN users u ON u.id = j.user_id WHERE j.id = ? LIMIT 1', [$jobId]);
if (!$job) {
    exit(1);
}

$ytdlp = bin_path('yt-dlp');
if (!$ytdlp || !bin_path('ffmpeg')) {
    job_log('yt-dlp ou ffmpeg não encontrados no servidor.');
    job_update($jobId, 'error', 0, ['error' => 'yt-dlp/ffmpeg indisponível no servidor.']);
    exit(1);
}

// Cookies: materializados em arquivo privado (0600) apenas durante este job.
$cookieArg = '';
$cookieTmp = null;
$cookieSource = APP_ROOT . '/config/youtube-cookies.php';
if (is_file($cookieSource)) {
    $cookies = require $cookieSource;
    if (is_string($cookies) && trim($cookies) !== '') {
        $cookieTmp = "$ytDir/cookies-$jobId.txt";
        file_put_contents($cookieTmp, $cookies . "\n");
        chmod($cookieTmp, 0600);
        $cookieArg = ' --cookies ' . escapeshellarg($cookieTmp);
    }
}
register_shutdown_function(static function () use (&$cookieTmp, $jobId) {
    if ($cookieTmp && is_file($cookieTmp)) {
        @unlink($cookieTmp);
    }
    foreach (glob(APP_ROOT . "/temp/$jobId.*") ?: [] as $f) {
        @unlink($f);
    }
});

$url = (string)$job['url'];
job_log("Iniciando importação: $url");
job_update($jobId, 'downloading', 3);

// 1. Metadados
$metaRaw = (string)@shell_exec(escapeshellarg($ytdlp) . $cookieArg . ' --dump-single-json --no-playlist --no-warnings ' . escapeshellarg($url) . ' 2>/dev/null');
$meta = json_decode($metaRaw, true);
if (!is_array($meta)) {
    $meta = [];
    job_log('Aviso: não foi possível ler os metadados; seguindo com o download.');
}
[$artist, $title] = split_artist_title($meta);
job_log("Detectado → artista: $artist | título: $title");
job_update($jobId, 'downloading', 10, ['title' => $title, 'artist' => $artist]);

// 2. Download do áudio + miniatura
$tempDir = ensure_dir('temp');
$template = "$tempDir/$jobId.%(ext)s";
$cmd = escapeshellarg($ytdlp) . $cookieArg . ' --newline --no-playlist --no-warnings -f ' . escapeshellarg('bestaudio[ext=m4a]/bestaudio/best')
    . ' --write-thumbnail --convert-thumbnails jpg -o ' . escapeshellarg($template) . ' ' . escapeshellarg($url) . ' 2>&1';
$proc = popen($cmd, 'r');
$last = 10;
if ($proc) {
    while (($line = fgets($proc)) !== false) {
        $line = trim($line);
        if ($line === '') {
            continue;
        }
        if (preg_match('/\[download\]\s+(\d+(?:\.\d+)?)%/', $line, $m)) {
            $pct = 10 + (int)round((float)$m[1] * 0.6);
            if ($pct >= $last + 3) {
                $last = $pct;
                job_update($jobId, 'downloading', $pct);
            }
            if ((int)$m[1] % 25 !== 0) {
                continue; // não polui o log com cada porcentagem
            }
        }
        job_log($line);
    }
    pclose($proc);
}

$audio = null;
$thumb = null;
foreach (glob("$tempDir/$jobId.*") ?: [] as $f) {
    if (str_ends_with($f, '.part') || !is_file($f) || filesize($f) === 0) {
        continue;
    }
    $ext = strtolower(pathinfo($f, PATHINFO_EXTENSION));
    if (in_array($ext, ['jpg', 'jpeg', 'png', 'webp'], true)) {
        $thumb = $f;
    } elseif (in_array($ext, AUDIO_EXTENSIONS, true)) {
        $audio = $f;
    }
}
if (!$audio) {
    job_log('Falha: nenhum arquivo de áudio foi baixado.');
    job_update($jobId, 'error', 0, ['error' => 'Não foi possível baixar o áudio. Verifique o link (vídeo privado, removido ou com restrição de idade).']);
    exit(1);
}

// 3. Conversão para MP3
job_update($jobId, 'converting', 74);
job_log('Convertendo para MP3 192 kbps...');
[$relative, $absolute] = unique_path(MUSIC_DIR, safe_basename("$artist - $title"), 'mp3');
if (!convert_to_mp3($audio, $absolute)) {
    @unlink($absolute);
    job_log('Falha na conversão com FFmpeg.');
    job_update($jobId, 'error', 0, ['error' => 'Falha na conversão do áudio para MP3.']);
    exit(1);
}

// 4. Análise inteligente
job_update($jobId, 'converting', 86);
$analysis = analyze_audio($absolute);
job_log(sprintf('Análise: %.0fs, %s LUFS', $analysis['duration'], $analysis['loudness'] ?? '?'));

// 5. Capa a partir da miniatura (recorte quadrado central)
$cover = $thumb ? store_square_image($thumb, COVER_DIR, 'yt_', 640) : null;
if ($cover) {
    job_log('Capa extraída da miniatura do vídeo.');
}

// 6. Registro no banco
job_update($jobId, 'converting', 94);
[$categoryId, $categoryName] = resolve_category($job['category_id'] ? (int)$job['category_id'] : null, null);
$userId = (int)$job['user_id'];
$visibility = !empty($job['is_admin']) ? 1 : 0;
try {
    $songId = db_transaction(function () use ($title, $artist, $categoryName, $categoryId, $relative, $cover, $analysis, $userId, $visibility, $job) {
        $id = q_insert(
            'INSERT INTO songs (title, artist, album, category, category_id, filepath, cover_art, duration, loudness, intro_end, outro_start, analyzed_at, user_id, visibility_status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?, ?)',
            [mb_substr($title, 0, 250), mb_substr($artist, 0, 250), 'Single', $categoryName, $categoryId, $relative, $cover,
             $analysis['duration'], $analysis['loudness'], $analysis['intro_end'], $analysis['outro_start'], $userId, $visibility]
        );
        $pl = $job['playlist_id'] ? (int)$job['playlist_id'] : 0;
        if ($pl && user_owns_playlist($pl, $userId)) {
            playlist_append($pl, [$id]);
        }
        return $id;
    });
} catch (Throwable $e) {
    @unlink($absolute);
    job_log('Erro ao registrar no banco: ' . $e->getMessage());
    job_update($jobId, 'error', 0, ['error' => 'Erro ao salvar a música no banco de dados.']);
    exit(1);
}

job_log("Concluído! Música #$songId adicionada à biblioteca" . ($visibility ? '.' : ' (aguardando aprovação do administrador).'));
job_update($jobId, 'complete', 100, ['title' => $title, 'artist' => $artist, 'track_id' => $songId]);
