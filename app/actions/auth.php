<?php
/** Autenticação, perfil, preferências e personificação ("ver como"). */
declare(strict_types=1);
defined('APP_ROOT') || exit;

/* --- Login por token (app Android / clientes externos) ------------------ */
route('login', function (): void {
    $user = attempt_login(input_str(['username', 'usuario'], '', null, 50), (string)input(['password', 'senha'], ''));
    $device = input_str('device_name', $_SERVER['HTTP_USER_AGENT'] ?? 'App', null, 120);
    $token = create_api_token((int)$user['id'], null, $device, 90);
    ok($token + ['user' => format_user($user)], 'Login realizado com sucesso.');
}, ['auth' => false, 'methods' => ['POST']]);

/**
 * Cadastro público (só quando Administração → Ajustes → "Abrir cadastro público" está ativado).
 * Navegador: entra na conta já criada (sessão). App nativo: devolve um token Bearer, como o login.
 */
route('register_status', fn() => ok(['public_signup' => (bool)app_setting('public_signup')]), ['auth' => false, 'methods' => ['GET']]);

route('register', function (): void {
    $native = Ctx::$mode === 'bearer' || isset($_SERVER['HTTP_AUTHORIZATION']) || input('device_name') !== null;
    if (!$native) {
        app_session_start();
        verify_csrf();
    }
    if (trim((string)input('website', '')) !== '') {
        fail('Cadastro recusado.', 422); // campo invisível preenchido: robô
    }
    $user = public_register(
        input_str('username', '', null, 50), input_str('full_name', '', null, 255), input_str('email', '', null, 255),
        (string)input('password', ''), (string)input(['password_confirm', 'confirm'], '')
    );
    if ($native) {
        $token = create_api_token((int)$user['id'], null, input_str('device_name', 'App', null, 120), 90);
        ok($token + ['user' => format_user($user)], 'Conta criada com sucesso.');
    }
    session_login($user);
    ok(['user' => format_user($user)], 'Conta criada com sucesso. Bem-vindo!');
}, ['auth' => false, 'methods' => ['POST'], 'session_write' => true]);

route('logout', function (): void {
    if (Ctx::$mode === 'bearer' && Ctx::$tokenId) {
        q_exec('DELETE FROM api_tokens WHERE id = ?', [Ctx::$tokenId]);
    } else {
        session_logout();
    }
    ok(null, 'Sessão encerrada.');
}, ['methods' => ['POST'], 'session_write' => true]);

route('me', function (): void {
    $row = user_row(Ctx::$userId) ?? fail('Usuário não encontrado.', 404);
    ok(format_user($row, Ctx::$impersonatedBy));
});

/** Carga inicial do app em uma única requisição (perfil, playlists, categorias, faixas, temporizador). */
route('bootstrap', function (): void {
    $user = user_row(Ctx::$userId) ?? fail('Usuário não encontrado.', 404);
    $timer = q_one('SELECT prayer_timer_setting_hours, prayer_timer_remaining_seconds FROM users WHERE id = ?', [Ctx::$userId]);
    ok([
        'user'       => format_user($user, Ctx::$impersonatedBy),
        'is_real_admin' => Ctx::$isRealAdmin,
        'tracks'     => array_map('format_track', find_tracks()),
        'playlists'  => list_playlists(),
        'categories' => list_categories(),
        'prayer_timer' => [
            'hours'             => (int)($timer['prayer_timer_setting_hours'] ?? 0),
            'remaining_seconds' => $timer['prayer_timer_remaining_seconds'] !== null ? (int)$timer['prayer_timer_remaining_seconds'] : null,
        ],
        'server_time' => date('c'),
        'version'     => APP_VERSION,
    ]);
});

/* --- Perfil ------------------------------------------------------------- */
$updateProfile = function (): void {
    $data = body();
    $fullName = input_str(['nome_completo', 'full_name', 'fullName'], '', $data, 120);
    $avatarPath = null;

    $key = isset($_FILES['avatar']) ? 'avatar' : (isset($_FILES['avatarFile']) ? 'avatarFile' : null);
    if ($key && ($_FILES[$key]['error'] ?? UPLOAD_ERR_NO_FILE) === UPLOAD_ERR_OK) {
        if ($_FILES[$key]['size'] > 25 * 1048576) {
            fail('Imagem muito grande (máximo 25 MB).', 413);
        }
        $avatarPath = store_square_image($_FILES[$key]['tmp_name'], AVATAR_DIR, 'av_', 512) ?? fail('Envie uma imagem JPG, PNG, WEBP ou GIF válida.', 415);
    } elseif (!empty($data['avatar_base64']) && is_string($data['avatar_base64'])) {
        $b64 = preg_replace('#^data:image/\w+;base64,#', '', $data['avatar_base64']) ?? '';
        $bin = base64_decode($b64, true);
        if ($bin === false || strlen($bin) > 15 * 1048576) {
            fail('Imagem inválida.', 415);
        }
        $tmp = tempnam(sys_get_temp_dir(), 'av');
        file_put_contents($tmp, $bin);
        $avatarPath = store_square_image($tmp, AVATAR_DIR, 'av_', 512);
        @unlink($tmp);
        $avatarPath ?? fail('Envie uma imagem JPG, PNG, WEBP ou GIF válida.', 415);
    }

    if ($avatarPath === null && $fullName === '') {
        fail('Nenhum campo para atualizar.', 400);
    }
    $old = q_val('SELECT avatar_path FROM users WHERE id = ?', [Ctx::$userId]);
    if ($avatarPath !== null) {
        q_exec('UPDATE users SET avatar_path = ? WHERE id = ?', [$avatarPath, Ctx::$userId]);
        if ($old && ($oldFile = resolve_media_path((string)$old, AVATAR_DIR))) {
            @unlink($oldFile);
        }
    }
    if ($fullName !== '') {
        q_exec('UPDATE users SET full_name = ? WHERE id = ?', [$fullName, Ctx::$userId]);
    }
    ok(format_user(user_row(Ctx::$userId), Ctx::$impersonatedBy), 'Perfil atualizado com sucesso.');
};
route('update_profile', $updateProfile, ['methods' => ['POST', 'PUT']]);
route('update_user_profile', $updateProfile, ['methods' => ['POST']]);

route('get_user_profile', function (): void {
    ok(q_one('SELECT username, full_name, avatar_path, theme, prayer_timer_setting_hours, prayer_timer_remaining_seconds,
                     prayer_timer_start_time, prayer_timer_end_time FROM users WHERE id = ?', [Ctx::$userId]));
});

/**
 * Troca de senha:
 *  - logado: senha atual + nova;
 *  - na tela de login: usuário + senha atual + nova (com limite de tentativas).
 * Administradores redefinem senhas de terceiros pelo painel (update_user).
 */
route('change_password', function (): void {
    $current = (string)input(['current_password', 'senha_atual'], '');
    $new = (string)input(['new_password', 'nova_senha'], '');
    validate_new_password($new);
    if (Ctx::$userId > 0 && Ctx::$impersonatedBy === null) {
        $hash = (string)q_val('SELECT password_hash FROM users WHERE id = ?', [Ctx::$userId]);
        if (!password_verify($current, $hash)) {
            fail('A senha atual está incorreta.', 403);
        }
        $uid = Ctx::$userId;
    } else {
        $user = attempt_login(input_str('username', '', null, 50), $current);
        $uid = (int)$user['id'];
    }
    q_exec('UPDATE users SET password_hash = ? WHERE id = ?', [password_hash($new, PASSWORD_DEFAULT), $uid]);
    // Revoga tokens de outros dispositivos por segurança.
    q_exec('DELETE FROM api_tokens WHERE user_id = ?' . (Ctx::$tokenId ? ' AND id <> ' . (int)Ctx::$tokenId : ''), [$uid]);
    ok(null, 'Senha alterada com sucesso!');
}, ['auth' => false, 'methods' => ['POST']]);

route('save_user_theme', function (): void {
    $theme = input_str('theme', 'default', null, 20);
    $allowed = ['default', 'purple', 'blue', 'green', 'red', 'gold', 'rose', 'auto'];
    if (!in_array($theme, $allowed, true)) {
        fail('Tema inválido.', 422); // mantém o tema atual do usuário
    }
    q_exec('UPDATE users SET theme = ? WHERE id = ?', [$theme, Ctx::$userId]);
    ok(['theme' => $theme], 'Tema salvo com sucesso.');
}, ['methods' => ['POST']]);

route('save_prayer_timer', function (): void {
    $hours = input_int('hours', 0);
    $remaining = input('remaining_seconds');
    if ($hours <= 0 || $remaining === null || (int)$remaining <= 0) {
        q_exec('UPDATE users SET prayer_timer_setting_hours = NULL, prayer_timer_remaining_seconds = NULL, prayer_timer_start_time = NULL, prayer_timer_end_time = NULL WHERE id = ?', [Ctx::$userId]);
        ok(null, 'Temporizador desativado.');
    }
    $date = static fn($v) => is_string($v) && preg_match('/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/', $v) ? $v : null;
    q_exec(
        'UPDATE users SET prayer_timer_setting_hours = ?, prayer_timer_remaining_seconds = ?, prayer_timer_start_time = ?, prayer_timer_end_time = ? WHERE id = ?',
        [min($hours, 24), min((int)$remaining, 86400), $date(input('start_time')), $date(input('end_time')), Ctx::$userId]
    );
    ok(null, 'Estado do temporizador salvo com sucesso.');
}, ['methods' => ['POST']]);

/* --- Personificação ("ver como") — somente administradores --------------- */
route('users_list', function (): void {
    $rows = q_all('SELECT id, username, email, full_name, avatar_path, is_admin, theme FROM users ORDER BY COALESCE(NULLIF(full_name, ""), username)');
    ok(array_map('format_user', $rows));
}, ['admin' => true]);

$impersonate = function (): void {
    $target = input_int(['target_user_id', 'user_id'], 0);
    $realId = Ctx::realUserId();

    if ($target <= 0 || $target === $realId) {
        $admin = user_row($realId) ?? fail('Administrador não encontrado.', 404);
        if (Ctx::$mode === 'session') {
            $_SESSION['user_id'] = (int)$admin['id'];
            $_SESSION['username'] = $admin['username'];
            $_SESSION['is_admin'] = 1;
            unset($_SESSION['original_admin_id'], $_SESSION['original_admin_username'], $_SESSION['masquerade_active']);
            ok(['user' => format_user($admin)], 'Você voltou para o seu usuário.');
        }
        ok(create_api_token($realId, null, 'Admin Restored', 90) + ['user' => format_user($admin)], 'Você voltou para o seu usuário.');
    }

    $row = user_row($target) ?? fail('Usuário alvo não encontrado.', 404);
    if (Ctx::$mode === 'session') {
        if (empty($_SESSION['masquerade_active'])) {
            $_SESSION['original_admin_id'] = $realId;
            $_SESSION['original_admin_username'] = (string)q_val('SELECT username FROM users WHERE id = ?', [$realId]);
            $_SESSION['masquerade_active'] = true;
        }
        $_SESSION['user_id'] = (int)$row['id'];
        $_SESSION['username'] = $row['username'];
        $_SESSION['is_admin'] = (int)$row['is_admin'];
        ok(['user' => format_user($row, $realId)], 'Agora você está vendo como ' . ($row['full_name'] ?: $row['username']) . '.');
    }
    ok(create_api_token((int)$row['id'], $realId, 'Impersonate Session', 1) + ['user' => format_user($row, $realId)], 'Personificação iniciada.');
};
route('impersonate', $impersonate, ['admin' => true, 'methods' => ['POST'], 'session_write' => true]);
route('start_masquerade', $impersonate, ['admin' => true, 'methods' => ['POST'], 'session_write' => true]);

route('stop_masquerade', function (): void {
    if (Ctx::$mode !== 'session' || empty($_SESSION['masquerade_active'])) {
        fail('Nenhuma sessão de personificação ativa.', 400);
    }
    $admin = user_row((int)$_SESSION['original_admin_id']) ?? fail('Administrador não encontrado.', 404);
    $_SESSION['user_id'] = (int)$admin['id'];
    $_SESSION['username'] = $admin['username'];
    $_SESSION['is_admin'] = (int)$admin['is_admin'];
    unset($_SESSION['original_admin_id'], $_SESSION['original_admin_username'], $_SESSION['masquerade_active']);
    ok(null, 'Personificação finalizada.');
}, ['methods' => ['POST'], 'session_write' => true]);
