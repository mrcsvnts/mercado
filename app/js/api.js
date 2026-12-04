// Conversa com o Apps Script (ou com o servidor local em /api) por POST de JSON como texto.
// Nenhuma URL nem chave fica no código: tudo vem do "código de conexão" colado no app.

const K_CON = 'mercado:conexao';

// Preenchido pelo store.js (quem sou eu, versão que já tenho).
export const ctx = {
  quem: () => { try { return localStorage.getItem('mercado:eu') || ''; } catch (_) { return ''; } },
  v: () => 0,
};

export function conexao() {
  try {
    const c = JSON.parse(localStorage.getItem(K_CON) || 'null');
    return c && c.u && c.k ? { u: String(c.u), k: String(c.k) } : null;
  } catch (_) { return null; }
}

export function salvarConexao(c) {
  try {
    if (c && c.u && c.k) localStorage.setItem(K_CON, JSON.stringify({ u: String(c.u), k: String(c.k) }));
    else localStorage.removeItem(K_CON);
  } catch (_) {}
}

function b64urlParaTexto(s) {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
}
function textoParaB64url(t) {
  let bin = '';
  new TextEncoder().encode(t).forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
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

export function gerarCodigo(c = conexao()) {
  return c ? textoParaB64url(JSON.stringify({ u: c.u, k: c.k })) : '';
}

// Link para mandar ao outro celular. Usa o endereço em que o app está aberto agora.
export function linkConvite(c = conexao()) {
  const base = location.origin + location.pathname.replace(/index\.html$/, '');
  return c ? base + '#c=' + gerarCodigo(c) : base;
}

function erroDe(msg, codigo) { const e = new Error(msg); e.codigo = codigo; return e; }

// chamar('sync', {ops}) → resposta do servidor. Lança Error com .codigo: 'chave' | 'pendente' | 'erro' | 'rede'.
// opc: {con:{u,k}, quem, espera(ms)} — 'con' serve para testar um código antes de guardar.
export async function chamar(acao, extra = {}, opc = {}) {
  const c = opc.con || conexao();
  if (!c) throw erroDe('Este aparelho ainda não está conectado à lista.', 'chave');
  const corpo = JSON.stringify({ k: c.k, quem: opc.quem || ctx.quem(), acao, v: ctx.v(), ...extra });
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), opc.espera || 30000);
  try {
    let resp;
    try {
      resp = await fetch(new URL(c.u, location.href), {
        method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: corpo,
        redirect: 'follow', credentials: 'omit', cache: 'no-store', signal: ctl.signal,
      });
    } catch (_) { throw erroDe('Sem internet agora.', 'rede'); }
    let j;
    try { j = await resp.json(); }
    catch (_) { throw erroDe(resp.ok ? 'O servidor da lista respondeu de um jeito inesperado.' : 'O servidor da lista não respondeu (erro ' + resp.status + ').', 'erro'); }
    if (!j || j.ok !== true) throw erroDe((j && j.erro) || 'Não deu certo. Tente de novo.', (j && j.codigo) || 'erro');
    return j;
  } finally { clearTimeout(t); }
}
