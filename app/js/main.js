// Ponto de entrada: conexão, abas, service worker e atalhos de URL.

import { $, toast, pedir } from './util.js';
import { chamar, conexao, salvarConexao, lerCodigo } from './api.js';
import { S, aoMudar, eu, iniciar, sair, substituirEstado, pendentes } from './store.js';
import { iniciarLista, focarBusca } from './ui-lista.js';
import { iniciarConfig, aplicarTema, boasVindas } from './ui-config.js';
import { abrirCupom } from './ui-cupom.js';
import { montarHistorico, montarRelatorios, invalidarHistorico } from './ui-hist.js';
import { iniciarPele } from './pele.js';

aplicarTema();
iniciarPele();

const params = new URLSearchParams(location.search);

// Convite: .../#c=<código>. Lê e tira do endereço para não ficar no histórico do navegador.
function codigoDoEndereco() {
  const m = location.hash.match(/[#&]c=([^&]+)/);
  if (!m) return '';
  try { history.replaceState(null, '', location.pathname + location.search); } catch (_) {}
  try { return decodeURIComponent(m[1]); } catch (_) { return m[1]; }
}

/* ---------- abas ---------- */
let aba = 'vLista';
function mostraAba(id) {
  aba = id;
  document.querySelectorAll('[data-tab]').forEach(x => x.setAttribute('aria-selected', String(x.dataset.tab === id)));
  ['vLista', 'vHist', 'vRel'].forEach(v => { $(v).hidden = v !== id; });
  scrollTo(0, 0);
  montaAba();
}
function montaAba() {
  if (aba === 'vHist') montarHistorico($('hist'));
  else if (aba === 'vRel') montarRelatorios($('rel'));
}
function ligaAbas() {
  document.querySelectorAll('[data-tab]').forEach(b => { b.onclick = () => mostraAba(b.dataset.tab); });
  // A barra do topo que reage à rolagem ('scrolled') fica em pele.js.
  addEventListener('mercado:pele', montaAba);
}

/* ---------- service worker ---------- */
function ligaSW() {
  if (!('serviceWorker' in navigator)) return;
  // No computador de desenvolvimento o cache só atrapalha (use ?sw=1 para testar).
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) || /\.(localhost|test)$/.test(location.hostname);
  if (local && !params.has('sw')) return;
  // Na primeira instalação o service worker assume a página (clients.claim) e isso também dispara
  // 'controllerchange'. Não é atualização: recarregar ali apagaria o nome e o convite que a pessoa está digitando.
  let tinhaControle = !!navigator.serviceWorker.controller;
  let recarregou = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!tinhaControle) { tinhaControle = true; return; }
    if (recarregou) return; recarregou = true; location.reload();
  });
  const oferecer = reg => {
    if (!reg.waiting || !navigator.serviceWorker.controller) return;
    toast('Atualização pronta', 'Recarregar', () => reg.waiting && reg.waiting.postMessage('pular'), { fixo: true });
  };
  navigator.serviceWorker.register('sw.js').then(reg => {
    oferecer(reg);
    reg.addEventListener('updatefound', () => {
      const novo = reg.installing; if (!novo) return;
      novo.addEventListener('statechange', () => { if (novo.state === 'installed') oferecer(reg); });
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
}

/* ---------- início ---------- */
async function trocarConexao(nova) {
  try { await chamar('ping', {}, { con: nova, espera: 20000 }); }
  catch (e) { toast(e.codigo === 'chave' ? 'O convite foi recusado. Continuo na lista atual.' : 'Não consegui conferir o convite agora. Continuo na lista atual.'); return; }
  // Mesma planilha, só a chave mudou: fica com a lista e a fila guardadas; o que estava preso sobe com a chave nova.
  if (nova.u === (conexao() || {}).u) { salvarConexao(nova); location.reload(); return; }
  sair(); salvarConexao(nova); location.reload();
}

/* ---------- botão Voltar no APK ---------- */
// Na casca Android (Capacitor) o Voltar do sistema não mexe no histórico da página sozinho.
// Com folha aberta, volta no histórico (o 'popstate' fecha a folha, como no navegador); sem nada aberto, minimiza o app.
function ligaVoltarApk() {
  try {
    const App = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
    if (!App || !App.addListener) return;
    App.addListener('backButton', ev => {
      if (ev && ev.canGoBack) history.back();
      else if (App.minimizeApp) App.minimizeApp();
    });
  } catch (_) {}
}

async function comecar() {
  const cod = codigoDoEndereco();
  const atual = conexao();
  if (!atual || !eu()) await boasVindas(cod);
  else if (cod) {
    const nova = lerCodigo(cod);
    if (nova && nova.u === atual.u && nova.k !== atual.k) {
      pedir('Usar o convite novo?', 'Este convite é da mesma lista, com um código novo. Nada do que está guardado neste aparelho se perde.', 'Usar', () => trocarConexao(nova));
    } else if (nova && nova.u !== atual.u) {
      const k = pendentes();
      pedir('Trocar de lista?', 'Você abriu um convite de outra lista. Este aparelho sai da lista atual e entra na do convite.'
        + (k ? ` Há ${k} ${k > 1 ? 'alterações que ainda não subiram' : 'alteração que ainda não subiu'} e ${k > 1 ? 'serão perdidas' : 'será perdida'}.` : ''),
      'Trocar', () => trocarConexao(nova), true);
    }
  }

  iniciarLista(); iniciarConfig(); ligaAbas();

  // Histórico e relatórios dependem das compras: se a última compra (ou a versão do histórico) mudou, recarrega.
  let marca = JSON.stringify([S.estado.ultima, S.base.hv]);
  let conferiu = false;
  aoMudar(info => {
    if (!info || info.origem !== 'servidor') return;
    const m = JSON.stringify([S.estado.ultima, S.base.hv]);
    if (m !== marca) { marca = m; invalidarHistorico(); if (aba !== 'vLista') montaAba(); }
    // Uma vez por abertura: pergunta se a SEFAZ já liberou os cupons guardados.
    if (!conferiu && S.carregado) {
      conferiu = true;
      if ((S.base.pendentes || []).some(p => !p.pronto)) {
        chamar('verificarPendentes', {}, { espera: 60000 }).then(r => { if (r.estado) substituirEstado(r.estado); }).catch(() => {});
      }
    }
  });

  iniciar();

  // Atalhos do ícone do app: ?novo=1 e ?cupom=1.
  if (params.has('novo') || params.has('cupom')) {
    try { history.replaceState(history.state, '', location.pathname + location.hash); } catch (_) {}
    if (params.has('cupom')) abrirCupom(); else setTimeout(focarBusca, 300);
  }
}

ligaSW();
ligaVoltarApk();
comecar().catch(e => { console.error(e); toast('O app não conseguiu abrir direito. Feche e abra de novo.', null, null, { fixo: true }); });
