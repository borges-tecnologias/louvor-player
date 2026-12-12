<?php
/**
 * Atualização do Louvor Player pelo painel: o administrador envia o pacote
 * louvor-player-x.x.x.zip (gerado por bin/package.php) e o bin/update.php aplica:
 * confere permissões, faz backup automático, copia os arquivos novos e aplica as migrações do banco.
 * Nunca toca nos dados desta instalação (config, músicas, capas, backups).
 */
declare(strict_types=1);

/** Arquivos/pastas desta instalação que a atualização nunca substitui. */
function update_protected(string $rel): bool
{
    $top = explode('/', $rel)[0];
    return in_array($top, ['uploads', 'storage', 'temp', '.git', 'node_modules'], true)
        || in_array($rel, ['config/bd.php', 'config/backup.php', 'config/youtube-cookies.php', '.user.ini', 'install.lock', 'uninstall.php'], true)
        || str_starts_with($rel, '_backup/');
}

function update_zip_path(): string { return backup_dir() . '/update.zip'; }
function update_state_path(): string { return backup_dir() . '/update.json'; }

function update_state(): ?array
{
    $p = update_state_path();
    $s = is_file($p) ? json_decode((string)file_get_contents($p), true) : null;
    if (is_array($s) && ($s['status'] ?? '') === 'running' && strtotime((string)($s['updated_at'] ?? '')) < time() - 600) {
        $s['status'] = 'error';
        $s['error'] = 'A atualização foi interrompida. Se algo ficou inconsistente, restaure o backup automático criado antes dela.';
        update_write($s);
    }
    return is_array($s) ? $s : null;
}

function update_write(array $s): void
{
    $s['updated_at'] = date('c');
    file_put_contents(update_state_path(), json_encode($s, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT), LOCK_EX);
}

/**
 * Lê e valida um pacote. Aceita os arquivos na raiz do ZIP ou dentro de uma pasta única
 * (louvor-player-x.x.x/). Retorna versão, prefixo e a lista de arquivos a copiar.
 * @throws RuntimeException com mensagem para o usuário
 */
function update_inspect(string $zipFile): array
{
    $zip = new ZipArchive();
    if ($zip->open($zipFile, ZipArchive::CHECKCONS) !== true) {
        throw new RuntimeException('O arquivo enviado não é um ZIP válido (ou está corrompido).');
    }
    try {
        if ($zip->locateName('_backup/banco-de-dados.sql') !== false) {
            throw new RuntimeException('Este arquivo é um backup, não um pacote de atualização. Para voltar um backup, use a aba Backup → Restaurar.');
        }
        $prefix = null;
        for ($i = 0; $i < $zip->numFiles; $i++) {
            $n = (string)$zip->getNameIndex($i);
            if (preg_match('#^(?:([^/]+)/)?app/bootstrap\.php$#', $n, $m)) {
                $prefix = isset($m[1]) && $m[1] !== '' ? $m[1] . '/' : '';
                break;
            }
        }
        if ($prefix === null) {
            throw new RuntimeException('Este ZIP não é um pacote do Louvor Player (não contém app/bootstrap.php).');
        }
        $boot = (string)$zip->getFromName($prefix . 'app/bootstrap.php');
        if (!preg_match("/define\\(\\s*'APP_VERSION'\\s*,\\s*'([^']+)'/", $boot, $m)) {
            throw new RuntimeException('Não foi possível identificar a versão deste pacote.');
        }
        $version = $m[1];
        $files = [];
        $size = 0;
        for ($i = 0; $i < $zip->numFiles; $i++) {
            $st = $zip->statIndex($i);
            $n = (string)$st['name'];
            if ($prefix !== '' && !str_starts_with($n, $prefix)) {
                continue;
            }
            $rel = substr($n, strlen($prefix));
            if ($rel === '' || str_ends_with($rel, '/') || str_contains($rel, '..') || str_starts_with($rel, '/') || str_contains($rel, "\0")) {
                continue;
            }
            if (update_protected($rel)) {
                continue;
            }
            $files[] = $rel;
            $size += (int)$st['size'];
        }
        foreach (['api.php', 'index.php', 'app/bootstrap.php'] as $need) {
            if (!in_array($need, $files, true)) {
                throw new RuntimeException("Pacote incompleto: falta $need.");
            }
        }
        $changelog = (string)($zip->getFromName($prefix . 'docs/CHANGELOG.md') ?: '');
    } finally {
        $zip->close();
    }
    return ['version' => $version, 'prefix' => $prefix, 'files' => $files, 'bytes' => $size, 'changelog' => update_changelog_since($changelog, APP_VERSION, $version)];
}

/** Trechos do CHANGELOG do pacote entre a versão instalada (exclusive) e a do pacote (inclusive). */
function update_changelog_since(string $md, string $from, string $to): array
{
    $out = [];
    $parts = preg_split('/^## +/m', $md) ?: [];
    array_shift($parts);
    foreach ($parts as $p) {
        if (!preg_match('/^(\d+\.\d+\.\d+[\w.-]*)\s*(?:[—–-]\s*(.+))?$/mu', strtok($p, "\n"), $m)) {
            continue;
        }
        $v = $m[1];
        // Numeração antiga (2.x/3.x) é anterior à 1.0.0.
        $old = static fn(string $x): bool => version_compare($x, '2', '>=');
        $newer = $old($from) ? !$old($v) : (version_compare($v, $from, '>') && !$old($v));
        if ($newer && version_compare($v, $to, '<=')) {
            $body = trim(substr($p, strlen(strtok($p, "\n"))));
            $out[] = ['version' => $v, 'date' => trim($m[2] ?? ''), 'text' => mb_substr($body, 0, 6000)];
        }
    }
    return array_slice($out, 0, 15);
}

/** Até 8 arquivos que o PHP não conseguiria gravar (vazio = tudo certo). */
function update_blocked(array $files): array
{
    $blocked = [];
    foreach ($files as $rel) {
        $dst = APP_ROOT . '/' . $rel;
        if (file_exists($dst)) {
            if (!is_writable($dst)) $blocked[] = $rel;
        } else {
            $dir = dirname($dst);
            while (!is_dir($dir) && $dir !== APP_ROOT) $dir = dirname($dir);
            if (!is_writable($dir)) $blocked[] = $rel;
        }
        if (count($blocked) >= 8) break;
    }
    return $blocked;
}

/** O que a interface mostra sobre o pacote enviado. */
function update_public(?array $s): ?array
{
    if (!$s) return null;
    $v = $s['version'] ?? null;
    unset($s['files']);
    $s['version_cmp'] = backup_version_cmp($v);
    $s['current'] = APP_VERSION;
    return $s;
}
