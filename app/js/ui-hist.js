// Histórico das compras e relatórios.
// Os dados vêm de chamar('historico') e ficam guardados no aparelho ('mercado:hist'):
// a tela abre na hora (mesmo sem internet) e atualiza por trás quando a lista mudou.

import { $, esc, brl, qtxt, ic, dataLonga, normal, toast, pedir, abrirFolha, fecharFolha, MESES, SEM, SEC_IC } from './util.js';
import { chamar, conexao, chaveDe } from './api.js';
import { S, enviar } from './store.js';
import { tipoDaCompra } from './sugestao.js';
import { resumoLimpo } from './inicio.js';
import { blocosDoResumo } from './ui-resumo.js';

// Cada lista deste aparelho guarda o seu histórico (a lista "0" continua em 'mercado:hist').
const K_HIST = chaveDe('hist', (conexao() || {}).id || '_');

let H = null;             // {de, v, hv, compras, itens, fora:[ids excluídos aqui]}
let sujo = false;         // alguém avisou que os dados mudaram
let carregando = false;
let falhou = '';          // mensagem da última tentativa que não deu certo
let tentouEm = 0;         // quando foi a última busca (para não insistir a cada desenho da lista)
let seguidas = 0;         // buscas emendadas uma na outra (limite, para nunca virar laço)
let tDepois = 0;          // nova tentativa já marcada por atualizarHistorico
// Tipo que a pessoa acabou de escolher para uma compra ({id: {t, em}}): vale por cima de uma resposta do servidor
// pedida antes da troca chegar lá.
const meusTipos = {};
const VALE_MEU = 120000;
const ouvintes = new Set();
let elH = null, elR = null;
let mesSel = '', prodSel = '';
const ligados = new WeakSet();

/* ---------- dados ---------- */
// Marca de qual lista é a cópia guardada (sem guardar a chave de novo).
function marca() {
  const c = conexao(); if (!c) return '';
  const t = c.u + '|' + c.k; let h = 5381;
  for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0;
  return String(h);
}

const numOuNulo = v => v === '' || v == null || isNaN(Number(v)) ? null : Number(v);

const tipoOk = t => (t === 'mes' || t === 'rapida' ? t : '');

// 'tipos' ({id: 'mes'|'rapida'}) vem à parte na resposta do servidor novo; na cópia guardada já está em cada compra.
function arruma(r, fora) {
  const f = new Set(fora || []), tipos = r.tipos && typeof r.tipos === 'object' ? r.tipos : {};
  const compras = (r.compras || []).filter(c => c && c.id != null && !f.has(String(c.id))).map(c => ({
    id: String(c.id), data: String(c.data || '').slice(0, 10), mercado: String(c.mercado || '').trim(), total: Number(c.total) || 0,
    itens: Number(c.itens) || 0, por: String(c.por || ''), origem: c.origem === 'cupom' ? 'cupom' : 'app',
    tipo: tipoOk(c.tipo) || tipoOk(tipos[c.id]),
    // Resumo da compra (não tinha, ficou sem pegar, quem pegou): só as finalizadas depois da atualização têm.
    resumo: resumoLimpo(c.resumo),
  })).filter(c => /^\d{4}-\d{2}-\d{2}$/.test(c.data));
  const ids = new Set(compras.map(c => c.id));
  const itens = (r.itens || []).filter(i => i && ids.has(String(i.c))).map(i => {
    const x = {
      c: String(i.c), d: String(i.d || '').slice(0, 10), i: String(i.i || ''), n: String(i.n || ''), s: String(i.s || 'Outros'),
      q: Number(i.q) || 0, u: String(i.u || 'un'), p: numOuNulo(i.p), t: numOuNulo(i.t),
    };
    if (i.o) x.o = String(i.o);     // nome do produto no cupom (traz o tamanho da embalagem)
    return x;
  });
  compras.sort((a, b) => a.data < b.data ? 1 : a.data > b.data ? -1 : 0);
  return { compras, itens };
}

function lerGuardado() {
  try {
    const g = JSON.parse(localStorage.getItem(K_HIST) || 'null');
    if (!g || g.de !== marca() || !Array.isArray(g.compras) || !Array.isArray(g.itens)) return null;
    const fora = Array.isArray(g.fora) ? g.fora.map(String) : [];
    return { de: g.de, v: g.v, hv: g.hv == null ? null : Number(g.hv), fora, ...arruma(g, fora) };
  } catch (_) { return null; }
}
function guardar() {
  try { if (H) localStorage.setItem(K_HIST, JSON.stringify(H)); else localStorage.removeItem(K_HIST); } catch (_) {}
}

// Com servidor novo, a cópia só envelhece quando a versão do HISTÓRICO ('hv') sobe; com o antigo, a cada mudança na lista.
const velho = () => sujo || !H || (S.base.hv != null ? (H.hv == null || H.hv < S.base.hv) : H.v !== S.base.v);

async function carregar() {
  if (carregando) return;
  carregando = true; falhou = ''; tentouEm = Date.now();
  const v = S.base.v, de = marca();
  sujo = false;
  try {
    const r = await chamar('historico', {}, { espera: 45000 });
    if (de !== marca()) return;
    const fora = H && H.de === de ? H.fora : [];
    H = { de, v, hv: r.hv == null ? null : Number(r.hv), fora, ...arruma(r, fora) };
    H.compras.forEach(c => {
      const m = meusTipos[c.id]; if (!m) return;
      if (c.tipo === m.t || Date.now() - m.em > VALE_MEU) delete meusTipos[c.id]; else c.tipo = m.t;
    });
    guardar();
  } catch (e) {
    sujo = true;
    falhou = e.codigo === 'rede' ? 'Sem internet agora.' : (e.message || 'Não consegui buscar o histórico.');
  } finally {
    carregando = false;
  }
  desenhar();
  ouvintes.forEach(fn => { try { fn(); } catch (e) { console.error(e); } });
  // Mudou de novo enquanto buscava (ex.: compra finalizada, ou a versão do histórico subiu no meio): busca outra vez.
  if (!falhou && velho() && seguidas < 3) { seguidas++; carregar(); } else seguidas = 0;
}

function preparar(el) {
  if (!H) H = lerGuardado();
  if (H && H.de !== marca()) { H = null; }
  if (!ligados.has(el)) { ligados.add(el); el.addEventListener('click', aoClicar); el.addEventListener('change', aoTrocar); }
  if (velho() && !carregando) carregar();
}

function desenhar() {
  if (elH && elH.isConnected) renderHist();
  if (elR && elR.isConnected) renderRel();
}

const semDados = (texto) => falhou
  ? `<p class="empty">${esc(falhou)} ${esc(texto)}</p><button type="button" class="big ghost" data-denovo>Tentar de novo</button>`
  : '<div class="spin"><i></i>Carregando…</div>';

// Aviso discreto quando a tela mostra a cópia guardada e não deu para atualizar.
const avisoVelho = () => falhou && H ? `<p class="note hist-aviso">${esc(falhou)} Mostrando o que estava guardado neste aparelho. <button type="button" class="lk-mini" data-denovo>Atualizar</button></p>` : '';

/* ---------- histórico ---------- */
const chaveMes = d => String(d).slice(0, 7);
const nomeMes = k => { const [y, m] = String(k).split('-').map(Number); return (MESES[m - 1] || '') + ' ' + y; };
const diaMes = d => String(d).split('-').reverse().slice(0, 2).join('/');
const origemTxt = o => o === 'cupom' ? 'cupom fiscal' : 'lançada no app';

function renderHist() {
  const sub = $('hSub');
  if (!H) { if (sub) sub.textContent = ''; elH.innerHTML = semDados('O histórico aparece quando a conexão voltar.'); return; }
  const c = H.compras;
  if (sub) sub.textContent = c.length ? `${c.length} ${c.length === 1 ? 'compra' : 'compras'} · ${brl(c.reduce((s, x) => s + x.total, 0))} no total` : 'Nenhuma compra ainda';
  if (!c.length) {
    elH.innerHTML = avisoVelho() + '<p class="empty">Quando vocês finalizarem uma compra ou importarem um cupom, ela aparece aqui com os itens, quantidades e valores.</p>';
    return;
  }
  const g = {}; c.forEach(x => (g[chaveMes(x.data)] = g[chaveMes(x.data)] || []).push(x));
  elH.innerHTML = avisoVelho() + Object.keys(g).sort().reverse().map(k =>
    `<div class="mes-h"><b>${esc(nomeMes(k))}</b><span class="num">${esc(brl(g[k].reduce((s, x) => s + x.total, 0)))}</span></div><div class="group">${g[k].map(x => {
      const [y, m, d] = x.data.split('-').map(Number); const dt = new Date(y, m - 1, d);
      return `<div class="hrow" data-c="${esc(x.id)}" role="button" tabindex="0"><div class="dia"><b>${d}</b><small>${SEM[dt.getDay()]}</small></div><span class="txt"><span class="nm">${esc(x.mercado || 'Compra')}</span><small>${x.itens} ${x.itens === 1 ? 'item' : 'itens'} · ${origemTxt(x.origem)}${x.tipo === 'rapida' ? ' · compra rápida' : ''}${x.por ? ' · ' + esc(x.por) : ''}</small></span><span class="tot num">${esc(brl(x.total))}</span></div>`;
    }).join('')}</div>`).join('');
}

function abrirCompra(id) {
  if (!H) return;
  const c = H.compras.find(x => x.id === id); if (!c) return;
  const its = H.itens.filter(i => i.c === id); const g = {}; its.forEach(i => (g[i.s] = g[i.s] || []).push(i));
  const soma = its.reduce((s, i) => s + (i.t || 0), 0);
  const tp = c.tipo || tipoDaCompra(c, S.estado.itens.filter(i => i.padrao > 0).length);
  $('dTit').textContent = dataLonga(c.data);
  $('dBody').innerHTML = `<div class="card"><div class="note" style="margin:0">${esc(c.mercado || 'Compra')} · ${origemTxt(c.origem)}${c.por ? ' · ' + esc(c.por) : ''}</div><b class="num" style="font-size:30px;display:block;margin-top:2px">${esc(brl(c.total))}</b><div class="note num" style="margin:2px 0 0">${its.length} ${its.length === 1 ? 'item' : 'itens'}${soma && Math.abs(soma - c.total) > 0.05 ? ' · soma dos itens ' + esc(brl(soma)) : ''}</div></div>` +
    blocosDoResumo(c) +
    Object.keys(g).map(s => `<div class="sec-h">${ic(s)}<span>${esc(s)}</span><small class="num">${esc(brl(g[s].reduce((a, i) => a + (i.t || 0), 0)))}</small></div><div class="group">${g[s].map(i => `<div class="irow"><span class="txt"><span class="nm">${esc(i.n)}</span><small class="num">${esc(qtxt(i.q, i.u))}${i.p ? ' × ' + esc(brl(i.p)) : ''}</small></span><span class="tot num">${i.t != null ? esc(brl(i.t)) : '—'}</span></div>`).join('')}</div>`).join('') +
    // Compra do mês ou compra rápida: é o que a sugestão de quantidade usa para contar os meses. Dá para corrigir aqui.
    (S.base.hv != null ? `<div class="lbl">Que compra foi essa?</div><div class="seg" role="group" aria-label="Tipo da compra" id="dTipo"><button type="button" data-tp="mes" aria-pressed="${tp === 'mes'}">Compra do mês</button><button type="button" data-tp="rapida" aria-pressed="${tp === 'rapida'}">Compra rápida</button></div><p class="note">O app usa as compras do mês para aprender quanto a casa gasta. A compra rápida conta como reposição.</p>` : '') +
    '<button type="button" class="big red" id="dDel">Excluir esta compra</button>';
  if ($('dTipo')) $('dTipo').onclick = e => {
    const b = e.target.closest('[data-tp]'); if (!b || b.getAttribute('aria-pressed') === 'true') return;
    c.tipo = b.dataset.tp; meusTipos[id] = { t: c.tipo, em: Date.now() }; guardar();
    enviar({ t: 'tipoCompra', compra: id, tipo: c.tipo });
    $('dTipo').querySelectorAll('[data-tp]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    desenhar();
    ouvintes.forEach(fn => { try { fn(); } catch (err) { console.error(err); } });
    toast(c.tipo === 'mes' ? 'Marcada como compra do mês.' : 'Marcada como compra rápida.');
  };
  $('dDel').onclick = () => pedir('Excluir compra?', 'Ela sai do histórico e dos relatórios.', 'Excluir', () => excluir(id), true);
  abrirFolha('sCompra');
}

function excluir(id) {
  fecharFolha();
  enviar({ t: 'excluirCompra', compra: id });
  if (H) {
    // Sai da cópia local na hora; 'fora' evita que volte se o servidor responder antes de aplicar a exclusão.
    H.fora = H.fora.concat([id]).slice(-50);
    H.compras = H.compras.filter(c => c.id !== id);
    H.itens = H.itens.filter(i => i.c !== id);
    guardar();
  }
  desenhar();
  ouvintes.forEach(fn => { try { fn(); } catch (e) { console.error(e); } });
  toast('Compra excluída.');
}

/* ---------- relatórios ---------- */
const chaveProd = i => i.i || 'n:' + normal(i.n);
const pct = v => Math.abs(v).toFixed(0) + '%';

function renderRel() {
  if (!H) { elR.innerHTML = semDados('Os relatórios aparecem quando a conexão voltar.'); return; }
  const c = H.compras, its = H.itens;
  if (!c.length) {
    elR.innerHTML = avisoVelho() + '<p class="empty">Os relatórios aparecem depois da primeira compra salva: gasto por mês, onde foi o dinheiro, o que mais compraram, o preço de cada produto e em qual mercado saiu mais barato.</p>';
    return;
  }
  const porMes = {}; c.forEach(x => { const k = chaveMes(x.data); (porMes[k] = porMes[k] || { t: 0, n: 0 }).t += x.total; porMes[k].n++; });
  const meses = Object.keys(porMes).sort();
  if (!mesSel || !porMes[mesSel]) mesSel = meses[meses.length - 1];
  const iM = meses.indexOf(mesSel), ant = iM > 0 ? porMes[meses[iM - 1]] : null, cur = porMes[mesSel];
  const dif = ant && ant.t ? ((cur.t - ant.t) / ant.t * 100) : null;

  let h = avisoVelho();
  h += `<div class="chips" id="rMes">${meses.slice().reverse().map(k => `<button type="button" aria-pressed="${k === mesSel}" data-m="${esc(k)}">${esc(nomeMes(k))}</button>`).join('')}</div>`;
  h += `<div class="kpi"><div class="card wide"><small>Gasto em ${esc(nomeMes(mesSel))}</small><b class="num">${esc(brl(cur.t))}</b>${dif != null ? `<span class="delta ${dif > 0 ? 'up' : 'down'}">${dif > 0 ? '▲' : '▼'} ${pct(dif)} em relação a ${esc(nomeMes(meses[iM - 1]))} (${esc(brl(ant.t))})</span>` : ''}</div>
    <div class="card"><small>Compras</small><b class="num">${cur.n}</b></div><div class="card"><small>Média por compra</small><b class="num">${esc(brl(cur.t / cur.n))}</b></div></div>`;

  // Gasto por mês (últimos 12)
  const ult = meses.slice(-12), mx = Math.max(...ult.map(k => porMes[k].t)) || 1, W = 340, Hh = 150, PW = W - 58, bw = Math.min(36, PW / ult.length - 8);
  const maior = meses.reduce((a, k) => porMes[k].t > porMes[a].t ? k : a, meses[0]);
  h += `<div class="card mt"><p class="ctitle">Gasto por mês</p><p class="csub">Mês que mais gastou: ${esc(nomeMes(maior))} (${esc(brl(porMes[maior].t))})</p><svg class="chart" viewBox="0 0 ${W} ${Hh + 28}" role="img" aria-label="Gasto por mês">`;
  [0.5, 1].forEach(f => { const y = Hh - (Hh - 16) * f; h += `<line x1="0" x2="${PW + 8}" y1="${y}" y2="${y}" stroke="var(--sep)" stroke-width=".5"/><text x="${W}" y="${y + 3}" text-anchor="end">${esc(brl(mx * f).replace('R$ ', '').replace(/,\d\d$/, ''))}</text>`; });
  ult.forEach((k, i) => {
    const x = 4 + i * (PW / ult.length) + (PW / ult.length - bw) / 2, bh = Math.max(2, (Hh - 16) * porMes[k].t / mx), sel = k === mesSel;
    h += `<rect data-m="${esc(k)}" x="${x.toFixed(1)}" y="${(Hh - bh).toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="5" fill="${sel ? 'var(--accent)' : 'color-mix(in srgb,var(--accent) 30%,transparent)'}" style="cursor:pointer"/><text x="${(x + bw / 2).toFixed(1)}" y="${Hh + 16}" text-anchor="middle" style="${sel ? 'fill:var(--fg);font-weight:600' : ''}">${esc((MESES[Number(k.slice(5)) - 1] || '').slice(0, 3))}</text>`;
  });
  h += '</svg></div>';

  // Onde foi o dinheiro (por seção, no mês)
  const im = its.filter(i => chaveMes(i.d) === mesSel), ps = {}; im.forEach(i => { ps[i.s] = (ps[i.s] || 0) + (i.t || 0); });
  const tsec = Object.values(ps).reduce((a, b) => a + b, 0), secs = Object.keys(ps).filter(s => ps[s] > 0).sort((a, b) => ps[b] - ps[a]);
  h += `<div class="card mt"><p class="ctitle">Onde foi o dinheiro</p><p class="csub">${esc(nomeMes(mesSel))}, por seção${tsec < cur.t - 0.5 ? ' · ' + esc(brl(cur.t - tsec)) + ' sem preço por item' : ''}</p>`;
  h += secs.length ? secs.map(s => { const x = SEC_IC[s] || SEC_IC.Outros; return `<div class="hb">${ic(s)}<div class="txt">${esc(s)}<div class="track"><i style="width:${(ps[s] / ps[secs[0]] * 100).toFixed(1)}%;background:${x[1]}"></i></div></div><div class="v num">${esc(brl(ps[s]))}<small>${(ps[s] / tsec * 100).toFixed(0)}%</small></div></div>`; }).join('')
    : '<p class="note" style="margin:0">Sem preço por item neste mês. Importe o cupom ou ponha os preços na lista para ver por seção.</p>';
  h += '</div>';

  // O que mais compraram (no mês)
  const pq = {}; im.forEach(i => { const k = chaveProd(i); (pq[k] = pq[k] || { n: i.n, q: 0, t: 0, u: i.u, v: 0 }); pq[k].q += i.q; pq[k].t += (i.t || 0); pq[k].v++; });
  const top = Object.values(pq).sort((a, b) => b.v - a.v || b.t - a.t).slice(0, 10);
  h += `<div class="card mt"><p class="ctitle">O que mais compraram</p><p class="csub">${esc(nomeMes(mesSel))}: quantidade e gasto por produto</p>${top.length ? top.map((p, ix) => `<div class="hb"><span class="rank">${ix + 1}</span><div class="txt">${esc(p.n)}<small class="sm">${esc(qtxt(p.q, p.u))} · em ${p.v} ${p.v > 1 ? 'compras' : 'compra'}</small></div><div class="v num">${p.t ? esc(brl(p.t)) : '—'}</div></div>`).join('') : '<p class="note" style="margin:0">Nenhum item registrado neste mês.</p>'}</div>`;

  // Histórico de preço por produto, em ordem de compra (data; no mesmo dia, a ordem em que foi salvo).
  const mercadoDe = {}; c.forEach(x => { mercadoDe[x.id] = x.mercado; });
  const hp = {};
  its.forEach((i, ix) => {
    if (!(i.p > 0)) return;
    const k = chaveProd(i);
    (hp[k] = hp[k] || { k, n: i.n, u: i.u, pts: [] }).pts.push({ d: i.d, p: i.p, c: i.c, u: i.u, m: mercadoDe[i.c] || '', ix });
  });
  Object.values(hp).forEach(P => {
    P.pts.sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : a.ix - b.ix);
    const fim = P.pts[P.pts.length - 1]; P.n = (its[fim.ix] || {}).n || P.n; P.u = fim.u;
  });

  // Subiram de preço: penúltima × última compra de cada produto (mesma unidade, compras diferentes).
  const mud = [];
  Object.values(hp).forEach(P => {
    const porCompra = []; P.pts.forEach(x => { const u = porCompra[porCompra.length - 1]; if (u && u.c === x.c) porCompra[porCompra.length - 1] = x; else porCompra.push(x); });
    if (porCompra.length < 2) return;
    const b = porCompra[porCompra.length - 1], a = porCompra[porCompra.length - 2];
    if (a.u !== b.u || !(a.p > 0)) return;
    const v = (b.p - a.p) / a.p * 100;
    if (Math.abs(v) >= 1) mud.push({ k: P.k, n: P.n, u: b.u, a, b, v });
  });
  const sub = mud.filter(x => x.v > 0).sort((x, y) => y.v - x.v).slice(0, 8);
  const cai = mud.filter(x => x.v < 0).sort((x, y) => x.v - y.v).slice(0, 5);
  const linhaMud = x => `<button type="button" class="hb hb-b" data-p="${esc(x.k)}"><div class="txt">${esc(x.n)}<small class="sm num">${esc(brl(x.a.p))} em ${esc(diaMes(x.a.d))} → ${esc(brl(x.b.p))} em ${esc(diaMes(x.b.d))}${x.u && x.u !== 'un' ? ' · por ' + esc(x.u) : ''}</small></div><div class="v num ${x.v > 0 ? 'sobe' : 'desce'}">${x.v > 0 ? '▲' : '▼'} ${pct(x.v)}<small>${x.v > 0 ? '+' : '−'}${esc(brl(Math.abs(x.b.p - x.a.p)))}</small></div></button>`;
  h += '<div class="card mt"><p class="ctitle">Subiram de preço</p><p class="csub">Última compra de cada produto comparada com a anterior</p>';
  if (sub.length) h += sub.map(linhaMud).join('');
  else h += `<p class="note" style="margin:0">${mud.length ? 'Nenhum produto subiu na última compra.' : 'Aparece quando um produto com preço tiver sido comprado pelo menos duas vezes.'}</p>`;
  if (cai.length) h += `<p class="csub rel-sep">Ficaram mais baratos</p>` + cai.map(linhaMud).join('');
  h += '</div>';

  // Comparar mercados: último preço de cada produto em cada mercado.
  const comp = [], vit = {};
  Object.values(hp).forEach(P => {
    const pm = {}; P.pts.forEach(x => { if (x.m && x.u === P.u) pm[x.m] = x; });       // pts está em ordem: fica o mais recente
    const ms = Object.keys(pm); if (ms.length < 2) return;
    ms.sort((a, b) => pm[a].p - pm[b].p || a.localeCompare(b, 'pt'));
    const bar = pm[ms[0]], car = pm[ms[ms.length - 1]];
    const eco = car.p > 0 ? (car.p - bar.p) / car.p * 100 : 0;
    const empate = eco < 0.5;
    if (!empate) vit[ms[0]] = (vit[ms[0]] || 0) + 1;
    comp.push({ k: P.k, n: P.n, u: P.u, ms, pm, eco, empate });
  });
  comp.sort((a, b) => b.eco - a.eco || a.n.localeCompare(b.n, 'pt'));
  h += '<div class="card mt"><p class="ctitle">Comparar mercados</p>';
  if (comp.length) {
    const rank = Object.keys(vit).sort((a, b) => vit[b] - vit[a] || a.localeCompare(b, 'pt'));
    h += `<p class="csub">Produtos comprados em mais de um mercado: onde saiu mais barato da última vez</p>`;
    if (rank.length) h += `<div class="mk-placar">${rank.map((m, ix) => `<span class="${ix === 0 ? 'top' : ''}"><b class="num">${vit[m]}</b> ${esc(m)}</span>`).join('')}</div><p class="note" style="margin:6px 0 8px">Quantos produtos cada mercado teve com o menor preço.</p>`;
    const MAXC = 15;
    h += comp.slice(0, MAXC).map(x => `<button type="button" class="hb hb-b" data-p="${esc(x.k)}"><div class="txt">${esc(x.n)}<small class="sm num">${x.ms.map((m, ix) => `<span class="${ix === 0 && !x.empate ? 'mk-bom' : ''}">${esc(m)} ${esc(brl(x.pm[m].p))}</span>`).join(' · ')}</small></div><div class="v num ${x.empate ? '' : 'desce'}">${x.empate ? 'Igual' : '−' + pct(x.eco)}<small>${x.empate ? 'mesmo preço' : esc(x.ms[0])}</small></div></button>`).join('');
    if (comp.length > MAXC) h += `<p class="note" style="margin:8px 0 0">E mais ${comp.length - MAXC} com diferença menor.</p>`;
  } else {
    h += '<p class="csub">Onde cada produto saiu mais barato</p><p class="note" style="margin:0">Aparece quando o mesmo produto, com preço, tiver sido comprado em dois mercados diferentes. Ponha o nome do mercado ao finalizar a compra (o cupom fiscal já traz).</p>';
  }
  h += '</div>';

  // Preço de um produto ao longo do tempo
  const prods = Object.keys(hp).sort((a, b) => hp[a].n.localeCompare(hp[b].n, 'pt'));
  h += '<div class="card mt" id="rPreco"><p class="ctitle">Preço dos produtos</p><p class="csub">Como o preço de cada produto mudou</p>';
  if (prods.length) {
    if (!prodSel || !hp[prodSel]) prodSel = prods.slice().sort((a, b) => hp[b].pts.length - hp[a].pts.length)[0];
    const P = hp[prodSel], pts = P.pts, vs = pts.map(p => p.p), mn = Math.min(...vs), mxp = Math.max(...vs), pr = pts[0].p, ul = pts[pts.length - 1].p;
    h += `<div class="selwrap"><select id="rProd" aria-label="Produto">${prods.map(k => `<option value="${esc(k)}" ${k === prodSel ? 'selected' : ''}>${esc(hp[k].n)}</option>`).join('')}</select></div>`;
    const W2 = 340, H2 = 110, pad = 8, xs = i => pts.length === 1 ? W2 / 2 : pad + i * (W2 - 2 * pad) / (pts.length - 1), ys = v => mxp === mn ? H2 / 2 : H2 - pad - (v - mn) / (mxp - mn) * (H2 - 2 * pad);
    const d = pts.map((p, i) => (i ? 'L' : 'M') + xs(i).toFixed(1) + ' ' + ys(p.p).toFixed(1)).join(' ');
    h += `<svg class="chart mt" viewBox="0 0 ${W2} ${H2 + 18}" role="img" aria-label="Preço de ${esc(P.n)}"><path d="${d} L ${xs(pts.length - 1).toFixed(1)} ${H2} L ${xs(0).toFixed(1)} ${H2} Z" fill="color-mix(in srgb,var(--accent) 12%,transparent)"/><path d="${d}" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>${pts.map((p, i) => `<circle cx="${xs(i).toFixed(1)}" cy="${ys(p.p).toFixed(1)}" r="${i === pts.length - 1 ? 4.5 : 3}" fill="${i === pts.length - 1 ? 'var(--accent)' : 'var(--card)'}" stroke="var(--accent)" stroke-width="2"/>`).join('')}<text x="${xs(0).toFixed(1)}" y="${H2 + 15}" text-anchor="${pts.length === 1 ? 'middle' : 'start'}">${esc(diaMes(pts[0].d))}</text>${pts.length > 1 ? `<text x="${xs(pts.length - 1).toFixed(1)}" y="${H2 + 15}" text-anchor="end">${esc(diaMes(pts[pts.length - 1].d))}</text>` : ''}</svg>`;
    const var_ = pr ? ((ul - pr) / pr * 100) : 0;
    h += `<div class="stats3"><div><small>Último</small><b class="num">${esc(brl(ul))}</b></div><div><small>Mais barato</small><b class="num" style="color:var(--green)">${esc(brl(mn))}</b></div><div><small>Mais caro</small><b class="num" style="color:var(--red)">${esc(brl(mxp))}</b></div></div>`;
    const fim = pts[pts.length - 1];
    h += `<p class="note" style="text-align:center">${pts.length > 1 ? (Math.abs(var_) < 0.5 ? 'Mesmo preço da primeira compra.' : (var_ > 0 ? 'Subiu ' : 'Caiu ') + pct(var_) + ' desde a primeira compra (' + esc(brl(pr)) + ').') : 'Só uma compra com preço até agora.'}${fim.m ? ' Última vez: ' + esc(fim.m) + '.' : ''}</p>`;
  } else h += '<p class="note" style="margin:0">Ainda sem preços. Eles vêm do cupom fiscal ou do preço posto em cada item.</p>';
  h += '</div>';

  elR.innerHTML = h;
}

/* ---------- toques ---------- */
function aoClicar(e) {
  const t = e.target instanceof Element ? e.target : null; if (!t) return;
  if (t.closest('[data-denovo]')) { falhou = ''; sujo = true; carregar(); desenhar(); return; }
  const linha = t.closest('[data-c]');
  if (linha) { abrirCompra(linha.dataset.c); return; }
  const m = t.closest('[data-m]');
  if (m) { mesSel = m.dataset.m; renderRel(); return; }
  const p = t.closest('[data-p]');
  if (p) {
    prodSel = p.dataset.p; renderRel();
    const alvo = $('rPreco'); if (alvo) alvo.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
}
function aoTrocar(e) {
  if (e.target && e.target.id === 'rProd') { prodSel = e.target.value; renderRel(); }
}
if (typeof document !== 'undefined') {
  // Enter/espaço numa compra do histórico (linha focável) abre a compra.
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const l = e.target instanceof Element && e.target.matches('.hrow[data-c]') ? e.target : null;
    if (l) { e.preventDefault(); abrirCompra(l.dataset.c); }
  });
}

/* ---------- contrato com o resto do app ---------- */
export function montarHistorico(el) {
  if (!el) return;
  elH = el; preparar(el); renderHist();
}

export function montarRelatorios(el) {
  if (!el) return;
  elR = el; preparar(el); renderRel();
}

// Os dados mudaram (compra finalizada, cupom importado, compra excluída): busca de novo na próxima montagem.
export function invalidarHistorico() { sujo = true; }

// A cópia do histórico guardada neste aparelho (ou null). É o que a sugestão de quantidade usa, mesmo sem internet.
export function historicoGuardado() {
  if (!H) H = lerGuardado();
  if (H && H.de !== marca()) H = null;
  return H;
}

// Busca o histórico por trás se a cópia envelheceu, sem precisar abrir a aba Histórico.
// Depois de uma falha (sem internet), só tenta de novo passado um minuto.
// Cedo demais para buscar de novo: deixa marcado para quando o prazo passar (senão a cópia ficaria velha até a
// próxima novidade vinda do servidor).
export function atualizarHistorico() {
  historicoGuardado();
  if (carregando || !velho() || !conexao() || navigator.onLine === false) return;
  const falta = (falhou ? 60000 : 3000) - (Date.now() - tentouEm);
  if (falta > 0) {
    if (!tDepois) tDepois = setTimeout(() => { tDepois = 0; atualizarHistorico(); }, falta + 50);
    return;
  }
  carregar();
}

// Avisa quando o histórico guardado muda (chegou do servidor, compra excluída ou com o tipo trocado).
export function aoMudarHistorico(fn) { ouvintes.add(fn); return () => ouvintes.delete(fn); }
