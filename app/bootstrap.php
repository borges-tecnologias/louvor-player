<?php
/**
 * Louvor Player — núcleo da aplicação.
 *
 * Carregado por index.php, api.php e pelos scripts de linha de comando em bin/.
 * Nenhum arquivo dentro de app/ deve ser acessado diretamente pela web: todos
 * verificam APP_ROOT e encerram em silêncio quando chamados fora do fluxo.
 */
declare(strict_types=1);

if (defined('APP_ROOT')) {
    return;
}

define('APP_ROOT', dirname(__DIR__));
define('APP_VERSION', '1.0.7');
define('APP_NAME', 'Louvor Player');
define('IS_CLI', PHP_SAPI === 'cli');

// Diretório privado (fora da área servida pelo Nginx) para logs e arquivos temporários sensíveis.
// Separado por usuário do sistema (PHP-FPM roda como "www"; o cron/CLI pode rodar como outro usuário).
define('PRIVATE_DIR', rtrim(sys_get_temp_dir(), '/') . '/ibmp3-' . substr(sha1(APP_ROOT), 0, 10) . '-' . (function_exists('posix_geteuid') ? posix_geteuid() : 'u'));

date_default_timezone_set('America/Sao_Paulo');
mb_internal_encoding('UTF-8');

ini_set('display_errors', IS_CLI ? '1' : '0');
ini_set('log_errors', '1');
if (!is_dir(PRIVATE_DIR)) {
    @mkdir(PRIVATE_DIR, 0700, true);
}
ini_set('error_log', PRIVATE_DIR . '/php-errors.log');
error_reporting(E_ALL);

require __DIR__ . '/lib/db.php';
require __DIR__ . '/lib/http.php';
require __DIR__ . '/lib/auth.php';
require __DIR__ . '/lib/media.php';
require __DIR__ . '/lib/tracks.php';
require __DIR__ . '/lib/backup.php';
require __DIR__ . '/lib/update.php';
require __DIR__ . '/lib/settings.php';

/** Inicia a sessão PHP com parâmetros seguros e duradouros (1 ano). */
function app_session_start(): void
{
    if (IS_CLI || session_status() === PHP_SESSION_ACTIVE) {
        return;
    }
    $lifetime = 60 * 60 * 24 * 365;
    ini_set('session.gc_maxlifetime', (string)$lifetime);
    ini_set('session.use_strict_mode', '1');
    ini_set('session.use_only_cookies', '1');
    session_name('PHPSESSID');
    session_set_cookie_params([
        'lifetime' => $lifetime,
        'path'     => '/',
        'secure'   => request_is_https(),
        'httponly' => true,
        // Lax: links de convite (?room=) abertos de outros apps chegam já autenticados.
        // Requisições que alteram dados exigem o token CSRF (cabeçalho X-CSRF-Token).
        'samesite' => 'Lax',
    ]);
    session_start();
}

function request_is_https(): bool
{
    return (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https')
        || ((int)($_SERVER['SERVER_PORT'] ?? 0) === 443);
}

/** URL base absoluta do site (sem barra final), ex.: https://seudominio.com.br */
function base_url(): string
{
    static $base = null;
    if ($base !== null) {
        return $base;
    }
    $host = $_SERVER['HTTP_HOST'] ?? 'localhost';
    if (!preg_match('/^[a-z0-9.\-:\[\]]+$/i', $host)) {
        $host = 'localhost';
    }
    $dir = rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'] ?? '/index.php')), '/');
    return $base = (request_is_https() ? 'https' : 'http') . '://' . $host . $dir;
}

function absolute_url(?string $path): ?string
{
    if ($path === null || $path === '') {
        return null;
    }
    if (preg_match('#^https?://#i', $path)) {
        return $path;
    }
    return base_url() . '/' . ltrim($path, '/');
}

/** Versão de um arquivo estático para cache-busting (mtime). */
function asset_version(string $relative): string
{
    $file = APP_ROOT . '/' . ltrim($relative, '/');
    return is_file($file) ? base_convert((string)filemtime($file), 10, 36) : APP_VERSION;
}

/** Registra um evento no log privado da aplicação. */
function app_log(string $message, array $context = []): void
{
    $line = '[' . date('Y-m-d H:i:s') . '] ' . $message;
    if ($context) {
        $line .= ' ' . json_encode($context, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    }
    @file_put_contents(PRIVATE_DIR . '/app.log', $line . "\n", FILE_APPEND | LOCK_EX);
}
