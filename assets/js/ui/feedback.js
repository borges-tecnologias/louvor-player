// Toasts, sheets (diálogos nativos <dialog>), confirmações e prompts.
import { pushOverlay, popOverlay, dropOverlay } from './overlay.js';
import { html, icon, raw, $ } from '../lib/dom.js';

const ICONS = { info: 'info', success: 'check-circle', error: 'error', warning: 'warning' };

export function toast(message, type = 'info', { duration = 3200, action } = {}) {
  const host = $('#toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.innerHTML = String(html`${icon(ICONS[type] || 'info')}<span class="msg">${message}</span>${action ? html`<button class="btn btn-sm" type="button">${action.label}</button>` : ''}`);
  const close = () => {
    el.classList.add('out');
    el.addEventListener('animationend', () => el.remove(), { once: true });
  };
  if (action) el.querySelector('button').addEventListener('click', () => { action.run(); close(); });
  el.addEventListener('click', (e) => { if (!e.target.closest('button')) close(); });
  host.append(el);
  while (host.children.length > 3) host.firstElementChild.remove();
  setTimeout(close, duration + (action ? 2500 : 0));
}

export const toastError = (e) => toast(e?.message || String(e), 'error', { duration: 4500 });

/**
 * Abre um sheet (bottom sheet no celular, diálogo no computador).
 * opts: { title, body (html), foot (html), wide, onOpen(dialog), onClose(value) }
 * Retorna { el, close(value), done: Promise }.
 */
let sheetSeq = 0;
export function sheet({ title = '', body = '', foot = '', wide = false, onOpen, className = '' } = {}) {
  const d = document.createElement('dialog');
  d.className = `sheet ${wide ? 'wide' : ''} ${className}`;
  d.innerHTML = String(html`
    <div class="sheet-grip"></div>
    ${title ? html`<header class="sheet-head"><h3>${title}</h3><button class="icon-btn sm" type="button" data-close aria-label="Fechar">${icon('close')}</button></header>` : ''}
    <div class="sheet-body">${raw(body)}</div>
    ${foot ? html`<footer class="sheet-foot">${raw(foot)}</footer>` : ''}`);
  document.body.append(d);

  let resolve;
  const done = new Promise((r) => { resolve = r; });
  let closed = false;
  // Botão "voltar" do Android/navegador fecha a janela (em vez de sair da tela).
  const oid = `sheet-${++sheetSeq}`;
  let viaHistory = false;
  const close = (value) => {
    if (closed) return;
    closed = true;
    if (!viaHistory) popOverlay(oid); // fechou pelo X/fundo/Esc: remove a entrada do histórico
    d.classList.add('closing');
    const finish = () => { d.close(); d.remove(); resolve(value); };
    d.addEventListener('animationend', finish, { once: true });
    setTimeout(finish, 320);
  };
  d.addEventListener('cancel', (e) => { e.preventDefault(); close(undefined); });
  d.addEventListener('click', (e) => {
    if (e.target === d) close(undefined); // clique no fundo
    if (e.target.closest('[data-close]')) close(undefined);
  });
  // Arrastar para baixo fecha (celular).
  let startY = null;
  const grip = d.querySelector('.sheet-grip, .sheet-head');
  grip?.addEventListener('pointerdown', (e) => { startY = e.clientY; });
  d.addEventListener('pointerup', (e) => { if (startY != null && e.clientY - startY > 80) close(undefined); startY = null; });

  d.tabIndex = -1;
  d.showModal();
  pushOverlay(oid, () => { viaHistory = true; close(undefined); });
  // Mudou de tela com a janela aberta (link dentro dela): fecha sem desfazer a navegação.
  const onNav = () => { if (!closed) { dropOverlay(oid); viaHistory = true; close(undefined); } };
  addEventListener('hashchange', onNav);
  done.then(() => removeEventListener('hashchange', onNav));
  d.focus({ preventScroll: true }); // evita o anel de foco no primeiro item ao abrir por toque
  onOpen?.(d, close);
  return { el: d, close, done };
}

export function confirmDialog(message, { title = 'Confirmar', ok = 'Confirmar', danger = false } = {}) {
  const s = sheet({
    title,
    body: String(html`<p class="text-2">${message}</p>`),
    foot: String(html`<button class="btn" data-close type="button">Cancelar</button><button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok type="button">${ok}</button>`),
    onOpen: (d, close) => {
      d.querySelector('[data-ok]').addEventListener('click', () => close(true));
      d.querySelector('[data-ok]').focus();
    },
  });
  return s.done.then((v) => v === true);
}

export function promptDialog({ title, label = '', value = '', placeholder = '', ok = 'Salvar', multiline = false }) {
  const field = multiline
    ? html`<textarea class="textarea" name="v" placeholder="${placeholder}">${value}</textarea>`
    : html`<input class="input" name="v" value="${value}" placeholder="${placeholder}" autocomplete="off" required>`;
  const s = sheet({
    title,
    body: String(html`<form class="form" id="prompt-form"><label class="field">${label ? html`<span>${label}</span>` : ''}${field}</label></form>`),
    foot: String(html`<button class="btn" data-close type="button">Cancelar</button><button class="btn btn-primary" type="submit" form="prompt-form">${ok}</button>`),
    onOpen: (d, close) => {
      const input = d.querySelector('[name="v"]');
      setTimeout(() => { input.focus(); input.select?.(); }, 60);
      d.querySelector('form').addEventListener('submit', (e) => {
        e.preventDefault();
        const v = input.value.trim();
        if (v) close(v);
      });
    },
  });
  return s.done;
}

/** Botão em estado de carregamento enquanto a promessa roda. */
export async function busy(btn, fn) {
  if (!btn) return fn();
  const old = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner" style="width:18px;height:18px"></span>';
  try { return await fn(); } finally { btn.disabled = false; btn.innerHTML = old; }
}
