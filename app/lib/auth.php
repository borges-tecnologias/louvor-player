<?php
/**
 * Autenticação híbrida:
 *  - Bearer token (app Android / clientes externos), guardado como SHA-256 em api_tokens;
 *  - Sessão PHP (app web), com token CSRF obrigatório em requisições que alteram dados.
 * Também inclui limitação de tentativas de login (anti força-bruta).
 */
declare(strict_types=1);
defined('APP_ROOT') || exit;

/** Contexto do usuário autenticado na requisição atual. */
final class Ctx
{
    public static string $mode = 'guest';      // guest | session | bearer
    public static int $userId = 0;
    public static string $username = '';
    public static bool $isAdmin = false;       // usuário efetivo (o personificado, se houver)
    public static bool $isRealAdmin = false;   // administrador real por trás da sessão
    public static ?int $impersonatedBy = null; // id do admin que está "vendo como"
    public static ?int $tokenId = null;

    public static function realUserId(): int
    {
        return self::$impersonatedBy ?: self::$userId;
    }
}

function bearer_token(bool $allowQuery = false): ?string
{
    $header = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
    if ($header === '' && function_exists('getallheaders')) {
        foreach (getallheaders() as $k => $v) {
            if (strtolower($k) === 'authorization') {
                $header = $v;
                break;
            }
        }
    }
    if (preg_match('/^\s*Bearer\s+([A-Za-z0-9._~+\/-]{20,200})\s*$/i', $header, $m)) {
        return $m[1];
    }
    if ($allowQuery && isset($_GET['token']) && is_string($_GET['token']) && preg_match('/^[A-Fa-f0-9]{64}$/', $_GET['token'])) {
        return $_GET['token'];
    }
    return null;
}

function user_row(int $id): ?array
{
    return q_one('SELECT id, username, email, full_name, avatar_path, is_admin, theme FROM users WHERE id = ? LIMIT 1', [$id]);
}

/**
 * Resolve o usuário da requisição. Retorna true se autenticado.
 * Lança ApiError(401) se um Bearer inválido for enviado.
 */
function authenticate(bool $binary = false): bool
{
    $token = bearer_token($binary);
    if ($token !== null) {
        $row = q_one(
            'SELECT t.id AS token_id, t.user_id, t.impersonated_by, t.last_used_at, u.username, u.is_admin,
                    a.is_admin AS real_admin
             FROM api_tokens t
             INNER JOIN users u ON u.id = t.user_id
             LEFT JOIN users a ON a.id = t.impersonated_by
             WHERE t.token_hash = ? AND t.expires_at > NOW() LIMIT 1',
            [hash('sha256', $token)]
        );
        if (!$row) {
            throw new ApiError('Token inválido ou expirado.', 401);
        }
        Ctx::$mode = 'bearer';
        Ctx::$tokenId = (int)$row['token_id'];
        Ctx::$userId = (int)$row['user_id'];
        Ctx::$username = (string)$row['username'];
        Ctx::$isAdmin = (bool)$row['is_admin'];
        Ctx::$impersonatedBy = $row['impersonated_by'] ? (int)$row['impersonated_by'] : null;
        Ctx::$isRealAdmin = Ctx::$impersonatedBy ? (bool)$row['real_admin'] : Ctx::$isAdmin;
        // Atualiza "último uso" no máximo a cada 10 minutos (evita escrita a cada requisição).
        if (!$binary && (empty($row['last_used_at']) || strtotime((string)$row['last_used_at']) < time() - 600)) {
            q_exec('UPDATE api_tokens SET last_used_at = NOW() WHERE id = ?', [Ctx::$tokenId]);
        }
        return true;
    }

    app_session_start();
    $sid = (int)($_SESSION['user_id'] ?? 0);
    if ($sid <= 0) {
        return false;
    }
    $user = q_one('SELECT id, username, is_admin FROM users WHERE id = ? LIMIT 1', [$sid]);
    if (!$user) {
        // Usuário removido: encerra a sessão órfã.
        $_SESSION = [];
        return false;
    }
    Ctx::$mode = 'session';
    Ctx::$userId = (int)$user['id'];
    Ctx::$username = (string)$user['username'];
    Ctx::$isAdmin = (bool)$user['is_admin'];
    $orig = !empty($_SESSION['masquerade_active']) ? (int)($_SESSION['original_admin_id'] ?? 0) : 0;
    if ($orig > 0) {
        Ctx::$impersonatedBy = $orig;
        Ctx::$isRealAdmin = (bool)q_val('SELECT is_admin FROM users WHERE id = ?', [$orig]);
    } else {
        Ctx::$isRealAdmin = Ctx::$isAdmin;
    }
    return true;
}

function require_real_admin(): void
{
    if (!Ctx::$isRealAdmin) {
        fail('Acesso negado. Apenas administradores.', 403);
    }
}

/** Dono do recurso ou administrador podem editar. */
function can_manage_song(?int $ownerId): bool
{
    return Ctx::$isAdmin || Ctx::$isRealAdmin || ($ownerId !== null && $ownerId === Ctx::$userId);
}

/* ------------------------------------------------------------------------- */
/* Tokens de API                                                             */
/* ------------------------------------------------------------------------- */

function create_api_token(int $userId, ?int $impersonatedBy = null, ?string $device = null, int $days = 90): array
{
    $plain = bin2hex(random_bytes(32));
    $expires = date('Y-m-d H:i:s', time() + $days * 86400);
    q_insert(
        'INSERT INTO api_tokens (user_id, impersonated_by, token_hash, device_name, expires_at, last_used_at) VALUES (?, ?, ?, ?, ?, NOW())',
        [$userId, $impersonatedBy, hash('sha256', $plain), $device ? mb_substr($device, 0, 120) : null, $expires]
    );
    return ['token' => $plain, 'token_type' => 'Bearer', 'expires_at' => $expires];
}

/* ------------------------------------------------------------------------- */
/* Sessão web                                                                */
/* ------------------------------------------------------------------------- */

function session_login(array $user): void
{
    app_session_start();
    session_regenerate_id(true);
    $_SESSION = [
        'user_id'  => (int)$user['id'],
        'username' => (string)$user['username'],
        'is_admin' => (int)$user['is_admin'],
        'csrf'     => bin2hex(random_bytes(32)),
        'login_at' => time(),
    ];
}

function session_logout(): void
{
    app_session_start();
    $_SESSION = [];
    if (ini_get('session.use_cookies')) {
        $p = session_get_cookie_params();
        setcookie(session_name(), '', ['expires' => time() - 42000, 'path' => $p['path'], 'secure' => $p['secure'], 'httponly' => true, 'samesite' => 'Lax']);
    }
    session_destroy();
}

function csrf_token(): string
{
    app_session_start();
    if (empty($_SESSION['csrf']) || !is_string($_SESSION['csrf'])) {
        $_SESSION['csrf'] = bin2hex(random_bytes(32));
    }
    return $_SESSION['csrf'];
}

/** Valida o cabeçalho X-CSRF-Token em requisições de sessão que alteram estado. */
function verify_csrf(): void
{
    $sent = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? ($_POST['_csrf'] ?? '');
    $expected = $_SESSION['csrf'] ?? '';
    if (!is_string($sent) || $expected === '' || !hash_equals($expected, $sent)) {
        throw new ApiError('Sessão expirada. Recarregue a página e tente novamente.', 419);
    }
}

/* ------------------------------------------------------------------------- */
/* Login com limitação de tentativas                                         */
/* ------------------------------------------------------------------------- */

/**
 * Verifica usuário/senha. Bloqueia após muitas falhas recentes (por IP e por usuário).
 * Retorna a linha do usuário ou lança ApiError.
 */
function attempt_login(string $username, string $password): array
{
    $ip = client_ip();
    $username = mb_substr(trim($username), 0, 50);
    if ($username === '' || $password === '') {
        fail('Usuário e senha são obrigatórios.', 400);
    }

    $byIp = (int)q_val("SELECT COUNT(*) FROM auth_attempts WHERE ip = ? AND success = 0 AND created_at > NOW() - INTERVAL 15 MINUTE", [$ip]);
    $byUser = (int)q_val("SELECT COUNT(*) FROM auth_attempts WHERE username = ? AND success = 0 AND created_at > NOW() - INTERVAL 15 MINUTE", [$username]);
    if ($byIp >= 20 || $byUser >= 8) {
        fail('Muitas tentativas. Aguarde alguns minutos e tente novamente.', 429);
    }

    $user = q_one('SELECT id, username, email, full_name, avatar_path, password_hash, is_admin, theme FROM users WHERE username = ? LIMIT 1', [$username]);
    $valid = $user && password_verify($password, (string)$user['password_hash']);
    q_exec('INSERT INTO auth_attempts (ip, username, success) VALUES (?, ?, ?)', [$ip, $username, $valid ? 1 : 0]);

    if (!$valid) {
        // Pequeno atraso constante dificulta ataques de temporização e força-bruta.
        usleep(350000);
        fail('Usuário ou senha inválidos.', 401);
    }
    if (password_needs_rehash((string)$user['password_hash'], PASSWORD_DEFAULT)) {
        q_exec('UPDATE users SET password_hash = ? WHERE id = ?', [password_hash($password, PASSWORD_DEFAULT), (int)$user['id']]);
    }
    unset($user['password_hash']);
    return $user;
}

function validate_new_password(string $password): void
{
    if (mb_strlen($password) < 6) {
        fail('A nova senha deve ter pelo menos 6 caracteres.', 422);
    }
    if (mb_strlen($password) > 200) {
        fail('Senha muito longa.', 422);
    }
}

function format_user(array $row, ?int $impersonatedBy = null): array
{
    return [
        'id'               => (int)$row['id'],
        'username'         => $row['username'],
        'nome'             => ($row['full_name'] ?? '') !== '' ? $row['full_name'] : $row['username'],
        'full_name'        => $row['full_name'] ?? '',
        'email'            => $row['email'] ?? null,
        'avatar'           => absolute_url($row['avatar_path'] ?? null),
        'avatar_path'      => $row['avatar_path'] ?? null,
        'is_admin'         => (bool)($row['is_admin'] ?? false),
        'theme'            => $row['theme'] ?? 'default',
        'impersonated_by'  => $impersonatedBy,
        'is_impersonating' => $impersonatedBy !== null,
    ];
}
