<?php
/**
 * Gera o pacote de distribuição (ZIP) para instalar em outros servidores.
 * NUNCA inclui dados desta instalação: config/bd.php, cookies, músicas, capas, avatares, backups.
 * Uso: php bin/package.php [arquivo-de-saida.zip]
 */
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require dirname(__DIR__) . '/app/bootstrap.php';

// Esquema do banco sempre atualizado com a estrutura atual.
passthru(escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(APP_ROOT . '/bin/build-schema.php'));

$exclude = static function (string $rel): bool {
    $top = explode('/', $rel)[0];
    return in_array($top, ['storage', 'temp', 'uploads', '.git', 'node_modules'], true)
        || in_array($rel, ['config/bd.php', 'config/backup.php', 'config/youtube-cookies.php', '.user.ini', 'install.lock', 'uninstall.php'], true)
        || str_ends_with($rel, '.part') || str_ends_with($rel, '.log') || str_ends_with($rel, '.zip')
        || basename($rel) === '.DS_Store';
};
$name = 'louvor-player-' . APP_VERSION;
$out = $argv[1] ?? ((is_writable(dirname(APP_ROOT)) ? dirname(APP_ROOT) : sys_get_temp_dir()) . "/$name.zip");
@unlink($out);
$zip = new ZipArchive();
if ($zip->open($out, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
    fwrite(STDERR, "Não foi possível criar $out\n");
    exit(1);
}
$n = 0;
$it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator(APP_ROOT, FilesystemIterator::SKIP_DOTS));
foreach ($it as $f) {
    $rel = str_replace('\\', '/', substr($f->getPathname(), strlen(APP_ROOT) + 1));
    if (!$f->isFile() || $exclude($rel) || !$f->isReadable()) {
        continue;
    }
    $zip->addFile($f->getPathname(), "$name/$rel");
    $n++;
}
// Pastas de dados vazias (o instalador também as cria).
foreach (['uploads/musicas', 'uploads/covers', 'uploads/avatars', 'uploads/artwork', 'uploads/logs', 'temp', 'storage'] as $d) {
    $zip->addFromString("$name/$d/index.html", '');
}
$zip->addFromString("$name/LEIA-ME-INSTALACAO.txt", implode("\r\n", [
    'Louvor Player — versão ' . APP_VERSION . ' • Borges Tecnologias',
    '',
    'INSTALAÇÃO NOVA',
    '  1. Envie o conteúdo desta pasta para o servidor (raiz do site ou uma subpasta).',
    '  2. Crie um banco MySQL ou MariaDB e um usuário com acesso a ele (ex.: aaPanel → Banco de dados).',
    '  3. Abra no navegador: https://seusite/install.php (ou https://seusite/subpasta/install.php).',
    '  4. Informe o banco, crie o administrador e clique em Instalar.',
    '  5. Apague o arquivo install.php do servidor.',
    '',
    'ATUALIZAÇÃO (já instalado)',
    '  1. Envie os arquivos novos por cima dos antigos. O pacote NÃO contém config/bd.php,',
    '     então a configuração do banco existente é preservada (assim como músicas, capas e backups).',
    '  2. Abra https://seusite/install.php, entre com um administrador e clique em Atualizar',
    '     (aplica as atualizações do banco sem apagar dados).',
    '  3. Apague o arquivo install.php do servidor.',
    '',
    'REQUISITOS',
    '  PHP 8.1+ com mysqli, gd, zip, curl e mbstring; MySQL 5.7+/8.x ou MariaDB 10.3+.',
    '  Opcional: ffmpeg (converter áudios e importar do YouTube) e yt-dlp (importar do YouTube).',
    '  O usuário do PHP (ex.: www) precisa poder gravar na pasta do site.',
    '',
    'SEGURANÇA (recomendado no Nginx/aaPanel)',
    '  location ^~ /storage/ { deny all; }',
    '  location ~ ^/(app|bin|config|database)/ { deny all; }',
]));
$zip->close();
printf("Pacote criado: %s (%d arquivos, %.1f MB)\n", $out, $n, filesize($out) / 1048576);
