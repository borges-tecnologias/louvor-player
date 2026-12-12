<?php
/**
 * Utilitários HTTP: respostas JSON padronizadas, leitura do corpo, CORS.
 *
 * Formato de resposta (compatível com o app web e o futuro app Android):
 *   { "success": true,  "data": ..., "message": "..." }
 *   { "success": false, "error": "...", "message": "..." }
 */
declare(strict_types=1);
defined('APP_ROOT') || exit;

/** Erro de API com código HTTP — capturado pelo roteador e convertido em JSON. */
final class ApiError extends RuntimeException
{
    public function __construct(string $message, public readonly int $status = 400, public readonly mixed $data = null)
    {
        parent::__construct($message, $status);
    }
}

function json_out(array $payload, int $status = 200): never
{
    if (!headers_sent()) {
        // O Nginx do painel substitui respostas 404/502 do PHP por páginas HTML.
        // Para a API continuar sempre em JSON, esses códigos saem como 200 e o
        // código real vai em "status" e no cabeçalho X-API-Status.
        header('X-API-Status: ' . $status);
        if ($status === 404 || $status === 502) {
            $payload['status'] = $status;
            $status = 200;
        }
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
    }
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

function ok(mixed $data = null, ?string $message = null, int $status = 200): never
{
    $payload = ['success' => true];
    if ($data !== null) {
        $payload['data'] = $data;
    }
    if ($message !== null) {
        $payload['message'] = $message;
    }
    json_out($payload, $status);
}

function fail(string $error, int $status = 400, mixed $data = null): never
{
    throw new ApiError($error, $status, $data);
}

/** Corpo da requisição: JSON (application/json) ou formulário (multipart/urlencoded). */
function body(): array
{
    static $body = null;
    if ($body !== null) {
        return $body;
    }
    $type = strtolower($_SERVER['CONTENT_TYPE'] ?? '');
    if (str_contains($type, 'application/json') || ($type === '' && empty($_POST))) {
        $raw = file_get_contents('php://input') ?: '';
        $decoded = $raw !== '' ? json_decode($raw, true) : null;
        if (is_array($decoded)) {
            return $body = $decoded;
        }
    }
    return $body = $_POST;
}

/** Lê o primeiro campo existente entre vários nomes (aceita aliases pt/en). */
function input(array|string $keys, mixed $default = null, ?array $source = null): mixed
{
    $source ??= body();
    foreach ((array)$keys as $k) {
        if (array_key_exists($k, $source) && $source[$k] !== null && $source[$k] !== '') {
            return $source[$k];
        }
    }
    return $default;
}

function input_str(array|string $keys, string $default = '', ?array $source = null, int $max = 2000): string
{
    $v = input($keys, null, $source);
    if (!is_scalar($v)) {
        return $default;
    }
    $s = trim((string)$v);
    return mb_substr($s, 0, $max);
}

function input_int(array|string $keys, int $default = 0, ?array $source = null): int
{
    $v = input($keys, null, $source);
    return is_numeric($v) ? (int)$v : $default;
}

function query_str(string $key, string $default = '', int $max = 500): string
{
    $v = $_GET[$key] ?? null;
    return is_scalar($v) ? mb_substr(trim((string)$v), 0, $max) : $default;
}

function query_int(string $key, int $default = 0): int
{
    $v = $_GET[$key] ?? null;
    return is_numeric($v) ? (int)$v : $default;
}

function query_bool(string $key): bool
{
    return in_array(strtolower((string)($_GET[$key] ?? '')), ['1', 'true', 'yes', 'sim'], true);
}

function client_ip(): string
{
    $ip = $_SERVER['REMOTE_ADDR'] ?? '0.0.0.0';
    return filter_var($ip, FILTER_VALIDATE_IP) ? $ip : '0.0.0.0';
}

/**
 * CORS: o app web é same-origin e o app Android (nativo) não usa CORS.
 * Para outras origens liberamos apenas chamadas com Bearer token, nunca cookies.
 */
function apply_cors(): void
{
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    if ($origin === '') {
        return;
    }
    $self = parse_url(base_url(), PHP_URL_HOST);
    $originHost = parse_url($origin, PHP_URL_HOST);
    if ($originHost && $originHost === $self) {
        header('Access-Control-Allow-Origin: ' . $origin);
        header('Access-Control-Allow-Credentials: true');
    } else {
        header('Access-Control-Allow-Origin: *');
    }
    header('Vary: Origin');
    header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS');
    header('Access-Control-Allow-Headers: Authorization, Content-Type, X-Requested-With, X-CSRF-Token, Range');
    header('Access-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges, Content-Disposition, ETag');
    header('Access-Control-Max-Age: 86400');
}

function security_headers(): void
{
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: same-origin');
    header('X-Frame-Options: SAMEORIGIN');
    header('Permissions-Policy: camera=(), geolocation=(), microphone=(self), payment=()');
}
