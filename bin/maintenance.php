<?php
/**
 * Manutenção automática. Uso:
 *   php bin/maintenance.php analyze     → analisa faixas novas (duração, loudness, silêncios)
 *   php bin/maintenance.php analyze --all
 *   php bin/maintenance.php avatars     → reduz avatares gigantes para 512px
 *   php bin/maintenance.php cleanup     → tokens expirados, jobs travados, temporários antigos
 *   php bin/maintenance.php all         → tudo acima
 *
 * Cron sugerido (sem senha em texto puro):
 *   *\/10 * * * * php /www/wwwroot/seudominio.com.br/bin/maintenance.php all >/dev/null 2>&1
 */
declare(strict_types=1);
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require dirname(__DIR__) . '/app/bootstrap.php';
set_time_limit(0);

$cmd = $argv[1] ?? 'help';
$all = in_array('--all', $argv, true);

// Evita duas execuções simultâneas (cron + manual).
$lock = fopen(PRIVATE_DIR . '/maintenance.lock', 'c');
if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) {
    echo "Outra manutenção já está em andamento.\n";
    exit(0);
}

function task_analyze(bool $all): void
{
    $rows = q_all('SELECT id, title, filepath FROM songs' . ($all ? '' : ' WHERE analyzed_at IS NULL') . ' ORDER BY id DESC');
    $total = count($rows);
    echo "Análise de áudio: $total faixa(s)\n";
    foreach ($rows as $i => $r) {
        $file = resolve_media_path($r['filepath']);
        $n = $i + 1;
        if (!$file) {
            echo "  [$n/$total] #{$r['id']} arquivo ausente\n";
            q_exec('UPDATE songs SET analyzed_at = NOW() WHERE id = ?', [(int)$r['id']]);
            continue;
        }
        $t = microtime(true);
        $a = analyze_audio($file);
        store_analysis((int)$r['id'], $a);
        printf("  [%d/%d] #%d %s — %.0fs, %s LUFS, intro %s, fim %s (%.1fs)\n", $n, $total, $r['id'], mb_strimwidth((string)$r['title'], 0, 36, '…'),
            $a['duration'], $a['loudness'] ?? '?', $a['intro_end'] ?? '-', $a['outro_start'] ?? '-', microtime(true) - $t);
    }
}

function task_avatars(): void
{
    $rows = q_all('SELECT id, avatar_path FROM users WHERE avatar_path IS NOT NULL AND avatar_path <> ""');
    foreach ($rows as $r) {
        $file = resolve_media_path($r['avatar_path'], AVATAR_DIR);
        if (!$file || filesize($file) < 250 * 1024) {
            continue;
        }
        $new = store_square_image($file, AVATAR_DIR, 'av_', 512);
        if ($new) {
            q_exec('UPDATE users SET avatar_path = ? WHERE id = ?', [$new, (int)$r['id']]);
            $before = round(filesize($file) / 1048576, 1);
            $after = round(filesize(APP_ROOT . '/' . $new) / 1024);
            @unlink($file);
            echo "  avatar do usuário #{$r['id']}: {$before} MB → {$after} KB\n";
        }
    }
}

function task_cleanup(): void
{
    $tokens = q_exec('DELETE FROM api_tokens WHERE expires_at < NOW() - INTERVAL 7 DAY');
    $attempts = q_exec('DELETE FROM auth_attempts WHERE created_at < NOW() - INTERVAL 14 DAY');
    $jobs = q_exec("UPDATE youtube_jobs SET status = 'error', error_message = 'Tempo esgotado: o processamento não terminou.'
                    WHERE status IN ('queued','downloading','converting') AND updated_at < NOW() - INTERVAL 30 MINUTE");
    $rooms = q_exec('UPDATE prayer_rooms SET is_active = 0 WHERE is_active = 1 AND updated_at < NOW() - INTERVAL 12 HOUR');
    $temp = 0;
    foreach (glob(APP_ROOT . '/temp/*') ?: [] as $f) {
        if (is_file($f) && filemtime($f) < time() - 86400) {
            @unlink($f);
            $temp++;
        }
    }
    foreach (glob(PRIVATE_DIR . '/yt/*') ?: [] as $f) {
        if (is_file($f) && filemtime($f) < time() - 7 * 86400) {
            @unlink($f);
        }
    }
    echo "Limpeza: $tokens token(s), $attempts tentativa(s) antigas, $jobs job(s) travado(s), $rooms sala(s) inativa(s), $temp temporário(s).\n";
}

switch ($cmd) {
    case 'analyze':
        task_analyze($all);
        break;
    case 'avatars':
        task_avatars();
        break;
    case 'cleanup':
        task_cleanup();
        break;
    case 'all':
        task_cleanup();
        task_avatars();
        task_analyze(false);
        break;
    default:
        echo "Uso: php bin/maintenance.php [analyze [--all] | avatars | cleanup | all]\n";
}
