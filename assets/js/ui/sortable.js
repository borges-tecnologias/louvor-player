// Reordenação por arrasto (toque e mouse) a partir de uma alça [data-drag].
export function sortable(list, onMove, { item = '[data-index]', handle = '[data-drag]' } = {}) {
  let drag = null;

  const down = (e) => {
    const h = e.target.closest(handle);
    if (!h || !list.contains(h)) return;
    const el = h.closest(item);
    if (!el) return;
    e.preventDefault();
    const items = [...list.querySelectorAll(item)];
    drag = {
      el, items, from: items.indexOf(el), to: items.indexOf(el),
      startY: e.clientY, rects: items.map((i) => i.getBoundingClientRect()),
    };
    el.style.zIndex = 5;
    el.style.position = 'relative';
    el.style.background = 'var(--raised)';
    el.style.boxShadow = 'var(--shadow-2)';
    el.style.borderRadius = '12px';
    h.setPointerCapture?.(e.pointerId);
    navigator.vibrate?.(10);
  };

  const move = (e) => {
    if (!drag) return;
    const dy = e.clientY - drag.startY;
    drag.el.style.transform = `translateY(${dy}px)`;
    const center = drag.rects[drag.from].top + drag.rects[drag.from].height / 2 + dy;
    let to = drag.from;
    drag.rects.forEach((r, i) => {
      if (i < drag.from && center < r.top + r.height / 2) to = Math.min(to, i);
      if (i > drag.from && center > r.top + r.height / 2) to = Math.max(to, i);
    });
    if (to !== drag.to) {
      drag.to = to;
      const h = drag.rects[drag.from].height + 2;
      drag.items.forEach((it, i) => {
        if (it === drag.el) return;
        let shift = 0;
        if (drag.from < to && i > drag.from && i <= to) shift = -h;
        if (drag.from > to && i < drag.from && i >= to) shift = h;
        it.style.transition = 'transform .2s';
        it.style.transform = shift ? `translateY(${shift}px)` : '';
      });
    }
  };

  const up = () => {
    if (!drag) return;
    const { from, to, items } = drag;
    items.forEach((it) => { it.style.cssText = ''; });
    drag = null;
    if (from !== to) onMove(from, to);
  };

  list.addEventListener('pointerdown', down);
  list.addEventListener('pointermove', move);
  list.addEventListener('pointerup', up);
  list.addEventListener('pointercancel', up);
  return () => {
    list.removeEventListener('pointerdown', down);
    list.removeEventListener('pointermove', move);
    list.removeEventListener('pointerup', up);
    list.removeEventListener('pointercancel', up);
  };
}
