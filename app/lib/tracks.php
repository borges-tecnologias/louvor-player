<?php
/**
 * Consultas e formatação de faixas, compartilhadas por todos os endpoints.
 */
declare(strict_types=1);
defined('APP_ROOT') || exit;

/** Regra única de visibilidade: pública, minha, ou enviada por um administrador. */
const TRACK_VISIBLE_SQL = '(s.visibility_status = 1 OR s.user_id = ?)'; // pendentes/privadas: só o dono vê (admins aprovam em Administração)

/** SELECT base: favoritos e letra via LEFT JOIN (bem mais rápido que subconsultas). Parâmetro: user_id. */
function track_select_sql(): string
{
    return "SELECT s.id, s.title, s.artist, s.album, s.category, s.category_id, s.duration, s.play_count,
                   s.cover_art, s.uploaded_at, s.user_id, s.visibility_status,
                   s.loudness, s.intro_end, s.outro_start,
                   (uf.song_id IS NOT NULL) AS is_favorited,
                   (l.song_id IS NOT NULL AND CHAR_LENGTH(TRIM(l.lyric_text)) > 0) AS has_lyrics,
                   DATE_FORMAT(s.uploaded_at, '%d/%m/%Y') AS date_added
            FROM songs s
            LEFT JOIN users u ON u.id = s.user_id
            LEFT JOIN user_favorites uf ON uf.song_id = s.id AND uf.user_id = ?
            LEFT JOIN lyrics l ON l.song_id = s.id";
}

/** Formato canônico de faixa da API (chaves em português mantidas por compatibilidade). */
function format_track(array $row): array
{
    $id = (int)$row['id'];
    $seed = artwork_seed((string)$row['artist'], (string)$row['title']);
    $base = base_url();
    $ownerId = isset($row['user_id']) ? (int)$row['user_id'] : null;
    return [
        'id'            => $id,
        'titulo'        => $row['title'],
        'artista'       => $row['artist'],
        'album'         => $row['album'] ?? 'Álbum Desconhecido',
        'categoria'     => $row['category'] ?? 'Indefinida',
        'categoria_id'  => isset($row['category_id']) ? (int)$row['category_id'] : null,
        'duracao'       => isset($row['duration']) ? (float)$row['duration'] : 0.0,
        'play_count'    => (int)($row['play_count'] ?? 0),
        'favorita'      => !empty($row['is_favorited']),
        'tem_letra'     => !empty($row['has_lyrics']),
        'cover_art'     => absolute_url($row['cover_art'] ?? null),
        'artwork_seed'  => sprintf('%08x', $seed),
        'artwork'       => $row['cover_art'] ? absolute_url($row['cover_art']) : "$base/api.php?action=artwork&seed=" . sprintf('%08x', $seed),
        'loudness'      => isset($row['loudness']) ? (float)$row['loudness'] : null,
        'intro_end'     => isset($row['intro_end']) ? (float)$row['intro_end'] : null,
        'outro_start'   => isset($row['outro_start']) ? (float)$row['outro_start'] : null,
        'owner_id'      => $ownerId,
        'pode_editar'   => can_manage_song($ownerId),
        'visibilidade'  => (int)($row['visibility_status'] ?? 1),
        'url_stream'    => "$base/api.php?action=track_stream&id=$id",
        'url_download'  => "$base/api.php?action=track_download&id=$id",
        'uploaded_at'   => $row['uploaded_at'] ?? null,
        'date_added'    => $row['date_added'] ?? null,
    ];
}

/**
 * Formato legado (endpoints get_*): linha bruta de songs + campos novos.
 * Mantido para clientes antigos; o filepath nunca é exposto.
 */
function format_track_legacy(array $row, ?string $playlistName = null): array
{
    $t = format_track($row);
    return $t + [
        'title'         => $row['title'],
        'artist'        => $row['artist'],
        'category'      => $row['category'] ?? 'Indefinida',
        'duration'      => (float)($row['duration'] ?? 0),
        'is_favorited'  => !empty($row['is_favorited']) ? 1 : 0,
        'playlist_name' => $playlistName ?? '-',
    ];
}

/** Busca faixas visíveis com filtros opcionais. */
function find_tracks(array $opts = []): array
{
    $uid = Ctx::$userId;
    $join = '';
    $joinParams = [];
    $where = [TRACK_VISIBLE_SQL];
    $params = [$uid];
    $order = 's.uploaded_at DESC, s.id DESC';
    $limit = '';

    $playlist = (string)($opts['playlist_id'] ?? '');
    if ($playlist === 'recently_added') {
        $limit = ' LIMIT 25';
    } elseif ($playlist === 'most_played') {
        $order = 's.play_count DESC, s.title ASC';
        $limit = ' LIMIT 25';
    } elseif ($playlist === 'unassigned') {
        $where[] = 'NOT EXISTS (SELECT 1 FROM playlist_songs ps_u INNER JOIN playlists p_u ON p_u.id = ps_u.playlist_id WHERE ps_u.song_id = s.id AND p_u.user_id = ?)';
        $params[] = $uid;
        $order = 's.artist ASC, s.title ASC';
    } elseif (ctype_digit($playlist) && (int)$playlist > 0) {
        // Apenas playlists do próprio usuário; a ordem é a definida por ele.
        $join = ' INNER JOIN playlist_songs ps_f ON ps_f.song_id = s.id AND ps_f.playlist_id = ?
                  INNER JOIN playlists p_f ON p_f.id = ps_f.playlist_id AND p_f.user_id = ?';
        $joinParams = [(int)$playlist, $uid];
        $order = 'ps_f.song_order ASC, ps_f.id ASC';
    }

    $cat = (string)($opts['category_id'] ?? '');
    if ($cat !== '') {
        if (ctype_digit($cat)) {
            $where[] = '(s.category_id = ? OR (s.category_id IS NULL AND s.category = (SELECT name FROM categories WHERE id = ? LIMIT 1)))';
            array_push($params, (int)$cat, (int)$cat);
        } else {
            $where[] = 's.category = ?';
            $params[] = $cat;
        }
    }

    if (!empty($opts['category_name'])) {
        $where[] = 's.category = ?';
        $params[] = (string)$opts['category_name'];
        $order = 's.title ASC';
    }

    $search = trim((string)($opts['search'] ?? ''));
    if ($search !== '') {
        $like = '%' . addcslashes($search, '%_\\') . '%';
        // Busca também dentro das letras (a collation do banco ignora acentos e maiúsculas).
        $where[] = '(s.title LIKE ? OR s.artist LIKE ? OR s.album LIKE ? OR l.lyric_text LIKE ?)';
        array_push($params, $like, $like, $like, $like);
        $order = 's.title ASC';
    }

    if (!empty($opts['artist_initial'])) {
        $where[] = 's.artist LIKE ?';
        $params[] = addcslashes((string)$opts['artist_initial'], '%_\\') . '%';
        $order = 's.artist ASC, s.title ASC';
    }

    if (!empty($opts['mine'])) {
        $where[] = 's.user_id = ?';
        $params[] = $uid;
    }
    if (!empty($opts['hide_favorites'])) {
        $where[] = 'uf.song_id IS NULL';
    }
    if (!empty($opts['only_favorites'])) {
        $where[] = 'uf.song_id IS NOT NULL';
        $order = 's.title ASC';
    }
    if (!empty($opts['ids'])) {
        $ids = int_list($opts['ids']);
        $where[] = 's.id IN (' . placeholders(count($ids)) . ')';
        array_push($params, ...$ids);
    }
    if (!empty($opts['not_in_playlist'])) {
        $where[] = 'NOT EXISTS (SELECT 1 FROM playlist_songs ps_n WHERE ps_n.song_id = s.id AND ps_n.playlist_id = ?)';
        $params[] = (int)$opts['not_in_playlist'];
        $order = 's.artist ASC, s.title ASC';
    }

    $sql = track_select_sql() . $join . ' WHERE ' . implode(' AND ', $where) . " ORDER BY $order" . $limit;
    // Ordem dos parâmetros: SELECT (uf.user_id) → JOIN → WHERE
    return q_all($sql, array_merge([$uid], $joinParams, $params));
}

function find_track(int $id, bool $mustBeVisible = true): ?array
{
    $sql = track_select_sql() . ' WHERE s.id = ?' . ($mustBeVisible ? ' AND ' . TRACK_VISIBLE_SQL : '') . ' LIMIT 1';
    $params = $mustBeVisible ? [Ctx::$userId, $id, Ctx::$userId] : [Ctx::$userId, $id];
    return q_one($sql, $params);
}

/** Resolve categoria por id ou nome; cai em "Indefinida". Retorna [id|null, nome]. */
function resolve_category(?int $id, ?string $name): array
{
    $row = null;
    if ($id) {
        $row = q_one('SELECT id, name FROM categories WHERE id = ? LIMIT 1', [$id]);
    }
    if (!$row && $name !== null && $name !== '') {
        $row = q_one('SELECT id, name FROM categories WHERE name = ? LIMIT 1', [$name]);
    }
    if (!$row) {
        $row = q_one("SELECT id, name FROM categories WHERE name = 'Indefinida' LIMIT 1");
    }
    return $row ? [(int)$row['id'], (string)$row['name']] : [null, 'Indefinida'];
}

function user_owns_playlist(int $playlistId, ?int $userId = null): bool
{
    return (bool)q_val('SELECT 1 FROM playlists WHERE id = ? AND user_id = ? LIMIT 1', [$playlistId, $userId ?? Ctx::$userId]);
}

/** Adiciona faixas ao fim da playlist, ignorando duplicadas. Retorna quantas entraram. */
function playlist_append(int $playlistId, array $songIds): int
{
    $songIds = int_list($songIds);
    if (!$songIds) {
        return 0;
    }
    $next = (int)q_val('SELECT COALESCE(MAX(song_order), -1) + 1 FROM playlist_songs WHERE playlist_id = ?', [$playlistId]);
    $added = 0;
    foreach ($songIds as $sid) {
        $added += q_exec('INSERT IGNORE INTO playlist_songs (playlist_id, song_id, song_order) SELECT ?, id, ? FROM songs WHERE id = ?', [$playlistId, $next, $sid]);
        $next++;
    }
    return $added;
}
