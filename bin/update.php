<?php
/**
 * Atualização (CLI): php bin/update.php
 *  1) confere o pacote enviado e as permissões de escrita (antes de alterar qualquer coisa)
 *  2) faz um backup automático do estado atual
 *  3) copia os arquivos do pacote (nunca config/bd.php, uploads/, storage/, temp/...)
 *  4) aplica as migrações pendentes do banco de dados
 */
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require dirname(__DIR__) . '/app/bootstrap.php';
set_time_limit(0);
ignore_user_abort(true);

$state = update_state();
if (!$state || $state['status'] !== 'running') { exit(1); }
$zipPath = update_zip_path();
$stage = backup_dir() . '/.update-stage';

$set = static function (array $patch) use (&$state): void { $state = array_merge($state, $patch); update_write($state); };
$rmTree = static function (string $dir): void {
    if (!is_dir($dir)) { return; }
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST);
    foreach ($it as $f) { $f->isDir() && !$f->isLink() ? @rmdir($f->getPathname()) : @unlink($f->getPathname()); }
    @rmdir($dir);
};
$fail = static function (string $msg, array $extra = []) use ($set, $rmTree, $stage): never {
    $rmTree($stage);
    $set(['status' => 'error', 'error' => $msg, 'finished_at' => date('c')] + $extra);
    app_log('Atualização falhou: ' . $msg);
    exit(1);
};

try {
    // 1. Validação ------------------------------------------------------------
    $set(['percent' => 2, 'step' => 'Conferindo o pacote...']);
    if (!is_file($zipPath)) { $fail('Pacote não encontrado. Envie o arquivo novamente.'); }
    try { $pkg = update_inspect($zipPath); } catch (RuntimeException $e) { $fail($e->getMessage()); }
    if ($pkg['version'] !== ($state['version'] ?? '')) { $fail('O pacote mudou depois do envio. Envie o arquivo novamente.'); }
    $from = APP_VERSION;

    $blocked = update_blocked($pkg['files']);
    if ($blocked) {
        $fail('Sem permissão para gravar: ' . implode(', ', $blocked) . '. Rode o comando abaixo no Terminal do seu sistema e tente de novo. Nada foi alterado.',
            ['command' => permission_fix_command()]);
    }
    $free = (float)@disk_free_space(backup_dir());
    if ($free && $free < $pkg['bytes'] * 3) { $fail('Espaço em disco insuficiente para atualizar com segurança. Nada foi alterado.'); }

    // 2. Backup automático -------------------------------------------------------
    if (!empty($state['with_backup'])) {
        $set(['percent' => 5, 'step' => 'Guardando uma cópia do estado atual (backup automático)...']);
        $safeId = 'bkp_' . date('Ymd_His') . '_' . bin2hex(random_bytes(3));
        backup_write(['id' => $safeId, 'status' => 'running', 'percent' => 0, 'step' => 'Preparando...',
            'note' => "Automático antes de atualizar da versão $from para a {$pkg['version']}",
            'created_at' => date('c'), 'created_by' => $state['by'] ?? 0, 'created_by_name' => $state['by_name'] ?? null, 'auto' => true, 'version' => $from]);
        exec(escapeshellarg(php_cli_path()) . ' ' . escapeshellarg(APP_ROOT . '/bin/backup.php') . ' ' . escapeshellarg($safeId) . ' > /dev/null 2>&1');
        $safe = backup_read($safeId);
        if (($safe['status'] ?? '') !== 'done') {
            $fail('Não foi possível criar o backup de segurança: ' . ($safe['error'] ?? 'erro desconhecido') . '. Nada foi alterado.');
        }
        $set(['safety_backup' => $safeId]);
    }

    // 3. Extração e cópia ------------------------------------------------------------
    $set(['percent' => 60, 'step' => 'Extraindo o pacote...']);
    $rmTree($stage);
    @mkdir($stage, 0770, true);
    $zip = new ZipArchive();
    if ($zip->open($zipPath) !== true || !$zip->extractTo($stage, array_map(static fn($r) => $pkg['prefix'] . $r, $pkg['files']))) {
        $fail('Falha ao extrair o pacote. Nada foi alterado.');
    }
    $zip->close();

    $total = count($pkg['files']);
    $done = 0;
    $errors = [];
    foreach ($pkg['files'] as $rel) {
        $src = "$stage/{$pkg['prefix']}$rel";
        $dst = APP_ROOT . '/' . $rel;
        if (!is_dir(dirname($dst))) { @mkdir(dirname($dst), 0775, true); }
        // Grava num temporário e troca de uma vez: quem estiver usando o app nunca lê um arquivo pela metade.
        $tmp = $dst . '.upd-' . getmypid();
        if (@copy($src, $tmp) && @rename($tmp, $dst)) {
            @chmod($dst, 0644);
        } else {
            @unlink($tmp);
            if (!@copy($src, $dst)) { $errors[] = $rel; }
        }
        $done++;
        if ($done % 10 === 0) {
            $set(['percent' => 62 + (int)floor($done / max(1, $total) * 28), 'step' => "Copiando arquivos ($done de $total)..."]);
        }
    }
    $rmTree($stage);
    if (function_exists('opcache_reset')) { @opcache_reset(); }

    // 4. Banco de dados: migrações do pacote novo (processo novo, com o código já atualizado).
    $set(['percent' => 92, 'step' => 'Atualizando o banco de dados...']);
    exec(escapeshellarg(php_cli_path()) . ' ' . escapeshellarg(APP_ROOT . '/bin/migrate.php') . ' 2>&1', $out, $rc);
    $migrated = array_values(array_filter(array_map(static fn($l) => preg_match('/→ aplicando (\S+)/u', $l, $m) ? $m[1] : null, $out)));
    $warnings = [];
    if ($errors) { $warnings[] = count($errors) . ' arquivo(s) não puderam ser substituídos: ' . implode(', ', array_slice($errors, 0, 5)); }
    if ($rc !== 0) { $warnings[] = 'As migrações do banco não terminaram: ' . mb_substr(trim(implode(' ', array_slice($out, -3))), 0, 300); }

    @unlink($zipPath);
    $set([
        'status' => 'done', 'percent' => 100, 'step' => 'Atualização concluída', 'finished_at' => date('c'),
        'from' => $from, 'copied' => $total - count($errors), 'migrations' => $migrated, 'warnings' => $warnings,
    ]);
    app_log("Atualizado da versão $from para a {$pkg['version']}.");
} catch (Throwable $e) {
    $fail('Erro inesperado: ' . $e->getMessage());
}
