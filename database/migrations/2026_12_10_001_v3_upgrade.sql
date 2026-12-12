-- v1.0 — índices de desempenho, proteção anti força-bruta e análise inteligente de áudio.
-- Idempotente: pode ser executada mais de uma vez sem efeitos colaterais.

CREATE TABLE IF NOT EXISTS auth_attempts (
  id INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  ip VARCHAR(45) NOT NULL,
  username VARCHAR(50) DEFAULT NULL,
  success TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_auth_ip_time (ip, created_at),
  KEY idx_auth_user_time (username, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Análise de áudio feita no servidor (loudness EBU R128 e silêncios no início/fim).
ALTER TABLE songs
  ADD COLUMN IF NOT EXISTS loudness FLOAT DEFAULT NULL COMMENT 'LUFS integrado' AFTER duration,
  ADD COLUMN IF NOT EXISTS intro_end FLOAT DEFAULT NULL COMMENT 'fim do silêncio inicial (s)' AFTER loudness,
  ADD COLUMN IF NOT EXISTS outro_start FLOAT DEFAULT NULL COMMENT 'início do silêncio final (s)' AFTER intro_end,
  ADD COLUMN IF NOT EXISTS analyzed_at DATETIME DEFAULT NULL AFTER outro_start;

-- Índices usados pelas consultas mais frequentes.
ALTER TABLE songs ADD INDEX IF NOT EXISTS idx_songs_visibility (visibility_status);
ALTER TABLE songs ADD INDEX IF NOT EXISTS idx_songs_category_id (category_id);
ALTER TABLE playlists ADD INDEX IF NOT EXISTS idx_playlists_user (user_id);

-- Garante que uma música apareça no máximo uma vez por playlist.
DELETE ps1 FROM playlist_songs ps1
  INNER JOIN playlist_songs ps2
    ON ps1.playlist_id = ps2.playlist_id AND ps1.song_id = ps2.song_id AND ps1.id > ps2.id;
ALTER TABLE playlist_songs ADD UNIQUE INDEX IF NOT EXISTS uq_playlist_song (playlist_id, song_id);

-- Histórico do YouTube: guarda o fim do log para consulta mesmo após reinício do servidor.
ALTER TABLE youtube_jobs ADD COLUMN IF NOT EXISTS log_tail TEXT DEFAULT NULL AFTER error_message;
