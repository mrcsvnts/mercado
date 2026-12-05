// Motor offline-first.
//   base  = último estado que veio do servidor (guardado no aparelho)
//   fila  = operações feitas aqui que o servidor ainda não confirmou (guardadas no aparelho)
//   visão = base + fila reaplicada por cima (rebase) — é o que a tela mostra
// Um único laço de sincronização: com fila, envia; sem fila e com a tela visível, pergunta a cada 3 s.

import { chamar, conexao, salvarConexao, ctx } from './api.js';
import { aplicarOp } from './ops.js';
import { uuid, SEC_IC, UNIDADES } from './util.js';

const K_EST = 'mercado:estado', K_FILA = 'mercado:fila', K_EU = 'mercado:eu';
const LOTE = 40, POLL = 3000, ESPERA_MIN = 2000, ESPERA_MAX = 30000;

const ler = (k, padrao) => { try { const v = localStorage.getItem(k); return v == null ? padrao : JSON.parse(v); } catch (_) { return padrao; } };
const gravar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };

function normaliza(e) {
  e = e || {};
  return {
    v: Number(e.v) || 0,
    // Versão do histórico. null = servidor ainda antigo (não manda 'hv'): o app esconde as sugestões de quantidade.
    hv: e.hv == null || isNaN(Number(e.hv)) ? null : Number(e.hv),
    itens: (e.itens || []).filter(i => i && i.id).map(i => ({
      id: String(i.id), secao: i.secao || 'Outros', nome: String(i.nome || ''), padrao: Number(i.padrao) || 0, un: i.un || 'un',
      qtd: Number(i.qtd) || 0, pego: i.pego === true, por: i.por || '', quando: i.quando || null, ordem: Number(i.ordem) || 0,
      preco: i.preco === '' || i.preco == null ? null : Number(i.preco), obs: i.obs || '', falta: i.falta === true,
    })),
    secoes: e.secoes && e.secoes.length ? e.secoes : Object.keys(SEC_IC),
    unidades: e.unidades && e.unidades.length ? e.unidades : UNIDADES,
    pistas: e.pistas || [], aberta: e.aberta !== false, modo: e.modo === 'rapida' ? 'rapida' : 'completa',
    // O servidor que mandou este estado conhece a compra rápida e o 'restaurar'? (o estado dele traz 'modo';
    // a cópia guardada antes da atualização do app não traz nem um nem outro)
    sabeModo: e.sabeModo === true || ('modo' in e && !('sabeModo' in e)),
    ultima: e.ultima || null, mercados: e.mercados || [],
    pendentes: e.pendentes || [], atividade: e.atividade || [], presenca: e.presenca || {},
  };
}

const guardado = ler(K_EST, null);
let base = normaliza(guardado || { v: -1 });
if (!guardado) base.v = -1;                    // força o servidor a mandar o estado na primeira vez
let carregado = !!guardado;
let fila = ler(K_FILA, []); if (!Array.isArray(fila)) fila = [];
// Ops que já saíram daqui pelo menos uma vez (o servidor pode tê-las aplicado mesmo sem a resposta chegar).
// Nunca recebem outra op fundida por cima. O que estava guardado de uma sessão anterior conta como enviado.
const enviadas = new Set(fila.map(o => o && o.id));
// O mesmo corte do servidor (nomeApi_ no Codigo.gs): espaços juntos, no máximo 20 caracteres.
const nomeLimpo = n => String(n == null ? '' : n).replace(/\s+/g, ' ').trim().slice(0, 20).trim();
let euNome = nomeLimpo((() => { try { return localStorage.getItem(K_EU) || ''; } catch (_) { return ''; } })());
let visao = null;
let desvio = 0;                                // relógio do servidor − relógio daqui (ms)
let ultimaOk = 0;

let emVoo = false, nVoo = 0, timer = 0, espera = ESPERA_MIN, semRede = false, erroMsg = '', ligado = false;
const tentativas = {};
const ouvintes = new Set();

ctx.quem = () => euNome;
// Estado guardado por uma versão anterior do app (ou vindo de um servidor ainda antigo): pede o estado inteiro
// uma vez por abertura, para descobrir se o servidor já conhece a compra rápida e a versão do histórico ('hv').
// Sem isso, com o servidor atualizado antes do app, o 'hv' só chegaria quando alguém mexesse na lista.
let pediuTudo = false;
ctx.v = () => (carregado && (!base.sabeModo || base.hv == null) && !pediuTudo ? -1 : base.v);

function avisar(info) { ouvintes.forEach(fn => { try { fn(info); } catch (e) { console.error(e); } }); }

export const S = {
  // Estado que a tela deve mostrar: o do servidor com as operações pendentes reaplicadas.
  get estado() {
    if (!visao) visao = fila.reduce((e, op) => aplicarOp(e, op, euNome), base);
    return visao;
  },
  get base() { return base; },
  get carregado() { return carregado; },
};

export function aoMudar(fn) { ouvintes.add(fn); return () => ouvintes.delete(fn); }
export const eu = () => euNome;
export function definirEu(nome) {
  euNome = nomeLimpo(nome);
  try { localStorage.setItem(K_EU, euNome); } catch (_) {}
  visao = null; avisar({ origem: 'local' });
}
export const pendentes = () => fila.length;
export function status() {
  if (erroMsg) return 'erro';
  if (semRede || navigator.onLine === false) return 'offline';
  return fila.length ? 'salvando' : 'ok';
}
export const mensagemErro = () => erroMsg;
export const agoraServidor = () => Date.now() + desvio;
export const ultimaSincronia = () => ultimaOk;

// Outra aba/janela do app na mesma origem divide o localStorage: antes de regravar a fila,
// traz o que ela guardou e esta ainda não conhece (senão uma apagaria as pendências da outra).
function juntarDoDisco() {
  const disco = ler(K_FILA, []);
  if (!Array.isArray(disco)) return;
  const ids = new Set(fila.map(o => o.id));
  disco.forEach(o => { if (o && o.id && !ids.has(o.id)) { fila.push(o); enviadas.add(o.id); } });
}

// Enfileira, mostra na hora e dispara a sincronização. op = {t:'marcar', item, valor} etc.
export function enviar(op) {
  const nova = { id: uuid(), em: Date.now(), ...op };
  juntarDoDisco();
  const ult = fila[fila.length - 1];
  // Vários toques seguidos no − / + do mesmo item viram uma operação só (se a anterior ainda não saiu:
  // uma op já enviada pode ter sido aplicada pelo servidor, e fundir nela faria o toque novo sumir).
  if (nova.t === 'ajustar' && ult && ult.t === 'ajustar' && ult.item === nova.item && fila.length - 1 >= nVoo && !enviadas.has(ult.id)) {
    fila[fila.length - 1] = { ...ult, ...op, id: ult.id, em: nova.em };
  } else fila.push(nova);
  gravar(K_FILA, fila);
  visao = null;
  avisar({ origem: 'local' });
  agendar(120);
  return nova;
}

// Para ações que já devolvem o estado inteiro (confirmarCupom, verificarPendentes…).
export function substituirEstado(estado) {
  if (!estado) return;
  const novo = normaliza(estado);
  // Resposta que demorou e chegou depois de um estado mais novo: não volta atrás, só confere com o servidor.
  if (carregado && novo.v < base.v) { sincronizar(); return; }
  base = novo; carregado = true; visao = null;
  gravar(K_EST, base);
  avisar({ origem: 'servidor', pegos: [], faltas: [], avisos: [] });
}

export function sincronizar() { agendar(0); }

function agendar(ms) { clearTimeout(timer); timer = setTimeout(ciclo, ms); }

function receber(r, lote) {
  pediuTudo = true;
  const info = { origem: 'presenca', pegos: [], faltas: [], avisos: r.avisos || [] };
  if (lote.length) {
    const feitos = new Set(r.feitos || []);
    lote.forEach(o => {
      if (feitos.has(o.id)) return;
      tentativas[o.id] = (tentativas[o.id] || 0) + 1;
      if (tentativas[o.id] >= 4) feitos.add(o.id);        // o servidor respondeu 4 vezes sem aceitar: desiste dela
    });
    fila = fila.filter(o => !feitos.has(o.id));
    feitos.forEach(id => enviadas.delete(id));
    gravar(K_FILA, fila);
    info.origem = 'servidor';
  }
  if (r.estado) {
    const novo = normaliza(r.estado);
    // Lote com abrir, fechar ou restaurar a lista: os itens mudaram porque EU mexi na lista inteira (o "Desfazer" de
    // fechar devolve itens pegos pelo outro e "não tinha"); nada disso é novidade do outro celular.
    const minha = lote.some(o => o.t === 'restaurar' || o.t === 'abrirLista' || o.t === 'fecharLista');
    if (carregado && !minha) {
      const antes = {}; base.itens.forEach(i => { antes[i.id] = i; });
      novo.itens.forEach(i => {
        const a = antes[i.id];
        if (i.pego && i.por && i.por !== euNome && (!a || !a.pego)) info.pegos.push(i);
        else if (i.falta && a && !a.falta && !lote.some(o => o.t === 'falta' && o.item === i.id)) info.faltas.push(i);
      });
    }
    base = novo; carregado = true;
    gravar(K_EST, base);
    info.origem = 'servidor';
  } else if (r.presenca) {
    base = { ...base, presenca: r.presenca };
  }
  const meu = base.presenca && base.presenca[euNome];
  if (meu) desvio = Number(meu) - Date.now();
  visao = null;
  ultimaOk = Date.now();
  avisar(info);
}

async function ciclo() {
  clearTimeout(timer);
  if (emVoo || !ligado || !conexao() || !euNome) return;
  if (!fila.length && carregado && document.hidden) return; // em segundo plano e sem nada a enviar: pausa
  emVoo = true;
  const lote = fila.slice(0, LOTE); nVoo = lote.length;
  lote.forEach(o => enviadas.add(o.id));
  let proximo = POLL;
  const antes = status();
  try {
    const r = await chamar('sync', { ops: lote });
    semRede = false; erroMsg = ''; espera = ESPERA_MIN;
    nVoo = 0;
    receber(r, lote);
    if (fila.length) proximo = 0;
  } catch (e) {
    nVoo = 0;
    if (e.codigo === 'chave') { erroMsg = e.message || 'A chave de conexão não vale mais.'; proximo = -1; }
    else {
      if (e.codigo === 'rede') { semRede = true; erroMsg = ''; }
      else { semRede = false; erroMsg = e.message || 'O servidor da lista não respondeu.'; }
      proximo = espera; espera = Math.min(espera * 2, ESPERA_MAX);
    }
    avisar({ origem: 'status' });
  } finally {
    emVoo = false;
  }
  if (status() !== antes) avisar({ origem: 'status' });
  if (proximo >= 0) agendar(proximo);
}

function acordar() { if (!ligado) return; espera = ESPERA_MIN; if (erroMsg && !conexao()) return; agendar(0); }

// Liga o laço (uma vez só). Chamar depois de conectado.
export function iniciar() {
  if (ligado) { agendar(0); return; }
  ligado = true;
  addEventListener('online', () => { semRede = false; avisar({ origem: 'status' }); acordar(); });
  addEventListener('offline', () => { avisar({ origem: 'status' }); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) acordar(); });
  addEventListener('pageshow', acordar);
  addEventListener('focus', () => { if (!emVoo && !document.hidden && Date.now() - ultimaOk > POLL) acordar(); });
  // Outra aba do app mexeu na fila ou recebeu um estado mais novo: acompanha.
  addEventListener('storage', e => {
    if (!ligado) return;
    if (e.key === K_FILA) {
      const d = ler(K_FILA, []);
      fila = Array.isArray(d) ? d : [];
      fila.forEach(o => { if (o && o.id) enviadas.add(o.id); });
      visao = null; avisar({ origem: 'local' });
    } else if (e.key === K_EST) {
      const g = ler(K_EST, null);
      if (g && Number(g.v) >= base.v) { base = normaliza(g); carregado = true; visao = null; avisar({ origem: 'local' }); }
    }
  });
  agendar(0);
}

// Apaga a conexão e os dados guardados neste aparelho (as preferências e o nome ficam).
export function sair() {
  ligado = false; clearTimeout(timer);
  salvarConexao(null);
  try { localStorage.removeItem(K_EST); localStorage.removeItem(K_FILA); } catch (_) {}
  base = normaliza({ v: -1 }); base.v = -1; carregado = false; fila = []; enviadas.clear(); visao = null; erroMsg = '';
}
