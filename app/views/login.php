<?php
/** Tela de login. Variáveis: $loginError, $loginUser, $room */
defined('APP_ROOT') || exit;
$e = static fn($s) => htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8');
?><!DOCTYPE html>
<html lang="pt-BR">
<head>
<?php require __DIR__ . '/head.php'; ?>
<title>Entrar • <?= $e(APP_NAME) ?></title>
</head>
<body>
<?php require __DIR__ . '/sprite.php'; ?>
<main class="auth">
  <div class="auth-card">
    <div class="auth-brand">
      <img src="assets/img/icon-192.png" alt="" width="84" height="84">
      <div>
        <h1>Louvor Player</h1>
        <p>“Cantai ao Senhor um cântico novo.”</p>
      </div>
    </div>

    <form class="card form" method="post" action="./" id="login-form" autocomplete="on">
      <input type="hidden" name="csrf" value="<?= $e(csrf_token()) ?>">
      <?php if ($room !== ''): ?>
        <input type="hidden" name="room" value="<?= $e($room) ?>">
        <p class="success"><svg class="i sm"><use href="#i-groups"></use></svg>Entre para participar da sala <?= $e($room) ?>.</p>
      <?php endif; ?>
      <label class="field"><span>Usuário</span>
        <input class="input" name="username" value="<?= $e($loginUser) ?>" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" required autofocus>
      </label>
      <label class="field"><span>Senha</span>
        <span class="pw-field">
          <input class="input" type="password" name="password" autocomplete="current-password" required>
          <button class="icon-btn" type="button" data-toggle-pw aria-label="Mostrar senha"><svg class="i sm"><use href="#i-visibility"></use></svg></button>
        </span>
      </label>
      <?php if ($loginError !== ''): ?>
        <p class="error" role="alert"><svg class="i sm"><use href="#i-error"></use></svg><?= $e($loginError) ?></p>
      <?php endif; ?>
      <button class="btn btn-primary btn-lg btn-block" type="submit"><svg class="i"><use href="#i-login"></use></svg>Entrar</button>
      <button class="link" type="button" data-open-pw>Alterar minha senha</button>
    </form>

    <p class="auth-foot">Esqueceu a senha? Fale com o administrador para redefini-la.</p>
  </div>
</main>

<dialog class="sheet" id="pw-dialog">
  <div class="sheet-grip"></div>
  <header class="sheet-head"><h3>Alterar senha</h3><button class="icon-btn sm" type="button" data-close aria-label="Fechar"><svg class="i"><use href="#i-close"></use></svg></button></header>
  <form class="sheet-body form" id="pw-form">
    <label class="field"><span>Usuário</span><input class="input" name="username" autocomplete="username" autocapitalize="off" required></label>
    <label class="field"><span>Senha atual</span><input class="input" type="password" name="current_password" autocomplete="current-password" required></label>
    <label class="field"><span>Nova senha</span><input class="input" type="password" name="new_password" autocomplete="new-password" minlength="6" required><small>Mínimo de 6 caracteres.</small></label>
    <label class="field"><span>Confirmar nova senha</span><input class="input" type="password" name="confirm" autocomplete="new-password" required></label>
    <p data-msg hidden></p>
    <button class="btn btn-primary btn-block" type="submit">Salvar nova senha</button>
  </form>
</dialog>

<script type="module">
  const csrf = document.querySelector('meta[name="csrf-token"]').content;
  document.querySelector('[data-toggle-pw]').addEventListener('click', (ev) => {
    const input = ev.currentTarget.previousElementSibling;
    input.type = input.type === 'password' ? 'text' : 'password';
    ev.currentTarget.querySelector('use').setAttribute('href', input.type === 'password' ? '#i-visibility' : '#i-visibility-off');
  });
  const dlg = document.getElementById('pw-dialog');
  document.querySelector('[data-open-pw]').addEventListener('click', () => {
    dlg.querySelector('[name="username"]').value = document.querySelector('#login-form [name="username"]').value;
    dlg.showModal();
  });
  dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('[data-close]')) dlg.close(); });
  document.getElementById('pw-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    const msg = e.target.querySelector('[data-msg]');
    const show = (text, ok) => { msg.hidden = false; msg.className = ok ? 'success' : 'error'; msg.textContent = text; };
    if (f.new_password !== f.confirm) return show('As senhas não conferem.', false);
    const btn = e.target.querySelector('[type="submit"]');
    btn.disabled = true;
    try {
      const res = await fetch('api.php?action=change_password', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ username: f.username, current_password: f.current_password, new_password: f.new_password }),
      });
      const json = await res.json();
      if (json.success) {
        show('Senha alterada! Agora entre com a nova senha.', true);
        document.querySelector('#login-form [name="username"]').value = f.username;
        setTimeout(() => dlg.close(), 1600);
      } else show(json.error || 'Não foi possível alterar a senha.', false);
    } catch { show('Falha de conexão.', false); } finally { btn.disabled = false; }
  });
  // Na tela de login, nenhum Service Worker antigo deve servir páginas desatualizadas.
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { scope: './', updateViaCache: 'none' }).catch(() => {});
</script>
</body>
</html>
