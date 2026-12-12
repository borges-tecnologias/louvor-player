<?php
/** <head> compartilhado (PWA, iOS, fontes, CSS). */
defined('APP_ROOT') || exit;
$e = static fn($s) => htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8');
?>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#16121f">
<meta name="description" content="Louvores, Harpa Cristã e tempo de oração — com letras, Modo Culto e reprodução offline.">
<meta name="csrf-token" content="<?= $e(csrf_token()) ?>">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Louvor">
<meta name="format-detection" content="telephone=no">
<link rel="manifest" href="manifest.json?v=<?= asset_version('manifest.json') ?>">
<link rel="icon" href="assets/img/favicon.svg" type="image/svg+xml">
<link rel="icon" href="assets/img/favicon-64.png" sizes="64x64" type="image/png">
<link rel="apple-touch-icon" href="assets/img/apple-touch-icon.png">
<link rel="preload" href="assets/fonts/jakarta-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="assets/fonts/fraunces-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="assets/css/app.css?v=<?= asset_version('assets/css/app.css') ?>">
