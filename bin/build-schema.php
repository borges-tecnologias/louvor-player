<?php
/**
 * Gera database/schema.sql (instalação limpa) a partir da ESTRUTURA do banco atual.
 * Não copia nenhum dado — só a estrutura, a categoria padrão e o registro das migrações.
 * Uso (desenvolvedor): php bin/build-schema.php
 */
declare(strict_types=1);
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require dirname(__DIR__) . '/app/bootstrap.php';

$out = [];
$out[] = '-- Louvor Player — esquema para instalação limpa (versão ' . APP_VERSION . ')';
$out[] = '-- Compatível com MySQL 5.7+/8.x e MariaDB 10.3+. Gerado por bin/build-schema.php — não edite à mão.';
$out[] = '';
$out[] = 'SET NAMES utf8mb4;';
$out[] = 'SET FOREIGN_KEY_CHECKS=0;';
$out[] = "SET SQL_MODE='NO_AUTO_VALUE_ON_ZERO';";
$out[] = '';
$fks = [];
$tables = [];
foreach (q_all("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'") as $r) {
    $tables[] = array_values($r)[0];
}
sort($tables);
foreach ($tables as $t) {
    $create = db()->query("SHOW CREATE TABLE `$t`")->fetch_row()[1];
    $create = preg_replace('/\s+AUTO_INCREMENT=\d+/', '', $create) ?? $create; // contadores zerados
    [$create, $tableFks] = backup_split_foreign_keys($create);
    foreach ($tableFks as $fk) {
        $fks[] = "ALTER TABLE `$t` ADD $fk;";
    }
    $out[] = backup_portable_sql(str_replace('CREATE TABLE ', 'CREATE TABLE IF NOT EXISTS ', $create)) . ';';
    $out[] = '';
}
$out[] = '-- Dados iniciais';
$out[] = "INSERT INTO `categories` (`name`) SELECT 'Indefinida' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `categories` WHERE `name` = 'Indefinida');";
foreach (glob(APP_ROOT . '/database/migrations/*.sql') ?: [] as $m) {
    $v = basename($m, '.sql');
    $out[] = "INSERT IGNORE INTO `schema_migrations` (`version`) VALUES ('$v');";
}
$out[] = '';
$out[] = '-- Chaves estrangeiras (no fim: funciona em qualquer ordem)';
array_push($out, ...$fks);
$out[] = '';
$out[] = 'SET FOREIGN_KEY_CHECKS=1;';
file_put_contents(APP_ROOT . '/database/schema.sql', implode("\n", $out) . "\n");
echo 'database/schema.sql gerado: ' . count($tables) . ' tabelas, ' . count($fks) . " chaves estrangeiras.\n";
