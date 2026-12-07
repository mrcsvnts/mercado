// Motor offline-first.
//   base  = último estado que veio do servidor (guardado no aparelho)
//   fila  = operações feitas aqui que o servidor ainda não confirmou (guardadas no aparelho)
//   visão = base + fila reaplicada por cima (rebase) — é o que a tela mostra
// Um único laço de sincronização: com fila, envia; sem fila e com a tela visível, pergunta a cada 3 s.

import { chamar, conexao, ctx, chaveDe, nomeLimpo, listas, atualizarLista, removerLista, conferirAparelho } from './api.js';
import { aplicarOp } from './ops.js';
import { uuid, SEC_IC, UNIDADES } from './util.js';

// A lista desta janela fica fixa desde a carga da página (ver api.js): estado e fila têm chave própria por lista.
const CON0 = conexao();
const ID = CON0 ? CON0.id : '_';
const K_EST = chaveDe('estado', ID), K_FILA = chaveDe('fila', ID), K_EU = 'mercado:eu';
// Nome que este aparelho usava nesta lista antes de a pessoa trocar o próprio nome e que o servidor ainda não sabe
// que mudou. Vai no próximo pedido ('era') para o nome antigo sair de "Pessoas"; cada lista guarda o seu.
const K_ERA = chaveDe('era', ID);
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
    // Quem abriu a lista e o id dessa abertura (muda a cada lista aberta). null = não se sabe (lista aberta antes de o
    // servidor ser atualizado). Só quer dizer "lista aberta por alguém" com aberta = true. Ver js/inicio.js.
    abertura: e.abertura && e.abertura.id ? { id: String(e.abertura.id), por: String(e.abertura.por || ''), em: Number(e.abertura.em) || null } : null,
    // O servidor que mandou este estado conhece a abertura (e o resumo da compra, e a nota por arquivo)?
    sabeAbertura: e.sabeAbertura === true || ('abertura' in e && !('sabeAbertura' in e)),
    pendentes: e.pendentes || [], atividade: e.atividade || [], presenca: e.presenca || {},
    // De que casa é este estado e o nome da lista (servidor antigo não manda: fica null).
    casa: e.casa && e.casa.nome ? { id: String(e.casa.id == null ? '' : e.casa.id), nome: String(e.casa.nome) } : null,
    pessoas: Array.isArray(e.pessoas) ? e.pessoas.map(String) : [],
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
let euNome = nomeLimpo((() => { try { return localStorage.getItem(K_EU) || ''; } catch (_) { return ''; } })());
let visao = null;
let desvio = 0;                                // relógio do servidor − relógio daqui (ms)
let ultimaOk = 0;

let emVoo = false, nVoo = 0, timer = 0, espera = ESPERA_MIN, semRede = false, erroMsg = '', ligado = false;
// O servidor recusou a chave desta lista (alguém tirou o acesso dos outros celulares): fica marcado no aparelho
// até entrar de novo com um convite. A fila guardada não é apagada.
let perdeu = !!(CON0 && CON0.semAcesso);
const tentativas = {};
const ouvintes = new Set();

ctx.quem = () => euNome;
// Estado guardado por uma versão anterior do app (ou vindo de um servidor ainda antigo): pede o estado inteiro
// uma vez por abertura, para descobrir se o servidor já conhece a compra rápida, a versão do histórico ('hv') e as
// casas ('casa': nome da lista e pessoas, que ligam "Nome da lista" e "Segurança" em Ajustes).
// Sem isso, com o servidor atualizado antes do app, essas novidades só chegariam quando alguém mexesse na lista.
let pediuTudo = false;
// O mesmo para a abertura da lista ('abertura': quem abriu, para a lista não abrir sozinha no outro celular).
ctx.v = () => (carregado && (!base.sabeModo || base.hv == null || base.casa == null || !base.sabeAbertura) && !pediuTudo ? -1 : base.v);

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
export const idLista = () => (CON0 ? ID : '');
export const semAcesso = () => perdeu;
// Nome da lista desta janela: o que o servidor mandou (com o que ainda não subiu) ou o guardado no aparelho.
export const nomeLista = () => { const c = S.estado.casa; return (c && c.nome) || (conexao() || {}).nome || 'Lista'; };
export function definirEu(nome) {
  const antes = euNome;
  euNome = nomeLimpo(nome);
  try { localStorage.setItem(K_EU, euNome); } catch (_) {}
  // Trocou o próprio nome: cada lista do aparelho fica sabendo qual era o nome antigo (o primeiro, se trocar de novo
  // antes de sincronizar). Voltar ao nome antigo desfaz o aviso.
  if (antes && euNome && antes !== euNome) {
    listas().forEach(l => {
      const k = chaveDe('era', l.id), tinha = ler(k, '');
      if (tinha === euNome) { try { localStorage.removeItem(k); } catch (_) {} }
      else if (!tinha) gravar(k, antes);
    });
  }
  visao = null; avisar({ origem: 'local' });
}
const eraPendente = () => { const e = ler(K_ERA, ''); return typeof e === 'string' && e !== euNome ? e : ''; };
// Pelo que o servidor conta, só esta pessoa está na lista? O nome antigo de quem acabou de trocar de nome não conta
// como outra pessoa. (Servidor antigo não manda as pessoas: não dá para saber, e a resposta é não.)
export function soEuNaLista() {
  const est = S.estado;
  if (!est || !est.casa || perdeu) return false;
  const era = eraPendente();
  return (est.pessoas || []).filter(n => n && n !== euNome && n !== era).length === 0;
}
// Antes de sair da lista: para o laço e avisa o servidor, para o nome sair de "Pessoas" dos outros celulares.
// É só um aviso: sem internet, ou se o servidor não responder em poucos segundos, a saída segue do mesmo jeito.
export async function avisarSaida() {
  ligado = false; clearTimeout(timer); clearTimeout(tDreno);
  if (perdeu || !conexao() || !euNome || navigator.onLine === false) return false;
  const era = eraPendente();
  try { await chamar('sair', era ? { era } : {}, { espera: 4000 }); return true; } catch (_) { return false; }
}
export const pendentes = () => fila.length;
export function status() {
  if (erroMsg || perdeu) return 'erro';
  if (semRede || navigator.onLine === false) return 'offline';
  return fila.length ? 'salvando' : 'ok';
}
export const mensagemErro = () => erroMsg || (perdeu ? 'Este celular não está mais nesta lista. Peça um convite novo.' : '');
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
  if (novo.casa && novo.casa.id && novo.casa.id !== ID) return;   // estado de outra casa nunca é gravado
  // Resposta que demorou e chegou depois de um estado mais novo: não volta atrás, só confere com o servidor.
  if (carregado && novo.v < base.v) { sincronizar(); return; }
  base = novo; carregado = true; visao = null;
  gravar(K_EST, base);
  avisar({ origem: 'servidor', pegos: [], faltas: [], avisos: [] });
}

export function sincronizar() { agendar(0); }

// Tenta subir o que está na fila e espera até 'ms'. Devolve quantas alterações sobraram.
export function esvaziar(ms) {
  sincronizar();
  return new Promise(resolve => {
    const fim = Date.now() + ms;
    const t = setInterval(() => { if (!fila.length || Date.now() >= fim) { clearInterval(t); resolve(fila.length); } }, 100);
  });
}

// Para o laço e recarrega a página (outra janela trocou de lista, ou chegou resposta de outra casa).
// Com a tela escondida, recarrega quando ela voltar a ser vista.
function recarregar() {
  ligado = false; clearTimeout(timer); clearTimeout(tDreno);
  const vai = () => { try { location.reload(); } catch (_) {} };
  if (typeof document !== 'undefined' && document.hidden) document.addEventListener('visibilitychange', () => { if (!document.hidden) vai(); });
  else vai();
}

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
    // O nome da lista guardado no aparelho acompanha o do servidor.
    const c = conexao();
    if (c && novo.casa && novo.casa.nome && novo.casa.nome !== c.nome) atualizarLista(ID, { nome: novo.casa.nome });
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
  const kUsada = conexao().k;                    // a chave com que este pedido sai
  try {
    const era = eraPendente();
    const r = await chamar('sync', era ? { ops: lote, era } : { ops: lote });
    // Resposta de outra casa: nada é gravado. O laço para e a página recarrega.
    if (r.c != null && String(r.c) !== ID) { nVoo = 0; recarregar(); return; }
    semRede = false; erroMsg = ''; espera = ESPERA_MIN;
    if (perdeu) { perdeu = false; atualizarLista(ID, { semAcesso: false }); }
    nVoo = 0;
    // O servidor já trocou o nome antigo pelo novo: não precisa mandar de novo.
    if (era && ler(K_ERA, '') === era) { try { localStorage.removeItem(K_ERA); } catch (_) {} }
    receber(r, lote);
    if (fila.length) proximo = 0;
  } catch (e) {
    nVoo = 0;
    if (e.codigo === 'chave' && conexao() && conexao().k !== kUsada) {
      // A chave mudou enquanto o pedido ia (este celular acabou de "tirar o acesso dos outros", ou entrou de novo
      // com um convite): quem foi recusada foi a chave antiga. Não é perda de acesso: tenta de novo com a nova.
      proximo = 0;
    } else if (e.codigo === 'chave') {
      erroMsg = e.message || 'Este celular não está mais nesta lista. Peça um convite novo.'; proximo = -1;
      if (!perdeu) { perdeu = true; atualizarLista(ID, { semAcesso: true }); }
    } else {
      if (e.codigo === 'rede' || e.codigo === 'demora') { semRede = true; erroMsg = ''; }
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

// Sobe a fila das listas que NÃO estão abertas nesta janela, cada uma com a própria chave. Tira do aparelho só as
// operações que o servidor confirmou e ignora o estado devolvido (ele chega quando a lista for aberta).
// Se sobrar alguma coisa (servidor lento ou com erro), tenta de novo sozinho: em 30 s, depois 1 min, 2 min… até
// 5 min, enquanto o app estiver na tela; e também toda vez que o app volta para a tela.
const DRENO_MIN = 30000, DRENO_MAX = 300000;
let drenando = false, tDreno = 0, esperaDreno = DRENO_MIN;
export async function drenarInativas() {
  if (drenando || !euNome) return;
  drenando = true;
  clearTimeout(tDreno);
  let sobrou = false;
  try {
    for (const l of listas()) {
      if (l.id === ID || l.semAcesso) continue;
      const kf = chaveDe('fila', l.id);
      for (let volta = 0; volta < 20; volta++) {
        const f = ler(kf, []);
        if (!Array.isArray(f) || !f.length) break;
        let r;
        try {
          r = await chamar('sync', { ops: f.slice(0, LOTE), v: Number((ler(chaveDe('estado', l.id), null) || {}).v) || 0 }, { con: { k: l.k, u: l.u } });
        } catch (e) { if (e.codigo === 'chave') atualizarLista(l.id, { semAcesso: true }); break; }
        if (r.c != null && String(r.c) !== l.id) break;
        const feitos = new Set(r.feitos || []);
        if (!feitos.size) break;
        const agora = ler(kf, []);                    // outra janela pode ter mexido enquanto o pedido ia
        gravar(kf, (Array.isArray(agora) ? agora : []).filter(o => !(o && feitos.has(o.id))));
      }
      const resto = ler(kf, []);
      if (Array.isArray(resto) && resto.length && !(listas().find(x => x.id === l.id) || {}).semAcesso) sobrou = true;
    }
  } catch (e) { console.error(e); } finally {
    drenando = false;
    if (sobrou && ligado) {
      tDreno = setTimeout(() => { if (ligado && !document.hidden) drenarInativas(); }, esperaDreno);
      esperaDreno = Math.min(esperaDreno * 2, DRENO_MAX);
    } else esperaDreno = DRENO_MIN;
  }
}
// O app voltou para a tela: a lista aberta acorda e a fila das outras tenta subir já.
function voltouATela() { acordar(); if (ligado) { esperaDreno = DRENO_MIN; drenarInativas(); } }

// Liga o laço (uma vez só). Chamar depois de conectado.
export function iniciar() {
  if (ligado) { agendar(0); return; }
  ligado = true;
  addEventListener('online', () => { semRede = false; avisar({ origem: 'status' }); acordar(); drenarInativas(); });
  addEventListener('offline', () => { avisar({ origem: 'status' }); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) voltouATela(); });
  addEventListener('pageshow', voltouATela);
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
    } else if (e.key === 'mercado:ativa' || e.key === 'mercado:listas' || e.key === null) {
      // Outra janela trocou de lista, saiu desta ou recebeu uma chave nova.
      const m = conferirAparelho();
      if (m === 'sumiu' || m === 'trocou') recarregar();
      else if (m === 'chave') {
        const agora = !!(conexao() || {}).semAcesso;
        if (perdeu && !agora) erroMsg = '';
        perdeu = agora;
        avisar({ origem: 'status' }); acordar();
      }
    }
  });
  agendar(0);
  drenarInativas();
}

// Tira do aparelho só a lista desta janela, com o que estava guardado dela (as outras listas, as preferências e o
// nome ficam). Devolve quantas listas sobraram: se sobrou alguma, ela passa a abrir. Quem chama recarrega a página.
export function sair() {
  ligado = false; clearTimeout(timer); clearTimeout(tDreno);
  const sobraram = removerLista(ID);
  perdeu = false;
  base = normaliza({ v: -1 }); base.v = -1; carregado = false; fila = []; enviadas.clear(); visao = null; erroMsg = '';
  return sobraram;
}
