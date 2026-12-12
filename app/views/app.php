<?php
/** Shell do aplicativo (usuário autenticado). */
defined('APP_ROOT') || exit;
$e = static fn($s) => htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8');

$userRow = user_row(Ctx::$userId);
$boot = [
    'user'        => format_user($userRow ?? [], Ctx::$impersonatedBy),
    'isRealAdmin' => Ctx::$isRealAdmin,
    'version'     => APP_VERSION,
];

// Import map: cada módulo com sua versão (mtime) — cache eficiente e sempre atualizado.
$imports = [];
$jsRoot = APP_ROOT . '/assets/js';
$it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($jsRoot, FilesystemIterator::SKIP_DOTS));
foreach ($it as $file) {
    if ($file->getExtension() !== 'js') {
        continue;
    }
    $rel = 'assets/js/' . str_replace('\\', '/', substr($file->getPathname(), strlen($jsRoot) + 1));
    $imports['./' . $rel] = './' . $rel . '?v=' . base_convert((string)$file->getMTime(), 10, 36);
}
ksort($imports);
$jsonFlags = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT;
$theme = in_array($boot['user']['theme'] ?? '', ['blue', 'green', 'red', 'gold', 'rose', 'auto'], true) ? $boot['user']['theme'] : '';
?><!DOCTYPE html>
<html lang="pt-BR"<?= $theme ? ' data-theme="' . $e($theme) . '"' : '' ?>>
<head>
<?php require __DIR__ . '/head.php'; ?>
<title><?= $e(APP_NAME) ?></title>
<script type="importmap"><?= json_encode(['imports' => $imports], $jsonFlags) ?></script>
<link rel="modulepreload" href="<?= $e($imports['./assets/js/main.js']) ?>">
<link rel="modulepreload" href="<?= $e($imports['./assets/js/player/player.js']) ?>">
</head>
<body>
<?php require __DIR__ . '/sprite.php'; ?>
<div class="app">
  <aside class="sidebar" id="sidebar" aria-label="Navegação"></aside>
  <main class="main">
    <header class="topbar" id="topbar"></header>
    <div class="view" id="view" aria-live="polite"></div>
  </main>
</div>
<nav class="tabbar" id="tabbar" aria-label="Navegação principal"></nav>
<div class="player-bar is-empty" id="player-bar" aria-label="Player"></div>
<div class="toasts" id="toasts" aria-live="polite"></div>
<audio id="audio" preload="auto" playsinline webkit-playsinline x-webkit-airplay="allow"></audio>
<noscript><p style="padding:24px">Ative o JavaScript para usar o player.</p></noscript>
<script>window.APP = <?= json_encode($boot, $jsonFlags) ?>;</script>
<script type="module" src="<?= $e($imports['./assets/js/main.js']) ?>"></script>
</body>
</html>
