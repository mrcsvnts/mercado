// Conversa com o servidor (Apps Script, ou o servidor local em /api) por POST de JSON como texto,
// e guarda as listas deste aparelho. Nenhuma URL nem chave fica no código: a URL vem de ../config.js
// (gravado na publicação) e as chaves chegam por convite.
//
// No aparelho:
//   mercado:listas   = [{id, nome, k, u?, semAcesso?}]   (no máximo 5; 'u' só quando é outro servidor que não o do config)
//   mercado:ativa    = id da lista que abre
//   mercado:aparelho = identificador aleatório deste aparelho (o 'idem' de entrar)
// Uma janela, uma lista: a lista ativa é lida UMA vez, ao carregar, e fica fixa na memória. Trocar de lista
// grava 'mercado:ativa' e recarrega a página; assim a fila de uma lista nunca sai com a chave de outra.

import { API as API_CONFIG } from '../config.js';

const K_CON = 'mercado:conexao', K_LISTAS = 'mercado:listas', K_ATIVA = 'mercado:ativa', K_APARELHO = 'mercado:aparelho';
export const MAX_LISTAS = 5;
const RE_ID = /^(0|[a-z2-9]{6})$/;
const RE_IDEM = /^[A-Za-z0-9]{16,40}$/;

let API = String(API_CONFIG || '').trim();
export const apiConfig = () => API;
// Só para os testes (dev/teste-front.mjs), que rodam sem o config.js da publicação.
export function usarApi(u) { API = String(u || '').trim(); }

// Preenchido pelo store.js (quem sou eu, versão que já tenho).
export const ctx = {
  quem: () => { try { return localStorage.getItem('mercado:eu') || ''; } catch (_) { return ''; } },
  v: () => 0,
};

const lerJ = (k, padrao) => { try { const v = localStorage.getItem(k); return v == null ? padrao : JSON.parse(v); } catch (_) { return padrao; } };
const gravaJ = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
const pega = k => { try { return localStorage.getItem(k); } catch (_) { return null; } };
const poe = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, String(v)); } catch (_) {} };

// O mesmo corte do servidor (nomeLimpo_ no Codigo.gs): espaços juntos, sem "=", "+", "-" ou "@" na frente, 20 caracteres.
export const nomeLimpo = n => String(n == null ? '' : n).replace(/\s+/g, ' ').trim().replace(/^[=+\-@\s]+/, '').slice(0, 20).trim();

export function aleatorio(n) {
  const AZ = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const b = new Uint8Array(n * 2);
  if (globalThis.crypto && crypto.getRandomValues) crypto.getRandomValues(b); else b.forEach((_, i) => { b[i] = Math.random() * 256 | 0; });
  let s = '';
  for (let i = 0; i < b.length && s.length < n; i++) if (b[i] < 248) s += AZ[b[i] % 62];
  while (s.length < n) s += AZ[Math.random() * 62 | 0];
  return s;
}

// Identificador deste aparelho: com ele, repetir "entrar" não gasta o convite de novo.
export function aparelho() {
  let a = pega(K_APARELHO) || '';
  if (!RE_IDEM.test(a)) { a = aleatorio(20); poe(K_APARELHO, a); }
  return a;
}

/* ---------- listas deste aparelho ---------- */
const absoluto = u => { try { return new URL(u, location.href).href; } catch (_) { return String(u); } };
// O endereço é o do config (ou vazio, que quer dizer "usar o config")?
export const mesmaApi = u => !u || (!!API && absoluto(u) === absoluto(API));
// Os dois endereços são do mesmo servidor? (vazio = o do config)
export const mesmoEndereco = (a, b) => absoluto(a || API) === absoluto(b || API);
// A chave das casas novas é "<id>.<segredo>"; a da casa antiga (a "0") é só o segredo.
export function idDaChave(k) { const m = /^([a-z2-9]{6})\.[0-9a-f]{32}$/.exec(String(k || '')); return m ? m[1] : '0'; }
// Onde ficam os dados de cada lista. A lista "0" continua nas chaves de sempre (mercado:estado, :fila, :hist).
export const chaveDe = (nome, id) => 'mercado:' + nome + (id && id !== '0' ? ':' + id : '');

function arruma(l) {
  if (!l || typeof l.k !== 'string' || !l.k || !RE_ID.test(String(l.id))) return null;
  const o = { id: String(l.id), nome: String(l.nome || '').replace(/\s+/g, ' ').trim().slice(0, 30) || 'Lista', k: l.k };
  if (l.u && !mesmaApi(l.u)) o.u = String(l.u);
  if (l.semAcesso) o.semAcesso = true;
  return o;
}

// Todas as listas guardadas. Na primeira vez depois da atualização do app, a conexão antiga ({u,k} em
// 'mercado:conexao') vira a lista "0", sem ninguém fazer nada. A conexão antiga fica onde está, como cópia.
export function listas() {
  const l = lerJ(K_LISTAS, null);
  if (Array.isArray(l)) return l.map(arruma).filter(Boolean).slice(0, MAX_LISTAS);
  const c = lerJ(K_CON, null);
  if (!c || !c.u || !c.k) return [];
  const uma = arruma({ id: idDaChave(c.k), nome: 'Nossa lista', k: String(c.k), u: String(c.u) });
  if (!uma) return [];
  gravaJ(K_LISTAS, [uma]); poe(K_ATIVA, uma.id);
  return [uma];
}

function lerAtiva() {
  const l = listas();
  if (!l.length) return null;
  const id = pega(K_ATIVA);
  return l.find(x => x.id === id) || l[0];
}
let ATIVA = lerAtiva();
// Relê do aparelho qual é a lista desta janela. O app faz isso uma vez, ao carregar; fora disso, só os testes.
export function fixarAtiva() { ATIVA = lerAtiva(); return conexao(); }

// A lista desta janela: {id, nome, k, u}. Nunca relê o aparelho.
export function conexao() {
  return ATIVA ? { id: ATIVA.id, nome: ATIVA.nome, k: ATIVA.k, u: ATIVA.u || API, semAcesso: ATIVA.semAcesso === true } : null;
}

function gravaListas(l) {
  if (l.length) gravaJ(K_LISTAS, l);
  else { poe(K_LISTAS, null); poe(K_ATIVA, null); }
}

// Guarda uma lista nova ou troca os dados de uma que já existe (mesmo id). 'ativar' faz dela a lista que abre
// (vale na próxima carga da página). Devolve false se o aparelho já guarda 5.
export function guardarLista(nova, ativar) {
  const n = arruma(nova); if (!n) return false;
  const l = listas(), i = l.findIndex(x => x.id === n.id);
  if (i >= 0) l[i] = n; else { if (l.length >= MAX_LISTAS) return false; l.push(n); }
  gravaListas(l);
  // A cópia antiga da conexão acompanha a chave da lista "0" (um app antigo ainda em cache continua entrando).
  if (n.id === '0') { const c = lerJ(K_CON, null); if (c && c.u && c.k && c.k !== n.k) gravaJ(K_CON, { u: c.u, k: n.k }); }
  if (ativar) poe(K_ATIVA, n.id);
  if (ATIVA && ATIVA.id === n.id) ATIVA = n;
  return true;
}

// Muda campos de uma lista guardada: {nome}, {k}, {semAcesso}.
export function atualizarLista(id, campos) {
  const atual = listas().find(x => x.id === id);
  if (!atual) return false;
  const igual = Object.keys(campos).every(c => (atual[c] || '') === (campos[c] || ''));
  return igual ? true : guardarLista({ ...atual, ...campos });
}

// Tira a lista do aparelho, com o que estava guardado dela. Se era a que abre, a primeira das outras passa a abrir.
// Devolve quantas listas sobraram.
export function removerLista(id) {
  const l = listas().filter(x => x.id !== id);
  ['estado', 'fila', 'hist', 'era', 'entrada', 'resumo'].forEach(n => poe(chaveDe(n, id), null));
  if (id === '0') poe(K_CON, null);
  gravaListas(l);
  if (l.length && !l.some(x => x.id === pega(K_ATIVA))) poe(K_ATIVA, l[0].id);
  if (ATIVA && ATIVA.id === id) ATIVA = null;
  return l.length;
}

// Passa a abrir outra lista. Quem chama recarrega a página.
export function trocarLista(id) {
  if (!listas().some(x => x.id === id)) return false;
  poe(K_ATIVA, id);
  return true;
}

// Outra janela mexeu nas listas? 'sumiu' (a desta janela não existe mais), 'trocou' (outra passou a ser a que abre),
// 'chave' (só a chave ou o nome mudaram: a cópia da memória acompanha) ou ''.
export function conferirAparelho() {
  const l = listas();
  if (!ATIVA) return l.length ? 'trocou' : '';
  const eu = l.find(x => x.id === ATIVA.id);
  if (!eu) return 'sumiu';
  const id = pega(K_ATIVA);
  if (id && id !== ATIVA.id && l.some(x => x.id === id)) return 'trocou';
  if (JSON.stringify(eu) !== JSON.stringify(ATIVA)) { ATIVA = eu; return 'chave'; }
  return '';
}

// Quantas alterações de uma lista ainda esperam para subir (lido do aparelho; serve para as que não estão abertas).
export function filaGuardada(id) { const f = lerJ(chaveDe('fila', id), []); return Array.isArray(f) ? f.length : 0; }

/* ---------- formato antigo: código de conexão ({u,k} em base64url) ---------- */
function b64urlParaTexto(s) {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
}

function valida(o) {
  if (!o || typeof o.u !== 'string' || typeof o.k !== 'string' || !o.u.trim() || !o.k.trim()) return null;
  let url;
  try { url = new URL(o.u.trim(), location.href); } catch (_) { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  return { u: o.u.trim(), k: o.k.trim() };
}

// Aceita o código puro (base64url de {"u","k"}), um link com #c=<código> ou o JSON direto.
export function lerCodigo(texto) {
  let t = String(texto || '').trim();
  if (!t) return null;
  if (t[0] === '{') { try { return valida(JSON.parse(t)); } catch (_) { return null; } }
  // Copiar de uma conversa ou de um arquivo costuma quebrar o link em linhas ou
  // enfiar caracteres invisíveis no meio. Junta os pedaços até o código fechar.
  t = t.replace(/[​-‍⁠﻿]/g, '');
  const i = t.search(/[#?&]c=/);
  if (i >= 0) t = t.slice(i + 3);
  const partes = t.split(/\s+/).filter(Boolean);
  let junto = '';
  for (const p of partes) {
    const limpo = (p.match(/^[A-Za-z0-9_\-+/=%]+/) || [''])[0];
    if (!limpo) break;
    junto += limpo;
    let cod = junto;
    try { cod = decodeURIComponent(junto); } catch (_) {}
    try { const c = valida(JSON.parse(b64urlParaTexto(cod))); if (c) return c; } catch (_) {}
    if (limpo.length < p.length) break;
  }
  return null;
}

/* ---------- convite ---------- */
const RE_TOKEN = /(?:^|[^A-Za-z0-9])((?:0|[a-z2-9]{6})-[0-9a-f]{32})(?![0-9a-f])/;
// O alfabeto do código curto não tem O, I, L, 0 nem 1 (iguais ao olho).
const RE_COD = /^[A-HJKMNP-Z2-9]{6}$/;
export const codigoLimpo = t => String(t || '').toUpperCase().replace(/[\s\-–.·]+/g, '');
// "K7QP3M" → "K7Q P3M", mais fácil de ler e ditar.
export const codigoBonito = c => { c = String(c || ''); return c.length === 6 ? c.slice(0, 3) + ' ' + c.slice(3) : c; };

// Entende o que a pessoa digitou, colou ou abriu. Procura, nesta ordem: o link do convite (#j=…), o código de
// 6 letras e números, e o código de conexão antigo (#c=…, só do servidor do config). Devolve:
//   {tipo:'token', token, codigo?, de?, para?}   {tipo:'codigo', codigo}   {tipo:'antigo', con:{u,k}}
//   {tipo:'malformado', motivo:'curto'|'letras'}  (nem vale a pena perguntar ao servidor)
//   {tipo:'outro'} (código antigo de outro servidor)   ou null (não é convite).
export function lerConvite(texto) {
  const t = String(texto || '').replace(/[​-‍⁠﻿]/g, '').trim();
  if (!t) return null;
  const mt = RE_TOKEN.exec(t);
  if (mt) {
    const r = { tipo: 'token', token: mt[1] };
    const resto = t.slice(mt.index);
    const p = n => {
      const m = new RegExp('[#&?]' + n + '=([^&#\\s]*)').exec(resto);
      if (!m) return '';
      try { return decodeURIComponent(m[1]); } catch (_) { return m[1]; }
    };
    const c = codigoLimpo(p('c')); if (RE_COD.test(c)) r.codigo = c;
    const de = nomeLimpo(p('de')), para = nomeLimpo(p('p'));
    if (de) r.de = de;
    if (para) r.para = para;
    return r;
  }
  const limpo = codigoLimpo(t);
  if (limpo.length <= 10 && /^[A-Z0-9]+$/.test(limpo)) {
    if (/[OIL01]/.test(limpo)) return { tipo: 'malformado', motivo: 'letras' };
    return RE_COD.test(limpo) ? { tipo: 'codigo', codigo: limpo } : { tipo: 'malformado', motivo: 'curto' };
  }
  // Só o fim da mensagem foi copiado ("…digite: K7Q P3M"), ou o link veio sem o #j.
  const md = /digite:?\s*([A-Za-z2-9]{3})[ \-]?([A-Za-z2-9]{3})(?![A-Za-z0-9])/i.exec(t) || /[#&?]c=()([A-Za-z2-9]{6})(?![A-Za-z0-9_\-%])/.exec(t);
  if (md && RE_COD.test((md[1] + md[2]).toUpperCase())) return { tipo: 'codigo', codigo: (md[1] + md[2]).toUpperCase() };
  const con = lerCodigo(t);
  if (con) return API && !mesmaApi(con.u) ? { tipo: 'outro' } : { tipo: 'antigo', con };
  return null;
}

// Endereço em que o app está aberto agora (é para lá que o convite leva).
export function baseDoApp() {
  try { return location.origin + location.pathname.replace(/index\.html$/, ''); } catch (_) { return ''; }
}
const naUrl = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

// O link vai com tudo no fragmento (#): nada disso chega ao servidor das páginas nem à prévia do WhatsApp.
// c = {convite, codigo, de?, para?}
export function linkConvite(c, base = baseDoApp()) {
  const de = nomeLimpo(c.de), para = nomeLimpo(c.para);
  return base + '#j=' + c.convite + '&c=' + c.codigo + (de ? '&de=' + naUrl(de) : '') + (para ? '&p=' + naUrl(para) : '');
}

// A mensagem do convite: o link sozinho numa linha (para o WhatsApp deixar clicável inteiro).
export function textoConvite(c, base) {
  const para = nomeLimpo(c.para);
  return (para ? 'Oi, ' + para + '!' : 'Oi!') + ' Entre na nossa lista de compras do mercado. É só tocar no link:\n'
    + linkConvite(c, base) + '\n\n'
    + 'Se pedir um código, digite: ' + codigoBonito(c.codigo) + '\n'
    + 'Depois de entrar, abra sempre pelo ícone do Mercado, não por este link.';
}

/* ---------- pedidos ---------- */
function erroDe(msg, codigo) { const e = new Error(msg); e.codigo = codigo; return e; }

async function postar(u, dados, espera) {
  if (!u) throw erroDe('Este app ainda não foi ligado ao servidor da lista.', 'erro');
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), espera);
  const demora = () => erroDe('Está demorando. Aguarde um instante e tente de novo.', 'demora');
  try {
    let resp;
    try {
      resp = await fetch(new URL(u, location.href), {
        method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(dados),
        redirect: 'follow', credentials: 'omit', cache: 'no-store', signal: ctl.signal,
      });
    } catch (_) {
      // Tempo esgotado não é falta de internet: o pedido pode ter chegado e a resposta ainda estar a caminho.
      throw ctl.signal.aborted ? demora() : erroDe('Sem internet agora.', 'rede');
    }
    let j;
    try { j = await resp.json(); }
    catch (_) {
      if (ctl.signal.aborted) throw demora();
      throw erroDe(resp.ok ? 'O servidor da lista respondeu de um jeito inesperado.' : 'O servidor da lista não respondeu (erro ' + resp.status + ').', 'erro');
    }
    if (!j || j.ok !== true) {
      const e = erroDe((j && j.erro) || 'Não deu certo. Tente de novo.', (j && j.codigo) || 'erro');
      // A consulta do cupom na SEFAZ falhou: o servidor novo diz por quê e que vale oferecer o arquivo da nota.
      if (j && typeof j.motivo === 'string') e.motivo = j.motivo;
      if (j && j.importar === true) e.importar = true;
      throw e;
    }
    return j;
  } finally { clearTimeout(t); }
}

// chamar('sync', {ops}) → resposta do servidor, com a chave da lista desta janela.
// Lança Error com .codigo: 'chave' | 'pendente' | 'erro' | 'rede' | 'demora' | 'limite' | …
// opc: {con:{u,k}, quem, espera(ms)} — 'con' serve para falar com outra lista guardada (ou testar uma chave).
export async function chamar(acao, extra = {}, opc = {}) {
  const c = opc.con || conexao();
  if (!c) throw erroDe('Este aparelho ainda não está conectado à lista.', 'chave');
  return postar(c.u || API, { k: c.k, quem: opc.quem || ctx.quem(), acao, v: ctx.v(), ...extra }, opc.espera || 30000);
}

// As duas ações que não pedem chave: 'criarCasa' e 'entrar'. Vão sempre para o servidor do config.
export async function chamarPublico(acao, extra = {}, opc = {}) {
  return postar(API, { acao, ...extra }, opc.espera || 30000);
}
