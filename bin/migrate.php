<?php
/**
 * Aplica as migrações pendentes de database/migrations (em ordem alfabética).
 * Uso: php bin/migrate.php [--status]
 */
declare(strict_types=1);
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require dirname(__DIR__) . '/app/bootstrap.php';

db()->query('CREATE TABLE IF NOT EXISTS schema_migrations (
    version VARCHAR(120) NOT NULL PRIMARY KEY,
    applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');

$applied = array_column(q_all('SELECT version FROM schema_migrations'), 'version', 'version');
$files = glob(APP_ROOT . '/database/migrations/*.sql') ?: [];
sort($files);

$statusOnly = in_array('--status', $argv, true);
$pending = 0;
foreach ($files as $file) {
    $version = basename($file, '.sql');
    if (isset($applied[$version])) {
        echo "  ✓ $version\n";
        continue;
    }
    $pending++;
    if ($statusOnly) {
        echo "  • $version (pendente)\n";
        continue;
    }
    echo "  → aplicando $version ... ";
    $sql = (string)file_get_contents($file);
    $conn = db();
    $conn->multi_query($sql);
    do {
        if ($res = $conn->store_result()) {
            $res->free();
        }
    } while ($conn->more_results() && $conn->next_result());
    q_exec('INSERT INTO schema_migrations (version) VALUES (?)', [$version]);
    echo "ok\n";
}
echo $pending === 0 ? "Banco de dados atualizado.\n" : ($statusOnly ? "$pending pendente(s).\n" : "Concluído.\n");
