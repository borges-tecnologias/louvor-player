<?php
/**
 * Backups completos (arquivos do player + banco de dados) em ZIP.
 *
 * Local: storage/backups-<token secreto>/ — o servidor só permite gravar dentro do site,
 * então a pasta tem nome aleatório (impossível de adivinhar) e o download passa
 * sempre pelo PHP, apenas para administradores. A pasta storage/ inteira fica
 * FORA do backup (evita o loop de "backup do backup"), assim como temp/.
 */
defined('APP_ROOT') || exit;

const BACKUP_MAX = 10;
const BACKUP_EXCLUDE = ['storage/*', 'temp/*', '*.part', '.user.ini'];

/** Arquivos que nunca entram no backup (nem são substituídos na restauração). */
function backup_skip(string $rel): bool
{
    return str_starts_with($rel, 'storage/') || str_starts_with($rel, 'temp/') || str_ends_with($rel, '.part')
        || (bool)preg_match('#^uploads/backups-[a-f0-9]{32}(/|$)#', $rel)
        || basename($rel) === '.user.ini' || $rel === '.htaccess.bak';
}

/** Usuário do sistema que executa o PHP (normalmente "www" no aaPanel). */
function php_run_user(): string
{
    if (function_exists('posix_geteuid') && function_exists('posix_getpwuid')) {
        $u = @posix_getpwuid(posix_geteuid());
        if (!empty($u['name'])) {
            return $u['name'];
        }
    }
    return 'www';
}

/** Comando para o Terminal do sistema que devolve a pasta do site ao usuário do PHP. */
function permission_fix_command(): string
{
    $u = php_run_user();
    $root = APP_ROOT;
    return "sudo chown -R $u:$u $root && sudo find $root -type d -exec chmod 755 {} + && sudo find $root -type f -exec chmod 644 {} +";
}

/** Erro de permissão com o que a interface precisa para oferecer o botão "Corrigir permissão". */
function permission_fail(string $msg, array $paths = []): never
{
    fail($msg, 500, ['permission' => true, 'paths' => $paths, 'user' => php_run_user(), 'command' => permission_fix_command()]);
}

/**
 * Pasta dos backups. O nome tem um código secreto (impossível de adivinhar):
 *  1) o salvo em config/backup.php, se houver;
 *  2) senão, o de uma pasta de backups que já exista;
 *  3) senão, derivado da senha do banco (não precisa gravar nada em config/).
 * Local: storage/ ou, se não puder ser criada, uploads/ (que o app já precisa gravar).
 */
function backup_dir(): string
{
    static $dir = null;
    if ($dir) {
        return $dir;
    }
    $token = '';
    $cfg = APP_ROOT . '/config/backup.php';
    $loaded = is_file($cfg) ? @include $cfg : null;
    if (is_array($loaded) && preg_match('/^[a-f0-9]{32}$/', (string)($loaded['dir_token'] ?? ''))) {
        $token = $loaded['dir_token'];
    }
    $existing = array_merge(glob(APP_ROOT . '/storage/backups-*', GLOB_ONLYDIR) ?: [], glob(APP_ROOT . '/uploads/backups-*', GLOB_ONLYDIR) ?: []);
    if ($token === '' && count($existing) === 1 && preg_match('/backups-([a-f0-9]{32})$/', $existing[0], $m)) {
        $token = $m[1];
    }
    if ($token === '') {
        $db_host = $db_user = $db_pass = $db_name = '';
        require APP_ROOT . '/config/bd.php';
        $token = substr(hash('sha256', 'ibmp3-backup|' . APP_ROOT . '|' . $db_user . '|' . $db_pass), 0, 32);
        @file_put_contents($cfg, "<?php\n// Gerado automaticamente: nome secreto da pasta de backups (não compartilhe).\nreturn ['dir_token' => '$token'];\n", LOCK_EX);
    }
    // Pasta já existente com esse código (em qualquer um dos locais)?
    foreach (['storage', 'uploads'] as $base) {
        $p = APP_ROOT . "/$base/backups-$token";
        if (is_dir($p)) {
            if (!is_writable($p)) {
                permission_fail("A pasta de backups ($base/) existe, mas o usuário " . php_run_user() . ' não pode gravar nela.', ["$base/backups-…"]);
            }
            return $dir = $p;
        }
    }
    // Criar: storage/ primeiro; se não der, uploads/.
    $tried = [];
    foreach (['storage', 'uploads'] as $base) {
        $parent = APP_ROOT . "/$base";
        if (!is_dir($parent) && !@mkdir($parent, 0775) && !is_dir($parent)) {
            $tried[] = $base === 'storage' ? '(pasta do site)' : "$base/";
            continue;
        }
        $p = "$parent/backups-$token";
        if (@mkdir($p, 0770, true) || is_dir($p)) {
            foreach ([$parent, $p] as $d) {
                if (!is_file("$d/index.html")) {
                    @file_put_contents("$d/index.html", '');
                }
            }
            return $dir = $p;
        }
        $tried[] = "$base/";
    }
    permission_fail('Sem permissão para criar a pasta dos backups. O usuário do site (' . php_run_user() . ') precisa poder gravar na pasta do site.', $tried);
}

function backup_valid_id(string $id): bool
{
    return (bool)preg_match('/^bkp_\d{8}_\d{6}_[a-f0-9]{6}$/', $id);
}

function backup_meta_path(string $id): string { return backup_dir() . "/$id.json"; }
function backup_zip_path(string $id): string { return backup_dir() . "/$id.zip"; }

function backup_read(string $id): ?array
{
    if (!backup_valid_id($id) || !is_file($p = backup_meta_path($id))) {
        return null;
    }
    $m = json_decode((string)file_get_contents($p), true);
    return is_array($m) ? $m : null;
}

function backup_write(array $meta): void
{
    $meta['updated_at'] = date('c');
    file_put_contents(backup_meta_path($meta['id']), json_encode($meta, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT), LOCK_EX);
}

/** Um backup "em andamento" que parou de dar sinal há 5 min é considerado interrompido. */
function backup_is_stale(array $m): bool
{
    return ($m['status'] ?? '') === 'running' && strtotime((string)($m['updated_at'] ?? $m['created_at'])) < time() - 300;
}

/** Todos os backups, mais novo primeiro. */
function backup_all(): array
{
    $out = [];
    foreach (glob(backup_dir() . '/bkp_*.json') ?: [] as $f) {
        $m = backup_read(basename($f, '.json'));
        if (!$m) {
            continue;
        }
        if (backup_is_stale($m)) {
            $m['status'] = 'error';
            $m['error'] = 'O backup foi interrompido (servidor reiniciado ou tempo esgotado).';
            backup_write($m);
        }
        $out[] = $m;
    }
    usort($out, static fn($a, $b) => strcmp($b['id'], $a['id']));
    return $out;
}

function backup_running(): ?array
{
    foreach (backup_all() as $m) {
        if ($m['status'] === 'running') {
            return $m;
        }
    }
    return null;
}

function backup_delete(string $id): void
{
    @unlink(backup_zip_path($id));
    @unlink(backup_zip_path($id) . '.tmp');
    @unlink(backup_meta_path($id));
    $work = backup_dir() . "/.work-$id";
    if (is_dir($work)) {
        foreach (glob("$work/*") ?: [] as $f) {
            @unlink($f);
        }
        @rmdir($work);
    }
}

/** Mantém no máximo BACKUP_MAX backups concluídos (apaga os mais antigos). */
function backup_prune(): int
{
    $rs = @is_file(restore_state_path()) ? json_decode((string)file_get_contents(restore_state_path()), true) : null;
    $locked = ($rs['status'] ?? '') === 'running' ? (string)($rs['backup_id'] ?? '') : '';
    $done = array_values(array_filter(backup_all(), static fn($m) => $m['status'] === 'done' && $m['id'] !== $locked));
    $removed = 0;
    foreach (array_slice($done, BACKUP_MAX) as $m) {
        backup_delete($m['id']);
        $removed++;
    }
    return $removed;
}

/** Formato público (sem caminhos internos). */
/**
 * Versão do Louvor Player contida no ZIP: _backup/versao.txt (backups novos)
 * ou APP_VERSION do app/bootstrap.php guardado dentro do backup (backups antigos e enviados).
 */
function backup_zip_version(string $zipFile): ?string
{
    if (!class_exists('ZipArchive') || !is_file($zipFile)) {
        return null;
    }
    $zip = new ZipArchive();
    if ($zip->open($zipFile) !== true) {
        return null;
    }
    $v = null;
    $txt = $zip->getFromName('_backup/versao.txt');
    if (is_string($txt) && preg_match('/\d+\.\d+\.\d+[\w.-]*/', $txt, $mm)) {
        $v = $mm[0];
    } else {
        $boot = $zip->getFromName('app/bootstrap.php');
        if (is_string($boot) && preg_match("/define\(\s*'APP_VERSION'\s*,\s*'([^']+)'/", $boot, $mm)) {
            $v = $mm[1];
        }
    }
    $zip->close();
    return $v;
}

/**
 * Antes do lançamento da 1.0.0 o player era numerado 3.x (a reescrita foi a "3.0.0").
 * Esses backups são de antes da 1.0.0, então contam como versão anterior.
 */
function backup_version_legacy(?string $v): bool
{
    return $v !== null && version_compare($v, '2', '>=') && version_compare(APP_VERSION, '2', '<');
}

function backup_version_cmp(?string $v): ?int
{
    return $v === null ? null : (backup_version_legacy($v) ? -1 : version_compare($v, APP_VERSION));
}

/** Garante que o meta tenha a versão (descobre uma vez no ZIP e grava no .json). */
function backup_ensure_version(array $m): array
{
    if (array_key_exists('version', $m) || ($m['status'] ?? '') !== 'done') {
        return $m;
    }
    $m['version'] = backup_zip_version(backup_zip_path($m['id']));
    backup_write($m);
    return $m;
}

function backup_public(array $m): array
{
    $m = backup_ensure_version($m);
    $v = $m['version'] ?? null;
    return [
        'id'          => $m['id'],
        'status'      => $m['status'],
        'percent'     => (int)($m['percent'] ?? 0),
        'step'        => $m['step'] ?? null,
        'note'        => $m['note'] ?? '',
        'created_at'  => $m['created_at'],
        'finished_at' => $m['finished_at'] ?? null,
        'created_by'  => $m['created_by_name'] ?? null,
        'size'        => (int)($m['size'] ?? 0),
        'files'       => (int)($m['files'] ?? 0),
        'songs'       => (int)($m['songs'] ?? 0),
        'tables'      => (int)($m['tables'] ?? 0),
        'db_size'     => (int)($m['db_size'] ?? 0),
        'duration'    => isset($m['finished_at']) ? max(0, strtotime($m['finished_at']) - strtotime($m['created_at'])) : null,
        'error'       => $m['error'] ?? null,
        'origin'      => $m['origin'] ?? null,
        'auto'        => !empty($m['auto']),
        'version'     => $v,
        'version_cmp' => backup_version_cmp($v), // -1 anterior, 0 mesma, 1 mais nova
        'version_old' => backup_version_legacy($v),
        'filename'    => 'backup-louvor-' . date('Y-m-d_Hi', strtotime($m['created_at'])) . '.zip',
    ];
}

/** Lista de arquivos que entrarão no backup (para estimar tamanho e progresso). */
function backup_scan(): array
{
    $files = 0;
    $bytes = 0;
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator(APP_ROOT, FilesystemIterator::SKIP_DOTS));
    foreach ($it as $f) {
        $rel = substr($f->getPathname(), strlen(APP_ROOT) + 1);
        if (backup_skip($rel) || !$f->isFile()) {
            continue;
        }
        $files++;
        $bytes += $f->getSize();
    }
    return [$files, $bytes];
}

/** Caminho de um executável (zip/unzip), sem depender do PATH do PHP-FPM. */
function backup_tool(string $name): ?string
{
    foreach (["/usr/bin/$name", "/bin/$name", "/usr/local/bin/$name"] as $p) {
        if (@is_file($p) && @is_executable($p)) {
            return $p;
        }
    }
    return null;
}

/** Caminho do mariadb-dump/mysqldump disponível. */
function backup_dump_bin(): ?string
{
    foreach (['/www/server/mysql/bin/mariadb-dump', '/www/server/mysql/bin/mysqldump', '/usr/bin/mariadb-dump', '/usr/bin/mysqldump'] as $p) {
        if (@is_file($p) && @is_executable($p)) {
            return $p;
        }
    }
    return null;
}

/**
 * Torna o SQL importável em MySQL 5.7/8.x e em qualquer MariaDB: troca collations exclusivas
 * do MariaDB 11 (uca1400) pela universal utf8mb4_unicode_ci.
 */
function backup_portable_sql(string $sql): string
{
    $sql = preg_replace('/\b(?:utf8mb4_)?uca1400_[a-z0-9_]+\b/i', 'utf8mb4_unicode_ci', $sql) ?? $sql;
    $sql = preg_replace('/\butf8mb4_0900_[a-z0-9_]+\b/i', 'utf8mb4_unicode_ci', $sql) ?? $sql; // MySQL 8 → também portável
    return $sql;
}

/**
 * Separa as linhas "CONSTRAINT ... FOREIGN KEY ..." de um CREATE TABLE.
 * Retorna [CREATE sem as FKs, lista de "CONSTRAINT ..."].
 */
function backup_split_foreign_keys(string $create): array
{
    $keep = [];
    $fks = [];
    foreach (explode("\n", $create) as $line) {
        $t = trim($line);
        if (str_starts_with($t, 'CONSTRAINT ') && str_contains($t, 'FOREIGN KEY')) {
            $fks[] = rtrim($t, ',');
        } else {
            $keep[] = $line;
        }
    }
    // A última definição antes de ")" não pode terminar com vírgula.
    for ($i = count($keep) - 1; $i > 0; $i--) {
        if (str_starts_with(ltrim($keep[$i]), ')')) {
            $keep[$i - 1] = rtrim($keep[$i - 1], ',');
            break;
        }
    }
    return [implode("\n", $keep), $fks];
}

/** Exportação do banco 100% em PHP (MariaDB ou MySQL), sem ferramentas externas. Retorna nº de tabelas. */
function backup_php_dump(string $file): int
{
    $db = db();
    $out = fopen($file, 'wb') ?: throw new RuntimeException('Não foi possível criar o arquivo do banco.');
    $name = (string)q_val('SELECT DATABASE()');
    fwrite($out, "-- Compatível com MySQL 5.7+/8.x e MariaDB 10.3+ (collation utf8mb4_unicode_ci)\n-- Backup Louvor Player — banco `$name` — " . date('Y-m-d H:i:s') . "\n-- Servidor: " . $db->server_info . "\n\n"
        . "SET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS=0;\nSET SQL_MODE='NO_AUTO_VALUE_ON_ZERO';\nSET time_zone='+00:00';\n\n");
    $db->query("SET time_zone = '+00:00'");
    $db->query('START TRANSACTION WITH CONSISTENT SNAPSHOT');
    $tables = 0;
    // Apaga tudo de uma vez no início: com várias tabelas num só DROP, o MySQL aceita mesmo com chaves entre elas.
    $all = q_all('SHOW FULL TABLES');
    $names = array_map(static fn($r) => array_values($r)[0], array_filter($all, static fn($r) => array_values($r)[1] !== 'VIEW'));
    // Ordem de remoção: tabelas "filhas" antes das "pais" (funciona com a verificação de chaves ligada).
    $deps = [];
    foreach (q_all('SELECT DISTINCT TABLE_NAME t, REFERENCED_TABLE_NAME r FROM information_schema.KEY_COLUMN_USAGE
                    WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL AND REFERENCED_TABLE_NAME <> TABLE_NAME') as $d) {
        $deps[$d['r']][] = $d['t']; // r é referenciada por t
    }
    $order = [];
    $visit = static function (string $t) use (&$visit, &$order, $deps): void {
        if (isset($order[$t])) { return; }
        $order[$t] = false; // em visita (evita ciclos)
        foreach ($deps[$t] ?? [] as $child) { $visit($child); }
        unset($order[$t]);
        $order[$t] = true;
    };
    foreach ($names as $t) { $visit($t); }
    foreach (array_keys($order) as $t) {
        fwrite($out, "DROP TABLE IF EXISTS `$t`;\n");
    }
    fwrite($out, "\n");
    $views = [];
    $foreign = []; // chaves estrangeiras: criadas no fim, depois de todas as tabelas e dados
    foreach ($all as $row) {
        $vals = array_values($row);
        [$t, $type] = [$vals[0], $vals[1]];
        if ($type === 'VIEW') { $views[] = $t; continue; }
        $tables++;
        $create = $db->query("SHOW CREATE TABLE `$t`")->fetch_row()[1];
        [$create, $fks] = backup_split_foreign_keys($create);
        foreach ($fks as $fk) {
            $foreign[] = "ALTER TABLE `$t` ADD $fk;";
        }
        fwrite($out, backup_portable_sql($create) . ";\n\n");
        $res = $db->query("SELECT * FROM `$t`", MYSQLI_USE_RESULT);
        $fields = $res->fetch_fields();
        $bin = array_map(static fn($f) => ($f->flags & MYSQLI_BINARY_FLAG) && in_array($f->type, [MYSQLI_TYPE_BLOB, MYSQLI_TYPE_TINY_BLOB, MYSQLI_TYPE_MEDIUM_BLOB, MYSQLI_TYPE_LONG_BLOB, MYSQLI_TYPE_STRING, MYSQLI_TYPE_VAR_STRING], true), $fields);
        $cols = '`' . implode('`,`', array_map(static fn($f) => $f->name, $fields)) . '`';
        $batch = [];
        while ($r = $res->fetch_row()) {
            $v = [];
            foreach ($r as $i => $x) {
                $v[] = $x === null ? 'NULL' : ($bin[$i] ? ($x === '' ? "''" : '0x' . bin2hex($x)) : "'" . $db->real_escape_string($x) . "'");
            }
            $batch[] = '(' . implode(',', $v) . ')';
            if (count($batch) >= 200) {
                fwrite($out, "INSERT INTO `$t` ($cols) VALUES\n" . implode(",\n", $batch) . ";\n");
                $batch = [];
            }
        }
        $res->free();
        if ($batch) {
            fwrite($out, "INSERT INTO `$t` ($cols) VALUES\n" . implode(",\n", $batch) . ";\n");
        }
        fwrite($out, "\n");
    }
    foreach ($views as $v) {
        $create = $db->query("SHOW CREATE VIEW `$v`")->fetch_row()[1];
        $create = preg_replace('/DEFINER=`[^`]*`@`[^`]*`\\s*/', '', $create) ?? $create; // sem usuário do servidor antigo
        fwrite($out, "DROP VIEW IF EXISTS `$v`;\n" . backup_portable_sql($create) . ";\n\n");
    }
    $db->query('COMMIT');
    if ($foreign) {
        fwrite($out, "-- Chaves estrangeiras (no fim: a importação funciona em qualquer ordem, no MySQL e no MariaDB)\n" . implode("\n", $foreign) . "\n\n");
    }
    fwrite($out, "SET FOREIGN_KEY_CHECKS=1;\n");
    fclose($out);
    return $tables;
}

/* ===================================================================== */
/* Restauração                                                           */
/* ===================================================================== */

/** Nunca são substituídos na restauração: dados de backup, config deste servidor e ajustes do painel. */
function restore_protected(string $rel): bool
{
    return backup_skip($rel) || $rel === 'config/bd.php' || $rel === 'config/backup.php' || str_starts_with($rel, '_backup/');
}

function restore_state_path(): string { return backup_dir() . '/restore.json'; }

function restore_state(): ?array
{
    $p = restore_state_path();
    $s = is_file($p) ? json_decode((string)file_get_contents($p), true) : null;
    if (is_array($s) && ($s['status'] ?? '') === 'running' && strtotime((string)$s['updated_at']) < time() - 600) {
        $s['status'] = 'error';
        $s['error'] = 'A restauração foi interrompida. Se algo ficou inconsistente, restaure o backup automático criado antes dela.';
        restore_write($s);
    }
    return is_array($s) ? $s : null;
}

function restore_write(array $s): void
{
    $s['updated_at'] = date('c');
    file_put_contents(restore_state_path(), json_encode($s, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT), LOCK_EX);
}

/**
 * Importa um .sql (gerado por este app, mysqldump ou mariadb-dump) instrução por instrução,
 * convertendo collations para o servidor atual.
 */
function backup_import_sql(string $file, ?callable $progress = null): int
{
    $db = db();
    $db->query('SET FOREIGN_KEY_CHECKS=0');
    $db->query("SET SQL_MODE='NO_AUTO_VALUE_ON_ZERO'");
    $db->query('SET NAMES utf8mb4');
    $size = max(1, filesize($file));
    $fh = fopen($file, 'rb') ?: throw new RuntimeException('Não foi possível ler o arquivo do banco.');
    $stmt = '';
    $count = 0;
    $read = 0;
    $lastPct = -1;
    while (($line = fgets($fh)) !== false) {
        $read += strlen($line);
        $trim = ltrim($line);
        if ($stmt === '' && ($trim === '' || str_starts_with($trim, '--') || str_starts_with($trim, '/*M!') || str_starts_with($trim, '#'))) {
            continue;
        }
        $stmt .= $line;
        if (str_ends_with(rtrim($line), ';')) {
            $sql = trim($stmt);
            $stmt = '';
            if (str_starts_with($sql, 'DELIMITER')) {
                continue;
            }
            $db->query(backup_portable_sql($sql));
            $count++;
            $pct = (int)floor($read / $size * 100);
            if ($progress && $pct !== $lastPct) {
                $lastPct = $pct;
                $progress($pct);
            }
        }
    }
    fclose($fh);
    if (trim($stmt) !== '') {
        $db->query(backup_portable_sql(trim($stmt)));
        $count++;
    }
    $db->query('SET FOREIGN_KEY_CHECKS=1');
    return $count;
}
