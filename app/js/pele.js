// Pele do app: Material 3 Expressive (Android, computador) ou iOS (iPhone, iPad).
// <html data-pele="m3|ios" data-cor="…" data-theme="light|dark"> decide tudo no CSS.
// O script do <head> de index.html já aplica a pele antes da primeira pintura; aqui ficam a
// preferência de Ajustes, a cor das barras do sistema e os comportamentos só da pele Material 3
// (ondulação do toque, barra do topo e botão flutuante que reagem à rolagem).

import { pref } from './util.js';

export const CORES = [
  { id: '', nome: 'Verde', amostra: '#0f6d35' },
  { id: 'azul', nome: 'Azul', amostra: '#305da8' },
  { id: 'roxo', nome: 'Roxo', amostra: '#674fa4' },
  { id: 'laranja', nome: 'Laranja', amostra: '#96490b' },
  { id: 'rosa', nome: 'Rosa', amostra: '#9b4056' },
];

const raiz = document.documentElement;

// iPhone, iPad e iPod → iOS (o iPadOS se apresenta como Macintosh, mas tem tela de toque). O resto → Material 3.
export function peleDoAparelho() {
  const n = navigator, u = n.userAgent || '';
  return /iPhone|iPad|iPod/.test(u) || (/Macintosh/.test(u) && n.maxTouchPoints > 1) ? 'ios' : 'm3';
}

export const peleAtual = () => (raiz.dataset.pele === 'ios' ? 'ios' : 'm3');

// A barra de status (e a de navegação, no Android) acompanha a superfície do topo da tela.
export function pintarBarra() {
  const cs = getComputedStyle(raiz);
  const rolou = !!document.querySelector('.view:not([hidden]) [data-nav].scrolled');
  const cor = (cs.getPropertyValue(rolou ? '--tc-rol' : '--tc') || cs.getPropertyValue('--tc') || '').trim();
  if (!/^#[0-9a-f]{3,8}$/i.test(cor)) return;
  document.querySelectorAll('meta[name="theme-color"]').forEach(m => { if (m.getAttribute('content') !== cor) m.setAttribute('content', cor); });
}

// Lê as preferências (pele e cor) e aplica. Avisa quem desenha ícones quando a pele muda.
export function aplicarPele() {
  const p = pref('pele'), nova = p === 'm3' || p === 'ios' ? p : peleDoAparelho();
  const c = pref('cor'), mudou = raiz.dataset.pele !== nova;
  raiz.dataset.pele = nova;
  if (CORES.some(x => x.id && x.id === c)) raiz.dataset.cor = c; else delete raiz.dataset.cor;
  pintarBarra();
  if (mudou) dispatchEvent(new Event('mercado:pele'));
}

/* ---------- ondulação do toque (ripple) ---------- */
const ALVOS = 'button,.row,.hrow,label.f,label.check,select';
const semMovimento = matchMedia('(prefers-reduced-motion: reduce)');

function ondular(el, x, y) {
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  const cs = getComputedStyle(el);
  const cx = x - r.left, cy = y - r.top;
  const d = 2 * Math.max(Math.hypot(cx, cy), Math.hypot(r.width - cx, cy), Math.hypot(cx, r.height - cy), Math.hypot(r.width - cx, r.height - cy));
  const caixa = document.createElement('span');
  caixa.className = 'rpl'; caixa.setAttribute('aria-hidden', 'true');
  caixa.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;border-radius:${cs.borderRadius};color:${cs.color}`;
  const onda = document.createElement('i');
  onda.style.cssText = `left:${cx - d / 2}px;top:${cy - d / 2}px;width:${d}px;height:${d}px`;
  caixa.appendChild(onda);
  document.body.appendChild(caixa);
  return { caixa, em: performance.now() };
}
function soltarOnda(o) {
  if (!o || o.fim) return;
  o.fim = true;
  // A onda termina de abrir antes de sumir, mesmo num toque rápido.
  setTimeout(() => {
    o.caixa.classList.add('fim');
    setTimeout(() => o.caixa.remove(), 320);
  }, Math.max(0, 220 - (performance.now() - o.em)));
}

function ligaOndas() {
  let atual = null;   // {el, x, y, pid, timer, onda}
  const larga = () => { if (!atual) return; clearTimeout(atual.timer); soltarOnda(atual.onda); atual = null; };
  addEventListener('pointerdown', e => {
    if (peleAtual() !== 'm3' || e.button || semMovimento.matches || !(e.target instanceof Element)) return;
    const el = e.target.closest(ALVOS);
    if (!el || el.disabled || el.closest('.rpl-nao')) return;
    larga();
    const a = atual = { el, x: e.clientX, y: e.clientY, pid: e.pointerId, timer: 0, onda: null };
    const abre = () => { if (atual === a && !a.onda && a.el.isConnected) a.onda = ondular(a.el, a.x, a.y); };
    // No toque, espera um instante: se o dedo começou a rolar a tela, a onda nem aparece.
    if (e.pointerType === 'touch') a.timer = setTimeout(abre, 70); else abre();
  }, { passive: true });
  addEventListener('pointermove', e => {
    if (!atual || e.pointerId !== atual.pid) return;
    if (Math.abs(e.clientX - atual.x) > 10 || Math.abs(e.clientY - atual.y) > 10) { clearTimeout(atual.timer); atual.timer = 0; if (!atual.onda) atual = null; else larga(); }
  }, { passive: true });
  addEventListener('pointerup', e => {
    if (!atual || e.pointerId !== atual.pid) return;
    // Toque mais rápido que a espera: a onda aparece ao soltar.
    if (!atual.onda && atual.timer) { clearTimeout(atual.timer); if (atual.el.isConnected) atual.onda = ondular(atual.el, atual.x, atual.y); }
    larga();
  }, { passive: true });
  addEventListener('pointercancel', () => { if (atual) { clearTimeout(atual.timer); if (!atual.onda) atual = null; else larga(); } }, { passive: true });
  addEventListener('scroll', () => { if (atual && atual.onda) larga(); }, { passive: true, capture: true });
}

/* ---------- rolagem: barra do topo, busca presa e botão flutuante ---------- */
function ligaRolagem() {
  let yAntes = 0, marcado = false;
  const medir = () => {
    marcado = false;
    const y = Math.max(0, scrollY);
    // Na pele Material 3 o título mora na barra, então ela muda de cor assim que algo passa por baixo;
    // na pele iOS o título pequeno só aparece depois que o grande saiu da tela.
    const lim = peleAtual() === 'm3' ? 4 : 40;
    document.querySelectorAll('[data-nav]').forEach(n => n.classList.toggle('scrolled', y > lim));
    // A faixa da busca ganha a cor da barra quando gruda embaixo dela.
    const b = document.getElementById('busca'), nav = document.querySelector('#vLista [data-nav]');
    if (b && nav && b.offsetParent) b.classList.toggle('presa', y > lim && b.getBoundingClientRect().top <= nav.getBoundingClientRect().bottom + 1);
    else if (b) b.classList.remove('presa');
    // O botão "Adicionar" some ao descer a lista e volta ao subir.
    if (y < 24) document.body.classList.remove('fab-min');
    else if (y > yAntes + 6) document.body.classList.add('fab-min');
    else if (y < yAntes - 6) document.body.classList.remove('fab-min');
    yAntes = y;
    pintarBarra();
  };
  addEventListener('scroll', () => { if (!marcado) { marcado = true; requestAnimationFrame(medir); } }, { passive: true });
  addEventListener('mercado:pele', medir);
  medir();
}

// O botão flutuante sobe a altura real do aviso (snackbar), que pode ter de uma a três linhas.
function ligaAviso() {
  const t = document.getElementById('toast');
  if (!t || !window.MutationObserver) return;
  const mede = () => raiz.style.setProperty('--toast-h', (t.hidden ? 0 : t.offsetHeight) + 'px');
  new MutationObserver(mede).observe(t, { attributes: true, childList: true, characterData: true, subtree: true });
  addEventListener('resize', mede, { passive: true });
}

let ligada = false;
export function iniciarPele() {
  if (ligada) return;
  ligada = true;
  aplicarPele();
  ligaOndas();
  ligaRolagem();
  ligaAviso();
  // Tema automático: quando o sistema troca entre claro e escuro, a barra acompanha.
  const mq = matchMedia('(prefers-color-scheme: dark)');
  const troca = () => pintarBarra();
  if (mq.addEventListener) mq.addEventListener('change', troca); else if (mq.addListener) mq.addListener(troca);
}
