# API — Louvor Player (v1)

Base: `https://seudominio.com.br/api.php?action=<nome>`
(ou, se instalado numa subpasta, `https://seudominio.com.br/louvor/api.php?action=<nome>`)

Todas as respostas JSON seguem o envelope:

```json
{ "success": true,  "status": 200, "message": "…", "data": … }
{ "success": false, "status": 401, "error": "unauthorized", "message": "Faça login para continuar." }
```

> **Importante para o app Android/iOS:** o Nginx do servidor substitui respostas HTTP 404 e 502 por páginas HTML.
> Por isso a API devolve esses dois casos como **HTTP 200** com `"success": false` e o código real em
> `"status"` (também no cabeçalho `X-API-Status`). **Sempre decida pelo campo `success`/`status` do JSON**,
> não apenas pelo código HTTP. Os demais códigos (400, 401, 403, 405, 409, 410, 422, 429, 500, 503) chegam normalmente.

## Autenticação

| Cliente | Como |
|---|---|
| App nativo | `POST login` → guarde `data.token`; envie `Authorization: Bearer <token>` em todas as chamadas. |
| Player nativo / `<img>` | Rotas binárias (`track_stream`, `track_download`) também aceitam `&token=<token>` na URL (ExoPlayer, AVPlayer). |
| Navegador (PWA) | Cookie de sessão + cabeçalho `X-CSRF-Token` (meta `csrf-token`) em toda requisição que não seja GET. |

`POST login` — corpo JSON ou form: `username`, `password`, `device_name` (opcional).
Resposta: `{ token, token_type: "Bearer", expires_at, user }`. O token vale 90 dias.
`POST logout` revoga o token usado. Um `401` significa token vencido/revogado → volte para a tela de login.

Corpos podem ser JSON (`Content-Type: application/json`) ou `multipart/form-data` (obrigatório para arquivos).

## Objeto Track

```json
{
  "id": 173, "titulo": "A Alma Abatida - 193", "artista": "Harpa Cristã (Levi)", "album": "…",
  "categoria": "Harpa Cristã", "categoria_id": 4, "duracao": 231.5, "play_count": 12,
  "favorita": false, "tem_letra": true,
  "artwork": "https://…/api.php?action=artwork&seed=1a2b3c4d", "cover_art": null, "artwork_seed": "1a2b3c4d",
  "loudness": -11.8, "intro_end": 0.4, "outro_start": 228.9,
  "owner_id": 3, "pode_editar": false, "visibilidade": 1,
  "url_stream": "https://…/api.php?action=track_stream&id=173",
  "url_download": "https://…/api.php?action=track_download&id=173",
  "uploaded_at": "2026-12-10 14:02:11", "date_added": null
}
```

- `loudness` (LUFS integrado): para igualar volume use ganho `min(1, 10^((-14 - loudness)/20))`.
- `intro_end` / `outro_start` (segundos): permitem pular silêncio no início/fim.
- `artwork` sempre existe: capa real ou uma arte gerada (PNG; parâmetro `s` = 96, 192, 256 ou 512).

## Endpoints principais

### Sessão e perfil
| Ação | Método | Parâmetros | Retorno |
|---|---|---|---|
| `bootstrap` | GET | — | `user`, `is_real_admin`, `tracks[]`, `playlists[]`, `categories[]`, `prayer_timer`, `server_time`, `version` (tudo de uma vez: use na abertura do app) |
| `me` | GET | — | usuário atual |
| `register_status` | GET (sem login) | — | `{ public_signup }`: se o cadastro público está aberto |
| `register` | POST (sem login) | `full_name`, `username`, `email` (opcional), `password`, `password_confirm`, `device_name` (app nativo) | App nativo (com `device_name`): `{ token, token_type, expires_at, user }`, como o login. Navegador: exige `X-CSRF-Token` e já entra na conta. Só funciona com o cadastro aberto (senão 403); limite de 5 cadastros por hora por conexão (429) |
| `update_profile` | POST multipart | `full_name`, `avatar` (arquivo ou data-URL base64) | usuário |
| `change_password` | POST | `current_password`, `new_password` (+ `username` se deslogado) | revoga os outros tokens |
| `save_user_theme` | POST | `theme`: default, purple, blue, green, red, gold, rose, auto | — |

### Biblioteca
| Ação | Método | Parâmetros |
|---|---|---|
| `tracks` | GET | filtros opcionais: `playlist_id` (número, `most_played`, `recently_added`), `category_id`, `search` (título, artista e **letra**, sem acentos), `only_favorites=1`, `mine=1`, `ids=1,2,3` |
| `track` | GET | `id` |
| `lyrics` | GET | `song_id` (ou `id`) → `{ lyric_text }` |
| `update_lyrics` | POST | `song_id`, `lyric_text` (dono/admin) |
| `track_update` | POST | `song_id`, `title`, `artist`, `album`, `category_id` (ou `category` pelo nome), `lyrics`, `playlists[]` (ids das suas playlists que devem conter a música) |
| `track_cover` | POST multipart | `song_id`, `cover` (imagem) ou `cover_base64`, `scope` = `song` ou `album` (mesmo álbum + artista), `remove=1` para tirar a capa → `{ tracks[], cover_art }` |
| `favorite_toggle` | POST | `track_id` (ou `song_id`), `favorite` (opcional: 1/0; sem ele alterna) |
| `increment_play_count` | POST | `track_id` (ou `song_id`) — chame após ~30 s de reprodução |
| `categories` | GET | lista com contagem |
| `categories_manage` | POST | `op` = create / rename / delete, `name`, `category_id` (renomear/excluir: admin) |
| `delete_song` | POST | `song_id` (admin) |

### Áudio (binário)
| Ação | Método | Observação |
|---|---|---|
| `track_stream` | GET/HEAD | `id`. Suporta `Range` (206), `ETag`/`If-None-Match` (304). Use `&token=` em players nativos. |
| `track_download` | GET | igual, com `Content-Disposition: attachment` |
| `artwork` | GET | `seed`, `s` — público e com cache imutável |

### Playlists
| Ação | Método | Parâmetros |
|---|---|---|
| `playlists` | GET | inteligentes (`recently_added`, `most_played`) + do usuário, com `track_count`, `total_duration`, `preview_ids` |
| `playlist_create` | POST | `name`, `track_ids[]` (opcional) |
| `rename_playlist` | POST | `playlist_id`, `new_name` (ou `name`) |
| `delete_playlist` | POST | `playlist_id` |
| `playlist_add_tracks` | POST | `playlist_id`, `track_ids[]` |
| `playlist_remove_track` | POST | `playlist_id`, `track_ids[]` (ou `track_id`) |
| `playlist_reorder` | POST | `playlist_id`, `song_ids[]` na nova ordem |

### Envio e YouTube
| Ação | Método | Parâmetros |
|---|---|---|
| `upload_track` | POST multipart | `audio` (arquivo), `title`, `artist`, `album`, `category_id`, `playlist_id`, `lyrics` — converte para MP3 se preciso |
| `youtube_import` | POST | `urls[]` (até 20) ou `url`, `category_id`, `playlist_id` → `{ job_id, jobs[] }` |
| `youtube_status` | GET | `job_id` (um ou vários separados por vírgula) → `status`, `percent`, `title`, `track_id`, `error` |
| `youtube_jobs` | GET | trabalhos dos últimos 3 dias (`stale: true` = interrompido) |
| `youtube_job_delete` | POST | `job_id` — remove do histórico (concluído, com erro ou interrompido; em andamento → 409) |
| `youtube_jobs_clear` | POST | limpa o histórico, preservando o que está em andamento → `{ removed }` |

### Busca de capa
| Ação | Método | Parâmetros |
|---|---|---|
| `cover_search` | GET | `artist`, `title`, `album` → `{ results[{url, thumb, album, artist, source}], google }` (Apple Music + Deezer) |
| `track_cover` | POST | também aceita `cover_url` (um `url` de `cover_search`); o servidor baixa e recorta |

### Backup e restauração (somente admin)
| Ação | Método | Parâmetros |
|---|---|---|
| `backup_list` | GET | backups, backup em andamento, `restore` (estado da restauração), `chunk_size` |
| `backup_create` | POST | `note` (opcional) |
| `backup_status` | GET | `id` |
| `backup_download` | GET | `id` (ZIP) |
| `backup_delete` | POST | `id` |
| `backup_upload` | POST multipart | `upload_id` (32 hex), `offset`, `chunk`, `final=1` na última parte, `name` |
| `backup_restore` | POST | `id`, `confirm=RESTAURAR` — faz backup automático, importa o banco e substitui os arquivos |
| `restore_status` | GET | estado da restauração |

O SQL do backup usa `utf8mb4_unicode_ci` e importa em MySQL 5.7/8.x e MariaDB 10.3+.

### Oração
| Ação | Método | Parâmetros |
|---|---|---|
| `prayer_stats` | GET | hoje, meta, sequência, semana, mapa de 84 dias, recordes |
| `prayer_log` | POST | `minutes`, `date` (até 7 dias atrás) |
| `save_prayer_timer` | POST | `hours`, `minutes`, `remaining_seconds`, `start_time`, `end_time` (sincroniza entre aparelhos) |
| `prayer_room_create` | POST | `playlist_id` (opcional) → sala "Orar juntos" com `code` (ex.: `ORAR-123`) |
| `prayer_room_sync` | GET / POST | GET `code`: estado da sala (`current_track`, `position_seconds` já compensado, `is_playing`, `members`). POST (anfitrião, corpo JSON): `code`, `current_song_id`, `position_seconds`, `is_playing`, `timer_remaining_seconds` |
| `prayer_room_leave` | POST | `code` |

### Administração (somente admin)
`admin_dashboard`, `users_list`, `create_user`, `update_user`, `delete_user`, `get_pending_songs`,
`update_song_visibility` (`song_id`, `status`), `impersonate` (`user_id`), `stop_masquerade`,
`settings_get` (ajustes do sistema com definição e valor atual) e `settings_save` (`key`, `value`).

## Reprodução em segundo plano — recomendações para o app nativo

- **Android:** Media3/ExoPlayer em um `MediaSessionService` (foreground service, tipo `mediaPlayback`), com
  `DefaultHttpDataSource` + cabeçalho `Authorization` ou `?token=`. Fila nativa (`setMediaItems`) para trocar de
  faixa sem depender do app aberto. Cache com `SimpleCache` para modo offline.
- **iOS:** `AVQueuePlayer` com `AVAudioSession` categoria `.playback` e o modo de segundo plano "Audio" ativado;
  `MPNowPlayingInfoCenter` + `MPRemoteCommandCenter` para a tela de bloqueio.
- Envie `increment_play_count` após 30 s e use `loudness`/`intro_end`/`outro_start` como o player web.

## Compatibilidade

Os nomes antigos (`get_all_music`, `get_playlist_songs`, `add_songs_to_playlist`, `update_song_details`, …)
continuam funcionando. `download_from_youtube` e `get_download_progress` respondem `410` → use `youtube_import`
e `youtube_status`.
