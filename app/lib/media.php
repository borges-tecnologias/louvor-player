<?php
/**
 * Mídia: conversão e análise de áudio (FFmpeg), imagens (GD) e arte generativa.
 *
 * A análise de áudio roda no servidor uma única vez por faixa e grava:
 *  - loudness (LUFS integrado, EBU R128) → o player iguala o volume sem Web Audio;
 *  - intro_end / outro_start (silêncio no início/fim) → o player pula silêncios.
 * Tudo isso funciona com a tela desligada, porque não depende de processamento no navegador.
 */
declare(strict_types=1);
defined('APP_ROOT') || exit;

const MUSIC_DIR = 'uploads/musicas';
const COVER_DIR = 'uploads/covers';
const AVATAR_DIR = 'uploads/avatars';
const ARTWORK_DIR = 'uploads/artwork';
const AUDIO_EXTENSIONS = ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus', 'webm', 'mp4', 'flv'];

function bin_path(string $name): ?string
{
    static $cache = [];
    if (array_key_exists($name, $cache)) {
        return $cache[$name];
    }
    foreach (["/usr/bin/$name", "/usr/local/bin/$name", "/www/server/bin/$name"] as $p) {
        if (@is_file($p) && @is_executable($p)) {
            return $cache[$name] = $p;
        }
    }
    $found = trim((string)@shell_exec('command -v ' . escapeshellarg($name) . ' 2>/dev/null'));
    return $cache[$name] = ($found !== '' ? $found : null);
}

function php_cli_path(): string
{
    foreach (['/www/server/php/84/bin/php', PHP_BINDIR . '/php', '/usr/bin/php', '/usr/local/bin/php'] as $p) {
        if (@is_file($p) && @is_executable($p)) {
            return $p;
        }
    }
    return 'php';
}

function ensure_dir(string $relative): string
{
    $dir = APP_ROOT . '/' . trim($relative, '/');
    if (!is_dir($dir)) {
        @mkdir($dir, 0775, true);
    }
    return $dir;
}

/** Nome de arquivo seguro e legível (sem acentos problemáticos, sem path traversal). */
function safe_basename(string $name, int $max = 110): string
{
    $name = preg_replace('/\.[A-Za-z0-9]{1,5}$/', '', $name) ?? $name;
    if (function_exists('transliterator_transliterate')) {
        $name = (string)transliterator_transliterate('Any-Latin; Latin-ASCII', $name);
    }
    $name = preg_replace('/[^A-Za-z0-9\-_.() ]+/', '_', $name) ?? '';
    $name = preg_replace('/\s+/', '_', $name) ?? '';
    $name = trim(preg_replace('/_+/', '_', $name) ?? '', '._-');
    $name = substr($name, 0, $max);
    return $name !== '' ? $name : 'audio_' . bin2hex(random_bytes(4));
}

function unique_path(string $dirRelative, string $base, string $ext): array
{
    $dir = ensure_dir($dirRelative);
    $file = "$base.$ext";
    $i = 1;
    while (file_exists("$dir/$file")) {
        $file = "{$base}_$i.$ext";
        $i++;
    }
    return [trim($dirRelative, '/') . '/' . $file, "$dir/$file"];
}

/** Resolve um caminho relativo salvo no banco para o arquivo real, sem sair da pasta permitida. */
function resolve_media_path(?string $relative, string $allowedDir = MUSIC_DIR): ?string
{
    if (!$relative) {
        return null;
    }
    $base = realpath(APP_ROOT . '/' . $allowedDir);
    $file = realpath(APP_ROOT . '/' . ltrim($relative, '/'));
    if (!$base || !$file || !str_starts_with($file, $base . DIRECTORY_SEPARATOR) || !is_file($file)) {
        return null;
    }
    return $file;
}

/** Converte qualquer áudio/vídeo suportado para MP3 192k estéreo. */
function convert_to_mp3(string $input, string $output): bool
{
    $ffmpeg = bin_path('ffmpeg');
    if (!$ffmpeg) {
        return false;
    }
    $cmd = escapeshellarg($ffmpeg) . ' -nostdin -hide_banner -loglevel error -y -i ' . escapeshellarg($input)
        . ' -map 0:a:0 -vn -ar 44100 -ac 2 -c:a libmp3lame -b:a 192k -id3v2_version 3 ' . escapeshellarg($output) . ' 2>&1';
    @exec($cmd, $out, $code);
    return $code === 0 && is_file($output) && filesize($output) > 1024;
}

function probe_duration(string $file): float
{
    $ffprobe = bin_path('ffprobe');
    if (!$ffprobe) {
        return 0.0;
    }
    $out = @shell_exec(escapeshellarg($ffprobe) . ' -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 ' . escapeshellarg($file) . ' 2>/dev/null');
    return max(0.0, round((float)trim((string)$out), 3));
}

/**
 * Analisa a faixa em uma única passada do FFmpeg:
 * loudness integrado (EBU R128) e silêncios no início/fim.
 */
function analyze_audio(string $file): array
{
    $result = ['duration' => probe_duration($file), 'loudness' => null, 'intro_end' => null, 'outro_start' => null];
    $ffmpeg = bin_path('ffmpeg');
    if (!$ffmpeg || $result['duration'] <= 0) {
        return $result;
    }
    $cmd = escapeshellarg($ffmpeg) . ' -nostdin -hide_banner -nostats -i ' . escapeshellarg($file)
        . ' -map 0:a:0 -af ' . escapeshellarg('silencedetect=noise=-48dB:d=1.2,ebur128=framelog=quiet') . ' -f null - 2>&1';
    $log = (string)@shell_exec($cmd);

    if (preg_match_all('/^\s*I:\s+(-?\d+(?:\.\d+)?)\s+LUFS/m', $log, $m) && $m[1]) {
        $lufs = (float)end($m[1]);
        if ($lufs > -70 && $lufs < 5) {
            $result['loudness'] = round($lufs, 2);
        }
    }

    preg_match_all('/silence_start:\s*(-?\d+(?:\.\d+)?)/', $log, $starts);
    preg_match_all('/silence_end:\s*(\d+(?:\.\d+)?)/', $log, $ends);
    $starts = array_map('floatval', $starts[1] ?? []);
    $ends = array_map('floatval', $ends[1] ?? []);
    $dur = $result['duration'];

    // Silêncio inicial: começa em ~0 e termina cedo.
    if ($starts && $starts[0] <= 0.15 && isset($ends[0]) && $ends[0] > 0.8 && $ends[0] < min(25, $dur * 0.3)) {
        $result['intro_end'] = round($ends[0] - 0.15, 2);
    }
    // Silêncio final: último trecho silencioso vai até o fim do arquivo.
    if ($starts) {
        $lastStart = end($starts);
        $lastEnd = count($ends) === count($starts) ? end($ends) : null;
        $reachesEnd = $lastEnd === null || $lastEnd >= $dur - 0.4;
        if ($reachesEnd && $lastStart > $dur * 0.5 && ($dur - $lastStart) >= 1.5) {
            $result['outro_start'] = round($lastStart + 0.25, 2);
        }
    }
    return $result;
}

/** Grava a análise de uma música no banco. */
function store_analysis(int $songId, array $a): void
{
    q_exec(
        'UPDATE songs SET duration = IF(? > 0, ?, duration), loudness = ?, intro_end = ?, outro_start = ?, analyzed_at = NOW() WHERE id = ?',
        [$a['duration'], $a['duration'], $a['loudness'], $a['intro_end'], $a['outro_start'], $songId]
    );
}

/* ------------------------------------------------------------------------- */
/* Imagens                                                                   */
/* ------------------------------------------------------------------------- */

/**
 * Valida e RE-CODIFICA uma imagem enviada (elimina qualquer conteúdo malicioso),
 * recortando ao centro em formato quadrado. Retorna o caminho relativo salvo.
 */
function store_square_image(string $tmpFile, string $dirRelative, string $prefix, int $size = 512): ?string
{
    $info = @getimagesize($tmpFile);
    if (!$info || !in_array($info[2], [IMAGETYPE_JPEG, IMAGETYPE_PNG, IMAGETYPE_WEBP, IMAGETYPE_GIF], true)) {
        return null;
    }
    if ($info[0] > 12000 || $info[1] > 12000) {
        return null;
    }
    // Fotos de celular (12–50 MP) precisam de bastante memória para decodificar.
    $needed = (int)($info[0] * $info[1] * 5 * 2.2) + 64 * 1048576;
    $limit = ini_get('memory_limit');
    if ($limit !== '-1' && $needed > (int)$limit * 1048576) {
        @ini_set('memory_limit', (string)min(1024, (int)ceil($needed / 1048576)) . 'M');
    }
    $src = match ($info[2]) {
        IMAGETYPE_JPEG => @imagecreatefromjpeg($tmpFile),
        IMAGETYPE_PNG  => @imagecreatefrompng($tmpFile),
        IMAGETYPE_WEBP => @imagecreatefromwebp($tmpFile),
        IMAGETYPE_GIF  => @imagecreatefromgif($tmpFile),
    };
    if (!$src) {
        return null;
    }
    if ($info[2] === IMAGETYPE_JPEG && function_exists('exif_read_data')) {
        $exif = @exif_read_data($tmpFile);
        $rot = ['3' => 180, '6' => -90, '8' => 90][(string)($exif['Orientation'] ?? '')] ?? 0;
        if ($rot) {
            $src = imagerotate($src, $rot, 0) ?: $src;
        }
    }
    $w = imagesx($src);
    $h = imagesy($src);
    $side = min($w, $h);
    $dst = imagecreatetruecolor($size, $size);
    imagecopyresampled($dst, $src, 0, 0, (int)(($w - $side) / 2), (int)(($h - $side) / 2), $size, $size, $side, $side);
    [$relative, $absolute] = unique_path($dirRelative, $prefix . bin2hex(random_bytes(6)), 'jpg');
    $saved = imagejpeg($dst, $absolute, 86);
    return $saved ? $relative : null;
}

/* ------------------------------------------------------------------------- */
/* Arte generativa (capas únicas por artista/título)                         */
/* ------------------------------------------------------------------------- */

/** FNV-1a 32 bits — idêntico à implementação em assets/js/core/artwork.js */
function artwork_seed(string $artist, string $title): int
{
    $str = mb_strtolower(trim($artist)) . '|' . mb_strtolower(trim($title));
    $h = 0x811c9dc5;
    $len = strlen($str);
    for ($i = 0; $i < $len; $i++) {
        $h ^= ord($str[$i]);
        $h = ($h * 0x01000193) & 0xFFFFFFFF;
    }
    return $h;
}

/** Paleta derivada da semente — idêntica ao JS. */
function artwork_palette(int $seed): array
{
    $h1 = $seed % 360;
    $h2 = ($h1 + 35 + (($seed >> 9) % 90)) % 360;
    return [
        'h1' => $h1,
        'h2' => $h2,
        'x1' => 18 + (($seed >> 3) % 40),
        'y1' => 16 + (($seed >> 11) % 36),
        'x2' => 52 + (($seed >> 15) % 36),
        'y2' => 54 + (($seed >> 19) % 34),
    ];
}

function hsl_to_rgb(float $h, float $s, float $l): array
{
    $h = fmod($h, 360) / 360;
    if ($s == 0.0) {
        $v = (int)round($l * 255);
        return [$v, $v, $v];
    }
    $q = $l < 0.5 ? $l * (1 + $s) : $l + $s - $l * $s;
    $p = 2 * $l - $q;
    $f = static function (float $t) use ($p, $q): int {
        if ($t < 0) $t += 1;
        if ($t > 1) $t -= 1;
        if ($t < 1 / 6) $v = $p + ($q - $p) * 6 * $t;
        elseif ($t < 1 / 2) $v = $q;
        elseif ($t < 2 / 3) $v = $p + ($q - $p) * (2 / 3 - $t) * 6;
        else $v = $p;
        return (int)round($v * 255);
    };
    return [$f($h + 1 / 3), $f($h), $f($h - 1 / 3)];
}

/**
 * Gera (e guarda em cache) a capa PNG de uma semente. Usada na tela de bloqueio
 * (Media Session) do Android/iPhone e no futuro app Android.
 */
function artwork_png(int $seed, int $size): string
{
    $size = in_array($size, [96, 192, 256, 512], true) ? $size : 512;
    $dir = ensure_dir(ARTWORK_DIR);
    $file = sprintf('%s/%08x-%d.png', $dir, $seed, $size);
    if (is_file($file)) {
        return $file;
    }
    $p = artwork_palette($seed);
    $n = 160; // resolução de cálculo; ampliada depois com interpolação suave
    $img = imagecreatetruecolor($n, $n);
    $c1 = hsl_to_rgb($p['h1'], 0.42, 0.16);
    $c2 = hsl_to_rgb($p['h2'], 0.48, 0.08);
    $o1 = hsl_to_rgb($p['h1'], 0.78, 0.58);
    $o2 = hsl_to_rgb($p['h2'], 0.82, 0.52);
    $ox1 = $p['x1'] / 100 * $n; $oy1 = $p['y1'] / 100 * $n;
    $ox2 = $p['x2'] / 100 * $n; $oy2 = $p['y2'] / 100 * $n;
    $r1 = 0.62 * $n; $r2 = 0.58 * $n;
    for ($y = 0; $y < $n; $y++) {
        for ($x = 0; $x < $n; $x++) {
            $t = ($x + $y) / (2 * $n);
            $r = $c1[0] + ($c2[0] - $c1[0]) * $t;
            $g = $c1[1] + ($c2[1] - $c1[1]) * $t;
            $b = $c1[2] + ($c2[2] - $c1[2]) * $t;
            $d1 = sqrt(($x - $ox1) ** 2 + ($y - $oy1) ** 2) / $r1;
            $a1 = max(0, 1 - $d1) ** 1.8 * 0.95;
            $r += ($o1[0] - $r) * $a1; $g += ($o1[1] - $g) * $a1; $b += ($o1[2] - $b) * $a1;
            $d2 = sqrt(($x - $ox2) ** 2 + ($y - $oy2) ** 2) / $r2;
            $a2 = max(0, 1 - $d2) ** 1.8 * 0.85;
            $r += ($o2[0] - $r) * $a2; $g += ($o2[1] - $g) * $a2; $b += ($o2[2] - $b) * $a2;
            imagesetpixel($img, $x, $y, ((int)$r << 16) | ((int)$g << 8) | (int)$b);
        }
    }
    $out = imagecreatetruecolor($size, $size);
    imagecopyresampled($out, $img, 0, 0, 0, 0, $size, $size, $n, $n);
    // Grão fino (textura de papel) para um acabamento mais orgânico.
    mt_srand($seed);
    $grains = (int)($size * $size * 0.06);
    for ($i = 0; $i < $grains; $i++) {
        $x = mt_rand(0, $size - 1);
        $y = mt_rand(0, $size - 1);
        $rgb = imagecolorat($out, $x, $y);
        $delta = mt_rand(-10, 10);
        $r = max(0, min(255, (($rgb >> 16) & 255) + $delta));
        $g = max(0, min(255, (($rgb >> 8) & 255) + $delta));
        $b = max(0, min(255, ($rgb & 255) + $delta));
        imagesetpixel($out, $x, $y, ($r << 16) | ($g << 8) | $b);
    }
    // Nota musical discreta no centro: desenhada numa máscara 4x (bordas suaves)
    // e aplicada uma única vez, sem sobreposição de transparências.
    $s = $size / 512;
    $bx = (int)(186 * $s); $by = (int)(180 * $s); $bw = (int)(140 * $s); $bh = (int)(176 * $s);
    $k = 4;
    $mask = imagecreatetruecolor($bw * $k, $bh * $k);
    $on = imagecolorallocate($mask, 255, 255, 255);
    $m = static fn(float $v, int $base) => (int)round(($v * $s - $base) * $k);
    imagefilledellipse($mask, $m(226, $bx), $m(318, $by), (int)(64 * $s * $k), (int)(52 * $s * $k), $on);
    imagefilledrectangle($mask, $m(250, $bx), $m(188, $by), $m(262, $bx), $m(316, $by), $on);
    imagefilledpolygon($mask, [$m(250, $bx), $m(188, $by), $m(312, $bx), $m(208, $by), $m(312, $bx), $m(236, $by), $m(262, $bx), $m(220, $by)], $on);
    $small = imagecreatetruecolor($bw, $bh);
    imagecopyresampled($small, $mask, 0, 0, 0, 0, $bw, $bh, $bw * $k, $bh * $k);
    for ($y = 0; $y < $bh; $y++) {
        for ($x = 0; $x < $bw; $x++) {
            $a = (imagecolorat($small, $x, $y) & 255) / 255 * 0.32;
            if ($a <= 0.004) {
                continue;
            }
            $rgb = imagecolorat($out, $bx + $x, $by + $y);
            $r = (int)((($rgb >> 16) & 255) * (1 - $a) + 255 * $a);
            $g = (int)((($rgb >> 8) & 255) * (1 - $a) + 255 * $a);
            $b = (int)(($rgb & 255) * (1 - $a) + 255 * $a);
            imagesetpixel($out, $bx + $x, $by + $y, ($r << 16) | ($g << 8) | $b);
        }
    }

    $tmp = $file . '.' . getmypid() . '.tmp';
    imagepng($out, $tmp, 6);
    @rename($tmp, $file);
    return $file;
}
