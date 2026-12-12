<?php
/**
 * Ajustes do sistema (Administração → Ajustes): restrições e funcionalidades ligadas/desligadas.
 *
 * Para criar um ajuste novo basta acrescentar um item em app_settings_defs():
 *   'chave' => ['group' => 'Grupo', 'label' => 'Título', 'help' => 'Explicação', 'type' => 'bool', 'default' => false]
 * Tipos aceitos: bool, int (com min/max), text (com max), select (com options [valor => rótulo]).
 * Os valores ficam na tabela app_settings (criada sozinha se ainda não existir).
 */
declare(strict_types=1);

/** Definição de todos os ajustes, na ordem em que aparecem na tela. */
function app_settings_defs(): array
{
    return [
        'public_signup' => [
            'group'   => 'Cadastro e acesso',
            'label'   => 'Abrir cadastro público',
            'help'    => 'Mostra a opção "Novo usuário" na tela de login: qualquer pessoa poderá criar a própria conta. '
                       . 'As contas novas são de usuário comum, e as músicas que elas enviarem continuam aguardando aprovação.',
            'type'    => 'bool',
            'default' => false,
        ],
    ];
}

/** Cria a tabela na primeira gravação (sites atualizados sem rodar as migrações). */
function app_settings_ensure_table(): void
{
    static $done = false;
    if ($done) {
        return;
    }
    db()->query('CREATE TABLE IF NOT EXISTS app_settings (
        name VARCHAR(64) NOT NULL PRIMARY KEY,
        value TEXT NULL,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        updated_by INT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
    $done = true;
}

/** Valores gravados (JSON) — vazio se a tabela ainda não existe. */
function app_settings_stored(bool $fresh = false): array
{
    static $cache = null;
    if ($cache !== null && !$fresh) {
        return $cache;
    }
    $cache = [];
    try {
        foreach (q_all('SELECT name, value FROM app_settings') as $r) {
            $cache[$r['name']] = json_decode((string)$r['value'], true);
        }
    } catch (Throwable $e) {
        // Tabela ainda não criada: valem os padrões.
    }
    return $cache;
}

/** Converte/valida um valor para o tipo do ajuste. */
function app_setting_normalize(array $def, mixed $value): mixed
{
    switch ($def['type']) {
        case 'bool':
            return filter_var($value, FILTER_VALIDATE_BOOLEAN);
        case 'int':
            $v = (int)$value;
            return max($def['min'] ?? PHP_INT_MIN, min($def['max'] ?? PHP_INT_MAX, $v));
        case 'select':
            $v = (string)$value;
            return array_key_exists($v, $def['options'] ?? []) ? $v : $def['default'];
        default:
            return mb_substr(trim((string)$value), 0, (int)($def['max'] ?? 500));
    }
}

/** Valor atual de um ajuste (ou o padrão). */
function app_setting(string $key): mixed
{
    $defs = app_settings_defs();
    if (!isset($defs[$key])) {
        throw new InvalidArgumentException("Ajuste desconhecido: $key");
    }
    $stored = app_settings_stored();
    return array_key_exists($key, $stored) ? app_setting_normalize($defs[$key], $stored[$key]) : $defs[$key]['default'];
}

function app_setting_set(string $key, mixed $value, ?int $by = null): mixed
{
    $defs = app_settings_defs();
    if (!isset($defs[$key])) {
        fail('Ajuste desconhecido.', 422);
    }
    $value = app_setting_normalize($defs[$key], $value);
    app_settings_ensure_table();
    q_exec('INSERT INTO app_settings (name, value, updated_by) VALUES (?, ?, ?)
            ON DUPLICATE KEY UPDATE value = VALUES(value), updated_by = VALUES(updated_by)',
        [$key, json_encode($value, JSON_UNESCAPED_UNICODE), $by]);
    app_settings_stored(true);
    return $value;
}

/** Definições + valores atuais, para a tela de Ajustes. */
function app_settings_public(): array
{
    $out = [];
    foreach (app_settings_defs() as $key => $def) {
        $out[] = ['key' => $key, 'value' => app_setting($key)] + $def;
    }
    return $out;
}

/* ------------------------------------------------------------------------ */
/* Cadastro público                                                          */
/* ------------------------------------------------------------------------ */

/**
 * Cria uma conta de usuário comum pelo cadastro público.
 * Limite: 5 cadastros por IP a cada hora (registrados em auth_attempts com o marcador "#cadastro").
 */
function public_register(string $username, string $fullName, string $email, string $password, string $confirm): array
{
    if (!app_setting('public_signup')) {
        fail('O cadastro de novos usuários não está aberto. Fale com o administrador.', 403);
    }
    $ip = client_ip();
    $recent = (int)q_val("SELECT COUNT(*) FROM auth_attempts WHERE ip = ? AND username = '#cadastro' AND created_at > NOW() - INTERVAL 1 HOUR", [$ip]);
    if ($recent >= 5) {
        fail('Muitos cadastros feitos a partir desta conexão. Tente novamente mais tarde.', 429);
    }
    $username = trim($username);
    $fullName = mb_substr(trim($fullName), 0, 255);
    $email = mb_substr(trim($email), 0, 255);
    if ($fullName === '') {
        fail('Informe seu nome.', 422);
    }
    if (!preg_match('/^[A-Za-z0-9_.\-]{3,50}$/', $username)) {
        fail('O usuário deve ter de 3 a 50 caracteres, sem espaços (letras, números, ponto, hífen ou sublinhado).', 422);
    }
    if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) {
        fail('E-mail inválido.', 422);
    }
    if (mb_strlen($password) < 6) {
        fail('A senha deve ter pelo menos 6 caracteres.', 422);
    }
    validate_new_password($password);
    if ($password !== $confirm) {
        fail('As senhas não conferem.', 422);
    }
    if (q_val('SELECT 1 FROM users WHERE username = ?', [$username])) {
        fail('Este nome de usuário já está em uso. Escolha outro.', 409);
    }
    $id = q_insert('INSERT INTO users (username, full_name, email, password_hash, is_admin) VALUES (?, ?, ?, ?, 0)',
        [$username, $fullName, $email !== '' ? $email : null, password_hash($password, PASSWORD_DEFAULT)]);
    q_exec("INSERT INTO auth_attempts (ip, username, success) VALUES (?, '#cadastro', 1)", [$ip]);
    app_log('Novo usuário pelo cadastro público.', ['id' => $id, 'username' => $username, 'ip' => $ip]);
    return user_row($id);
}
