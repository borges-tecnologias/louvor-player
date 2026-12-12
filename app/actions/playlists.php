<?php
/** Playlists do usuário (+ listas inteligentes). */
declare(strict_types=1);
defined('APP_ROOT') || exit;

function list_playlists(): array
{
    $visible = (int)q_val('SELECT COUNT(*) FROM songs s LEFT JOIN users u ON u.id = s.user_id WHERE ' . TRACK_VISIBLE_SQL, [Ctx::$userId]);
    $smart = min(25, $visible);
    $list = [
        ['id' => 'recently_added', 'name' => 'Adicionadas Recentemente', 'track_count' => $smart, 'is_smart' => true],
        ['id' => 'most_played', 'name' => 'Mais Tocadas', 'track_count' => $smart, 'is_smart' => true],
    ];
    $rows = q_all(
        'SELECT p.id, p.name, p.created_at, COUNT(ps.id) AS track_count, COALESCE(SUM(s.duration), 0) AS total_duration,
                SUBSTRING_INDEX(GROUP_CONCAT(ps.song_id ORDER BY ps.song_order, ps.id), ",", 4) AS preview_ids
         FROM playlists p
         LEFT JOIN playlist_songs ps ON ps.playlist_id = p.id
         LEFT JOIN songs s ON s.id = ps.song_id
         WHERE p.user_id = ?
         GROUP BY p.id, p.name, p.created_at
         ORDER BY p.name',
        [Ctx::$userId]
    );
    foreach ($rows as $r) {
        $list[] = [
            'id'             => (int)$r['id'],
            'name'           => $r['name'],
            'track_count'    => (int)$r['track_count'],
            'total_duration' => round((float)$r['total_duration']),
            'preview_ids'    => $r['preview_ids'] ? array_map('intval', explode(',', (string)$r['preview_ids'])) : [],
            'is_smart'       => false,
            'created_at'     => $r['created_at'],
        ];
    }
    return $list;
}

function require_own_playlist(int $id): void
{
    if ($id <= 0 || !user_owns_playlist($id)) {
        fail('Playlist não encontrada ou sem permissão de acesso.', 403);
    }
}

route('playlists', fn() => ok(list_playlists()));
route('get_playlists', fn() => ok(q_all('SELECT id, name FROM playlists WHERE user_id = ? ORDER BY name', [Ctx::$userId])));

route('get_playlist_songs', function (): void {
    $id = query_int('id');
    require_own_playlist($id);
    ok(array_map(static fn($r) => format_track_legacy($r), find_tracks(['playlist_id' => (string)$id])));
});

route('get_library_structure', function (): void {
    $out = [];
    foreach (q_all('SELECT id, name FROM playlists WHERE user_id = ? ORDER BY name', [Ctx::$userId]) as $pl) {
        $songs = array_map(static fn($r) => ['id' => (int)$r['id'], 'title' => $r['title'], 'artist' => $r['artist'], 'is_favorited' => (int)$r['is_favorited']],
            find_tracks(['playlist_id' => (string)$pl['id']]));
        $out[] = ['id' => (int)$pl['id'], 'name' => $pl['name'], 'songs' => $songs];
    }
    ok($out);
});

$create = function (): void {
    $name = input_str('name', '', null, 120);
    if ($name === '') {
        fail('O nome não pode estar vazio.', 422);
    }
    $id = q_insert('INSERT INTO playlists (name, user_id) VALUES (?, ?)', [$name, Ctx::$userId]);
    $ids = int_list(input(['track_ids', 'song_ids'], []));
    if ($ids) {
        playlist_append($id, $ids);
    }
    json_out(['success' => true, 'message' => 'Playlist criada!', 'id' => $id, 'name' => $name, 'data' => ['id' => $id, 'name' => $name]]);
};
route('create_playlist', $create, ['methods' => ['POST']]);
route('playlist_create', $create, ['methods' => ['POST']]);

route('rename_playlist', function (): void {
    $id = input_int('playlist_id');
    require_own_playlist($id);
    $name = input_str(['new_name', 'name'], '', null, 120);
    if ($name === '') {
        fail('Informe o novo nome.', 422);
    }
    q_exec('UPDATE playlists SET name = ? WHERE id = ? AND user_id = ?', [$name, $id, Ctx::$userId]);
    ok(['id' => $id, 'name' => $name], 'Playlist renomeada!');
}, ['methods' => ['POST']]);

route('delete_playlist', function (): void {
    $id = input_int('playlist_id');
    require_own_playlist($id);
    q_exec('DELETE FROM playlists WHERE id = ? AND user_id = ?', [$id, Ctx::$userId]);
    ok(['id' => $id], 'Playlist excluída.');
}, ['methods' => ['POST', 'DELETE']]);

$add = function (): void {
    $id = input_int('playlist_id');
    require_own_playlist($id);
    $ids = int_list(input(['track_ids', 'song_ids'], input(['track_id', 'song_id'])));
    if (!$ids) {
        fail('Selecione pelo menos uma música.', 422);
    }
    $added = db_transaction(static fn() => playlist_append($id, $ids));
    ok(['playlist_id' => $id, 'added_count' => $added], $added === 0 ? 'As músicas já estavam na playlist.' : "$added música(s) adicionada(s) à playlist.");
};
route('playlist_add_tracks', $add, ['methods' => ['POST']]);
route('add_songs_to_playlist', $add, ['methods' => ['POST']]);

/** Legado: alterna (adiciona/remove) uma música na playlist. */
route('add_song_to_playlist', function (): void {
    $id = input_int('playlist_id');
    $song = input_int('song_id');
    require_own_playlist($id);
    if (q_exec('DELETE FROM playlist_songs WHERE playlist_id = ? AND song_id = ?', [$id, $song]) > 0) {
        ok(['in_playlist' => false], 'Música removida da playlist.');
    }
    playlist_append($id, [$song]);
    ok(['in_playlist' => true], 'Música adicionada à playlist!');
}, ['methods' => ['POST']]);

$remove = function (): void {
    $id = input_int('playlist_id');
    require_own_playlist($id);
    $ids = int_list(input(['track_ids', 'song_ids'], input(['track_id', 'song_id'])));
    if (!$ids) {
        fail('Selecione pelo menos uma música.', 422);
    }
    $removed = q_exec('DELETE FROM playlist_songs WHERE playlist_id = ? AND song_id IN (' . placeholders(count($ids)) . ')', array_merge([$id], $ids));
    ok(['playlist_id' => $id, 'removed_count' => $removed], "$removed música(s) removida(s) da playlist.");
};
route('playlist_remove_track', $remove, ['methods' => ['POST']]);
route('remove_songs_from_playlist', $remove, ['methods' => ['POST']]);

$reorder = function (): void {
    $id = input_int('playlist_id');
    require_own_playlist($id);
    $ids = int_list(input(['song_ids', 'track_ids'], []));
    if (!$ids) {
        fail('Lista de músicas vazia.', 422);
    }
    db_transaction(function () use ($id, $ids) {
        foreach ($ids as $order => $sid) {
            q_exec('UPDATE playlist_songs SET song_order = ? WHERE playlist_id = ? AND song_id = ?', [$order, $id, $sid]);
        }
    });
    ok(null, 'Ordem da playlist atualizada!');
};
route('update_playlist_order', $reorder, ['methods' => ['POST']]);
route('playlist_reorder', $reorder, ['methods' => ['POST']]);
