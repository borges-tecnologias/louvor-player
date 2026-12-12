<?php
/**
 * API REST do Louvor Player — ponto de entrada único: api.php?action=<nome>
 *
 * Usada pelo app web (sessão + CSRF) e pelo app Android (Authorization: Bearer <token>).
 * Documentação dos endpoints: docs/API.md
 */
declare(strict_types=1);

// Ainda não instalado: resposta clara para o app/navegador (em vez de um erro de banco).
if (!is_file(__DIR__ . '/config/bd.php')) {
    http_response_code(503);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode(['success' => false, 'status' => 503, 'error' => 'not_installed',
        'message' => 'O app ainda não foi instalado neste servidor. Abra install.php para configurar.'], JSON_UNESCAPED_UNICODE);
    exit;
}

require __DIR__ . '/app/bootstrap.php';

/** @var array<string, array> $ROUTES */
$ROUTES = [];

/**
 * Registra um endpoint.
 * Opções: auth (bool=true), admin (bool=false), methods (string[]), session_write (bool=false), binary (bool=false)
 */
function route(string $name, callable $handler, array $opts = []): void
{
    global $ROUTES;
    $ROUTES[$name] = $opts + [
        'handler'       => $handler,
        'auth'          => true,
        'admin'         => false,
        'methods'       => ['GET', 'POST'],
        'session_write' => false,
        'binary'        => false,
    ];
}

security_headers();
apply_cors();
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if ($method === 'OPTIONS') {
    http_response_code(204);
    exit;
}

foreach (['auth', 'library', 'playlists', 'media', 'prayer', 'admin'] as $group) {
    require __DIR__ . "/app/actions/$group.php";
}

$action = query_str('action', '', 64);
$route = $ROUTES[$action] ?? null;

try {
    if (!$route) {
        fail('Ação desconhecida.', 404);
    }
    if ($method === 'HEAD' && $route['binary']) {
        $method = 'GET';
    }
    if (!in_array($method, $route['methods'], true)) {
        header('Allow: ' . implode(', ', $route['methods']));
        fail('Método não permitido para esta ação.', 405);
    }

    $authenticated = authenticate($route['binary']);
    if ($route['auth'] && !$authenticated) {
        fail('Acesso não autorizado. Por favor, faça login.', 401);
    }
    if (Ctx::$mode === 'session' && $method !== 'GET') {
        verify_csrf();
    }
    if ($route['admin']) {
        require_real_admin();
    }
    // Libera o bloqueio da sessão cedo: requisições paralelas (streaming, listas) não esperam umas pelas outras.
    if (!$route['session_write'] && session_status() === PHP_SESSION_ACTIVE) {
        session_write_close();
    }

    ($route['handler'])();
    ok();
} catch (ApiError $e) {
    $payload = ['success' => false, 'status' => $e->status, 'error' => $e->getMessage(), 'message' => $e->getMessage()];
    if ($e->data !== null) {
        $payload['data'] = $e->data;
    }
    if ($route && $route['binary'] && !headers_sent()) {
        http_response_code($e->status);
        header('Content-Type: text/plain; charset=utf-8');
        exit($e->getMessage());
    }
    json_out($payload, $e->status);
} catch (Throwable $e) {
    app_log('Erro em ' . $action . ': ' . $e->getMessage(), ['file' => $e->getFile() . ':' . $e->getLine()]);
    // Administradores veem a causa real (facilita diagnosticar um servidor novo); os demais, a mensagem genérica.
    $msg = Ctx::$isRealAdmin
        ? 'Erro interno: ' . $e->getMessage() . ' (' . basename($e->getFile()) . ':' . $e->getLine() . ')'
        : 'Erro interno no servidor. Tente novamente.';
    json_out(['success' => false, 'error' => $msg, 'message' => $msg], 500);
}
