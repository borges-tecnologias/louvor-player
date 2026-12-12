<?php
/**
 * Restauração (CLI): php bin/restore.php <backup_id>
 *  1) confere o ZIP e as permissões de escrita (antes de alterar qualquer coisa)
 *  2) faz um backup automático do estado atual
 *  3) importa o banco de dados
 *  4) substitui os arquivos (espelha o backup, exceto storage/, temp/, .user.ini e config deste servidor)
 */
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require dirname(__DIR__) . '/app/bootstrap.php';
set_time_limit(0);
ignore_user_abort(true);

$id = (string)($argv[1] ?? '');
$state = restore_state();
if (!$state || $state['status'] !== 'running' || ($state['backup_id'] ?? '') !== $id) { exit(1); }
$meta = backup_read($id);
$zipPath = backup_zip_path($id);
$stage = backup_dir() . "/.restore-$id";

$set = static function (array $patch) use (&$state): void { $state = array_merge($state, $patch); restore_write($state); };
$rmTree = static function (string $dir): void {
    if (!is_dir($dir)) { return; }
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST);
    foreach ($it as $f) { $f->isDir() && !$f->isLink() ? @rmdir($f->getPathname()) : @unlink($f->getPathname()); }
    @rmdir($dir);
};
$fail = static function (string $msg) use ($set, $rmTree, $stage): never {
    $rmTree($stage);
    $set(['status' => 'error', 'error' => $msg, 'finished_at' => date('c')]);
    app_log('Restauração falhou: ' . $msg);
    exit(1);
};

try {
    // 1. Validação --------------------------------------------------------
    $set(['percent' => 1, 'step' => 'Conferindo o arquivo de backup...']);
    if (!$meta || $meta['status'] !== 'done' || !is_file($zipPath)) { $fail('Backup não encontrado ou incompleto.'); }
    $zip = new ZipArchive();
    if ($zip->open($zipPath, ZipArchive::CHECKCONS) !== true) { $fail('O arquivo ZIP está corrompido.'); }
    if ($zip->locateName('_backup/banco-de-dados.sql') === false) { $fail('Este ZIP não é um backup do player (falta _backup/banco-de-dados.sql).'); }

    $entries = [];
    for ($i = 0; $i < $zip->numFiles; $i++) {
        $name = (string)$zip->getNameIndex($i);
        if ($name === '' || str_ends_with($name, '/') || str_contains($name, '..') || str_starts_with($name, '/')) { continue; }
        if (!restore_protected($name)) { $entries[] = $name; }
    }
    if (!in_array('api.php', $entries, true) || !in_array('index.php', $entries, true)) {
        $fail('O backup não contém os arquivos do aplicativo (api.php / index.php).');
    }

    // Permissões: tudo o que será escrito precisa ser gravável ANTES de começar.
    $blocked = [];
    foreach ($entries as $rel) {
        $dst = APP_ROOT . '/' . $rel;
        if (file_exists($dst)) {
            if (!is_writable($dst)) { $blocked[] = $rel; }
        } else {
            $dir = dirname($dst);
            while (!is_dir($dir) && $dir !== APP_ROOT) { $dir = dirname($dir); }
            if (!is_writable($dir)) { $blocked[] = $rel; }
        }
        if (count($blocked) >= 8) { break; }
    }
    if ($blocked) {
        $set(['command' => permission_fix_command()]);
        $fail('Sem permissão para gravar: ' . implode(', ', $blocked) . '. Rode o comando abaixo no Terminal do seu sistema e tente de novo. Nada foi alterado.');
    }
    $free = (float)@disk_free_space(backup_dir());
    if ($free && $free < filesize($zipPath) * 2.2) {
        $fail('Espaço em disco insuficiente para restaurar com segurança.');
    }

    // 2. Backup automático do estado atual ----------------------------------
    $set(['percent' => 3, 'step' => 'Guardando uma cópia do estado atual (backup automático)...']);
    $safeId = 'bkp_' . date('Ymd_His') . '_' . bin2hex(random_bytes(3));
    backup_write(['id' => $safeId, 'status' => 'running', 'percent' => 0, 'step' => 'Preparando...', 'note' => 'Automático antes de restaurar o backup de ' . date('d/m/Y H:i', strtotime($meta['created_at'])),
        'created_at' => date('c'), 'created_by' => $state['by'] ?? 0, 'created_by_name' => $state['by_name'] ?? null, 'auto' => true]);
    exec(escapeshellarg(php_cli_path()) . ' ' . escapeshellarg(APP_ROOT . '/bin/backup.php') . ' ' . escapeshellarg($safeId) . ' > /dev/null 2>&1', $o, $rc);
    $safe = backup_read($safeId);
    if (($safe['status'] ?? '') !== 'done') {
        $fail('Não foi possível criar o backup de segurança: ' . ($safe['error'] ?? 'erro desconhecido') . '. Nada foi alterado.');
    }
    $set(['safety_backup' => $safeId]);

    // 3. Extração --------------------------------------------------------------
    $set(['percent' => 30, 'step' => 'Extraindo o backup...']);
    $rmTree($stage);
    @mkdir($stage, 0770, true);
    if (!$zip->extractTo($stage)) { $fail('Falha ao extrair o backup.'); }
    $zip->close();

    // 4. Banco de dados --------------------------------------------------------
    $set(['percent' => 45, 'step' => 'Restaurando o banco de dados...']);
    try {
        $n = backup_import_sql("$stage/_backup/banco-de-dados.sql", static function (int $p) use ($set): void {
            $set(['percent' => 45 + (int)floor($p * 0.2), 'step' => "Restaurando o banco de dados ($p%)..."]);
        });
    } catch (Throwable $e) {
        $fail('Erro ao importar o banco: ' . $e->getMessage() . '. Os arquivos não foram alterados; restaure o backup automático para voltar ao estado anterior.');
    }
    db()->close();

    // 5. Arquivos ---------------------------------------------------------------
    $total = count($entries);
    $done = 0;
    $errors = [];
    foreach ($entries as $rel) {
        $src = "$stage/$rel";
        $dst = APP_ROOT . '/' . $rel;
        if (!is_dir(dirname($dst))) { @mkdir(dirname($dst), 0775, true); }
        if (!@copy($src, $dst)) { $errors[] = $rel; }
        $done++;
        if ($done % 25 === 0) {
            $set(['percent' => 66 + (int)floor($done / max(1, $total) * 30), 'step' => "Substituindo arquivos ($done de $total)..."]);
        }
    }
    // Remove arquivos que não existem no backup (espelho fiel), exceto os protegidos.
    $keep = array_flip($entries);
    $removed = 0;
    $notRemoved = 0;
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator(APP_ROOT, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST);
    foreach ($it as $f) {
        $rel = str_replace('\\', '/', substr($f->getPathname(), strlen(APP_ROOT) + 1));
        if (restore_protected($rel) || str_starts_with($rel, 'storage') || $f->isDir()) { continue; }
        if (!isset($keep[$rel])) { @unlink($f->getPathname()) ? $removed++ : $notRemoved++; }
    }
    $rmTree($stage);
    if (function_exists('opcache_reset')) { @opcache_reset(); }

    $set([
        'status' => 'done', 'percent' => 100, 'step' => 'Restauração concluída', 'finished_at' => date('c'),
        'files' => $total - count($errors), 'statements' => $n, 'removed' => $removed,
        'warnings' => array_values(array_filter([
            $errors ? count($errors) . ' arquivo(s) não puderam ser substituídos: ' . implode(', ', array_slice($errors, 0, 5)) : null,
            $notRemoved ? "$notRemoved arquivo(s) antigos não puderam ser apagados (sem permissão)." : null,
        ])),
    ]);
} catch (Throwable $e) {
    $fail('Erro inesperado: ' . $e->getMessage());
}
