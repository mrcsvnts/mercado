// Ponto de entrada: lista deste aparelho, convites, abas, service worker e atalhos de URL.

import { $, toast, fecharFolha, aLista } from './util.js';
import { chamar, conexao, lerConvite, conferirAparelho } from './api.js';
import { S, aoMudar, eu, iniciar, substituirEstado } from './store.js';
import { iniciarLista, focarBusca } from './ui-lista.js';
import { iniciarConfig, aplicarTema } from './ui-config.js';
import { abrirEntrada, conviteComAppAberto, conviteGuardado, esquecerConvite, pegarRecado } from './ui-entrada.js';
import { abrirConvidar, cartaoInstalar } from './ui-convite.js';
import { abrirCupom } from './ui-cupom.js';
import { montarHistorico, montarRelatorios, invalidarHistorico } from './ui-hist.js';
import { iniciarResumo } from './ui-resumo.js';
import { iniciarPele } from './pele.js';

// Entrar numa lista, trocar de lista e sair recarregam a página: ela abre sempre do começo, não onde a anterior parou.
try { history.scrollRestoration = 'manual'; } catch (_) {}

aplicarTema();
iniciarPele();

const params = new URLSearchParams(location.search);

// Convite: .../#j=<convite>&c=<código>&de=<quem convidou>&p=<para quem> (ou o antigo .../#c=<código de conexão>).
// Lê e tira do endereço na hora, para não ficar no histórico do navegador. Abrir o link não gasta o convite:
// só o toque em "Entrar na lista" fala com o servidor.
function conviteDoEndereco() {
  const h = location.hash || '';
  if (!/[#&](j|c)=/.test(h)) return null;
  try { history.replaceState(history.state, '', location.pathname + location.search); } catch (_) {}
  const conv = lerConvite(h) || { tipo: 'malformado', motivo: 'link' };
  if (conv.tipo === 'antigo') { const m = h.match(/[#&]c=([^&]+)/); conv.bruto = m ? m[1] : ''; }
  return conv;
}

// Sem lista (ou sem nome) neste aparelho: a tela de entrada, no passo que o convite pedir.
function telaDeEntrada(conv) {
  if (conexao() && !eu()) { abrirEntrada('soNome'); return; }
  if (conv && conv.tipo === 'token') abrirEntrada('convite', conv);
  else if (conv && conv.tipo === 'codigo') abrirEntrada('codigo', conv);
  else if (conv && conv.tipo === 'antigo') abrirEntrada('antigo', conv);
  else {
    abrirEntrada();
    if (conv) toast(conv.tipo === 'outro' ? 'Esse convite é de outro servidor e não vale neste app.' : 'Esse link de convite não está certo. Peça outro a quem convidou você.', null, null, { ms: 6000 });
  }
}

// O link do convite pode chegar com o app já aberto (o endereço muda só depois do #).
function chegouConvite() {
  const conv = conviteDoEndereco();
  if (!conv) return;
  if (conexao() && eu()) { if ($('confirm')) $('confirm').hidden = true; conviteComAppAberto(conv); }
  else telaDeEntrada(conv);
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
  const doLink = conviteDoEndereco();
  addEventListener('hashchange', chegouConvite);
  addEventListener('pageshow', chegouConvite);

  // Sem lista neste aparelho (ou sem nome): só a tela de entrada. Entrar ou criar grava a lista e recarrega a página.
  if (!conexao() || !eu()) {
    telaDeEntrada(doLink || conviteGuardado());
    // Outra janela entrou numa lista enquanto esta esperava: acompanha.
    addEventListener('storage', e => {
      if ((e.key === 'mercado:listas' || e.key === 'mercado:ativa' || e.key === null) && !conexao() && conferirAparelho() === 'trocou') location.reload();
    });
    return;
  }
  esquecerConvite();

  iniciarLista(); iniciarConfig(); ligaAbas();
  // Resumo da compra finalizada (aqui ou no outro celular): abre sozinho uma vez; os botões levam ao cupom e ao histórico.
  iniciarResumo({ cupom: () => abrirCupom(), historico: () => mostraAba('vHist') });
  // "Tenho um convite" na faixa de quem perdeu o acesso (ui-lista.js).
  addEventListener('mercado:entrada', e => { fecharFolha(); abrirEntrada((e && e.detail) || 'codigo'); });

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

  // Recado da página anterior: acabou de criar a lista, de entrar ou de voltar para ela.
  const recado = pegarRecado();
  if (recado) {
    if (recado.t === 'criou') setTimeout(() => abrirConvidar({ depoisDeCriar: true }), 350);
    else if (recado.t === 'entrou') { toast('Pronto! Você está na ' + aLista(recado.nome) + '.', null, null, { ms: 5000 }); cartaoInstalar(recado); }
    else if (recado.t === 'voltou') toast('Pronto! Este celular voltou para a ' + aLista(recado.nome) + '.', null, null, { ms: 5000 });
    else if (recado.msg) toast(recado.msg);
  }
  if (doLink) conviteComAppAberto(doLink);

  // Atalhos do ícone do app: ?novo=1 e ?cupom=1.
  if (params.has('novo') || params.has('cupom')) {
    try { history.replaceState(history.state, '', location.pathname + location.hash); } catch (_) {}
    if (params.has('cupom')) abrirCupom(); else setTimeout(focarBusca, 300);
  }
}

ligaSW();
ligaVoltarApk();
comecar().catch(e => { console.error(e); toast('O app não conseguiu abrir direito. Feche e abra de novo.', null, null, { fixo: true }); });
