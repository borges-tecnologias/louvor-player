/**
 * Administração → Ajustes.
 * Restrições e funcionalidades ligadas/desligadas para todo o sistema (ex.: "Abrir cadastro público").
 * Os ajustes vêm do servidor (app/lib/settings.php → app_settings_defs()); esta tela desenha cada um
 * pelo tipo (bool = interruptor, int/text = campo, select = lista) e salva na hora.
 */
import { html, icon, raw, on } from '../lib/dom.js';
import { api } from '../lib/api.js';
import { toast, toastError } from '../ui/feedback.js';

export function settingsPanel(el) {
  let items = null;
  let alive = true;

  const control = (s) => {
    if (s.type === 'bool') {
      return html`<span class="cfg-state ${s.value ? 'on' : 'off'}">${s.value ? 'Ativado' : 'Desativado'}</span>
        <label class="switch" title="${s.value ? 'Desativar' : 'Ativar'}"><input type="checkbox" data-key="${s.key}" ${raw(s.value ? 'checked' : '')} aria-label="${s.label}"></label>`;
    }
    if (s.type === 'select') {
      return html`<select class="input" data-key="${s.key}" aria-label="${s.label}">${Object.entries(s.options || {}).map(([v, l]) => html`<option value="${v}" ${raw(String(s.value) === v ? 'selected' : '')}>${l}</option>`)}</select>`;
    }
    return html`<input class="input" data-key="${s.key}" type="${s.type === 'int' ? 'number' : 'text'}" value="${s.value ?? ''}" ${raw(s.min != null ? `min="${Number(s.min)}"` : '')} ${raw(s.max != null && s.type === 'int' ? `max="${Number(s.max)}"` : '')} aria-label="${s.label}">`;
  };

  const paint = () => {
    if (!alive) return;
    if (!items) { el.innerHTML = '<div class="skeleton" style="height:160px"></div>'; return; }
    const groups = new Map();
    for (const s of items) { if (!groups.has(s.group)) groups.set(s.group, []); groups.get(s.group).push(s); }
    el.innerHTML = String(html`
      <p class="muted" style="margin-bottom:14px">${icon('info', 'xs')} Ajustes que valem para todo o Louvor Player. As mudanças são salvas na hora.</p>
      ${[...groups].map(([g, list]) => html`<section class="card cfg-group"><h3>${g}</h3>
        ${list.map((s) => html`<div class="cfg-item" data-item="${s.key}">
          <div class="txt"><b>${s.label}</b>${s.help ? html`<small>${s.help}</small>` : ''}</div>
          ${control(s)}
        </div>`)}
      </section>`)}`);
  };

  const save = async (input) => {
    const key = input.dataset.key;
    const s = items.find((x) => x.key === key);
    const value = input.type === 'checkbox' ? input.checked : input.value;
    const row = input.closest('.cfg-item');
    row.classList.add('is-saving');
    try {
      const r = await api('settings_save', { body: { key, value: input.type === 'checkbox' ? (value ? 1 : 0) : value }, full: true });
      s.value = r.data.value;
      toast(r.message, 'success');
    } catch (err) {
      toastError(err);
    }
    paint();
  };

  const offs = [
    on(el, 'change', '[data-key]', (e, input) => save(input)),
  ];

  (async () => {
    paint();
    try { items = (await api('settings_get')).settings; } catch (e) {
      if (alive) el.innerHTML = String(html`<div class="empty">${icon('error')}<h3>Erro ao carregar</h3><p>${e.message}</p></div>`);
      return;
    }
    paint();
  })();
  return () => { alive = false; offs.forEach((f) => f()); };
}
