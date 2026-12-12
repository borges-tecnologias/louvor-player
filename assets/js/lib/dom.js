// Utilitários de DOM: template com escape automático, ícones, delegação de eventos.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };
export const escape = (v) => String(v ?? '').replace(/[&<>"'`]/g, (c) => ESC[c]);

class Safe {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}
/** Marca um trecho como HTML confiável (não será escapado). */
export const raw = (s) => new Safe(String(s ?? ''));

const serialize = (v) => {
  if (v == null || v === false) return '';
  if (v instanceof Safe) return v.s;
  if (Array.isArray(v)) return v.map(serialize).join('');
  return escape(v);
};

/** Template tagueado: tudo que é interpolado é escapado, exceto raw()/html``. */
export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += serialize(values[i]) + strings[i + 1];
  return new Safe(out);
}

export const icon = (name, cls = '') => raw(`<svg class="i ${cls}" aria-hidden="true"><use href="#i-${name}"></use></svg>`);

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function render(el, tpl) {
  if (!el) return;
  el.innerHTML = String(tpl);
}

/** Delegação: on(root, 'click', '[data-action]', (ev, el) => ...) */
export function on(root, type, selector, handler, opts) {
  const fn = (ev) => {
    const el = ev.target.closest?.(selector);
    if (el && root.contains(el)) handler(ev, el);
  };
  root.addEventListener(type, fn, opts);
  return () => root.removeEventListener(type, fn, opts);
}

export function attr(name, cond, value = '') {
  return cond ? raw(` ${name}${value !== '' ? `="${escape(value)}"` : ''}`) : '';
}

/** Lê um formulário como objeto simples. */
export function formData(form) {
  const out = {};
  for (const [k, v] of new FormData(form)) out[k] = typeof v === 'string' ? v.trim() : v;
  return out;
}

/** Transição suave entre estados de tela, quando o navegador suporta. */
export function transition(fn) {
  if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const vt = document.startViewTransition(fn);
    // Girar a tela/abrir o teclado durante a animação a cancela: não é erro, só segue sem animação.
    for (const p of [vt.ready, vt.finished, vt.updateCallbackDone]) p?.catch?.(() => {});
    return vt;
  }
  fn();
  return null;
}
