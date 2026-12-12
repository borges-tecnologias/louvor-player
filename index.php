<?php
/**
 * Louvor Player — página principal: login ou aplicativo.
 */
declare(strict_types=1);

// Ainda não instalado (sem config/bd.php): abre o instalador.
if (!is_file(__DIR__ . '/config/bd.php')) {
    header('Cache-Control: no-store');
    if (is_file(__DIR__ . '/install.php')) {
        header('Location: install.php', true, 302);
        exit;
    }
    http_response_code(503);
    header('Content-Type: text/html; charset=utf-8');
    echo '<!DOCTYPE html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Instalação necessária</title>'
        . '<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0d0a14;color:#efeaf6;font:16px/1.6 system-ui,sans-serif;text-align:center;padding:24px">'
        . '<div style="max-width:440px"><h1 style="font:600 26px Georgia,serif">Instalação necessária</h1>'
        . '<p style="color:#b8b0c8">O app ainda não foi configurado neste servidor. Envie o arquivo <b>install.php</b> do pacote de instalação para esta pasta e abra-o no navegador.</p></div></body></html>';
    exit;
}

require __DIR__ . '/app/bootstrap.php';

security_headers();
header('Cache-Control: no-store, private');
app_session_start();

// Sair (compatível com o link antigo ?action=logout)
if (($_GET['action'] ?? '') === 'logout') {
    session_logout();
    header('Location: ./');
    exit;
}

$loginError = '';
$loginUser = '';
$room = preg_replace('/[^A-Za-z0-9\-]/', '', (string)($_GET['room'] ?? $_POST['room'] ?? ''));

if (($_SERVER['REQUEST_METHOD'] ?? '') === 'POST' && isset($_POST['username'])) {
    $loginUser = mb_substr(trim((string)$_POST['username']), 0, 50);
    if (!hash_equals(csrf_token(), (string)($_POST['csrf'] ?? ''))) {
        $loginError = 'A página expirou. Tente entrar novamente.';
    } else {
        try {
            $user = attempt_login($loginUser, (string)($_POST['password'] ?? ''));
            session_login($user);
            header('Location: ./' . ($room !== '' ? '?room=' . rawurlencode($room) : ''), true, 303);
            exit;
        } catch (ApiError $e) {
            $loginError = $e->getMessage();
        } catch (Throwable $e) {
            app_log('Falha no login: ' . $e->getMessage());
            $loginError = 'Não foi possível entrar agora. Tente novamente em instantes.';
        }
    }
}

$authenticated = false;
try {
    $authenticated = authenticate(false) && Ctx::$mode === 'session';
} catch (Throwable $e) {
    app_log('Falha ao validar sessão: ' . $e->getMessage());
}

if ($authenticated) {
    header('X-App-Shell: 1');
    require APP_ROOT . '/app/views/app.php';
} else {
    require APP_ROOT . '/app/views/login.php';
}
