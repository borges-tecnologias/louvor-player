<?php
/** Biblioteca: faixas, letras, favoritos, edição e categorias. */
declare(strict_types=1);
defined('APP_ROOT') || exit;

function list_categories(): array
{
    $rows = q_all(
        'SELECT c.id, c.name, COUNT(v.id) AS track_count
         FROM categories c
         LEFT JOIN (SELECT s.id, s.category_id, s.category FROM songs s LEFT JOIN users u ON u.id = s.user_id WHERE ' . TRACK_VISIBLE_SQL . ') v
           ON (v.category_id = c.id OR (v.category_id IS NULL AND v.category = c.name))
         GROUP BY c.id, c.name ORDER BY c.name',
        [Ctx::$userId]
    );
    return array_map(static fn($r) => ['id' => (int)$r['id'], 'name' => $r['name'], 'track_count' => (int)$r['track_count']], $rows);
}

/* --- Faixas --------------------------------------------------------------- */
route('tracks', function (): void {
    $rows = find_tracks([
        'playlist_id'    => query_str('playlist_id', '', 30),
        'category_id'    => query_str('category_id', '', 30),
        'search'         => query_str('search', '', 120),
        'hide_favorites' => query_bool('hide_favorites'),
        'only_favorites' => query_bool('only_favorites'),
        'mine'           => query_bool('mine'),
        'ids'            => isset($_GET['ids']) ? explode(',', (string)$_GET['ids']) : null,
    ]);
    ok(array_map('format_track', $rows));
});

route('track', function (): void {
    $row = find_track(query_int('id')) ?? fail('Música não encontrada.', 404);
    ok(format_track($row));
});

/* Endpoints legados (mesmos dados, formato antigo + campos novos). */
$legacy = static fn(array $opts) => static function () use ($opts): void {
    $rows = find_tracks($opts);
    ok(array_map(static fn($r) => format_track_legacy($r), $rows));
};
route('get_all_music', $legacy([]));
route('get_my_songs', $legacy(['mine' => true]));
route('get_most_played', $legacy(['playlist_id' => 'most_played']));
route('get_recently_added', $legacy(['playlist_id' => 'recently_added']));
route('search_songs', function (): void {
    $term = query_str('term', '', 120);
    ok($term === '' ? [] : array_map(static fn($r) => format_track_legacy($r), find_tracks(['search' => $term])));
});
route('get_songs_by_artist_initial', function (): void {
    $initial = query_str('initial', '', 2);
    if (mb_strlen($initial) !== 1) {
        fail('Letra inicial inválida.', 400);
    }
    ok(array_map(static fn($r) => format_track_legacy($r), find_tracks(['artist_initial' => $initial])));
});
route('get_songs_by_category', function (): void {
    $name = query_str('name', '', 255) ?: fail('Nome da categoria não fornecido.', 400);
    ok(array_map(static fn($r) => format_track_legacy($r), find_tracks(['category_name' => $name])));
});
route('get_unassigned_songs', function (): void {
    ok(array_map(static fn($r) => ['id' => (int)$r['id'], 'title' => $r['title'], 'artist' => $r['artist']], find_tracks(['playlist_id' => 'unassigned'])));
});
route('get_songs_not_in_playlist', function (): void {
    $pid = query_int('playlist_id');
    if ($pid <= 0 || !user_owns_playlist($pid)) {
        fail('ID da playlist inválido.', 400);
    }
    ok(array_map(static fn($r) => ['id' => (int)$r['id'], 'title' => $r['title'], 'artist' => $r['artist']], find_tracks(['not_in_playlist' => $pid])));
});
route('get_all_library_songs', function (): void {
    $rows = q_all('SELECT DISTINCT s.id, s.title, s.artist FROM songs s
                   INNER JOIN playlist_songs ps ON ps.song_id = s.id
                   INNER JOIN playlists p ON p.id = ps.playlist_id AND p.user_id = ? ORDER BY s.title', [Ctx::$userId]);
    ok($rows);
});
route('get_file_size', function (): void {
    $id = query_int('id');
    $path = $id > 0 ? (string)q_val('SELECT filepath FROM songs WHERE id = ?', [$id]) : query_str('filepath', '', 255);
    $file = resolve_media_path($path) ?? fail('Arquivo não encontrado.', 404);
    $size = filesize($file);
    json_out(['success' => true, 'size_mb' => number_format($size / 1048576, 2), 'size_bytes' => $size]);
});

/* --- Letras --------------------------------------------------------------- */
route('lyrics', function (): void {
    $id = query_int('id') ?: query_int('song_id');
    if ($id <= 0) {
        fail('ID da música inválido.', 400);
    }
    $text = trim((string)q_val('SELECT lyric_text FROM lyrics WHERE song_id = ? LIMIT 1', [$id]));
    ok(['track_id' => $id, 'tem_letra' => $text !== '', 'letra' => $text]);
});
route('get_lyrics', function (): void {
    $id = query_int('song_id');
    if ($id <= 0) {
        fail('ID da música inválido.', 400);
    }
    ok(['lyric_text' => (string)q_val('SELECT lyric_text FROM lyrics WHERE song_id = ? LIMIT 1', [$id])]);
});
/** Grava a letra; vazia = remove a letra da música. */
function save_lyrics(int $songId, string $text): void
{
    $text = mb_substr(trim(str_replace(["\r\n", "\r"], "\n", $text)), 0, 60000);
    if ($text === '') {
        q_exec('DELETE FROM lyrics WHERE song_id = ?', [$songId]);
    } else {
        q_exec('INSERT INTO lyrics (song_id, lyric_text) VALUES (?, ?) ON DUPLICATE KEY UPDATE lyric_text = VALUES(lyric_text)', [$songId, $text]);
    }
}

route('update_lyrics', function (): void {
    $id = input_int('song_id');
    $owner = q_one('SELECT user_id FROM songs WHERE id = ?', [$id]) ?? fail('Música não encontrada.', 404);
    if (!can_manage_song($owner['user_id'] !== null ? (int)$owner['user_id'] : null)) {
        fail('Apenas quem enviou a música ou um administrador pode alterar a letra.', 403);
    }
    $text = input_str('lyric_text', '', null, 60000);
    save_lyrics($id, $text);
    ok(null, trim($text) === '' ? 'Letra removida.' : 'Letra salva com sucesso!');
}, ['methods' => ['POST']]);

/* --- Favoritos e reproduções ---------------------------------------------- */
route('favorite_toggle', function (): void {
    $id = input_int(['track_id', 'song_id']);
    if ($id <= 0 || !q_val('SELECT 1 FROM songs WHERE id = ?', [$id])) {
        fail('Música não encontrada.', 404);
    }
    $wanted = input('favorite');
    $exists = (bool)q_val('SELECT 1 FROM user_favorites WHERE user_id = ? AND song_id = ?', [Ctx::$userId, $id]);
    $makeFav = $wanted === null ? !$exists : filter_var($wanted, FILTER_VALIDATE_BOOLEAN);
    if ($makeFav && !$exists) {
        q_exec('INSERT IGNORE INTO user_favorites (user_id, song_id) VALUES (?, ?)', [Ctx::$userId, $id]);
    } elseif (!$makeFav && $exists) {
        q_exec('DELETE FROM user_favorites WHERE user_id = ? AND song_id = ?', [Ctx::$userId, $id]);
    }
    ok(['track_id' => $id, 'favorita' => $makeFav], $makeFav ? 'Adicionada aos favoritos.' : 'Removida dos favoritos.');
}, ['methods' => ['POST']]);

route('increment_play_count', function (): void {
    $id = input_int(['song_id', 'track_id']);
    if ($id > 0) {
        q_exec('UPDATE songs SET play_count = play_count + 1 WHERE id = ?', [$id]);
    }
    ok();
}, ['methods' => ['POST']]);

/* --- Edição de música ----------------------------------------------------- */
$updateSong = function (): void {
    $id = input_int(['song_id', 'track_id', 'id']);
    $song = q_one('SELECT id, user_id, title, artist, album, category FROM songs WHERE id = ?', [$id]) ?? fail('Música não encontrada.', 404);
    $canEdit = can_manage_song($song['user_id'] !== null ? (int)$song['user_id'] : null);

    $title = input_str(['title', 'titulo'], (string)$song['title'], null, 250);
    $artist = input_str(['artist', 'artista'], (string)$song['artist'], null, 250);
    $album = input_str('album', (string)$song['album'], null, 250);
    $catName = input_str(['category', 'categoria'], (string)$song['category'], null, 100);
    $catId = input_int(['category_id', 'categoria_id'], 0) ?: null;
    // A letra pode vir vazia de propósito (apagar a letra): não usar input(), que trata '' como ausente.
    $b = body();
    $lyrics = array_key_exists('lyrics', $b) ? (string)($b['lyrics'] ?? '') : (array_key_exists('letra', $b) ? (string)($b['letra'] ?? '') : null);
    $playlists = input('playlists');
    if ($title === '') {
        fail('O título é obrigatório.', 422);
    }

    $metaChanged = $title !== $song['title'] || $artist !== $song['artist'] || $album !== $song['album'] || $catName !== $song['category'] || $catId !== null || $lyrics !== null;
    $message = 'Música atualizada com sucesso!';

    db_transaction(function () use ($id, $canEdit, $metaChanged, $title, $artist, $album, $catName, $catId, $lyrics, $playlists, &$message) {
        if ($canEdit) {
            [$cid, $cname] = resolve_category($catId, $catName);
            q_exec('UPDATE songs SET title = ?, artist = ?, album = ?, category = ?, category_id = ? WHERE id = ?', [$title, $artist, $album ?: 'Single', $cname, $cid, $id]);
            if ($lyrics !== null) {
                save_lyrics($id, (string)$lyrics);
            }
        } elseif ($metaChanged) {
            $message = 'Playlists atualizadas. Apenas quem enviou a música ou um administrador pode alterar título, artista e letra.';
        }
        // Playlists: cada usuário organiza as próprias.
        if (is_array($playlists)) {
            $wanted = array_values(array_filter(int_list($playlists), static fn($pid) => user_owns_playlist($pid)));
            $current = array_map('intval', array_column(q_all('SELECT ps.playlist_id FROM playlist_songs ps INNER JOIN playlists p ON p.id = ps.playlist_id WHERE ps.song_id = ? AND p.user_id = ?', [$id, Ctx::$userId]), 'playlist_id'));
            foreach (array_diff($current, $wanted) as $pid) {
                q_exec('DELETE FROM playlist_songs WHERE playlist_id = ? AND song_id = ?', [$pid, $id]);
            }
            foreach (array_diff($wanted, $current) as $pid) {
                playlist_append($pid, [$id]);
            }
        }
    });
    $row = find_track($id, false);
    ok($row ? format_track($row) : null, $message);
};
route('update_song_details', $updateSong, ['methods' => ['POST']]);
route('track_update', $updateSong, ['methods' => ['POST', 'PUT']]);

route('get_song_playlists', function (): void {
    $id = query_int('id');
    if ($id <= 0) {
        fail('ID da música inválido.', 400);
    }
    $rows = q_all('SELECT ps.playlist_id FROM playlist_songs ps INNER JOIN playlists p ON p.id = ps.playlist_id WHERE ps.song_id = ? AND p.user_id = ?', [$id, Ctx::$userId]);
    ok(array_map(static fn($r) => (int)$r['playlist_id'], $rows));
});

/* --- Capa (da música ou do álbum inteiro) ----------------------------------- */
/** Apaga arquivos de capa que nenhuma música usa mais. */
function prune_covers(array $paths): void
{
    foreach (array_unique(array_filter($paths)) as $path) {
        if (!q_val('SELECT 1 FROM songs WHERE cover_art = ? LIMIT 1', [$path]) && ($f = resolve_media_path((string)$path, COVER_DIR))) {
            @unlink($f);
        }
    }
}

/** GET simples com tempo limite (APIs públicas de capas). */
function http_fetch(string $url, int $maxBytes = 2_000_000, int $timeout = 8): ?string
{
    $ch = curl_init($url);
    $buf = '';
    curl_setopt_array($ch, [
        CURLOPT_FOLLOWLOCATION => true, CURLOPT_MAXREDIRS => 3, CURLOPT_TIMEOUT => $timeout, CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_USERAGENT => 'Mozilla/5.0 (compatible; LouvorPlayer/3.0)',
        CURLOPT_WRITEFUNCTION => static function ($ch, $chunk) use (&$buf, $maxBytes) {
            $buf .= $chunk;
            return strlen($buf) > $maxBytes ? 0 : strlen($chunk);
        },
    ]);
    $ok = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    return $ok && $code >= 200 && $code < 300 ? $buf : null;
}

/** Capas só podem vir destes servidores (iTunes e Deezer). */
function cover_url_allowed(string $url): bool
{
    $host = strtolower((string)parse_url($url, PHP_URL_HOST));
    return str_starts_with($url, 'https://') && (bool)preg_match('/(^|\.)(mzstatic\.com|dzcdn\.net)$/', $host);
}

route('cover_search', function (): void {
    $artist = query_str('artist', '', 150);
    $title = query_str('title', '', 150);
    $album = query_str('album', '', 150);
    $clean = static fn(string $x) => trim(preg_replace('/\s*[-–]\s*\d+\s*$|\((?:ao vivo|live|oficial|official|clipe|videoclipe|lyric|playback)[^)]*\)|\[[^\]]*\]/iu', ' ', $x) ?? $x);
    $term = trim($clean($artist) . ' ' . $clean($title));
    if ($term === '') {
        fail('Informe artista ou título para buscar a capa.', 422);
    }
    $found = [];
    $add = static function (string $url, string $thumb, string $t, string $a, string $al, string $src) use (&$found): void {
        $key = strtolower($al . '|' . $a);
        if ($url !== '' && !isset($found[$key])) {
            $found[$key] = ['url' => $url, 'thumb' => $thumb, 'title' => $t, 'artist' => $a, 'album' => $al, 'source' => $src];
        }
    };
    // iTunes (Apple Music): capa até 1200 px.
    foreach ([$term, $clean($artist) . ' ' . $clean($album)] as $q) {
        if (trim($q) === '' || count($found) >= 12) continue;
        $j = json_decode((string)http_fetch('https://itunes.apple.com/search?' . http_build_query(['term' => $q, 'media' => 'music', 'entity' => 'song', 'limit' => 12, 'country' => 'BR'])), true);
        foreach ($j['results'] ?? [] as $r) {
            $art = (string)($r['artworkUrl100'] ?? '');
            if ($art) {
                $add(str_replace('100x100bb', '1000x1000bb', $art), str_replace('100x100bb', '300x300bb', $art), (string)($r['trackName'] ?? ''), (string)($r['artistName'] ?? ''), (string)($r['collectionName'] ?? ''), 'Apple Music');
            }
        }
    }
    // Deezer: capa 1000 px.
    $j = json_decode((string)http_fetch('https://api.deezer.com/search?' . http_build_query(['q' => $term, 'limit' => 12])), true);
    foreach ($j['data'] ?? [] as $r) {
        $al = $r['album'] ?? [];
        if (!empty($al['cover_xl'])) {
            $add((string)$al['cover_xl'], (string)($al['cover_medium'] ?? $al['cover_xl']), (string)($r['title'] ?? ''), (string)($r['artist']['name'] ?? ''), (string)($al['title'] ?? ''), 'Deezer');
        }
    }
    ok([
        'results' => array_slice(array_values(array_filter($found, static fn($f) => cover_url_allowed($f['url']))), 0, 18),
        'google'  => 'https://www.google.com/search?' . http_build_query(['tbm' => 'isch', 'q' => trim("$artist $title capa")]),
    ]);
});

route('track_cover', function (): void {
    $id = input_int(['song_id', 'track_id', 'id']);
    $song = q_one('SELECT id, user_id, album, artist FROM songs WHERE id = ?', [$id]) ?? fail('Música não encontrada.', 404);
    if (!can_manage_song($song['user_id'] !== null ? (int)$song['user_id'] : null)) {
        fail('Só quem enviou a música ou um administrador pode trocar a capa.', 403);
    }
    $scope = input_str('scope', 'song', null, 10) === 'album' ? 'album' : 'song';
    $remove = filter_var(input('remove', false), FILTER_VALIDATE_BOOLEAN);

    $newPath = null;
    if (!$remove) {
        $tmp = null;
        if (!empty($_FILES['cover']['tmp_name']) && is_uploaded_file($_FILES['cover']['tmp_name'])) {
            if ((int)$_FILES['cover']['size'] > 15 * 1048576) {
                fail('A imagem deve ter no máximo 15 MB.', 413);
            }
            $tmp = $_FILES['cover']['tmp_name'];
        } elseif (is_string($remote = input('cover_url')) && $remote !== '') {
            if (!cover_url_allowed($remote)) {
                fail('Endereço de capa não permitido.', 422);
            }
            $bin = http_fetch($remote, 12 * 1048576, 20) ?? fail('Não foi possível baixar a capa escolhida. Tente outra.', 502);
            $tmp = tempnam(sys_get_temp_dir(), 'cov');
            file_put_contents($tmp, $bin);
        } elseif (is_string($b64 = input('cover_base64')) && $b64 !== '') {
            $bin = base64_decode(preg_replace('#^data:image/[\w+.-]+;base64,#', '', $b64) ?? '', true);
            if ($bin === false || strlen($bin) > 15 * 1048576) {
                fail('Imagem inválida.', 415);
            }
            $tmp = tempnam(sys_get_temp_dir(), 'cov');
            file_put_contents($tmp, $bin);
        }
        if (!$tmp) {
            fail('Escolha uma imagem para a capa.', 422);
        }
        $newPath = store_square_image($tmp, COVER_DIR, 'cv_', 640) ?? fail('Envie uma imagem JPG, PNG, WEBP ou GIF válida.', 415);
        if (!is_uploaded_file($tmp)) {
            @unlink($tmp);
        }
    }

    // Álbum = mesmo nome de álbum + mesmo artista; só as músicas que o usuário pode alterar.
    $rows = $scope === 'album'
        ? q_all('SELECT id, user_id, cover_art FROM songs WHERE album = ? AND artist = ?', [$song['album'], $song['artist']])
        : q_all('SELECT id, user_id, cover_art FROM songs WHERE id = ?', [$id]);
    $rows = array_values(array_filter($rows, static fn($r) => can_manage_song($r['user_id'] !== null ? (int)$r['user_id'] : null)));
    $ids = array_map(static fn($r) => (int)$r['id'], $rows);
    $old = array_column($rows, 'cover_art');

    db_transaction(static function () use ($ids, $newPath) {
        q_exec('UPDATE songs SET cover_art = ? WHERE id IN (' . placeholders(count($ids)) . ')', array_merge([$newPath], $ids));
    });
    prune_covers($old);

    $tracks = array_values(array_filter(array_map(static fn($i) => ($r = find_track($i, false)) ? format_track($r) : null, $ids)));
    $n = count($ids);
    ok(['tracks' => $tracks, 'cover_art' => $newPath ? absolute_url($newPath) : null],
        $remove
            ? ($n > 1 ? "Capa removida de $n músicas." : 'Capa removida.')
            : ($n > 1 ? "Capa aplicada a $n músicas do álbum." : 'Capa atualizada.'));
}, ['methods' => ['POST']]);

route('delete_song', function (): void {
    if (!Ctx::$isAdmin && !Ctx::$isRealAdmin) {
        fail('Apenas administradores podem excluir músicas permanentemente.', 403);
    }
    $id = input_int(['song_id', 'track_id']);
    $song = q_one('SELECT filepath, cover_art FROM songs WHERE id = ?', [$id]) ?? fail('Música não encontrada.', 404);
    db_transaction(static fn() => q_exec('DELETE FROM songs WHERE id = ?', [$id]));
    // Duplicadas podem apontar para o mesmo arquivo: só apaga o MP3 se nenhuma outra música o usa.
    if (!q_val('SELECT 1 FROM songs WHERE filepath = ? LIMIT 1', [$song['filepath']]) && ($f = resolve_media_path((string)$song['filepath']))) {
        @unlink($f);
    }
    prune_covers([$song['cover_art']]); // capa de álbum pode ser compartilhada
    ok(['id' => $id], 'Música excluída com sucesso.');
}, ['methods' => ['POST', 'DELETE']]);

/* --- Categorias ----------------------------------------------------------- */
route('categories', fn() => ok(list_categories()));
route('get_categories', fn() => ok(q_all('SELECT id, name FROM categories ORDER BY name')));

function category_create(string $name): array
{
    $name = mb_substr(trim($name), 0, 60);
    if ($name === '') {
        fail('O nome da categoria é obrigatório.', 422);
    }
    if (q_val('SELECT 1 FROM categories WHERE name = ?', [$name])) {
        fail('Já existe uma categoria com este nome.', 409);
    }
    return ['id' => q_insert('INSERT INTO categories (name) VALUES (?)', [$name]), 'name' => $name];
}

function category_rename(int $id, string $name): array
{
    require_real_admin();
    $name = mb_substr(trim($name), 0, 60);
    $old = q_val('SELECT name FROM categories WHERE id = ?', [$id]) ?? fail('Categoria não encontrada.', 404);
    if ($name === '' || $old === 'Indefinida') {
        fail($old === 'Indefinida' ? 'A categoria "Indefinida" não pode ser renomeada.' : 'Informe o novo nome.', 422);
    }
    if (q_val('SELECT 1 FROM categories WHERE name = ? AND id <> ?', [$name, $id])) {
        fail('Já existe uma categoria com este nome.', 409);
    }
    db_transaction(function () use ($id, $name, $old) {
        q_exec('UPDATE categories SET name = ? WHERE id = ?', [$name, $id]);
        q_exec('UPDATE songs SET category = ?, category_id = ? WHERE category_id = ? OR (category_id IS NULL AND category = ?)', [$name, $id, $id, $old]);
    });
    return ['id' => $id, 'name' => $name];
}

function category_delete(int $id): array
{
    require_real_admin();
    $old = q_val('SELECT name FROM categories WHERE id = ?', [$id]) ?? fail('Categoria não encontrada.', 404);
    if ($old === 'Indefinida') {
        fail('A categoria "Indefinida" não pode ser excluída.', 422);
    }
    [$indId] = resolve_category(null, 'Indefinida');
    db_transaction(function () use ($id, $old, $indId) {
        q_exec("UPDATE songs SET category = 'Indefinida', category_id = ? WHERE category_id = ? OR category = ?", [$indId, $id, $old]);
        q_exec('DELETE FROM categories WHERE id = ?', [$id]);
    });
    return ['id' => $id];
}

route('categories_manage', function (): void {
    $op = strtolower(input_str(['operation', 'op'], '', null, 10));
    $id = input_int(['id', 'category_id']);
    match ($op) {
        'create' => ok(category_create(input_str('name', '', null, 60)), 'Categoria criada com sucesso.'),
        'rename' => ok(category_rename($id, input_str(['name', 'new_name'], '', null, 60)), 'Categoria renomeada com sucesso.'),
        'delete' => ok(category_delete($id), 'Categoria excluída. As músicas foram para "Indefinida".'),
        default  => fail('Operação inválida. Use create, rename ou delete.', 400),
    };
}, ['methods' => ['POST']]);
route('create_category', fn() => ok(category_create(input_str('name', '', null, 60)), 'Categoria criada com sucesso!'), ['methods' => ['POST']]);
route('rename_category', fn() => ok(category_rename(input_int('category_id'), input_str('new_name', '', null, 60)), 'Categoria renomeada com sucesso!'), ['methods' => ['POST']]);
route('delete_category', fn() => ok(category_delete(input_int('category_id')), 'Categoria excluída com sucesso.'), ['methods' => ['POST']]);
