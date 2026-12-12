// Integra telas sobrepostas (janelas, player, Modo Culto, Modo Carro) ao botão "voltar"
// do Android/navegador.
//
// Modelo: UMA entrada no histórico representa "há algo aberto por cima".
//  • Abrir: empilha; cria a entrada só se ainda não existir.
//  • Voltar: fecha só o que está no topo; se ainda sobrar algo aberto, recria a entrada.
//  • Fechar pela interface (X, fundo, Esc): remove da pilha e, se nada mais ficou aberto,
//    desfaz a entrada um instante depois. Se outra janela abrir nesse instante (ex.: o menu
//    fecha e a confirmação "Excluir?" abre), ela reaproveita a entrada — nada é fechado por engano.
const stack = [];
let hasEntry = false;
let pendingBack = null;
let ignorePops = 0;

export function pushOverlay(name, close) {
  stack.push({ name, close });
  if (pendingBack) { clearTimeout(pendingBack); pendingBack = null; } // reaproveita a entrada
  if (!hasEntry) {
    history.pushState({ overlay: true }, '');
    hasEntry = true;
  }
}

function settle() {
  if (stack.length || !hasEntry || pendingBack) return;
  pendingBack = setTimeout(() => {
    pendingBack = null;
    if (stack.length || !hasEntry) return;
    hasEntry = false;
    ignorePops++;
    history.back();
  }, 80);
}

/** Fecha pela interface (botão X / seta / fundo): fecha e cuida do histórico. */
export function popOverlay(name) {
  const i = stack.findIndex((s) => s.name === name);
  if (i < 0) return;
  const [item] = stack.splice(i, 1);
  item.close?.();
  settle();
}

/** Remove sem mexer no histórico (ex.: a tela mudou com a janela aberta). */
export function dropOverlay(name) {
  const i = stack.findIndex((s) => s.name === name);
  if (i >= 0) stack.splice(i, 1);
  if (!stack.length) { hasEntry = false; if (pendingBack) { clearTimeout(pendingBack); pendingBack = null; } }
}

export const overlayOpen = (name) => stack.some((s) => s.name === name);
export const anyOverlay = () => stack.length > 0;

addEventListener('popstate', (e) => {
  if (ignorePops > 0) {          // o "voltar" que nós mesmos pedimos para limpar a entrada
    ignorePops--;
    e.stopImmediatePropagation();
    return;
  }
  if (!stack.length) return;     // navegação normal entre telas
  hasEntry = false;
  const top = stack.pop();
  top.close?.();
  if (stack.length) {            // ainda há algo aberto: a próxima volta fecha o seguinte
    history.pushState({ overlay: true }, '');
    hasEntry = true;
  }
  e.stopImmediatePropagation();
}, true);
