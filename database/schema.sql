-- Louvor Player — esquema para instalação limpa (versão 1.0.7)
-- Compatível com MySQL 5.7+/8.x e MariaDB 10.3+. Gerado por bin/build-schema.php — não edite à mão.

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS=0;
SET SQL_MODE='NO_AUTO_VALUE_ON_ZERO';

CREATE TABLE IF NOT EXISTS `api_tokens` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `user_id` int(11) NOT NULL,
  `impersonated_by` int(11) DEFAULT NULL,
  `token_hash` char(64) NOT NULL,
  `device_name` varchar(120) DEFAULT NULL,
  `expires_at` datetime NOT NULL,
  `last_used_at` datetime DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_api_tokens_hash` (`token_hash`),
  KEY `idx_api_tokens_user` (`user_id`),
  KEY `idx_api_tokens_expires` (`expires_at`),
  KEY `fk_api_tokens_impersonator` (`impersonated_by`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `app_settings` (
  `name` varchar(64) NOT NULL,
  `value` text DEFAULT NULL,
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `updated_by` int(11) DEFAULT NULL,
  PRIMARY KEY (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `auth_attempts` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `ip` varchar(45) NOT NULL,
  `username` varchar(50) DEFAULT NULL,
  `success` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_auth_ip_time` (`ip`,`created_at`),
  KEY `idx_auth_user_time` (`username`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `categories` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `name` varchar(255) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `name` (`name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `lyrics` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `song_id` int(11) NOT NULL,
  `lyric_text` text NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `song_id_unique` (`song_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `playlist_songs` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `playlist_id` int(11) NOT NULL,
  `song_id` int(11) NOT NULL,
  `song_order` int(11) DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_playlist_song` (`playlist_id`,`song_id`),
  KEY `playlist_id` (`playlist_id`),
  KEY `song_id` (`song_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `playlists` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `name` varchar(255) NOT NULL,
  `user_id` int(11) DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_playlists_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `prayer_logs` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `user_id` int(11) NOT NULL,
  `minutes` int(11) NOT NULL,
  `log_date` date NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_prayer_logs_user_date` (`user_id`,`log_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `prayer_room_members` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `room_id` int(11) NOT NULL,
  `user_id` int(11) NOT NULL,
  `last_seen_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_prayer_room_member` (`room_id`,`user_id`),
  KEY `idx_prayer_room_seen` (`room_id`,`last_seen_at`),
  KEY `fk_prayer_room_members_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `prayer_rooms` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `code` varchar(16) NOT NULL,
  `host_user_id` int(11) NOT NULL,
  `playlist_id` int(11) DEFAULT NULL,
  `current_song_id` int(11) DEFAULT NULL,
  `position_seconds` float NOT NULL DEFAULT 0,
  `is_playing` tinyint(1) NOT NULL DEFAULT 0,
  `timer_remaining_seconds` int(11) DEFAULT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_prayer_rooms_code` (`code`),
  KEY `idx_prayer_rooms_host` (`host_user_id`),
  KEY `fk_prayer_rooms_playlist` (`playlist_id`),
  KEY `fk_prayer_rooms_song` (`current_song_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `schema_migrations` (
  `version` varchar(120) NOT NULL,
  `applied_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`version`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `songs` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `title` varchar(255) NOT NULL,
  `artist` varchar(255) NOT NULL DEFAULT 'Artista Desconhecido',
  `album` varchar(255) NOT NULL DEFAULT 'Álbum Desconhecido',
  `category` varchar(50) NOT NULL DEFAULT 'Indefinida',
  `category_id` int(11) DEFAULT NULL,
  `user_id` int(11) DEFAULT NULL,
  `filepath` varchar(255) NOT NULL,
  `cover_art` varchar(255) DEFAULT NULL,
  `uploaded_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `play_count` int(11) DEFAULT 0,
  `duration` float DEFAULT 0,
  `loudness` float DEFAULT NULL COMMENT 'LUFS integrado',
  `intro_end` float DEFAULT NULL COMMENT 'fim do silêncio inicial (s)',
  `outro_start` float DEFAULT NULL COMMENT 'início do silêncio final (s)',
  `analyzed_at` datetime DEFAULT NULL,
  `visibility_status` tinyint(1) NOT NULL DEFAULT 0 COMMENT '0=Privada/Pendente, 1=Pública, 2=Privada/Ignorada',
  PRIMARY KEY (`id`),
  KEY `idx_title` (`title`),
  KEY `idx_artist` (`artist`),
  KEY `idx_play_count` (`play_count`),
  KEY `idx_uploaded_at` (`uploaded_at`),
  KEY `fk_user_id` (`user_id`),
  KEY `idx_songs_visibility` (`visibility_status`),
  KEY `idx_songs_category_id` (`category_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `user_favorites` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `user_id` int(11) NOT NULL,
  `song_id` int(11) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_user_favorites_pair` (`user_id`,`song_id`),
  KEY `idx_user_favorites_song` (`song_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `users` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `username` varchar(50) NOT NULL,
  `email` varchar(255) DEFAULT NULL,
  `password_hash` varchar(255) NOT NULL,
  `is_admin` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` timestamp NULL DEFAULT current_timestamp(),
  `full_name` varchar(255) DEFAULT NULL,
  `avatar_path` varchar(255) DEFAULT NULL,
  `theme` varchar(50) NOT NULL DEFAULT 'default',
  `prayer_timer_setting_hours` int(11) DEFAULT NULL,
  `prayer_timer_remaining_seconds` int(11) DEFAULT NULL,
  `prayer_timer_start_time` datetime DEFAULT NULL,
  `prayer_timer_end_time` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `username` (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `youtube_jobs` (
  `id` varchar(40) NOT NULL,
  `user_id` int(11) NOT NULL,
  `url` text NOT NULL,
  `category_id` int(11) DEFAULT NULL,
  `playlist_id` int(11) DEFAULT NULL,
  `status` enum('queued','downloading','converting','complete','error') NOT NULL DEFAULT 'queued',
  `percent` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `title` varchar(255) DEFAULT NULL,
  `artist` varchar(255) DEFAULT NULL,
  `track_id` int(11) DEFAULT NULL,
  `error_message` text DEFAULT NULL,
  `log_tail` text DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_youtube_jobs_user` (`user_id`),
  KEY `idx_youtube_jobs_status` (`status`),
  KEY `fk_youtube_jobs_track` (`track_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Dados iniciais
INSERT INTO `categories` (`name`) SELECT 'Indefinida' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM `categories` WHERE `name` = 'Indefinida');
INSERT IGNORE INTO `schema_migrations` (`version`) VALUES ('2026_12_10_001_v3_upgrade');
INSERT IGNORE INTO `schema_migrations` (`version`) VALUES ('2026_12_12_001_app_settings');

-- Chaves estrangeiras (no fim: funciona em qualquer ordem)
ALTER TABLE `api_tokens` ADD CONSTRAINT `fk_api_tokens_impersonator` FOREIGN KEY (`impersonated_by`) REFERENCES `users` (`id`) ON DELETE SET NULL;
ALTER TABLE `api_tokens` ADD CONSTRAINT `fk_api_tokens_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `lyrics` ADD CONSTRAINT `lyrics_ibfk_1` FOREIGN KEY (`song_id`) REFERENCES `songs` (`id`) ON DELETE CASCADE;
ALTER TABLE `playlist_songs` ADD CONSTRAINT `playlist_songs_ibfk_1` FOREIGN KEY (`playlist_id`) REFERENCES `playlists` (`id`) ON DELETE CASCADE;
ALTER TABLE `playlist_songs` ADD CONSTRAINT `playlist_songs_ibfk_2` FOREIGN KEY (`song_id`) REFERENCES `songs` (`id`) ON DELETE CASCADE;
ALTER TABLE `prayer_logs` ADD CONSTRAINT `fk_prayer_logs_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `prayer_room_members` ADD CONSTRAINT `fk_prayer_room_members_room` FOREIGN KEY (`room_id`) REFERENCES `prayer_rooms` (`id`) ON DELETE CASCADE;
ALTER TABLE `prayer_room_members` ADD CONSTRAINT `fk_prayer_room_members_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `prayer_rooms` ADD CONSTRAINT `fk_prayer_rooms_host` FOREIGN KEY (`host_user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `prayer_rooms` ADD CONSTRAINT `fk_prayer_rooms_playlist` FOREIGN KEY (`playlist_id`) REFERENCES `playlists` (`id`) ON DELETE SET NULL;
ALTER TABLE `prayer_rooms` ADD CONSTRAINT `fk_prayer_rooms_song` FOREIGN KEY (`current_song_id`) REFERENCES `songs` (`id`) ON DELETE SET NULL;
ALTER TABLE `songs` ADD CONSTRAINT `fk_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL;
ALTER TABLE `user_favorites` ADD CONSTRAINT `fk_user_favorites_song` FOREIGN KEY (`song_id`) REFERENCES `songs` (`id`) ON DELETE CASCADE;
ALTER TABLE `user_favorites` ADD CONSTRAINT `fk_user_favorites_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;
ALTER TABLE `youtube_jobs` ADD CONSTRAINT `fk_youtube_jobs_track` FOREIGN KEY (`track_id`) REFERENCES `songs` (`id`) ON DELETE SET NULL;
ALTER TABLE `youtube_jobs` ADD CONSTRAINT `fk_youtube_jobs_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;

SET FOREIGN_KEY_CHECKS=1;
