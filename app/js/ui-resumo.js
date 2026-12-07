// Resumo da compra finalizada: a folha #sResumo (quem finalizou vê na hora; o outro celular, quando o estado chega
// ou ao abrir o app) e o mesmo bloco dentro de uma compra do histórico.
// O que escrever vem de js/inicio.js (textoDoResumo); aqui só se desenha e se guarda "este aparelho já viu".

import { $, esc, brl, dataLonga, toast, abrirFolha, fecharFolha, folhaAberta } from './util.js';
import { conexao, chaveDe } from './api.js';
import { S, eu, aoMudar, agoraServidor } from './store.js';
import { textoDoResumo, resumoPorVer, lerVisto } from './inicio.js';
import { ico } from './icones.js';

// Cada lista deste aparelho guarda a última compra cujo resumo já foi mostrado: {id, em} (em = a hora da compra).
// Com a hora, a compra anterior não volta a pular na tela quando a última é excluída do histórico (ver resumoPorVer).
const K_VISTO = chaveDe('resumo', (conexao() || {}).id || '_');
const visto = () => { try { return lerVisto(localStorage.getItem(K_VISTO)); } catch (_) { return null; } };
// Nunca anda para trás: abrir de novo o resumo de uma compra mais antiga não desfaz o "já vi" da mais nova.
function marcarVisto(c) {
  if (!c || !c.id) return;
  const v = visto(), em = Number(c.em) > 0 ? Number(c.em) : 0;
  if (v && v.id !== String(c.id) && v.em > em) return;
  try { localStorage.setItem(K_VISTO, JSON.stringify({ id: String(c.id), em })); } catch (_) {}
}

let acoes = { cupom: null, historico: null };

const tipoTxt = t => (t === 'rapida' ? 'Compra rápida' : t === 'mes' ? 'Compra do mês' : '');
const nomesTxt = l => esc(l.nomes.join(', ') + (l.mais ? ` e mais ${l.mais}` : ''));

// Os blocos "não tinha", "ficou sem pegar" e "quem pegou" (também usados na compra aberta pelo histórico).
export function blocosDoResumo(c) {
  const t = textoDoResumo(c, eu());
  if (!t) return '';
  let h = '';
  if (t.faltou.n) h += `<div class="warn laranja res-l"><b>Não tinha no mercado (${t.faltou.n})</b>${nomesTxt(t.faltou)}</div>`;
  if (t.semPegar.n) h += `<div class="warn res-l"><b>${t.semPegar.n === 1 ? 'Ficou sem pegar (1)' : `Ficaram sem pegar (${t.semPegar.n})`}</b>${nomesTxt(t.semPegar)}</div>`;
  if (t.quem.length) {
    h += `<div class="lbl">Quem pegou</div><div class="group">${t.quem.map(q =>
      `<div class="arow"><span class="av ${q.eu ? 'eu' : ''}" aria-hidden="true">${esc(q.nome.charAt(0).toUpperCase())}</span><span class="txt">${esc(q.eu ? 'Você' : q.nome)}<small class="num">${q.n} ${q.n === 1 ? 'item' : 'itens'}</small></span></div>`).join('')}</div>`;
  }
  return h;
}

function desenha(c, opc) {
  const t = textoDoResumo(c, eu());
  if (!t) return false;
  const total = Number(c.total) || 0, por = String(c.por || '');
  const linha = [tipoTxt(c.tipo), dataLonga(c.data), c.mercado, por ? (por === eu() ? 'finalizada por você' : 'finalizada por ' + por) : ''].filter(Boolean);
  $('rBody').innerHTML = `
    <div class="res-topo ${t.certo ? 'bom' : ''}">
      <div class="res-ic" aria-hidden="true">${ico(t.certo ? 'okGrande' : 'mes')}</div>
      <h2>${esc(t.titulo)}</h2>
      <p>${esc(t.frase)}</p>
    </div>
    <div class="res-nums">
      <div><b class="num">${t.pegos}</b><small>${t.pegos === 1 ? 'item pego' : 'itens pegos'}</small></div>
      <div><b class="num">${total > 0 ? esc(brl(total)) : '—'}</b><small>${c.origem === 'cupom' ? 'total do cupom' : total > 0 ? 'total' : 'sem valor'}</small></div>
    </div>
    <p class="note res-linha">${esc(linha.join(' · '))}</p>
    ${blocosDoResumo(c)}
    ${t.semPreco && c.origem !== 'cupom' ? `<p class="note">${t.semPreco === 1 ? '1 item pego está sem preço na lista' : t.semPreco + ' itens pegos estão sem preço na lista'}${opc.cupom ? ': o cupom fiscal traz os valores exatos.' : '.'}</p>` : ''}
    ${opc.cupom ? '<button type="button" class="big ghost" id="rCupom">Importar o cupom fiscal</button>' : ''}
    ${opc.historico ? '<button type="button" class="big ghost" id="rHist">Ver no histórico</button>' : ''}
    <button type="button" class="big" data-close>Fechar</button>`;
  if ($('rCupom')) $('rCupom').onclick = () => { fecharFolha(); if (acoes.cupom) setTimeout(acoes.cupom, 80); };
  if ($('rHist')) $('rHist').onclick = () => { fecharFolha(); if (acoes.historico) acoes.historico(); };
  return true;
}

// Abre a folha com o resumo de 'c' (padrão: a última compra). Devolve false se a compra não tem resumo.
export function abrirResumo(c) {
  const ult = S.estado.ultima;
  c = c || ult;
  const daUltima = !!(c && ult && c.id && c.id === ult.id);
  if (!c || !desenha(c, { cupom: daUltima && c.origem !== 'cupom' && !!acoes.cupom, historico: !!acoes.historico })) return false;
  if (daUltima) marcarVisto(c);
  abrirFolha('sResumo');
  return true;
}

// Acabei de finalizar neste aparelho: o resumo abre na hora (o espelho já montou estado.ultima).
export function resumoDeAgora() {
  const u = S.estado.ultima;
  if (!u || !u.id) return false;
  marcarVisto(u);
  return abrirResumo(u);
}

// O estado mudou (ou o app abriu): há uma compra recém-finalizada que este aparelho ainda não mostrou?
// Sem nada aberto por cima, a folha abre; com outra folha ou uma pergunta na tela, vira um aviso com "Ver".
// O cupom que só troca os valores de uma compra já lançada também muda a "última compra": esse não pula na tela
// (o resumo continua no cartão da tela inicial). O cupom que ENCERRA a lista aberta é uma finalização como outra.
let eraAberta = false;
function conferir() {
  if (!S.carregado || document.hidden) return;   // com o app escondido, fica para quando ele voltar à tela
  const u = S.base.ultima;                        // só o que o servidor confirmou
  const fechouAgora = eraAberta && S.base.aberta === false;
  eraAberta = S.base.aberta !== false;
  const v = visto();
  // A compra que este aparelho finalizou foi anotada com a hora daqui: fica valendo a hora do servidor.
  if (u && v && u.id === v.id && Number(u.em) > 0 && Number(u.em) !== v.em) marcarVisto(u);
  if (!resumoPorVer(u, v, agoraServidor())) return;
  marcarVisto(u);
  if (u.origem === 'cupom' && !fechouAgora) return;
  const quem = u.por && u.por !== eu() ? u.por + ' finalizou a compra.' : 'Compra finalizada.';
  if (folhaAberta() || ($('confirm') && !$('confirm').hidden)) toast(quem, 'Ver resumo', () => abrirResumo(u), { destrutivo: true });
  else { abrirResumo(u); toast(quem); }
}

// acoesDaTela = {cupom(), historico()}: o que os botões da folha fazem (quem conhece as outras telas é main.js).
export function iniciarResumo(acoesDaTela) {
  acoes = { ...acoes, ...(acoesDaTela || {}) };
  eraAberta = S.carregado && S.base.aberta !== false;   // como o app estava da última vez que foi usado
  aoMudar(info => { if (info && info.origem === 'servidor') conferir(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) conferir(); });
  conferir();
}
