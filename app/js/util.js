// Utilidades compartilhadas por todos os módulos: formatação, toast, folhas, confirmação.

export const VERSAO = '8.1.0';

export const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const SEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
export const UNIDADES = ['un', 'kg', 'g', 'L', 'ml', 'pct', 'cx', 'dz'];

// seção → [emoji, cor]
export const SEC_IC = {
  'Mercearia': ['🌾', '#f2a33a'], 'Molhos e enlatados': ['🥫', '#e5533d'], 'Doces e sobremesas': ['🍫', '#b0703c'],
  'Padaria e biscoitos': ['🍞', '#d9a45b'], 'Laticínios e frios': ['🧀', '#e8b923'], 'Carnes, aves e peixes': ['🥩', '#e0475b'],
  'Verduras e legumes': ['🥬', '#34a853'], 'Frutas': ['🍎', '#ff6b5b'], 'Congelados': ['❄️', '#3fb0e6'],
  'Higiene pessoal': ['🧴', '#a78bfa'], 'Limpeza': ['🧽', '#3b82f6'], 'Bebidas': ['🥤', '#f97316'], 'Outros': ['📦', '#8e8e93'],
};

export const CHECK = '<svg viewBox="0 0 16 16" fill="none" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8.5l3.2 3L13 4.5"/></svg>';

export const $ = id => document.getElementById(id);

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ESC[c]);

export const brl = v => v == null || v === '' || isNaN(v) ? '' : 'R$ ' + Number(v).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
export const n2 = v => String(Math.round((Number(v) || 0) * 1000) / 1000).replace('.', ',');
export const qtxt = (q, u) => !u || u === 'un' ? n2(q) : n2(q) + ' ' + u;

export function parseN(s) {
  s = String(s == null ? '' : s).replace(/[R$\s]/g, '');
  if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
  const n = parseFloat(s);
  return isNaN(n) ? null : n;
}

// Ícone da seção. O emoji e a cor vêm só do mapa fixo acima.
export function ic(sec, cls) {
  const x = SEC_IC[sec] || SEC_IC.Outros;
  return `<span class="ic ${cls ? esc(cls) : ''}" style="background:color-mix(in srgb,${x[1]} 22%,transparent)" aria-hidden="true">${x[0]}</span>`;
}

export function hojeISO() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

// "seg, 18 de maio". Data de outro ano leva o ano ("qui, 18 de dezembro de 2025"): cupom antigo não se confunde
// com o do mesmo dia deste ano. 'hoje' ('aaaa-mm-dd') só para teste.
export function dataLonga(s, hoje) {
  const [y, m, d] = String(s || '').slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return String(s || '');
  const dt = new Date(y, m - 1, d);
  return SEM[dt.getDay()] + ', ' + d + ' de ' + MESES[m - 1] + (y !== Number(String(hoje || hojeISO()).slice(0, 4)) ? ' de ' + y : '');
}

// "18/05", ou "18/05/2025" quando a data é de outro ano.
export function dataCurta(s, hoje) {
  const [y, m, d] = String(s || '').slice(0, 10).split('-');
  if (!y || !m || !d) return String(s || '');
  return d + '/' + m + (y !== String(hoje || hojeISO()).slice(0, 4) ? '/' + y : '');
}

// "há 2 min" a partir de um instante em ms. 'agora' permite corrigir o relógio pelo do servidor.
export function haQuanto(ms, agora) {
  if (!ms) return '';
  const s = Math.max(0, ((agora || Date.now()) - Number(ms)) / 1000);
  if (s < 50) return 'agora';
  if (s < 3600) return 'há ' + Math.max(1, Math.round(s / 60)) + ' min';
  if (s < 86400) return 'há ' + Math.round(s / 3600) + ' h';
  const d = Math.round(s / 86400);
  return 'há ' + d + (d > 1 ? ' dias' : ' dia');
}

export const normal = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

// Seção provável de um item novo: primeiro pelos itens que já existem, depois pelas pistas de cada seção.
export function adivinha(nome, itens, pistas) {
  const tk = normal(nome).split(' ').filter(t => t.length >= 3 && !/^\d/.test(t));
  if (!tk.length) return null;
  let melhor = null, pts = 0;
  (itens || []).forEach(i => {
    const ti = normal(i.nome).split(' ').filter(t => t.length >= 3);
    const n = ti.filter(t => tk.includes(t)).length;
    const p = n ? (ti[0] === tk[0] ? n + 1 : n) : 0;
    if (p > pts) { pts = p; melhor = i.secao; }
  });
  if (melhor) return melhor;
  for (const par of (pistas || [])) {
    const ps = String(par[1] || '').split(' ');
    if (tk.some(t => ps.some(p => t === p || (p.length >= 4 && t.startsWith(p)) || (t.length >= 4 && p.startsWith(t))))) return par[0];
  }
  return null;
}

// Passo do − / + conforme a unidade.
export const passo = u => u === 'kg' || u === 'L' ? 0.5 : u === 'g' || u === 'ml' ? 100 : 1;

/* ---------- preferências deste aparelho ---------- */
export function pref(k, padrao = '') {
  try { const v = localStorage.getItem('mercado:' + k); return v == null ? padrao : v; } catch (_) { return padrao; }
}
export function salvarPref(k, v) {
  try { if (v == null) localStorage.removeItem('mercado:' + k); else localStorage.setItem('mercado:' + k, String(v)); } catch (_) {}
}

/* ---------- ids ---------- */
function hex(n) {
  const b = new Uint8Array(n);
  (globalThis.crypto || {}).getRandomValues ? crypto.getRandomValues(b) : b.forEach((_, i) => { b[i] = Math.random() * 256 | 0; });
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
}
export const uid8 = () => hex(4);
export function uuid() {
  if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
  const h = hex(16);
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-a' + h.slice(17, 20) + '-' + h.slice(20, 32);
}

// "lista Casa da mãe", mas "Lista de Ana" (o nome que já começa por "Lista" não repete a palavra).
export const aLista = nome => (/^lista(\s|$)/i.test(String(nome || '')) ? String(nome) : 'lista ' + String(nome || '')).trim();

/* ---------- vibração ---------- */
export function vibrar(ms) {
  if (pref('vibra', '1') === '0' || !navigator.vibrate) return;
  try { navigator.vibrate(ms); } catch (_) {}
}

/* ---------- toast ---------- */
let tToast = 0, comDesfazer = false, tEspera = null;
// Um aviso simples não derruba um toast que ainda mostra um botão (Desfazer): espera ele sair.
function soltaEspera() { comDesfazer = false; if (tEspera) { const a = tEspera; tEspera = null; toast(...a); } }
// toast(texto, acao?, fn?, opc?) — opc: {forte:true} destaca (conflito), {fixo:true} não some sozinho, {ms},
// {destrutivo:true} o botão desfaz algo que se perde (fechar a lista, apagar um item).
// Quanto tempo um aviso fica na tela: o curto ("Nome salvo.") some em 2,8 s; o comprido fica o tempo de ler
// (até 9 s); 'forte', pelo menos 6 s. Com botão (Desfazer, Editar) são 4 s, ou 6 s quando é 'destrutivo'. opc.ms manda.
export const AVISO_COM_BOTAO = 4000, AVISO_DESTRUTIVO = 6000;
export function tempoDoAviso(texto, acao, opc = {}) {
  if (opc.ms) return opc.ms;
  if (acao) return opc.destrutivo || opc.forte ? AVISO_DESTRUTIVO : AVISO_COM_BOTAO;
  const ler = Math.min(9000, Math.max(2800, 1200 + 65 * String(texto == null ? '' : texto).length));
  return opc.forte ? Math.max(6000, ler) : ler;
}
export function toast(texto, acao, fn, opc = {}) {
  const m = $('toast'); if (!m) return;
  if (!acao && comDesfazer && !m.hidden) { tEspera = [texto, acao, fn, opc]; return; }
  comDesfazer = !!acao && !opc.fixo;
  // O texto vai num <span> próprio: com botão, o aviso é de uma linha só (o CSS corta o que não couber com "…").
  m.textContent = '';
  const s = document.createElement('span');
  s.className = 'toast-t'; s.textContent = String(texto == null ? '' : texto);
  m.appendChild(s);
  m.className = 'toast' + (opc.forte ? ' forte' : '') + (acao ? ' acao' : '');
  clearTimeout(tToast);
  const some = () => { m.hidden = true; soltaEspera(); };
  const arma = ms => { clearTimeout(tToast); if (!opc.fixo) tToast = setTimeout(some, ms); };
  m.onpointerenter = m.onpointerleave = m.onfocusin = m.onfocusout = null;
  if (acao) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = acao;
    // A ação pode abrir outro toast com botão; o aviso que esperava só entra depois (e volta a esperar, se for o caso).
    b.onclick = () => { m.hidden = true; clearTimeout(tToast); comDesfazer = false; const a = tEspera; tEspera = null; if (fn) fn(); if (a) toast(...a); };
    m.appendChild(b);
    // Com o dedo, o mouse ou o foco do teclado em cima do aviso, o tempo para; ao sair, ele ainda fica 2 s.
    if (!opc.fixo) {
      m.onpointerenter = m.onfocusin = () => clearTimeout(tToast);
      m.onpointerleave = m.onfocusout = () => { if (!m.hidden) arma(2000); };
    }
  }
  m.hidden = false;
  arma(tempoDoAviso(texto, acao, opc));
}
// Tira da tela o aviso que perdeu o sentido (ex.: "Tudo pego! · Finalizar compra" depois de a compra ser finalizada
// por outro caminho). O aviso que esperava a vez entra em seguida.
export function fecharAviso() {
  const m = $('toast'); if (!m || m.hidden) return;
  clearTimeout(tToast); m.hidden = true; soltaEspera();
}
export function erro(e) { toast((e && e.message) || 'Não deu certo. Tente de novo.'); }

/* ---------- confirmação ---------- */
export function pedir(titulo, texto, botao, fn, vermelho) {
  const p = $('confTxt'); p.textContent = '';
  const b = document.createElement('b'); b.textContent = titulo; p.appendChild(b);
  p.appendChild(document.createTextNode(texto || ''));
  const y = $('confYes');
  y.textContent = botao || 'OK'; y.className = vermelho ? 'red' : '';
  $('confirm').hidden = false;
  y.onclick = () => { $('confirm').hidden = true; if (fn) fn(); };
  $('confNo').onclick = () => { $('confirm').hidden = true; };
  y.focus();
}

/* ---------- folhas (sheets) ---------- */
let folha = null, ignoraPop = false;
function mostra(el) {
  if (folha && folha !== el) folha.classList.remove('open');
  folha = el; el.classList.add('open');
  const sh = $('shade'); if (sh) sh.classList.add('open');
  document.documentElement.classList.add('com-folha');
}
function esconde() {
  if (folha) folha.classList.remove('open');
  folha = null;
  const sh = $('shade'); if (sh) sh.classList.remove('open');
  document.documentElement.classList.remove('com-folha');
}
export function abrirFolha(id) {
  const el = $(id); if (!el) return;
  const jaTinha = !!folha;
  mostra(el);
  // O "voltar" do Android fecha a folha em vez de sair do app.
  if (!jaTinha) { try { history.pushState({ folha: id }, ''); } catch (_) {} }
  const c = el.querySelector('.content'); if (c) c.scrollTop = 0;
}
export function fecharFolha() {
  if (!folha) return;
  esconde();
  if (history.state && history.state.folha) { ignoraPop = true; try { history.back(); } catch (_) { ignoraPop = false; } }
}
export const folhaAberta = () => folha ? folha.id : '';

if (typeof document !== 'undefined') {
  addEventListener('popstate', () => { if (ignoraPop) { ignoraPop = false; return; } esconde(); });
  document.addEventListener('click', e => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (t.id === 'shade' || t.closest('[data-close]')) fecharFolha();
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const c = $('confirm');
    if (c && !c.hidden) c.hidden = true; else fecharFolha();
  });
}

/* ---------- diversos ---------- */
export function carregarScript(src) {
  return new Promise((ok, ko) => {
    const s = document.createElement('script');
    s.src = src; s.onload = () => ok(); s.onerror = () => ko(new Error('Não consegui carregar ' + src));
    document.head.appendChild(s);
  });
}

export async function copiar(texto) {
  try { await navigator.clipboard.writeText(texto); return true; } catch (_) {}
  try {
    const t = document.createElement('textarea');
    t.value = texto; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select();
    const ok = document.execCommand('copy'); t.remove(); return ok;
  } catch (_) { return false; }
}

// Abre o WhatsApp com a mensagem pronta, para a pessoa escolher a conversa. O endereço wa.me é de fora do app:
// no navegador abre o WhatsApp (ou o WhatsApp Web); na casca Android, é entregue ao sistema.
export function abrirWhatsApp(texto) {
  const a = document.createElement('a');
  a.href = 'https://wa.me/?text=' + encodeURIComponent(texto);
  // Na casca Android não existe outra aba: o endereço de fora é entregue ao sistema, que abre o WhatsApp.
  if (!window.Capacitor) a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.style.display = 'none';
  document.body.appendChild(a); a.click(); a.remove();
}

// Compartilha pelo menu do celular; se não houver, copia. Devolve 'enviado' | 'copiado' | 'cancelado' | 'falhou'.
export async function compartilhar(dados) {
  if (navigator.share) {
    try { await navigator.share(dados); return 'enviado'; }
    catch (e) { if (e && e.name === 'AbortError') return 'cancelado'; }
  }
  return (await copiar([dados.text, dados.url].filter(Boolean).join('\n'))) ? 'copiado' : 'falhou';
}
