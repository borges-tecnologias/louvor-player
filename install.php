<?php
/**
 * Instalador / atualizador do Louvor Player.
 *
 *  • Instalação nova (não existe config/bd.php na pasta de destino):
 *      cria as tabelas (database/schema.sql), grava config/bd.php e, se desejado, o administrador.
 *  • Atualização (config/bd.php já existe):
 *      NÃO altera config/bd.php — só copia os arquivos novos e aplica as migrações pendentes.
 *      Exige login de um administrador do sistema.
 *
 * Funciona sozinho (não depende da configuração do app). Depois de instalar, apague este arquivo.
 */
declare(strict_types=1);
const INST_VERSION = '1.0.4';
const INST_MIN_PHP = '8.1.0';
const INST_SRC = __DIR__;
// Nunca copiados nem substituídos (dados e configuração de cada instalação).
const INST_KEEP = ['config/bd.php', 'config/backup.php', 'config/youtube-cookies.php', '.user.ini', 'install.lock'];
const INST_SKIP_DIRS = ['storage', 'temp', 'uploads', '.git', 'node_modules'];
const INST_DIRS = ['uploads', 'uploads/musicas', 'uploads/covers', 'uploads/avatars', 'uploads/artwork', 'uploads/logs', 'temp', 'storage'];

ini_set('display_errors', '0');
error_reporting(E_ALL);
mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
session_name('ibmp3_install');
session_start(['cookie_httponly' => true, 'cookie_samesite' => 'Strict']);
$_SESSION['csrf'] ??= bin2hex(random_bytes(16));

/* ======================================================================= */
/* Utilitários                                                             */
/* ======================================================================= */
function e(?string $s): string { return htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8'); }

function json_reply(array $data, int $code = 200): never
{
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

function post(string $k, string $default = ''): string
{
    $v = $_POST[$k] ?? $default;
    return is_string($v) ? trim($v) : $default;
}

/** Normaliza a pasta de destino (absoluta). Vazia = a pasta deste instalador. */
function target_dir(string $path): string
{
    $path = trim($path);
    if ($path === '') {
        return INST_SRC;
    }
    if (!str_starts_with($path, '/') && !preg_match('#^[A-Za-z]:[\\\\/]#', $path)) {
        throw new RuntimeException('Informe o caminho completo da pasta (ex.: /www/wwwroot/meusite.com.br ou /www/wwwroot/meusite.com.br/louvor).');
    }
    if (str_contains($path, '..')) {
        throw new RuntimeException('O caminho não pode conter "..".');
    }
    $path = rtrim(str_replace('\\', '/', $path), '/');
    $real = realpath($path);
    return $real !== false ? str_replace('\\', '/', $real) : $path;
}

function same_dir(string $a, string $b): bool
{
    return rtrim(str_replace('\\', '/', (string)(realpath($a) ?: $a)), '/') === rtrim(str_replace('\\', '/', (string)(realpath($b) ?: $b)), '/');
}

/** Lê config/bd.php de uma pasta sem executar o app. */
function read_config(string $dir): ?array
{
    $file = "$dir/config/bd.php";
    if (!is_file($file)) {
        return null;
    }
    $load = static function (string $__f): array {
        $db_host = $db_user = $db_pass = $db_name = '';
        $db_port = 0;
        include $__f;
        return ['host' => $db_host, 'user' => $db_user, 'pass' => $db_pass, 'name' => $db_name, 'port' => (int)$db_port];
    };
    return $load($file);
}

function connect(array $c, bool $withDb = true): mysqli
{
    $conn = new mysqli($c['host'] ?: 'localhost', $c['user'], $c['pass'], $withDb ? $c['name'] : null, $c['port'] ?: null);
    $conn->set_charset('utf8mb4');
    return $conn;
}

function server_label(mysqli $conn): string
{
    $v = (string)$conn->server_info;
    return (stripos($v, 'mariadb') !== false ? 'MariaDB ' : 'MySQL ') . preg_replace('/-.*$/', '', preg_replace('/^5\.5\.5-/', '', $v));
}

/** Troca collations que o servidor de destino pode não conhecer pela universal utf8mb4_unicode_ci. */
function portable_sql(string $sql): string
{
    $sql = preg_replace('/\b(?:utf8mb4_)?uca1400_[a-z0-9_]+\b/i', 'utf8mb4_unicode_ci', $sql) ?? $sql;
    return preg_replace('/\butf8mb4_0900_[a-z0-9_]+\b/i', 'utf8mb4_unicode_ci', $sql) ?? $sql;
}

/** Executa um arquivo .sql instrução por instrução. */
function import_sql(mysqli $conn, string $file): int
{
    $fh = fopen($file, 'rb') ?: throw new RuntimeException("Não foi possível ler $file.");
    $stmt = '';
    $n = 0;
    while (($line = fgets($fh)) !== false) {
        $t = ltrim($line);
        if ($stmt === '' && ($t === '' || str_starts_with($t, '--') || str_starts_with($t, '#') || str_starts_with($t, '/*M!'))) {
            continue;
        }
        $stmt .= $line;
        if (str_ends_with(rtrim($line), ';')) {
            $conn->query(portable_sql(trim($stmt)));
            $stmt = '';
            $n++;
        }
    }
    fclose($fh);
    if (trim($stmt) !== '') {
        $conn->query(portable_sql(trim($stmt)));
        $n++;
    }
    return $n;
}

/** Aplica as migrações pendentes de database/migrations (mesma regra do bin/migrate.php). */
function migrate(mysqli $conn, string $dir): array
{
    $conn->query('CREATE TABLE IF NOT EXISTS schema_migrations (version VARCHAR(120) NOT NULL PRIMARY KEY, applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
    $applied = [];
    foreach ($conn->query('SELECT version FROM schema_migrations')->fetch_all(MYSQLI_ASSOC) as $r) {
        $applied[$r['version']] = true;
    }
    $files = glob("$dir/database/migrations/*.sql") ?: [];
    sort($files);
    $done = [];
    foreach ($files as $f) {
        $v = basename($f, '.sql');
        if (isset($applied[$v])) {
            continue;
        }
        $conn->multi_query(portable_sql((string)file_get_contents($f)));
        do {
            if ($res = $conn->store_result()) { $res->free(); }
        } while ($conn->more_results() && $conn->next_result());
        $st = $conn->prepare('INSERT INTO schema_migrations (version) VALUES (?)');
        $st->bind_param('s', $v);
        $st->execute();
        $done[] = $v;
    }
    return $done;
}

/** Copia os arquivos do pacote para a pasta de destino, preservando dados e configuração. */
function copy_files(string $src, string $dst): array
{
    $copied = 0;
    $failed = [];
    if (!is_dir($dst) && !@mkdir($dst, 0755, true)) {
        throw new RuntimeException("Não foi possível criar a pasta $dst.");
    }
    // Destino dentro do próprio pacote (ex.: /site/louvor com o pacote em /site): não copiar a pasta para dentro dela mesma.
    $srcN = rtrim(str_replace('\\', '/', (string)(realpath($src) ?: $src)), '/');
    $dstN = rtrim(str_replace('\\', '/', (string)(realpath($dst) ?: $dst)), '/');
    $inside = str_starts_with($dstN . '/', $srcN . '/') ? substr($dstN, strlen($srcN) + 1) : null;
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($src, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::SELF_FIRST);
    foreach ($it as $f) {
        $rel = str_replace('\\', '/', substr($f->getPathname(), strlen($src) + 1));
        $top = explode('/', $rel)[0];
        if (in_array($top, INST_SKIP_DIRS, true) || in_array($rel, INST_KEEP, true)) {
            continue;
        }
        if ($inside !== null && ($rel === $inside || str_starts_with($rel, $inside . '/'))) {
            continue;
        }
        $to = "$dst/$rel";
        if (same_dir($f->getPathname(), $dst)) {
            continue; // destino dentro do pacote
        }
        if ($f->isDir()) {
            if (!is_dir($to)) { @mkdir($to, 0755, true); }
            continue;
        }
        if (@copy($f->getPathname(), $to)) { $copied++; } else { $failed[] = $rel; }
    }
    return [$copied, $failed];
}

/** Pastas de dados (com index.html para não listar o conteúdo) e modelo de cookies do YouTube. */
function prepare_dirs(string $dir): array
{
    $problems = [];
    foreach (INST_DIRS as $d) {
        $p = "$dir/$d";
        if (!is_dir($p) && !@mkdir($p, 0775, true)) {
            $problems[] = $d;
            continue;
        }
        if (!is_file("$p/index.html")) { @file_put_contents("$p/index.html", ''); }
        if (!is_writable($p)) { $problems[] = $d; }
    }
    $cookies = "$dir/config/youtube-cookies.php";
    if (!is_file($cookies)) {
        @file_put_contents($cookies, "<?php\n// Cookies do YouTube (formato Netscape) usados pelo yt-dlp. Opcional.\n// Cole o conteúdo entre os marcadores. Protegido: se acessado pela web, o PHP apenas encerra.\ndefined(\"APP_ROOT\") || exit;\nreturn <<<'__YT_COOKIES__'\n__YT_COOKIES__;\n");
    }
    return $problems;
}

/** Usuário do sistema que executa o PHP (no aaPanel normalmente "www"). */
function php_user(): string
{
    if (function_exists('posix_geteuid') && function_exists('posix_getpwuid')) {
        $u = @posix_getpwuid(posix_geteuid());
        if (!empty($u['name'])) {
            return $u['name'];
        }
    }
    return 'www';
}

/** Comando para o Terminal (aaPanel → Terminal) que libera a gravação nas pastas de dados. */
function perm_command(string $dir, array $dirs): string
{
    $u = php_user();
    // "-R" já inclui as subpastas: basta liberar as pastas principais (uploads, temp, storage...).
    $tops = array_values(array_unique(array_map(static fn($d) => explode('/', $d)[0], $dirs)));
    $list = implode(' ', array_map('escapeshellarg', $tops));
    return 'cd ' . escapeshellarg(rtrim($dir, '/')) . " && sudo chown -R $u:$u $list && sudo chmod -R u+rwX $list";
}

/** Situação das permissões, no formato que a página usa. */
function perm_report(string $dir): array
{
    $problems = prepare_dirs($dir);
    return $problems ? ['dirs' => $problems, 'user' => php_user(), 'command' => perm_command($dir, $problems)] : [];
}

function write_config(string $dir, array $c): void
{
    $php = "<?php\n// config/bd.php — credenciais do banco (gerado pelo instalador em " . date('d/m/Y H:i') . ").\n"
        . "// Nunca é servido como texto: o PHP executa e encerra.\n\n"
        . '$db_host = ' . var_export($c['host'], true) . ";\n"
        . '$db_port = ' . (int)$c['port'] . "; // 0 = padrão (3306)\n"
        . '$db_user = ' . var_export($c['user'], true) . ";\n"
        . '$db_pass = ' . var_export($c['pass'], true) . ";\n"
        . '$db_name = ' . var_export($c['name'], true) . ";\n";
    if (!is_dir("$dir/config") && !@mkdir("$dir/config", 0755, true)) {
        throw new RuntimeException('Não foi possível criar a pasta config/.');
    }
    if (@file_put_contents("$dir/config/bd.php", $php, LOCK_EX) === false) {
        throw new RuntimeException('Não foi possível gravar config/bd.php (verifique as permissões da pasta config/).');
    }
    @chmod("$dir/config/bd.php", 0640);
}

function tool_found(string $name): bool
{
    if (!function_exists('exec')) {
        return false;
    }
    $out = [];
    @exec('command -v ' . escapeshellarg($name) . ' 2>/dev/null', $out);
    return !empty($out[0]);
}

function checks(string $dir): array
{
    $c = [];
    $c[] = ['PHP ' . PHP_VERSION, version_compare(PHP_VERSION, INST_MIN_PHP, '>=') ? 'ok' : 'erro', 'Necessário PHP ' . INST_MIN_PHP . ' ou mais novo.'];
    foreach (['mysqli' => 'Banco de dados', 'gd' => 'Capas e avatares', 'zip' => 'Backup e restauração', 'curl' => 'Busca de capas', 'mbstring' => 'Textos com acentos', 'json' => 'API'] as $ext => $why) {
        $c[] = ["Extensão $ext", extension_loaded($ext) ? 'ok' : ($ext === 'mysqli' || $ext === 'json' ? 'erro' : 'aviso'), $why];
    }
    $c[] = ['Tarefas em segundo plano (exec)', function_exists('exec') ? 'ok' : 'aviso', 'Importar do YouTube e backup em segundo plano.'];
    $c[] = ['ffmpeg', tool_found('ffmpeg') ? 'ok' : 'aviso', 'Converter áudios que não são MP3 e importar do YouTube.'];
    $c[] = ['yt-dlp', tool_found('yt-dlp') ? 'ok' : 'aviso', 'Importar músicas do YouTube (opcional).'];
    $c[] = ['Pacote completo', is_file(INST_SRC . '/database/schema.sql') && is_file(INST_SRC . '/api.php') ? 'ok' : 'erro', 'Arquivos do app e database/schema.sql.'];
    $writable = is_dir($dir) ? is_writable($dir) : is_writable(dirname($dir));
    $c[] = ['Permissão de escrita na pasta', $writable ? 'ok' : 'erro', $dir];
    return $c;
}

/* ======================================================================= */
/* Ações (AJAX e formulário)                                               */
/* ======================================================================= */
$action = $_POST['action'] ?? '';
if ($action !== '') {
    if (!hash_equals($_SESSION['csrf'], (string)($_POST['csrf'] ?? ''))) {
        json_reply(['ok' => false, 'error' => 'A página expirou. Recarregue o instalador.'], 403);
    }
    try {
        $dir = target_dir(post('target'));
        // App já instalado na pasta deste instalador: só a atualização desta pasta (com login de administrador).
        // Evita que um install.php esquecido seja usado para sondar ou copiar arquivos em outras pastas.
        if (is_file(INST_SRC . '/config/bd.php') && !same_dir($dir, INST_SRC)) {
            throw new RuntimeException('O app já está instalado nesta pasta. Para instalar em outro local, envie o pacote de instalação para lá e abra o install.php de lá.');
        }

        if ($action === 'inspect') {
            $cfg = read_config($dir);
            json_reply(['ok' => true, 'target' => $dir, 'mode' => $cfg ? 'update' : 'install', 'same' => same_dir($dir, INST_SRC),
                'db' => $cfg ? ['host' => '—', 'name' => '—'] : null, 'checks' => checks($dir)]);
        }

        if ($action === 'check_perms') {
            clearstatcache();
            json_reply(['ok' => true, 'perm' => perm_report($dir)]);
        }

        if ($action === 'test_db') {
            $c = ['host' => post('db_host', 'localhost'), 'port' => (int)post('db_port', '0'), 'user' => post('db_user'), 'pass' => (string)($_POST['db_pass'] ?? ''), 'name' => post('db_name')];
            $conn = connect($c, false);
            $label = server_label($conn);
            $exists = (bool)$conn->query('SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = \'' . $conn->real_escape_string($c['name']) . "'")->num_rows;
            $hasApp = false;
            if ($exists) {
                $conn->select_db($c['name']);
                $hasApp = (bool)$conn->query("SHOW TABLES LIKE 'songs'")->num_rows;
            }
            json_reply(['ok' => true, 'server' => $label, 'exists' => $exists, 'has_app' => $hasApp]);
        }

        if ($action === 'install') {
            if (read_config($dir)) {
                throw new RuntimeException('Esta pasta já tem config/bd.php: use a atualização (a configuração existente é preservada).');
            }
            $c = ['host' => post('db_host', 'localhost'), 'port' => (int)post('db_port', '0'), 'user' => post('db_user'), 'pass' => (string)($_POST['db_pass'] ?? ''), 'name' => post('db_name')];
            if ($c['user'] === '' || $c['name'] === '' || !preg_match('/^[A-Za-z0-9_$-]{1,64}$/', $c['name'])) {
                throw new RuntimeException('Informe o usuário e o nome do banco (letras, números, _ e -).');
            }
            $makeAdmin = post('make_admin') === '1';
            $admin = ['user' => post('admin_user'), 'name' => post('admin_name'), 'email' => post('admin_email'), 'pass' => (string)($_POST['admin_pass'] ?? ''), 'pass2' => (string)($_POST['admin_pass2'] ?? '')];
            if ($makeAdmin) {
                if (!preg_match('/^[A-Za-z0-9_.-]{3,50}$/', $admin['user'])) { throw new RuntimeException('Usuário do administrador: 3 a 50 letras, números, ponto, _ ou -.'); }
                if (mb_strlen($admin['pass']) < 6) { throw new RuntimeException('A senha do administrador precisa ter pelo menos 6 caracteres.'); }
                if ($admin['pass'] !== $admin['pass2']) { throw new RuntimeException('As senhas do administrador não conferem.'); }
                if ($admin['email'] !== '' && !filter_var($admin['email'], FILTER_VALIDATE_EMAIL)) { throw new RuntimeException('E-mail do administrador inválido.'); }
            }
            $log = [];
            // 1) Banco
            $conn = connect($c, false);
            $log[] = 'Conectado a ' . server_label($conn) . '.';
            if (post('create_db') === '1') {
                $conn->query('CREATE DATABASE IF NOT EXISTS `' . str_replace('`', '', $c['name']) . '` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
            }
            $conn->select_db($c['name']);
            $hasApp = (bool)$conn->query("SHOW TABLES LIKE 'songs'")->num_rows;
            if ($hasApp && post('keep_data') !== '1') {
                throw new RuntimeException('Este banco já tem as tabelas do player. Marque "Manter os dados existentes" para aproveitá-lo, ou escolha outro banco.');
            }
            // 2) Arquivos (se for outra pasta)
            if (!same_dir($dir, INST_SRC)) {
                [$n, $failed] = copy_files(INST_SRC, $dir);
                if ($failed) { throw new RuntimeException('Não foi possível copiar: ' . implode(', ', array_slice($failed, 0, 6)) . '. Verifique as permissões da pasta de destino.'); }
                $log[] = "$n arquivos copiados para $dir.";
            }
            $perm = perm_report($dir);
            // 3) Estrutura
            if ($hasApp) {
                $done = migrate($conn, $dir);
                $log[] = 'Dados existentes mantidos' . ($done ? '; atualizações aplicadas: ' . implode(', ', $done) : '; estrutura já atualizada') . '.';
            } else {
                $n = import_sql($conn, "$dir/database/schema.sql");
                $done = migrate($conn, $dir);
                $log[] = "Tabelas criadas ($n instruções)" . ($done ? '; atualizações aplicadas: ' . implode(', ', $done) : '') . '.';
            }
            // 4) Administrador
            if ($makeAdmin) {
                $hash = password_hash($admin['pass'], PASSWORD_DEFAULT);
                $st = $conn->prepare('SELECT id FROM users WHERE username = ?');
                $st->bind_param('s', $admin['user']);
                $st->execute();
                $existing = $st->get_result()->fetch_assoc();
                $email = $admin['email'] !== '' ? $admin['email'] : null;
                $fullName = $admin['name'] !== '' ? $admin['name'] : $admin['user'];
                if ($existing) {
                    $st = $conn->prepare('UPDATE users SET password_hash = ?, is_admin = 1, full_name = COALESCE(NULLIF(?, \'\'), full_name), email = COALESCE(?, email) WHERE id = ?');
                    $id = (int)$existing['id'];
                    $st->bind_param('sssi', $hash, $admin['name'], $email, $id);
                    $st->execute();
                    $log[] = "Usuário \"{$admin['user']}\" já existia: senha redefinida e marcado como administrador.";
                } else {
                    $st = $conn->prepare('INSERT INTO users (username, email, password_hash, full_name, is_admin) VALUES (?, ?, ?, ?, 1)');
                    $st->bind_param('ssss', $admin['user'], $email, $hash, $fullName);
                    $st->execute();
                    $log[] = "Administrador \"{$admin['user']}\" criado.";
                }
            }
            // 5) Configuração (por último: só existe se tudo acima deu certo)
            write_config($dir, $c);
            $log[] = 'config/bd.php criado.';
            json_reply(['ok' => true, 'mode' => 'install', 'log' => $log, 'perm' => $perm, 'target' => $dir, 'url' => same_dir($dir, INST_SRC) ? './' : null]);
        }

        if ($action === 'update') {
            $cfg = read_config($dir) ?? throw new RuntimeException('Não há config/bd.php nesta pasta: faça uma instalação nova.');
            $conn = connect($cfg);
            // Só um administrador do sistema pode atualizar uma instalação existente.
            $user = post('admin_user');
            $st = $conn->prepare('SELECT password_hash, is_admin FROM users WHERE username = ? LIMIT 1');
            $st->bind_param('s', $user);
            $st->execute();
            $row = $st->get_result()->fetch_assoc();
            if (!$row || !(int)$row['is_admin'] || !password_verify((string)($_POST['admin_pass'] ?? ''), (string)$row['password_hash'])) {
                sleep(2);
                throw new RuntimeException('Usuário ou senha de administrador inválidos.');
            }
            $log = ['Conectado a ' . server_label($conn) . ' — banco "' . $cfg['name'] . '" (config/bd.php preservado).'];
            if (!same_dir($dir, INST_SRC)) {
                [$n, $failed] = copy_files(INST_SRC, $dir);
                $log[] = "$n arquivos atualizados em $dir" . ($failed ? '; não foi possível substituir: ' . implode(', ', array_slice($failed, 0, 6)) : '') . '.';
            } else {
                $log[] = 'Arquivos: esta já é a pasta do app (os arquivos enviados já estão no lugar).';
            }
            $perm = perm_report($dir);
            $done = migrate($conn, $dir);
            $log[] = $done ? 'Atualizações do banco aplicadas: ' . implode(', ', $done) . '.' : 'Banco de dados já estava atualizado.';
            json_reply(['ok' => true, 'mode' => 'update', 'log' => $log, 'perm' => $perm, 'target' => $dir, 'url' => same_dir($dir, INST_SRC) ? './' : null]);
        }
        json_reply(['ok' => false, 'error' => 'Ação desconhecida.'], 400);
    } catch (mysqli_sql_exception $ex) {
        $msg = $ex->getMessage();
        $hint = match (true) {
            str_contains($msg, 'Access denied') => 'Usuário ou senha do banco incorretos, ou o usuário não tem permissão neste banco.',
            str_contains($msg, 'Unknown database') => 'O banco não existe. Crie-o no painel ou marque "Criar o banco se não existir".',
            str_contains($msg, "Can't connect"), str_contains($msg, 'Connection refused'), str_contains($msg, 'getaddrinfo') => 'Não foi possível conectar ao servidor do banco. Confira o endereço (host) e a porta.',
            default => 'Erro do banco de dados.',
        };
        json_reply(['ok' => false, 'error' => "$hint ($msg)"]);
    } catch (Throwable $ex) {
        json_reply(['ok' => false, 'error' => $ex->getMessage()]);
    }
}

/* ======================================================================= */
/* Página                                                                  */
/* ======================================================================= */
header('Cache-Control: no-store');
header('X-Frame-Options: DENY');
header('Referrer-Policy: same-origin');
$csrf = $_SESSION['csrf'];
?><!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#0d0a14">
<title>Instalação • Louvor Player</title>
<link rel="icon" href="assets/img/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="assets/css/app.css">
<style>
  body { min-height: 100dvh; background: radial-gradient(70% 50% at 15% 0%, oklch(0.35 0.14 290 / .45), transparent 70%), radial-gradient(60% 50% at 100% 20%, oklch(0.4 0.12 160 / .25), transparent 70%), #0b0910; }
  .inst { max-width: 760px; margin: 0 auto; padding: calc(env(safe-area-inset-top) + 28px) 18px 60px; display: grid; gap: 18px; }
  .inst-head { display: flex; align-items: center; gap: 14px; }
  .inst-head img { width: 56px; height: 56px; border-radius: 16px; box-shadow: 0 12px 30px rgb(124 74 232 / .35); }
  .inst-head h1 { font-family: var(--display); font-size: clamp(24px, 5vw, 32px); }
  .inst-head p { color: var(--text-2); font-size: 14px; }
  .inst .card { padding: 20px; }
  .inst h2 { font-family: var(--display); font-size: 20px; margin-bottom: 4px; display: flex; align-items: center; gap: 10px; }
  .inst h2 .n { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 50%; background: var(--accent); color: var(--accent-ink); font: 800 13px var(--font); }
  .inst .sub { color: var(--text-2); font-size: 14px; margin-bottom: 14px; }
  .checks { display: grid; gap: 6px; }
  .check { display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: 10px; align-items: start; font-size: 14px; }
  .check small { display: block; color: var(--muted); font-size: 12px; }
  .check .st { font-weight: 800; text-align: center; }
  .check.ok .st { color: oklch(0.74 0.17 152); }
  .check.aviso .st { color: oklch(0.8 0.14 75); }
  .check.erro .st { color: var(--danger); }
  .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .grid3 { display: grid; grid-template-columns: 2fr 1fr; gap: 12px; }
  @media (max-width: 560px) { .grid2, .grid3 { grid-template-columns: 1fr; } }
  .mode { display: flex; gap: 12px; align-items: flex-start; padding: 14px 16px; border-radius: var(--r-md); border: 1px solid var(--line); background: var(--surface-2); margin-top: 12px; }
  .mode b { display: block; }
  .mode small { color: var(--text-2); }
  .mode.update { border-color: oklch(0.8 0.14 75 / .45); background: oklch(0.8 0.14 75 / .08); }
  .mode.install { border-color: oklch(0.74 0.17 152 / .45); background: oklch(0.74 0.17 152 / .08); }
  .opt { display: flex; gap: 10px; align-items: flex-start; font-size: 14px; cursor: pointer; }
  .opt input { margin-top: 3px; accent-color: var(--accent); width: 18px; height: 18px; flex: none; }
  .opt small { display: block; color: var(--muted); }
  .msg { padding: 12px 14px; border-radius: var(--r-sm); font-size: 14px; }
  .msg.ok { background: oklch(0.74 0.17 152 / .12); border: 1px solid oklch(0.74 0.17 152 / .4); }
  .msg.bad { background: oklch(0.6 0.2 25 / .12); border: 1px solid oklch(0.6 0.2 25 / .45); }
  .inst-log { margin: 10px 0 0; padding-left: 18px; display: grid; gap: 4px; font-size: 14px; color: var(--text-2); }
  .actions { display: flex; gap: 10px; flex-wrap: wrap; justify-content: flex-end; margin-top: 16px; }
  [hidden] { display: none !important; }
  .done { text-align: center; display: grid; gap: 12px; justify-items: center; }
  .perm { margin-top: 14px; padding: 14px 16px; border-radius: var(--r-md); border: 1px solid oklch(0.8 0.14 75 / .5); background: oklch(0.8 0.14 75 / .08); display: grid; gap: 8px; font-size: 14px; }
  .perm b:first-child { color: oklch(0.85 0.13 80); }
  .perm p { color: var(--text-2); }
  .perm .how { font-size: 13px; }
  .perm code { font-size: 12.5px; }
  .cmd { display: flex; gap: 8px; align-items: stretch; }
  .cmd code { flex: 1; min-width: 0; padding: 10px 12px; border-radius: var(--r-sm); background: oklch(0 0 0 / .4); border: 1px solid var(--line); font: 12.5px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--text); overflow-wrap: anywhere; user-select: all; }
  @media (max-width: 560px) { .cmd { flex-direction: column; } }
  .done .big { font-size: 46px; }
</style>
</head>
<body>
<main class="inst">
  <header class="inst-head">
    <img src="assets/img/icon-192.png" alt="">
    <div><h1>Instalação do Louvor Player</h1><p>Versão <?= e(INST_VERSION) ?> • Borges Tecnologias</p></div>
  </header>

  <!-- 1. Pasta -->
  <section class="card" id="step-dir">
    <h2><span class="n">1</span>Local de instalação</h2>
    <p class="sub">Deixe em branco para instalar nesta pasta. Para instalar em outra pasta do servidor (a raiz do site ou uma subpasta), informe o caminho completo — os arquivos serão copiados para lá.</p>
    <form id="f-dir" class="form">
      <label class="field"><span>Pasta de instalação</span>
        <input class="input" name="target" placeholder="<?= e(INST_SRC) ?>" autocomplete="off">
        <small>Ex.: /www/wwwroot/meusite.com.br ou /www/wwwroot/meusite.com.br/louvor</small>
      </label>
      <div class="actions"><button class="btn btn-primary" type="submit">Verificar</button></div>
    </form>
    <div id="dir-result"></div>
  </section>

  <!-- 2a. Instalação nova -->
  <section class="card" id="step-install" hidden>
    <h2><span class="n">2</span>Banco de dados</h2>
    <p class="sub">Crie um banco e um usuário no painel da hospedagem (ex.: aaPanel → Banco de dados) e informe os dados abaixo.</p>
    <form id="f-install" class="form" autocomplete="off">
      <div class="grid2">
        <label class="field"><span>Servidor do banco</span>
          <select class="select" name="db_kind"><option value="mariadb">MariaDB</option><option value="mysql">MySQL</option></select>
          <small data-server>O tipo é detectado ao testar a conexão.</small>
        </label>
        <div class="grid3" style="grid-template-columns:2fr 1fr">
          <label class="field"><span>Endereço (host)</span><input class="input" name="db_host" value="localhost" required></label>
          <label class="field"><span>Porta</span><input class="input" name="db_port" inputmode="numeric" placeholder="3306"></label>
        </div>
      </div>
      <div class="grid2">
        <label class="field"><span>Nome do banco</span><input class="input" name="db_name" required pattern="[A-Za-z0-9_$-]{1,64}"></label>
        <label class="field"><span>Usuário do banco</span><input class="input" name="db_user" required autocomplete="off"></label>
      </div>
      <label class="field"><span>Senha do banco</span><input class="input" type="password" name="db_pass" autocomplete="new-password"></label>
      <label class="opt"><input type="checkbox" name="create_db" value="1" checked><span>Criar o banco se não existir<small>Precisa de permissão para criar bancos; se der erro, crie-o no painel.</small></span></label>
      <label class="opt" data-keep hidden><input type="checkbox" name="keep_data" value="1"><span>Manter os dados existentes<small>Este banco já tem as tabelas do player: elas serão mantidas e só atualizadas.</small></span></label>
      <div class="actions"><button class="btn" type="button" data-test>Testar conexão</button></div>
      <div data-test-result></div>

      <h2 style="margin-top:18px"><span class="n">3</span>Administrador</h2>
      <label class="opt"><input type="checkbox" name="make_admin" value="1" checked data-make-admin><span>Criar o usuário administrador para entrar no sistema<small>Se o usuário já existir no banco, a senha é redefinida e ele vira administrador.</small></span></label>
      <div data-admin>
        <div class="grid2">
          <label class="field"><span>Nome completo</span><input class="input" name="admin_name" autocomplete="off"></label>
          <label class="field"><span>E-mail (opcional)</span><input class="input" type="email" name="admin_email" autocomplete="off"></label>
        </div>
        <label class="field"><span>Usuário (login)</span><input class="input" name="admin_user" pattern="[A-Za-z0-9_.\-]{3,50}" autocapitalize="off" autocomplete="off"></label>
        <div class="grid2">
          <label class="field"><span>Senha</span><input class="input" type="password" name="admin_pass" minlength="6" autocomplete="new-password"></label>
          <label class="field"><span>Confirmar senha</span><input class="input" type="password" name="admin_pass2" minlength="6" autocomplete="new-password"></label>
        </div>
      </div>
      <div class="actions"><button class="btn btn-primary" type="submit">Instalar</button></div>
    </form>
  </section>

  <!-- 2b. Atualização -->
  <section class="card" id="step-update" hidden>
    <h2><span class="n">2</span>Atualizar instalação existente</h2>
    <p class="sub">A configuração do banco (<code>config/bd.php</code>) será <b>preservada</b>. Serão atualizados apenas os arquivos do app e a estrutura do banco (sem apagar dados). Por segurança, entre com um administrador do sistema.</p>
    <form id="f-update" class="form" autocomplete="off">
      <div class="grid2">
        <label class="field"><span>Usuário administrador</span><input class="input" name="admin_user" required autocapitalize="off"></label>
        <label class="field"><span>Senha</span><input class="input" type="password" name="admin_pass" required autocomplete="current-password"></label>
      </div>
      <div class="actions"><button class="btn btn-primary" type="submit">Atualizar</button></div>
    </form>
  </section>

  <!-- Resultado -->
  <section class="card" id="step-done" hidden></section>
</main>

<script>
const CSRF = <?= json_encode($csrf) ?>;
const $ = (s, r = document) => r.querySelector(s);
let target = '';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function call(action, form) {
  const fd = form ? new FormData(form) : new FormData();
  fd.set('action', action); fd.set('csrf', CSRF); fd.set('target', target);
  const res = await fetch(location.pathname, { method: 'POST', body: fd });
  try { return await res.json(); } catch { return { ok: false, error: 'Resposta inválida do servidor (veja o log de erros do PHP).' }; }
}
function busy(btn, on, label) { if (on) { btn.dataset.l = btn.textContent; btn.textContent = label || 'Aguarde...'; btn.disabled = true; } else { btn.textContent = btn.dataset.l; btn.disabled = false; } }

$('#f-dir').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = e.target.querySelector('button'); busy(btn, true, 'Verificando...');
  target = e.target.target.value.trim();
  const r = await call('inspect', e.target);
  busy(btn, false);
  const box = $('#dir-result');
  if (!r.ok) { box.innerHTML = `<div class="msg bad" style="margin-top:12px">${esc(r.error)}</div>`; return; }
  const blocking = r.checks.some((c) => c[1] === 'erro');
  box.innerHTML = `<div class="checks" style="margin-top:14px">${r.checks.map((c) => `<div class="check ${c[1]}"><span class="st">${c[1] === 'ok' ? '✓' : c[1] === 'aviso' ? '!' : '✗'}</span><span>${esc(c[0])}<small>${esc(c[2])}</small></span></div>`).join('')}</div>`
    + (r.mode === 'update'
      ? `<div class="mode update"><span>↻</span><div><b>Atualização</b><small>Encontramos <code>config/bd.php</code> em ${esc(r.target)}. A configuração e os dados do banco serão mantidos; só os arquivos e a estrutura serão atualizados.</small></div></div>`
      : `<div class="mode install"><span>＋</span><div><b>Instalação nova</b><small>${r.same ? 'O app será configurado nesta pasta.' : `Os arquivos serão copiados para ${esc(r.target)}.`}</small></div></div>`)
    + (blocking ? `<div class="msg bad" style="margin-top:12px">Corrija os itens marcados com ✗ antes de continuar.</div>` : '');
  $('#step-install').hidden = blocking || r.mode !== 'install';
  $('#step-update').hidden = blocking || r.mode !== 'update';
  (r.mode === 'install' ? $('#step-install') : $('#step-update')).scrollIntoView({ behavior: 'smooth', block: 'start' });
});

$('[data-make-admin]').addEventListener('change', (e) => {
  $('[data-admin]').hidden = !e.target.checked;
  $('[data-admin]').querySelectorAll('[name="admin_user"], [name="admin_pass"], [name="admin_pass2"]').forEach((i) => { i.required = e.target.checked; });
});
$('[data-make-admin]').dispatchEvent(new Event('change'));

$('[data-test]').addEventListener('click', async (e) => {
  const f = $('#f-install'); busy(e.target, true, 'Testando...');
  const r = await call('test_db', f); busy(e.target, false);
  const box = $('[data-test-result]');
  if (!r.ok) { box.innerHTML = `<div class="msg bad">${esc(r.error)}</div>`; return; }
  $('[data-server]').textContent = `Detectado: ${r.server}`;
  f.db_kind.value = /mariadb/i.test(r.server) ? 'mariadb' : 'mysql';
  $('[data-keep]').hidden = !r.has_app;
  box.innerHTML = `<div class="msg ok">Conexão funcionando — ${esc(r.server)}. ${r.exists ? (r.has_app ? 'O banco já tem as tabelas do player.' : 'O banco existe e está vazio.') : 'O banco ainda não existe e será criado.'}</div>`;
});

function permBox(perm) {
  if (!perm || !perm.dirs || !perm.dirs.length) {
    return `<div class="msg ok" data-perm style="margin-top:14px">✓ Permissões das pastas corretas: o app consegue gravar músicas, capas, avatares e backups.</div>`;
  }
  return `<div class="perm" data-perm>
    <b>⚠ Falta permissão de escrita</b>
    <p>O usuário do PHP (<code>${esc(perm.user)}</code>) não consegue gravar em: ${perm.dirs.map((d) => `<code>${esc(d)}</code>`).join(', ')}. Sem isso não é possível enviar músicas, capas, avatares nem fazer backups.</p>
    <p class="how">No <b>Terminal do seu sistema</b>, cole o comando abaixo e pressione Enter:</p>
    <div class="cmd"><code data-cmd>${esc(perm.command)}</code><button class="btn btn-sm" type="button" data-copy>Copiar</button></div>
    <div class="actions" style="justify-content:flex-start;margin-top:10px"><button class="btn btn-primary" type="button" data-recheck>Verificar permissões novamente</button></div>
  </div>`;
}
document.addEventListener('click', async (e) => {
  if (e.target.closest('[data-copy]')) {
    const txt = document.querySelector('[data-cmd]')?.textContent || '';
    try { await navigator.clipboard.writeText(txt); e.target.textContent = 'Copiado ✓'; } catch { const r = document.createRange(); r.selectNodeContents(document.querySelector('[data-cmd]')); getSelection().removeAllRanges(); getSelection().addRange(r); e.target.textContent = 'Selecionado — copie'; }
    setTimeout(() => { e.target.textContent = 'Copiar'; }, 2500);
  }
  const rb = e.target.closest('[data-recheck]');
  if (rb) {
    busy(rb, true, 'Verificando...');
    const r = await call('check_perms');
    busy(rb, false);
    const box = document.querySelector('[data-perm]');
    if (!r.ok) { box.insertAdjacentHTML('beforeend', `<div class="msg bad" style="margin-top:10px">${esc(r.error)}</div>`); return; }
    box.outerHTML = permBox(r.perm);
    if (r.perm?.dirs?.length) document.querySelector('[data-perm]').insertAdjacentHTML('afterbegin', `<div class="msg bad" style="margin-bottom:10px">Ainda sem permissão. Confira se o comando foi executado sem erros e tente de novo.</div>`);
  }
});

function finish(r) {
  if (r.target) target = r.target;
  const s = $('#step-done');
  ['#step-dir', '#step-install', '#step-update'].forEach((id) => { $(id).hidden = true; });
  s.hidden = false;
  s.innerHTML = `<div class="done"><div class="big">${r.mode === 'update' ? '↻' : '✓'}</div><h2>${r.mode === 'update' ? 'Atualização concluída' : 'Instalação concluída'}</h2></div>
    <ul class="inst-log">${r.log.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
    ${permBox(r.perm)}
    <div class="msg bad" style="margin-top:14px"><b>Importante:</b> por segurança, apague o arquivo <code>install.php</code> do servidor agora.</div>
    <div class="actions">${r.url ? `<a class="btn btn-primary" href="${esc(r.url)}">Abrir o app</a>` : '<span class="muted">Abra o endereço do site onde o app foi instalado.</span>'}</div>`;
  s.scrollIntoView({ behavior: 'smooth' });
}
for (const id of ['f-install', 'f-update']) {
  $('#' + id).addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('[type="submit"]');
    busy(btn, true, id === 'f-install' ? 'Instalando...' : 'Atualizando...');
    const r = await call(id === 'f-install' ? 'install' : 'update', e.target);
    busy(btn, false);
    if (!r.ok) { const old = e.target.querySelector('.msg.bad[data-err]'); old?.remove(); e.target.insertAdjacentHTML('beforeend', `<div class="msg bad" data-err style="margin-top:12px">${esc(r.error)}</div>`); return; }
    finish(r);
  });
}
</script>
</body>
</html>
