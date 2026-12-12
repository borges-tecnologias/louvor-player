<?php
/**
 * Camada de banco de dados: conexão única (lazy) e consultas preparadas com
 * inferência automática de tipos. Todas as falhas viram exceções.
 */
declare(strict_types=1);
defined('APP_ROOT') || exit;

function db(): mysqli
{
    static $conn = null;
    if ($conn instanceof mysqli) {
        return $conn;
    }
    $db_host = $db_user = $db_pass = $db_name = '';
    $db_port = 0; // opcional em config/bd.php
    require APP_ROOT . '/config/bd.php';
    mysqli_report(MYSQLI_REPORT_ERROR | MYSQLI_REPORT_STRICT);
    $conn = new mysqli($db_host, $db_user, $db_pass, $db_name, (int)$db_port ?: null);
    $conn->set_charset('utf8mb4');
    $conn->query("SET time_zone = '" . date('P') . "'");
    return $conn;
}

/** Executa uma consulta preparada. Os tipos são inferidos dos valores. */
function q(string $sql, array $params = []): mysqli_stmt
{
    $stmt = db()->prepare($sql);
    if ($params) {
        $types = '';
        $values = [];
        foreach ($params as $p) {
            if (is_bool($p)) {
                $types .= 'i';
                $values[] = $p ? 1 : 0;
            } elseif (is_int($p)) {
                $types .= 'i';
                $values[] = $p;
            } elseif (is_float($p)) {
                $types .= 'd';
                $values[] = $p;
            } else {
                $types .= 's';
                $values[] = $p === null ? null : (string)$p;
            }
        }
        $stmt->bind_param($types, ...$values);
    }
    $stmt->execute();
    return $stmt;
}

function q_all(string $sql, array $params = []): array
{
    $stmt = q($sql, $params);
    $res = $stmt->get_result();
    $rows = $res ? $res->fetch_all(MYSQLI_ASSOC) : [];
    $stmt->close();
    return $rows;
}

function q_one(string $sql, array $params = []): ?array
{
    $stmt = q($sql, $params);
    $res = $stmt->get_result();
    $row = $res ? $res->fetch_assoc() : null;
    $stmt->close();
    return $row ?: null;
}

function q_val(string $sql, array $params = []): mixed
{
    $row = q_one($sql, $params);
    return $row ? reset($row) : null;
}

/** Executa INSERT/UPDATE/DELETE e devolve o número de linhas afetadas. */
function q_exec(string $sql, array $params = []): int
{
    $stmt = q($sql, $params);
    $affected = $stmt->affected_rows;
    $stmt->close();
    return max(0, (int)$affected);
}

function q_insert(string $sql, array $params = []): int
{
    $stmt = q($sql, $params);
    $id = (int)db()->insert_id;
    $stmt->close();
    return $id;
}

/** Executa um bloco em transação; desfaz tudo se algo lançar exceção. */
function db_transaction(callable $fn): mixed
{
    $conn = db();
    $conn->begin_transaction();
    try {
        $result = $fn();
        $conn->commit();
        return $result;
    } catch (Throwable $e) {
        $conn->rollback();
        throw $e;
    }
}

/** Gera "?, ?, ?" para cláusulas IN. */
function placeholders(int $count): string
{
    return implode(', ', array_fill(0, max(1, $count), '?'));
}

/** Converte uma lista qualquer em inteiros positivos únicos. */
function int_list(mixed $values, int $max = 5000): array
{
    if (!is_array($values)) {
        $values = $values === null || $values === '' ? [] : [$values];
    }
    $out = [];
    foreach ($values as $v) {
        $i = (int)$v;
        if ($i > 0) {
            $out[$i] = $i;
        }
        if (count($out) >= $max) {
            break;
        }
    }
    return array_values($out);
}
