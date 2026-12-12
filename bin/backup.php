<?php
/**
 * Worker de backup (CLI): php bin/backup.php <id>
 * 100% PHP: banco via mariadb-dump/mysqldump quando disponível, senão exportação nativa (mysqli);
 * arquivos via ZipArchive. storage/ e temp/ ficam de fora (sem backup do backup).
 */
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require dirname(__DIR__) . '/app/bootstrap.php';
set_time_limit(0);
ignore_user_abort(true);
umask(0007);

$id = (string)($argv[1] ?? '');
$meta = backup_read($id);
if (!$meta || $meta['status'] !== 'running') { exit(1); }
$dir = backup_dir();
$zipPath = backup_zip_path($id);
$tmpZip = "$zipPath.tmp";
$sql = "$dir/.work-$id.sql";

$update = static function (array $patch) use (&$meta): void { $meta = array_merge($meta, $patch); backup_write($meta); };
$fail = static function (string $msg) use (&$meta, $update, $tmpZip, $sql): never {
    @unlink($tmpZip); @unlink($sql);
    $update(['status' => 'error', 'error' => $msg, 'finished_at' => date('c')]);
    app_log('Backup falhou: ' . $msg, ['id' => $meta['id']]);
    exit(1);
};

try {
    if (!class_exists('ZipArchive')) { $fail('A extensão ZIP do PHP não está instalada.'); }

    // 1. Banco de dados
    $update(['percent' => 2, 'step' => 'Exportando o banco de dados...']);
    $tables = 0;
    $bin = null; // exportação nativa: portável entre MySQL e MariaDB (o mariadb-dump novo grava sintaxe que o MySQL rejeita)
    if ($bin) {
        $db_host = $db_user = $db_pass = $db_name = '';
        require APP_ROOT . '/config/bd.php';
        $cnf = "$dir/.work-$id.cnf";
        $conn = in_array($db_host, ['localhost', ''], true) && @file_exists('/tmp/mysql.sock') ? "socket=/tmp/mysql.sock\n" : "host=$db_host\n";
        file_put_contents($cnf, "[client]\nuser=\"$db_user\"\npassword=\"" . addcslashes($db_pass, "\"\\") . "\"\n$conn");
        chmod($cnf, 0600);
        exec(escapeshellarg($bin) . ' --defaults-extra-file=' . escapeshellarg($cnf) . ' --single-transaction --routines --triggers --hex-blob --default-character-set=utf8mb4 '
            . escapeshellarg($db_name) . ' > ' . escapeshellarg($sql) . ' 2>/dev/null', $o, $rc);
        @unlink($cnf);
        if ($rc === 0 && is_file($sql) && filesize($sql) > 100) {
            $tables = (int)preg_match_all('/^CREATE TABLE /m', (string)file_get_contents($sql));
        }
    }
    if ($tables === 0) { // sem ferramenta externa (ou falhou): exportação nativa em PHP
        $tables = backup_php_dump($sql);
    }
    $songs = (int)q_val('SELECT COUNT(*) FROM songs');
    $dbName = (string)q_val('SELECT DATABASE()');
    db()->close();

    // 2. Lista de arquivos (sem storage/ e temp/)
    $list = [];
    $bytes = 0;
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator(APP_ROOT, FilesystemIterator::SKIP_DOTS));
    foreach ($it as $f) {
        $rel = str_replace('\\', '/', substr($f->getPathname(), strlen(APP_ROOT) + 1));
        if (backup_skip($rel) || !$f->isFile() || !$f->isReadable()) {
            continue;
        }
        $list[$rel] = $f->getPathname();
        $bytes += $f->getSize();
    }
    $total = count($list);
    $free = (float)@disk_free_space($dir);
    if ($free && $free < $bytes * 1.1 + 200 * 1048576) {
        $fail(sprintf('Espaço em disco insuficiente (livre: %.1f GB, necessário: %.1f GB).', $free / 1073741824, $bytes * 1.1 / 1073741824));
    }
    $update(['percent' => 6, 'step' => "Compactando $total arquivos...", 'files' => $total, 'tables' => $tables, 'songs' => $songs, 'db_size' => filesize($sql)]);

    // 3. ZIP
    $zip = new ZipArchive();
    if ($zip->open($tmpZip, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) { $fail('Não foi possível criar o arquivo ZIP.'); }
    $stored = ['mp3', 'm4a', 'jpg', 'jpeg', 'png', 'webp', 'gif', 'woff2', 'zip', 'gz'];
    foreach ($list as $rel => $abs) {
        $zip->addFile($abs, $rel);
        if (in_array(strtolower(pathinfo($rel, PATHINFO_EXTENSION)), $stored, true)) {
            $zip->setCompressionName($rel, ZipArchive::CM_STORE); // já comprimidos: mais rápido
        }
    }
    $zip->addFile($sql, '_backup/banco-de-dados.sql');
    $zip->addFromString('_backup/versao.txt', APP_VERSION . "\r\n");
    $zip->addFromString('_backup/LEIA-ME.txt', implode("\r\n", [
        'Backup do Louvor Player ' . APP_VERSION,
        'Criado em: ' . date('d/m/Y H:i:s', strtotime($meta['created_at'])) . ' por ' . ($meta['created_by_name'] ?? '?'),
        $meta['note'] ? 'Descrição: ' . $meta['note'] : '',
        '',
        'Conteúdo:',
        '  - Todos os arquivos do site (código, músicas, capas, avatares, configurações).',
        "  - _backup/banco-de-dados.sql — banco \"$dbName\" ($tables tabelas, $songs músicas).",
        '',
        'Como restaurar:',
        '  1. Copie os arquivos para a pasta do site.',
        "  2. Importe o banco:  mysql -u USUARIO -p $dbName < _backup/banco-de-dados.sql",
        '  3. Confira config/bd.php (usuário e senha do banco).',
        '',
        'ATENÇÃO: contém senhas e dados pessoais. Guarde em local seguro.',
    ]));
    $last = 0;
    $zip->registerProgressCallback(0.02, static function (float $r) use ($update, &$last, $total): void {
        $pct = 6 + (int)floor($r * 92);
        if ($pct > $last) { $last = $pct; $update(['percent' => min(98, $pct), 'step' => sprintf('Compactando arquivos (%d de %d)...', (int)round($r * $total), $total)]); }
    });
    if (!$zip->close()) { $fail('Falha ao gravar o arquivo ZIP: ' . $zip->getStatusString()); }

    // 4. Verificação e conclusão
    $check = new ZipArchive();
    if ($check->open($tmpZip, ZipArchive::CHECKCONS) !== true || $check->locateName('_backup/banco-de-dados.sql') === false) {
        $fail('O arquivo gerado não passou na verificação de integridade.');
    }
    $check->close();
    rename($tmpZip, $zipPath);
    @unlink($sql);
    $update(['status' => 'done', 'percent' => 100, 'step' => 'Concluído', 'size' => filesize($zipPath), 'finished_at' => date('c')]);
    backup_prune();
} catch (Throwable $e) {
    $fail('Erro inesperado: ' . $e->getMessage());
}
