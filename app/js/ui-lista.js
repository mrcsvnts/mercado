// Tela da lista: seções, marcar, deslizar, ajuste rápido, adicionar/buscar, modo compra,
// progresso, finalizar, lista fechada, atividade e envio por texto.

import { $, esc, brl, n2, qtxt, parseN, hojeISO, dataLonga, ic, normal, toast, pedir, abrirFolha, fecharFolha, vibrar, uid8,
  haQuanto, adivinha, passo, pref, salvarPref, compartilhar, CHECK } from './util.js';
import { S, enviar, aoMudar, eu, status, pendentes, agoraServidor, mensagemErro } from './store.js';
import { abrirItem } from './ui-item.js';
import { abrirCupom } from './ui-cupom.js';
import { invalidarHistorico } from './ui-hist.js';
import { ico } from './icones.js';

const LARG = 92;   // largura de cada botão escondido atrás da linha

let filtro = pref('falta') === '1';
let modo = pref('modo') === '1';
let busca = '';
let ajustando = null, tAjuste = 0;
let flash = new Set();
const apagando = {};
const colapso = {};
let sw = null, arrastando = false, ignoraClique = false, sujo = false, tLongo = 0;
let trava = null;
let pronto = false;

const E = () => S.estado;
const itensVisiveis = () => E().itens.filter(i => !apagando[i.id]);
const acha = id => E().itens.find(i => i.id === id);

/* ---------- status e presença ---------- */
function renderStatus() {
  const st = status(), n = pendentes();
  $('dot').className = 'dot ' + (st === 'ok' ? '' : st === 'salvando' ? 'busy' : st === 'offline' ? 'off' : 'err');
  $('syncTxt').textContent = st === 'ok' ? (S.carregado ? 'Ao vivo · atualiza sozinho' : 'Carregando…')
    : st === 'salvando' ? 'Salvando…'
    : st === 'offline' ? (n ? `Sem internet · ${n} ${n > 1 ? 'alterações guardadas' : 'alteração guardada'}, sobem sozinhas` : 'Sem internet · pode continuar, nada se perde')
    : (mensagemErro() || 'Não consegui falar com o servidor.');
}

let presTxt = null;
function renderPresenca() {
  const p = E().presenca || {}, agora = agoraServidor(), meu = eu();
  const on = Object.keys(p).filter(n => n && n !== meu && agora - Number(p[n]) < 20000);
  const t = !on.length ? '' : on.length === 1 ? `${on[0]} está na lista agora` : `${on.join(' e ')} estão na lista agora`;
  if (t === presTxt) return;
  presTxt = t;
  const el = $('pres'); el.hidden = !t; el.textContent = '';
  if (t) { const d = document.createElement('span'); d.className = 'dot'; el.appendChild(d); el.appendChild(document.createTextNode(t)); }
}

/* ---------- lista ---------- */
function linha(i, agora) {
  const skip = i.qtd <= 0, nt = i.falta && !skip, on = i.pego && !skip, outro = on && i.por && i.por !== eu();
  const det = [];
  if (skip) det.push('Não precisa desta vez');
  if (nt) det.push('<span class="nt-t">Não tinha no mercado</span>');
  if (outro) det.push(`<span class="quem"><i class="av-p so-m3" aria-hidden="true">${esc(String(i.por).trim().charAt(0).toUpperCase())}</i>pego por ${esc(i.por)}${i.quando ? ' · ' + esc(haQuanto(i.quando, agora)) : ''}</span>`);
  if (i.obs) det.push(esc(i.obs));
  if (i.preco) det.push(esc(brl(i.preco) + (i.un === 'un' ? '' : ' / ' + i.un)));
  const id = esc(i.id);
  const esq = skip ? `<div class="act esq volta"><button type="button" data-a="pular" tabindex="-1">${ico('volta')}Precisa desta vez</button></div>`
    : `<div class="act esq"><button type="button" data-a="falta" tabindex="-1">${nt ? ico('ok') + 'Tinha, sim' : ico('naoTinha') + 'Não tinha'}</button><button type="button" class="cinza" data-a="pular" tabindex="-1">${ico('fora')}Fora desta vez</button></div>`;
  const q = ajustando === i.id && !skip
    ? `<span class="step rapido" data-st="${id}"><button type="button" data-d="-1" aria-label="Menos">−</button><b class="num">${esc(qtxt(i.qtd, i.un))}</b><button type="button" data-d="1" aria-label="Mais">+</button></span>`
    : `<button type="button" class="qty num ${i.qtd !== i.padrao ? 'mudou' : ''}" data-q="${id}" aria-label="Quantidade de ${esc(i.nome)}: ${skip ? 'fora desta compra' : esc(qtxt(i.qtd, i.un))}">${skip ? '—' : esc(qtxt(i.qtd, i.un))}</button>`;
  return `<div class="sw ${on ? 'on' : ''} ${skip ? 'skip' : ''} ${nt ? 'nt' : ''} ${outro ? 'outro' : ''}" data-id="${id}">`
    + `<div class="act del"><button type="button" data-a="del" tabindex="-1">${ico('lixo')}Apagar</button></div>${esq}`
    + `<div class="row ${flash.has(i.id) ? 'flash' : ''}" data-id="${id}" role="checkbox" aria-checked="${on}" tabindex="0"><span class="circ">${CHECK}</span>`
    + `<div class="body"><span class="txt"><span class="nm">${esc(i.nome)}</span>${det.length ? `<span class="dt num">${det.join('<span class="sp"> · </span>')}</span>` : ''}</span>${q}`
    + `<button type="button" class="mais" data-mais="${id}" aria-label="Editar ${esc(i.nome)}">${ico('mais')}</button></div></div></div>`;
}

function contas(its) {
  const c = { tot: 0, on: 0, nt: 0, val: 0, resta: 0, sem: 0, itensTot: its.length };
  its.forEach(i => {
    if (i.qtd <= 0) return;
    c.tot++;
    if (i.pego) { c.on++; if (i.preco) c.val += i.preco * i.qtd; else c.sem++; }
    else if (i.falta) c.nt++;
    else if (i.preco) c.resta += i.preco * i.qtd;
  });
  return c;
}

export function renderLista() {
  if (!pronto) return;
  if (arrastando) { sujo = true; return; }
  sujo = false;
  const est = E(), its = itensVisiveis(), agora = agoraServidor();
  renderStatus(); renderPresenca();

  const grupos = {};
  its.forEach(i => (grupos[i.secao] = grupos[i.secao] || []).push(i));
  const ordem = est.secoes.concat(Object.keys(grupos).filter(s => est.secoes.indexOf(s) < 0));
  let h = '';
  ordem.forEach(sec => {
    const g = grupos[sec]; if (!g) return;
    g.sort((a, b) => a.ordem - b.ordem);
    const need = g.filter(i => i.qtd > 0), b = need.filter(i => i.pego).length, f = need.filter(i => i.falta && !i.pego).length;
    const done = need.length > 0 && b + f === need.length;
    const fech = colapso[sec] === true || (filtro && done && colapso[sec] !== false);
    h += `<div class="blk ${done ? 'done' : ''} ${need.length ? '' : 'vazia'} ${fech ? 'fech' : ''}"><button type="button" class="sec-h" data-sec="${esc(sec)}" aria-expanded="${!fech}">${ic(sec)}<span>${esc(sec)}</span>`
      + `<small class="num">${done ? '✓ ' : ''}${b}/${need.length}${f ? ' · ' + f + ' não tinha' : ''}</small>${ico('seta')}</button><div class="group">${g.map(i => linha(i, agora)).join('')}</div></div>`;
  });
  const c = contas(its);
  const list = $('list');
  if (!S.carregado) {
    list.innerHTML = status() === 'offline'
      ? '<p class="empty">Sem internet para buscar a lista pela primeira vez.<br>Assim que a conexão voltar ela aparece aqui.</p>'
      : '<div class="spin"><i></i>Carregando a lista…</div>';
  } else if (!h) {
    list.innerHTML = '<p class="empty">A lista está vazia.<br>Escreva no campo acima para pôr o primeiro item.</p>';
  } else {
    const tudo = c.tot && c.on + c.nt === c.tot;
    list.innerHTML = (tudo ? `<p class="empty" style="padding-bottom:0">${c.on ? 'Pegou tudo. Bora pro caixa e finalizar a compra.' : 'Nada mais para pegar.'}</p>` : '') + h
      + '<p class="dica">Toque no item para marcar. Arraste para a esquerda para apagar; para a direita para dizer que não tinha ou tirar desta compra. Segure o dedo para editar.</p>';
  }
  flash = new Set();

  // cartão de progresso
  $('cProg').textContent = !S.carregado ? '…' : c.on ? `${c.on} de ${c.tot} pegos` : `${c.tot} ${c.tot === 1 ? 'item' : 'itens'} na lista`;
  $('cVal').textContent = c.on ? (c.val ? 'No carrinho: ' + brl(c.val) : '') : (est.ultima ? 'Última: ' + brl(est.ultima.total) : '');
  const pOn = c.tot ? c.on / c.tot * 100 : 0, pNt = c.tot ? c.nt / c.tot * 100 : 0;
  $('cBar').style.width = pOn + '%'; $('cBarNt').style.width = pNt + '%';
  $('cProgBar').setAttribute('aria-valuenow', String(Math.round(pOn)));
  $('cProgBar').classList.toggle('onda', c.on > 0 && c.on + c.nt < c.tot);   // pele Material 3: a barra ondula enquanto há o que pegar
  const res = [];
  if (c.val || c.resta) res.push('Estimativa: ' + brl(c.val + c.resta));
  if (c.on && c.resta) res.push('falta ' + brl(c.resta));
  if (c.sem && c.val) res.push(c.sem + (c.sem === 1 ? ' pego sem preço' : ' pegos sem preço'));
  if (c.nt) res.push(c.nt + ' não tinha');
  $('cRes').textContent = res.join(' · ');
  $('btnFin').disabled = !c.on;
  const limpar = c.on > 0 || c.nt > 0;
  $('btnLimpar').textContent = limpar ? 'Limpar' : 'Fechar lista'; $('btnLimpar').dataset.modo = limpar ? 'limpar' : 'fechar';

  renderPend(est);
  $('dlMerc').innerHTML = (est.mercados || []).map(m => `<option value="${esc(m)}">`).join('');

  const aberta = est.aberta !== false;
  if (!aberta && modo) setModo(false);   // a lista fechou (aqui ou no outro celular): solta a tela e sai do modo compra
  $('aberta').hidden = !aberta; $('fechada').hidden = aberta;
  if (!aberta) renderFechada(est);
  if (busca) renderBusca();
}

function renderPend(est) {
  const p = est.pendentes || [], pr = p.find(x => x.pronto), p0 = pr || p[0];
  const dm = s => esc(String(s || '').split('-').reverse().slice(0, 2).join('/'));
  let h = '';
  if (status() === 'erro' && mensagemErro()) {
    h += `<div class="banner red">${ico('erro')}<span class="t">${esc(mensagemErro())}<small>Suas alterações ficam guardadas neste aparelho.</small></span><button type="button" class="pill" id="pAjustes">Ajustes</button></div>`;
  }
  if (p.length) {
    h += pr
      ? `<div class="banner ok">${ico('okCirc')}<span class="t">O cupom de ${dm(pr.em)} chegou na SEFAZ<small>Toque para importar com os preços exatos.</small></span><button type="button" class="pill" id="pTentar">Importar</button></div>`
      : `<div class="banner">${ico('relogio')}<span class="t">${p.length === 1 ? 'Cupom de ' + dm(p[0].em) + ' esperando a SEFAZ' : p.length + ' cupons esperando a SEFAZ'}<small>O mercado tem até 24 h para enviar. O app confere sozinho e avisa aqui.</small></span><button type="button" class="pill" id="pTentar">Tentar</button></div>`;
  }
  $('pend').innerHTML = h;
  if ($('pTentar')) $('pTentar').onclick = () => abrirCupom(p0.url);
  if ($('pAjustes')) $('pAjustes').onclick = () => $('btnConfig').click();
}

function renderFechada(est) {
  const u = est.ultima, n = est.itens.filter(i => i.padrao > 0).length;
  $('fechada').innerHTML = `<div class="card done-card"><div class="ok">${ico('okGrande')}</div><h2>${u ? 'Compra finalizada' : 'Lista fechada'}</h2>`
    + (u ? `<span class="tot num">${esc(brl(u.total))}</span><p>${esc(dataLonga(u.data))}${u.mercado ? ' · ' + esc(u.mercado) : ''}<br>${esc(u.itens)} ${Number(u.itens) === 1 ? 'item' : 'itens'} · ${u.origem === 'cupom' ? 'valores do cupom fiscal' : 'lançada no app'}</p>` : '')
    + `<button type="button" class="linkbtn" id="fVerHist">Ver no histórico</button></div>`
    + `<button type="button" class="abrir" id="fAbrir"><span class="ic2">${ico('lista')}</span><span><b>Abrir nova lista</b><small>Começa com os ${n} itens que vocês costumam comprar</small></span>${ico('chev')}</button>`
    + (u && u.origem !== 'cupom' ? `<button type="button" class="abrir" id="fCupom"><span class="ic2">${ico('qr')}</span><span><b>Importar o cupom</b><small>Troca os valores lançados pelos exatos e atualiza a lista</small></span></button>` : '');
  $('fAbrir').onclick = abrirListaJa;
  $('fVerHist').onclick = () => document.querySelector('[data-tab=vHist]').click();
  if ($('fCupom')) $('fCupom').onclick = () => abrirCupom();
}

/* ---------- ações ---------- */
function marcar(it) {
  if (it.qtd <= 0) { abrirItem(it); return; }
  const outro = it.pego && it.por && it.por !== eu() ? it.por : '';
  enviar({ t: 'marcar', item: it.id, valor: !it.pego });
  vibrar(it.pego ? 6 : 10);
  if (outro) toast(`${it.nome} voltou para a lista (${outro} tinha pegado).`, 'Desfazer', () => enviar({ t: 'marcar', item: it.id, valor: true }));
}

export function apagar(id) {
  const it = acha(id); if (!it || apagando[id]) return;
  vibrar(12);
  // Só vai para o servidor depois de 6 s (ou ao sair do app), para dar tempo de desfazer.
  apagando[id] = setTimeout(() => { delete apagando[id]; enviar({ t: 'remover', item: id }); }, 6000);
  renderLista();
  toast(`${it.nome} saiu da lista.`, 'Desfazer', () => { clearTimeout(apagando[id]); delete apagando[id]; renderLista(); });
}
function apagaJa() {
  Object.keys(apagando).forEach(id => { clearTimeout(apagando[id]); delete apagando[id]; enviar({ t: 'remover', item: id }); });
}

function pular(id) {
  const it = acha(id); if (!it) return;
  const antes = it.qtd, novo = antes > 0 ? 0 : (it.padrao > 0 ? it.padrao : 1);
  enviar({ t: 'ajustar', item: id, qtd: novo });
  toast(novo ? `${it.nome} volta para esta compra.` : `${it.nome} fica de fora desta vez.`, 'Desfazer', () => enviar({ t: 'ajustar', item: id, qtd: antes }));
}

function naoTinha(id) {
  const it = acha(id); if (!it) return;
  const v = !it.falta, estava = it.pego;
  enviar({ t: 'falta', item: id, valor: v });
  vibrar(12);
  toast(v ? `${it.nome}: não tinha no mercado.` : `${it.nome} voltou para a lista.`, 'Desfazer', () => {
    enviar({ t: 'falta', item: id, valor: !v });
    if (v && estava) enviar({ t: 'marcar', item: id, valor: true });
  });
}

function ajusteRapido(id, d) {
  const it = acha(id); if (!it) return;
  const q = Math.max(0, Math.round((it.qtd + d * passo(it.un)) * 1000) / 1000);
  if (q === it.qtd) return;
  enviar({ t: 'ajustar', item: id, qtd: q });
  vibrar(6);
  if (q <= 0) { ajustando = null; toast(`${it.nome} fica de fora desta vez.`, 'Desfazer', () => enviar({ t: 'ajustar', item: id, qtd: it.qtd })); }
}
function armaAjuste(id) {
  ajustando = id; clearTimeout(tAjuste);
  if (id) tAjuste = setTimeout(() => { ajustando = null; renderLista(); }, 4000);
}

function fecharListaJa() { enviar({ t: 'fecharLista' }); setModo(false); scrollTo(0, 0); toast('Lista fechada.', 'Desfazer', abrirListaJa); }
// Fechar reinicia a lista: se há quantidade ajustada ou observação, o Desfazer não as devolve. Então pergunta antes.
function fecharComCuidado() {
  if (itensVisiveis().some(i => i.qtd !== i.padrao || i.obs)) {
    pedir('Fechar a lista?', 'As quantidades ajustadas e as observações desta compra voltam ao de costume.', 'Fechar', fecharListaJa, true);
  } else fecharListaJa();
}
function abrirListaJa() { enviar({ t: 'abrirLista' }); toast('Lista aberta.', 'Desfazer', fecharListaJa); }

/* ---------- deslizar e segurar ---------- */
function poeX(w, x) {
  w._x = x;
  w.querySelector('.row').style.transform = x ? `translateX(${x}px)` : '';
  w.classList.toggle('dl', x < 0); w.classList.toggle('dr', x > 0);
}
function fecharSw(menos) {
  $('list').querySelectorAll('.sw.open').forEach(w => { if (w !== menos) { w.classList.remove('open'); poeX(w, 0); } });
}
function soltar(e) {
  if (!sw || e.pointerId !== sw.pid) return;
  const s = sw; sw = null; clearTimeout(tLongo);
  if (s.longo) { setTimeout(() => { ignoraClique = false; }, 400); return; }
  if (!s.on) return;
  arrastando = false; ignoraClique = true; setTimeout(() => { ignoraClique = false; }, 350);
  s.w.classList.remove('drag');
  const W = s.w.offsetWidth, x = s.x, id = s.w.dataset.id;
  const fim = () => { if (sujo) renderLista(); };
  if (e.type === 'pointercancel') { s.w.classList.remove('open'); poeX(s.w, 0); fim(); return; }
  if (x < -W * .5) { poeX(s.w, -W); setTimeout(() => apagar(id), 180); return; }
  if (x < -50) { s.w.classList.add('open'); poeX(s.w, -LARG); return; }
  const botoes = s.w.querySelectorAll('.act.esq button');
  if (x > W * .6 && botoes.length) {
    s.w.classList.remove('open'); poeX(s.w, 0);
    const a = botoes[0].dataset.a; setTimeout(() => (a === 'falta' ? naoTinha(id) : pular(id)), 200); return;
  }
  if (x > 50) { s.w.classList.add('open'); poeX(s.w, LARG * botoes.length); return; }
  s.w.classList.remove('open'); poeX(s.w, 0); fim();
}

function ligaLista() {
  const list = $('list');
  list.addEventListener('click', e => {
    if (ignoraClique) return;
    const t = e.target;
    const a = t.closest('.act [data-a]');
    if (a) {
      const id = a.closest('.sw').dataset.id; fecharSw();
      if (a.dataset.a === 'del') apagar(id); else if (a.dataset.a === 'falta') naoTinha(id); else pular(id);
      return;
    }
    if (t.closest('.sw.open')) { fecharSw(); return; }
    const d = t.closest('[data-st] [data-d]');
    if (d) { const id = d.closest('[data-st]').dataset.st; armaAjuste(id); ajusteRapido(id, Number(d.dataset.d)); return; }
    if (t.closest('[data-st]')) return;
    const q = t.closest('[data-q]');
    if (q) { const it = acha(q.dataset.q); if (!it) return; if (it.qtd <= 0) { pular(it.id); return; } armaAjuste(it.id); renderLista(); return; }
    if (ajustando) { armaAjuste(null); renderLista(); if (!t.closest('[data-mais]') && !t.closest('.sec-h')) return; }
    const m = t.closest('[data-mais]');
    if (m) { const it = acha(m.dataset.mais); if (it) abrirItem(it); return; }
    const sh = t.closest('.sec-h');
    if (sh) {
      const blk = sh.parentElement, sec = sh.dataset.sec;
      colapso[sec] = !blk.classList.contains('fech');
      renderLista(); return;
    }
    const row = t.closest('.row'); if (!row) return;
    const it = acha(row.dataset.id); if (it) marcar(it);
  });
  list.addEventListener('keydown', e => {
    if ((e.key !== ' ' && e.key !== 'Enter') || !e.target.classList || !e.target.classList.contains('row')) return;
    e.preventDefault();
    const it = acha(e.target.dataset.id); if (it) marcar(it);
  });
  list.addEventListener('contextmenu', e => { if (e.target.closest('.row')) e.preventDefault(); });
  list.addEventListener('pointerdown', e => {
    if (e.button) return;
    if (sw && sw.on) return;   // já há um deslize em curso: outro dedo na tela não toma o lugar dele
    const w = e.target.closest('.sw'); fecharSw(w);
    if (!w || e.target.closest('.act')) return;
    sw = { w, x0: e.clientX, y0: e.clientY, base: w._x || 0, x: 0, on: false, pid: e.pointerId, longo: false };
    clearTimeout(tLongo);
    if (!e.target.closest('button')) {
      const s = sw;
      tLongo = setTimeout(() => {
        if (sw !== s || s.on) return;
        const it = acha(w.dataset.id); if (!it) return;
        s.longo = true; ignoraClique = true; vibrar(15); abrirItem(it);
      }, 520);
    }
  });
  list.addEventListener('pointermove', e => {
    if (!sw || e.pointerId !== sw.pid || sw.longo) return;
    const dx = e.clientX - sw.x0, dy = e.clientY - sw.y0;
    if (!sw.on) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      clearTimeout(tLongo);
      if (Math.abs(dy) > Math.abs(dx)) { sw = null; return; }
      sw.on = true; arrastando = true; sw.w.classList.add('drag');
      try { sw.w.querySelector('.row').setPointerCapture(e.pointerId); } catch (_) {}
    }
    let x = sw.base + dx;
    const max = LARG * 2 + 20;
    if (x > max) x = max + (x - max) * .45;
    sw.x = x; poeX(sw.w, x);
  });
  list.addEventListener('pointerup', soltar);
  list.addEventListener('pointercancel', soltar);
  addEventListener('pagehide', apagaJa);
  document.addEventListener('visibilitychange', () => { if (document.hidden) apagaJa(); });
}

/* ---------- adicionar ou buscar ---------- */
const UN_MAP = { kg: 'kg', quilo: 'kg', quilos: 'kg', kilo: 'kg', kilos: 'kg', g: 'g', gr: 'g', grama: 'g', gramas: 'g', l: 'L', lt: 'L', litro: 'L', litros: 'L',
  ml: 'ml', un: 'un', und: 'un', unidade: 'un', unidades: 'un', pct: 'pct', pacote: 'pct', pacotes: 'pct', cx: 'cx', caixa: 'cx', caixas: 'cx', dz: 'dz', duzia: 'dz', duzias: 'dz' };
const NUM_PAL = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, meio: 0.5, meia: 0.5 };
const U_RE = '(kg|quilos?|kilos?|gr|gramas?|g|litros?|lt|ml|l|unidades?|und|un|pct|pacotes?|cx|caixas?|dz|d[uú]zias?)';
const semAcento = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// "2 kg tomate", "tomate 2kg", "3 leite", "dois quilos de tomate" → {nome, qtd, un}
export function parseEntrada(txt) {
  let t = String(txt || '').trim().replace(/\s+/g, ' ');
  let qtd = null, un = null, nome = t;
  let m = t.match(/^(um|uma|dois|duas|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|meio|meia)\s+(.+)$/i);
  if (m) t = NUM_PAL[semAcento(m[1])] + ' ' + m[2];
  m = t.match(new RegExp('^(\\d+(?:[.,]\\d+)?)\\s*' + U_RE + '?\\s+(?:de\\s+)?(.+)$', 'i'));
  if (m) { qtd = parseN(m[1]); un = m[2]; nome = m[3]; }
  else {
    m = t.match(new RegExp('^(.+?)\\s+(\\d+(?:[.,]\\d+)?)\\s*' + U_RE + '?$', 'i'));
    if (m) { nome = m[1]; qtd = parseN(m[2]); un = m[3]; } else nome = t;
  }
  nome = nome.trim().slice(0, 60);
  if (nome) nome = nome.charAt(0).toUpperCase() + nome.slice(1);
  if (!qtd || qtd <= 0) qtd = null;
  return { nome, qtd, un: un ? (UN_MAP[semAcento(un)] || null) : null };
}

function achados(p) {
  const alvo = normal(p.nome), tk = alvo.split(' ').filter(Boolean);
  if (!tk.length) return { lista: [], exato: null };
  const its = itensVisiveis();
  const lista = its.map(i => ({ i, n: normal(i.nome) })).filter(x => tk.every(t => x.n.indexOf(t) >= 0))
    .sort((a, b) => (a.n.indexOf(alvo) === 0 ? 0 : 1) - (b.n.indexOf(alvo) === 0 ? 0 : 1) || a.n.length - b.n.length).slice(0, 12).map(x => x.i);
  return { lista, exato: its.find(i => normal(i.nome) === alvo) || null };
}

function renderBusca() {
  const sug = $('sug');
  $('qLimpa').hidden = !busca;
  $('corpo').hidden = !!busca; sug.hidden = !busca;
  if (!busca) { sug.innerHTML = ''; return; }
  const p = parseEntrada(busca), est = E(), r = achados(p);
  let h = '';
  if (p.nome && !r.exato) {
    const sec = adivinha(p.nome, est.itens, est.pistas) || 'Outros';
    h += `<button type="button" class="srow novo" data-novo="1"><span class="mais-ic" aria-hidden="true">+</span><span class="txt"><span class="nm">Adicionar “${esc(p.nome)}”</span><small>${p.qtd ? esc(qtxt(p.qtd, p.un || 'un')) + ' · ' : ''}${esc(sec)}</small></span></button>`;
  }
  r.lista.forEach(i => {
    let st, ja = false;
    if (i.qtd <= 0) st = 'fora desta compra · toque para trazer de volta';
    else if (i.pego) { st = i.por && i.por !== eu() ? `já pego por ${i.por}` : 'você já pegou'; ja = true; }
    else if (i.falta) st = 'não tinha no mercado';
    else st = 'na lista, falta pegar';
    h += `<button type="button" class="srow" data-item="${esc(i.id)}">${ic(i.secao)}<span class="txt"><span class="nm">${esc(i.nome)}</span><small class="${ja ? 'ja' : ''}">${esc(i.secao)} · ${esc(st)}</small></span><span class="lado num">${i.qtd > 0 ? esc(qtxt(i.qtd, i.un)) : ''}</span></button>`;
  });
  sug.innerHTML = h ? `<div class="group">${h}</div>` : '<p class="empty">Escreva o nome do item.</p>';
}

function limpaBusca(foco) {
  busca = ''; $('q').value = ''; renderBusca();
  if (foco) $('q').focus(); else $('q').blur();
}

function mostrarNaLista(id) {
  const it = acha(id);
  if (it) colapso[it.secao] = false;
  if (filtro && it && (it.pego || it.falta || it.qtd <= 0)) setFiltro(false);
  flash.add(id); renderLista();
  requestAnimationFrame(() => {
    const el = $('list').querySelector(`.row[data-id="${CSS.escape(id)}"]`);
    if (el) el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });
}

// Quantidade digitada na busca, na unidade do item. "500 g" num item em kg vira 0,5; sem conversão possível
// ("2 kg" num item em un), devolve null e a quantidade do item não é mexida.
const CONV = { 'g>kg': 0.001, 'kg>g': 1000, 'ml>L': 0.001, 'L>ml': 1000 };
function qtdNaUnidade(p, un) {
  if (!p.qtd) return null;
  if (!p.un || p.un === un) return p.qtd;
  const f = CONV[p.un + '>' + un];
  return f ? Math.round(p.qtd * f * 1000) / 1000 : null;
}

function escolher(it, p) {
  const qd = qtdNaUnidade(p, it.un);
  if (it.qtd <= 0) {
    const q = qd || (it.padrao > 0 ? it.padrao : 1);
    enviar({ t: 'ajustar', item: it.id, qtd: q });
    toast(`${it.nome} voltou para esta compra.`);
    limpaBusca(true); return;
  }
  if (qd && qd !== it.qtd) {
    enviar({ t: 'ajustar', item: it.id, qtd: qd });
    toast(`${it.nome}: ${qtxt(qd, it.un)} nesta compra.`);
    limpaBusca(true); return;
  }
  limpaBusca(false); mostrarNaLista(it.id);
}

function criar(p) {
  if (!p.nome) return;
  const est = E(), id = uid8();
  const secao = adivinha(p.nome, est.itens, est.pistas) || 'Outros';
  const qtd = p.qtd || 1;
  enviar({ t: 'salvarItem', item: id, d: { nome: p.nome, secao, padrao: qtd, un: p.un || 'un', qtd, preco: null, obs: '' } });
  vibrar(10);
  flash.add(id);
  limpaBusca(true);
  toast(`${p.nome} entrou em ${secao}.`, 'Editar', () => { const it = acha(id); if (it) abrirItem(it); });
}

function confirmaBusca() {
  if (!busca.trim()) return;
  const p = parseEntrada(busca), r = achados(p);
  if (r.exato) escolher(r.exato, p); else criar(p);
}

function ligaBusca() {
  const q = $('q');
  q.addEventListener('input', () => { busca = q.value; renderBusca(); });
  q.addEventListener('focus', () => {
    const nav = document.querySelector('#vLista [data-nav]');
    const y = $('busca').getBoundingClientRect().top + scrollY - (nav ? nav.offsetHeight : 46);
    if (scrollY < y) scrollTo(0, y);
  });
  q.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); confirmaBusca(); }
    else if (e.key === 'Escape' && busca) { e.stopPropagation(); limpaBusca(false); }
  });
  $('qLimpa').onclick = () => limpaBusca(true);
  $('sug').addEventListener('click', e => {
    const p = parseEntrada(busca);
    if (e.target.closest('[data-novo]')) { criar(p); return; }
    const b = e.target.closest('[data-item]'); if (!b) return;
    const it = acha(b.dataset.item); if (it) escolher(it, p);
  });

  // ditado (só onde o navegador tem)
  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Rec) return;
  const mic = $('qMic'); mic.hidden = false;
  let rec = null;
  mic.onclick = () => {
    if (rec) { try { rec.stop(); } catch (_) {} return; }
    try {
      rec = new Rec(); rec.lang = 'pt-BR'; rec.interimResults = true; rec.maxAlternatives = 1;
      rec.onresult = ev => {
        const t = Array.from(ev.results).map(r => r[0].transcript).join(' ').trim();
        q.value = t; busca = t; renderBusca();
      };
      rec.onerror = ev => { if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') toast('Sem permissão para usar o microfone.'); };
      rec.onend = () => { rec = null; mic.setAttribute('aria-pressed', 'false'); };
      rec.start(); mic.setAttribute('aria-pressed', 'true'); vibrar(10);
    } catch (_) { rec = null; mic.setAttribute('aria-pressed', 'false'); toast('Não consegui ligar o microfone.'); }
  };
}

export function focarBusca() {
  if (E().aberta === false) { toast('A lista está fechada.', 'Abrir', abrirListaJa); return; }
  $('q').focus();
}

/* ---------- filtro e modo compra ---------- */
function setFiltro(f) {
  filtro = !!f;
  $('fTudo').setAttribute('aria-pressed', String(!filtro)); $('fFalta').setAttribute('aria-pressed', String(filtro));
  $('vLista').classList.toggle('falta', filtro);
  salvarPref('falta', filtro ? '1' : '');
  Object.keys(colapso).forEach(k => delete colapso[k]);
}

async function pedirTela() {
  if (!modo || pref('tela', '1') === '0' || !('wakeLock' in navigator) || document.hidden || trava) return;
  try {
    trava = await navigator.wakeLock.request('screen');
    trava.addEventListener('release', () => { trava = null; });
  } catch (_) { trava = null; }
}
function soltarTela() { if (trava) { const t = trava; trava = null; t.release().catch(() => {}); } }
// Chamado também por Ajustes quando a opção "manter tela acesa" muda.
export function atualizarTela() { if (modo && pref('tela', '1') !== '0') pedirTela(); else soltarTela(); }

function setModo(v, avisa) {
  modo = !!v;
  salvarPref('modo', modo ? '1' : '');
  document.body.classList.toggle('modo', modo);
  $('btnModo').setAttribute('aria-pressed', String(modo));
  atualizarTela();
  if (modo) setFiltro(true);
  if (avisa) {
    const acesa = modo && pref('tela', '1') !== '0' && 'wakeLock' in navigator;
    toast(modo ? (acesa ? 'Modo compra: tela acesa, letras maiores e só o que falta pegar.' : 'Modo compra: letras maiores e só o que falta pegar.') : 'Modo compra desligado.');
    renderLista();
  }
}

/* ---------- finalizar ---------- */
function abrirFinalizar() {
  const est = E(), its = itensVisiveis().filter(i => i.qtd > 0);
  const pegos = its.filter(i => i.pego && !i.falta), nt = its.filter(i => i.falta && !i.pego), resto = its.filter(i => !i.pego && !i.falta);
  if (!pegos.length) return;
  const soma = pegos.reduce((s, i) => s + (i.preco ? i.preco * i.qtd : 0), 0), sem = pegos.filter(i => !i.preco).length;
  const nomes = l => esc(l.slice(0, 12).map(i => i.nome).join(', ') + (l.length > 12 ? ` e mais ${l.length - 12}` : ''));
  $('fBody').innerHTML = `
    <div class="card"><b style="font-size:20px">${pegos.length} ${pegos.length === 1 ? 'item pego' : 'itens pegos'}</b><div class="note" style="margin:4px 0 0">${soma ? 'Pelos preços da lista dá ' + esc(brl(soma)) + '.' : ''}${sem ? ' ' + sem + (sem === 1 ? ' item está' : ' itens estão') + ' sem preço.' : ''}</div></div>
    ${nt.length ? `<div class="warn laranja"><b>Não tinha:</b> ${nomes(nt)}</div>` : ''}
    ${resto.length ? `<div class="warn"><b>${resto.length === 1 ? 'Ficou sem pegar' : 'Ficaram sem pegar'}:</b> ${nomes(resto)}</div>` : ''}
    <div class="lbl">Compra</div>
    <div class="form">
      <div class="f"><span>Mercado</span><input id="fMerc" class="r" list="dlMerc" placeholder="Ex.: Atacadão" value="${esc((est.mercados || [])[0] || '')}" autocomplete="off" maxlength="40" style="max-width:60%"></div>
      <div class="f"><span>Data</span><input id="fData" class="r" type="date" value="${hojeISO()}" style="max-width:60%"></div>
      <div class="f"><span>Total pago</span><input id="fTot" class="r num" inputmode="decimal" placeholder="${soma ? esc(brl(soma)) : 'R$ 0,00'}" style="max-width:50%"></div>
    </div>
    <p class="note">Deixe o total em branco para usar a soma dos preços. Só entram no histórico os itens pegos. Se depois importar o cupom fiscal deste dia, os valores exatos do cupom substituem esta compra.</p>
    <button type="button" class="big" id="fSalvar">Salvar no histórico</button>`;
  $('fSalvar').onclick = $('fOk').onclick = () => {
    const total = parseN($('fTot').value);
    const info = { mercado: $('fMerc').value.trim(), data: $('fData').value || hojeISO(), total: total == null ? '' : total };
    fecharFolha();
    enviar({ t: 'finalizar', compra: uid8(), info });
    setModo(false); invalidarHistorico(); scrollTo(0, 0);
    toast(status() === 'offline' ? 'Compra guardada. Vai para o histórico quando a internet voltar.' : 'Compra salva no histórico. Lista pronta para a próxima.');
  };
  abrirFolha('sFin');
}

/* ---------- atividade ---------- */
const VERBO = { pegou: 'pegou', soltou: 'devolveu', faltou: 'não achou', adicionou: 'adicionou', removeu: 'apagou', finalizou: 'finalizou a compra', abriu: 'abriu a lista', fechou: 'fechou a lista' };
function renderAtividade() {
  const a = E().atividade || [], agora = agoraServidor(), meu = eu();
  $('aBody').innerHTML = a.length
    ? `<div class="group">${a.map(x => {
      const q = String(x.q || ''), sou = q === meu;
      return `<div class="arow"><span class="av ${sou ? 'eu' : ''}" aria-hidden="true">${esc((q || '?').charAt(0).toUpperCase())}</span><span class="txt">${esc(sou ? 'Você' : (q || 'Alguém'))} ${esc(VERBO[x.t] || x.t)}${x.n ? ' <b>' + esc(x.n) + '</b>' : ''}<small>${esc(haQuanto(x.em, agora))}</small></span></div>`;
    }).join('')}</div><p class="note">Mostra as últimas 30 ações de vocês dois.</p>`
    : '<p class="empty">Nada por aqui ainda.<br>Quando um de vocês pegar, adicionar ou apagar um item, aparece nesta lista.</p>';
}

/* ---------- enviar a lista por texto ---------- */
async function enviarLista() {
  const est = E(), its = itensVisiveis().filter(i => i.qtd > 0 && !i.pego && !i.falta);
  if (!its.length) { toast('Não falta pegar nada.'); return; }
  const g = {}; its.forEach(i => (g[i.secao] = g[i.secao] || []).push(i));
  const ordem = est.secoes.concat(Object.keys(g).filter(s => est.secoes.indexOf(s) < 0));
  let t = `*Mercado* — falta pegar ${its.length} ${its.length === 1 ? 'item' : 'itens'}\n`;
  ordem.forEach(s => {
    if (!g[s]) return;
    t += `\n*${s}*\n` + g[s].sort((a, b) => a.ordem - b.ordem).map(i => `• ${i.nome}${i.qtd !== 1 || i.un !== 'un' ? ' — ' + qtxt(i.qtd, i.un) : ''}${i.obs ? ' (' + i.obs + ')' : ''}`).join('\n') + '\n';
  });
  const r = await compartilhar({ text: t.trim() });
  if (r === 'copiado') toast('Lista copiada. É só colar no WhatsApp.');
  else if (r === 'falhou') toast('Não consegui compartilhar a lista.');
}

/* ---------- menu "mais opções" da barra do topo (pele Material 3) ---------- */
// Enviar lista e Limpar / Fechar lista saem do corpo da tela nessa pele; os botões originais continuam no HTML
// (a pele iOS os mostra) e o menu só os aciona.
function ligaMenu() {
  const menu = $('menuTopo'), bm = $('btnMais'), itens = () => Array.from(menu.querySelectorAll('button'));
  const fecha = foco => { if (menu.hidden) return; menu.hidden = true; bm.setAttribute('aria-expanded', 'false'); if (foco) bm.focus(); };
  bm.onclick = e => {
    if (!menu.hidden) { fecha(); return; }
    const fechar = $('btnLimpar').dataset.modo === 'fechar';
    $('mLimpar').dataset.modo = fechar ? 'fechar' : 'limpar';
    $('mLimpar').querySelector('span').textContent = fechar ? 'Fechar lista' : 'Limpar marcações';
    menu.hidden = false; bm.setAttribute('aria-expanded', 'true');
    if (!e.detail) itens()[0].focus();   // aberto pelo teclado: o foco entra no menu
  };
  $('mShare').onclick = () => { fecha(); enviarLista(); };
  $('mLimpar').onclick = () => { fecha(); $('btnLimpar').click(); };
  menu.addEventListener('keydown', e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const l = itens(), i = l.indexOf(document.activeElement);
    l[(i + (e.key === 'ArrowDown' ? 1 : l.length - 1)) % l.length].focus();
  });
  document.addEventListener('pointerdown', e => { if (!menu.hidden && !menu.contains(e.target) && !bm.contains(e.target)) fecha(); }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) { e.stopPropagation(); fecha(true); } }, true);
  addEventListener('scroll', () => fecha(), { passive: true });
  addEventListener('mercado:pele', () => fecha());
}

/* ---------- o que o servidor contou ---------- */
function novidades(info) {
  const avisos = info.avisos || [];
  const emAviso = new Set(avisos.map(a => a.item));
  if (avisos.length) {
    avisos.forEach(a => { if (a.item) flash.add(a.item); });
    toast(avisos.map(a => a.msg).filter(Boolean).join(' ') || 'O outro já tinha pegado esse item.', null, null, { forte: true });
    vibrar([70, 90, 70]);
  }
  const pegos = (info.pegos || []).filter(i => !emAviso.has(i.id));
  pegos.forEach(i => flash.add(i.id));
  (info.faltas || []).forEach(i => flash.add(i.id));
  if (avisos.length) return;
  if (pegos.length) {
    const quem = Array.from(new Set(pegos.map(i => i.por)));
    const nome = quem.length === 1 ? quem[0] : quem.join(' e ');
    toast(pegos.length === 1 ? `${nome} pegou ${pegos[0].nome}` : `${nome} ${quem.length > 1 ? 'pegaram' : 'pegou'} ${pegos.length} itens`);
    vibrar(30);
  } else if ((info.faltas || []).length) {
    const f = info.faltas;
    toast(f.length === 1 ? `Não tinha ${f[0].nome} no mercado.` : `${f.length} itens marcados como “não tinha”.`);
  }
}

/* ---------- início ---------- */
export function iniciarLista() {
  if (pronto) return;
  pronto = true;
  ligaLista(); ligaBusca();
  $('fTudo').onclick = () => { setFiltro(false); renderLista(); };
  $('fFalta').onclick = () => { setFiltro(true); renderLista(); };
  $('btnModo').onclick = () => setModo(!modo, true);
  $('btnShare').onclick = enviarLista;
  $('btnAtiv').onclick = $('btnAtivTop').onclick = () => { renderAtividade(); abrirFolha('sAtiv'); };
  $('fab').onclick = () => { scrollTo(0, 0); focarBusca(); };
  ligaMenu();
  // Pele Material 3: a onda do progresso é um traço SVG dentro da barra (o CSS decide quando ela aparece).
  let onda = 'M2 5Q12 11 22 5'; for (let x = 42; x <= 1202; x += 20) onda += 'T' + x + ' 5';
  $('cBar').innerHTML = `<svg class="so-m3 onda-svg" aria-hidden="true"><path pathLength="1200" d="${onda}"/></svg>`;
  // Os ícones das linhas dependem da pele: se ela mudar em Ajustes, desenha de novo.
  addEventListener('mercado:pele', () => { renderLista(); if ($('sAtiv').classList.contains('open')) renderAtividade(); });
  $('btnCupom').onclick = () => abrirCupom();
  $('btnFin').onclick = abrirFinalizar;
  $('btnLimpar').onclick = () => $('btnLimpar').dataset.modo === 'fechar' ? fecharComCuidado()
    : pedir('Limpar marcações?', 'Desmarca tudo e volta cada item para a quantidade de costume. Nada vai para o histórico.', 'Limpar', () => enviar({ t: 'limpar' }), true);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { pedirTela(); renderLista(); } });

  setFiltro(filtro);
  if (modo && E().aberta === false) modo = false;
  setModo(modo);

  aoMudar(info => {
    info = info || {};
    if (info.origem === 'presenca') { renderPresenca(); renderStatus(); return; }
    if (info.origem === 'status') { renderStatus(); renderPend(E()); if (!S.carregado) renderLista(); return; }
    if (info.origem === 'servidor') novidades(info);
    renderLista();
    if (!$('sAtiv').classList.contains('open')) return;
    renderAtividade();
  });
  // "há 2 min" e a presença envelhecem sozinhos.
  setInterval(() => {
    if (document.hidden) return;
    renderPresenca();
  }, 5000);
  setInterval(() => {
    if (document.hidden || busca || ajustando || arrastando || $('vLista').hidden || document.documentElement.classList.contains('com-folha')) return;
    if (E().itens.some(i => i.pego && i.por && i.por !== eu())) renderLista();
  }, 30000);
  renderLista();
}
