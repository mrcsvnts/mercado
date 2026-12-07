// Tela da lista: seções, marcar, deslizar, ajuste rápido, adicionar/buscar, modo compra,
// progresso, finalizar, tela inicial (lista fechada, ou aberta por outra pessoa), atividade e envio por texto.

import { $, esc, brl, n2, qtxt, parseN, hojeISO, dataLonga, dataCurta, ic, normal, toast, pedir, abrirFolha, fecharFolha, vibrar, uid8,
  fecharAviso, haQuanto, adivinha, passo, pref, salvarPref, compartilhar, aLista, CHECK, SEC_IC } from './util.js';
import { S, enviar, aoMudar, eu, status, pendentes, agoraServidor, mensagemErro, semAcesso, nomeLista } from './store.js';
import { conexao, chaveDe } from './api.js';
import { retratoDaCompra } from './ops.js';
import { lerEntrada, estouDentro, temAbertura, cartaoAberta, textoDoResumo, ofereceFinalizar, nadaAPegar, textoTudoPego, entradaDeDono } from './inicio.js';
import { abrirItem } from './ui-item.js';
import { abrirCupom } from './ui-cupom.js';
import { abrirResumo, resumoDeAgora } from './ui-resumo.js';
import { invalidarHistorico, historicoGuardado } from './ui-hist.js';
import { dicaDaLinha, renderSugCard, notaFechada, aplicarUma, abrirSugestoes, sugestoesParaVer, iniciarSugestoes } from './ui-sug.js';
import { ico } from './icones.js';

const LARG = 92;   // largura de cada botão escondido atrás da linha

let filtro = pref('falta') === '1';
let modo = pref('modo') === '1';
let busca = '';
let ajustando = null, tAjuste = 0;
let flash = new Set();
const apagando = {};   // id → { t: temporizador, op: o que vai para o servidor quando o tempo de desfazer acabar }
const colapso = {};
const AVULSOS = '__avulsos';   // bloco "Fora da lista do mês" (itens de costume 0); nasce recolhido
let sw = null, arrastando = false, ignoraClique = false, sujo = false, tLongo = 0;
let trava = null;
let pronto = false;
let semRolar = false;   // foco na busca sem rolar a tela (ver abrirRapida)

const E = () => S.estado;
const itensVisiveis = () => E().itens.filter(i => !apagando[i.id]);
const acha = id => E().itens.find(i => i.id === id);
// Compra rápida: a lista começa vazia e a tela mostra só o que foi posto nela (o resto fica com quantidade 0, escondido).
const rapida = () => E().aberta !== false && E().modo === 'rapida';
// O servidor já conhece a compra rápida e o "restaurar"? (Codigo.gs publicado depois do app: até lá, tudo como antes.)
const servidorNovo = () => S.base.sabeModo === true;
// Lista que ainda não tem nenhum item "de costume" (toda casa nova começa assim): não existe "compra do mês" para abrir.
const semCostume = est => servidorNovo() && !est.itens.some(i => i.padrao > 0);

/* ---------- a lista não abre sozinha ---------- */
// Quando outra pessoa abre uma lista, este celular fica na tela inicial com o cartão "Fulano abriu uma compra" e só
// entra com o toque em "Abrir a lista". O aparelho guarda, por lista, em qual abertura já entrou ({id, dentro}):
// quem abriu entra direto; quem já entrou continua dentro ao reabrir o app; lista nova volta a perguntar.
// A regra está em js/inicio.js (estouDentro). Servidor antigo (não manda 'abertura'): tudo como antes.
const K_ENTRADA = chaveDe('entrada', (conexao() || {}).id || '_');
const entradaGuardada = () => { try { return lerEntrada(localStorage.getItem(K_ENTRADA)); } catch (_) { return null; } };
function guardarEntrada(id, dentro) { try { if (id) localStorage.setItem(K_ENTRADA, JSON.stringify({ id, dentro: !!dentro })); } catch (_) {} }
const sabeAbertura = () => S.base.sabeAbertura === true;
// A tela mostra a lista? (fechada, ou aberta por outra pessoa e ainda sem o toque em "Abrir a lista": tela inicial)
const dentro = () => { const est = E(); return est.aberta !== false && (!sabeAbertura() || estouDentro(est, eu(), entradaGuardada())); };
// Dá para voltar à tela inicial sem fechar a lista? (só quando o servidor conta de quem é a abertura)
const podeSair = () => sabeAbertura() && temAbertura(E());
// Acabei de abrir (ou reabrir) a lista neste aparelho: já estou dentro dela.
function marcarMinhaAbertura() { const ab = E().abertura; if (ab && ab.id) guardarEntrada(ab.id, true); }
// Entrei direto por ser quem abriu (inclusive a lista que o servidor abre ao criar a casa): fica anotado no aparelho.
// Assim, corrigir o próprio nome em Ajustes não me devolve à tela inicial como se a lista fosse de outra pessoa.
function firmarEntrada() {
  if (!sabeAbertura()) return;
  const id = entradaDeDono(E(), eu(), entradaGuardada());
  if (id) guardarEntrada(id, true);
}
function entrarNaLista() {
  if (E().aberta === false) return;
  marcarMinhaAbertura();
  scrollTo(0, 0); renderLista();
}
function irParaInicio() {
  if (!podeSair()) return;
  apagaJa();
  if (busca) limpaBusca(false);
  guardarEntrada(E().abertura.id, false);
  setModo(false); scrollTo(0, 0); renderLista();
}

/* ---------- sugestões da compra rápida ---------- */
// Os itens mais prováveis: os que mais aparecem no histórico guardado neste aparelho; no empate (ou sem histórico),
// primeiro o que se compra toda semana (hortifrúti, padaria, laticínios).
const PRIO = ['Verduras e legumes', 'Frutas', 'Padaria e biscoitos', 'Laticínios e frios'];
let freq = null, freqEm = 0;
function frequencia() {
  if (freq && Date.now() - freqEm < 60000) return freq;
  freq = {}; freqEm = Date.now();
  try {
    const g = historicoGuardado(), visto = new Set();
    ((g && g.itens) || []).forEach(x => {
      if (!x || !x.i || visto.has(x.c + '|' + x.i)) return;
      visto.add(x.c + '|' + x.i); freq[x.i] = (freq[x.i] || 0) + 1;
    });
  } catch (_) {}
  return freq;
}
function sugestoes(its, vazia) {
  const f = frequencia(), pr = s => { const k = PRIO.indexOf(s); return k < 0 ? PRIO.length : k; };
  const l = its.filter(i => i.qtd <= 0)
    .sort((a, b) => (f[b.id] || 0) - (f[a.id] || 0) || pr(a.secao) - pr(b.secao) || a.ordem - b.ordem).slice(0, vazia ? 12 : 10);
  if (!l.length) return '';
  return `<div class="sugs ${vazia ? 'cheia' : ''}"><div class="sugs-t">${vazia ? 'Toque para pôr na compra' : 'Pôr mais'}</div><div class="sugs-l">`
    + l.map(i => `<button type="button" data-sug="${esc(i.id)}"><span aria-hidden="true">${(SEC_IC[i.secao] || SEC_IC.Outros)[0]}</span>${esc(i.nome)}</button>`).join('')
    + '</div></div>';
}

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
  // O servidor sabe quem está com o app aberto, não em que tela: por isso "no app", e só dentro da lista (na tela
  // inicial seria uma linha a mais dizendo o que não é verdade: ninguém "está na lista" fechada).
  const t = !on.length || !dentro() ? '' : on.length === 1 ? `${on[0]} está no app agora` : `${on.join(' e ')} estão no app agora`;
  if (t === presTxt) return;
  presTxt = t;
  const el = $('pres'); el.hidden = !t; el.textContent = '';
  if (t) { const d = document.createElement('span'); d.className = 'dot'; el.appendChild(d); el.appendChild(document.createTextNode(t)); }
}

/* ---------- lista ---------- */
function linha(i, agora, rap) {
  const skip = i.qtd <= 0, nt = i.falta && !skip, on = i.pego && !skip, outro = on && i.por && i.por !== eu();
  const det = [];
  if (skip) det.push(i.padrao > 0 ? 'Não precisa desta vez' : 'Só quando precisar');
  // Sugestão de quantidade (só na compra do mês, enquanto ninguém mexeu no item): etiqueta para aceitar com um toque.
  const dica = rap || skip ? null : dicaDaLinha(i, E());
  if (dica && dica.pular) det.push('<span class="sg-t">Talvez não precise desta vez</span>');
  const sg = dica && dica.q != null ? `<button type="button" class="sg num" data-sg="${esc(i.id)}" aria-label="Usar a sugestão para ${esc(i.nome)}: ${esc(dica.texto)}">sugere ${esc(dica.texto)}</button>` : '';
  if (nt) det.push('<span class="nt-t">Não tinha no mercado</span>');
  if (outro) det.push(`<span class="quem"><i class="av-p so-m3" aria-hidden="true">${esc(String(i.por).trim().charAt(0).toUpperCase())}</i>pego por ${esc(i.por)}${i.quando ? ' · ' + esc(haQuanto(i.quando, agora)) : ''}</span>`);
  if (i.obs) det.push(esc(i.obs));
  if (i.preco) det.push(esc(brl(i.preco) + (i.un === 'un' ? '' : ' / ' + i.un)));
  const id = esc(i.id);
  const esq = skip ? `<div class="act esq volta"><button type="button" data-a="pular" tabindex="-1">${ico('volta')}Precisa desta vez</button></div>`
    : `<div class="act esq"><button type="button" data-a="falta" tabindex="-1">${nt ? ico('ok') + 'Tinha, sim' : ico('naoTinha') + 'Não tinha'}</button>${rap ? '' : `<button type="button" class="cinza" data-a="pular" tabindex="-1">${ico('fora')}Fora desta vez</button>`}</div>`;
  const q = ajustando === i.id && !skip
    ? `<span class="step rapido" data-st="${id}"><button type="button" data-d="-1" aria-label="Menos">−</button><b class="num">${esc(qtxt(i.qtd, i.un))}</b><button type="button" data-d="1" aria-label="Mais">+</button></span>`
    : `<button type="button" class="qty num ${i.qtd !== i.padrao && !rap ? 'mudou' : ''}" data-q="${id}" aria-label="Quantidade de ${esc(i.nome)}: ${skip ? 'fora desta compra' : esc(qtxt(i.qtd, i.un))}">${skip ? '—' : esc(qtxt(i.qtd, i.un))}</button>`;
  // Na compra rápida, arrastar para a esquerda só tira o item desta compra (apagar de vez fica na folha do item).
  const dir = rap ? `<button type="button" data-a="pular" tabindex="-1">${ico('fora')}Tirar</button>` : `<button type="button" data-a="del" tabindex="-1">${ico('lixo')}Apagar</button>`;
  return `<div class="sw ${on ? 'on' : ''} ${skip ? 'skip' : ''} ${nt ? 'nt' : ''} ${outro ? 'outro' : ''}" data-id="${id}">`
    + `<div class="act del ${rap ? 'tira' : ''}">${dir}</div>${esq}`
    + `<div class="row ${flash.has(i.id) ? 'flash' : ''}" data-id="${id}" role="checkbox" aria-checked="${on}" tabindex="0"><span class="circ">${CHECK}</span>`
    + `<div class="body"><span class="txt"><span class="nm">${esc(i.nome)}</span>${det.length ? `<span class="dt num">${det.join('<span class="sp"> · </span>')}</span>` : ''}${sg}</span>${q}`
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
  firmarEntrada();
  const est = E(), its = itensVisiveis(), agora = agoraServidor(), rap = rapida();
  if (est.aberta === false) { tudoAvisada = ''; tiraAvisoTudo(); }
  renderStatus(); renderPresenca();

  // Compra rápida: só o que foi posto nela. Lista do mês: os itens de costume 0 que não estão nesta compra (criados numa
  // compra rápida, "só desta vez") não viram linha cinza no meio das seções; vão para um bloco recolhido no fim.
  const grupos = {}, avulsos = rap ? [] : its.filter(i => i.qtd <= 0 && i.padrao <= 0);
  (rap ? its.filter(i => i.qtd > 0) : its.filter(i => i.qtd > 0 || i.padrao > 0)).forEach(i => (grupos[i.secao] = grupos[i.secao] || []).push(i));
  const ordem = est.secoes.concat(Object.keys(grupos).filter(s => est.secoes.indexOf(s) < 0));
  let h = '';
  ordem.forEach(sec => {
    const g = grupos[sec]; if (!g) return;
    g.sort((a, b) => a.ordem - b.ordem);
    const need = g.filter(i => i.qtd > 0), b = need.filter(i => i.pego).length, f = need.filter(i => i.falta && !i.pego).length;
    const done = need.length > 0 && b + f === need.length;
    const fech = colapso[sec] === true || (filtro && done && colapso[sec] !== false);
    h += `<div class="blk ${done ? 'done' : ''} ${need.length ? '' : 'vazia'} ${fech ? 'fech' : ''}"><button type="button" class="sec-h" data-sec="${esc(sec)}" aria-expanded="${!fech}">${ic(sec)}<span>${esc(sec)}</span>`
      + `<small class="num">${done ? '✓ ' : ''}${b}/${need.length}${f ? ' · ' + f + ' não tinha' : ''}</small>${ico('seta')}</button><div class="group">${g.map(i => linha(i, agora, rap)).join('')}</div></div>`;
  });
  if (avulsos.length && h) {
    const fech = colapso[AVULSOS] !== false;
    avulsos.sort((a, b) => normal(a.nome) < normal(b.nome) ? -1 : 1);
    h += `<div class="blk vazia avulsos ${fech ? 'fech' : ''}"><button type="button" class="sec-h" data-sec="${AVULSOS}" aria-expanded="${!fech}">${ic('Outros')}<span>Fora da lista do mês</span>`
      + `<small class="num">${avulsos.length}</small>${ico('seta')}</button><div class="group">${avulsos.map(i => linha(i, agora, false)).join('')}</div></div>`;
  }
  const c = contas(its);
  // O aviso "Tudo pego! · Finalizar compra" só fica enquanto for verdade: desmarcaram um item (aqui ou no outro
  // celular), desfizeram um "não tinha" ou entrou item novo, ele sai.
  if (avisoTudo && !nadaAPegar(c)) tiraAvisoTudo();
  const list = $('list');
  // Sempre no fim da lista: o caminho para voltar à tela inicial sem salvar nada.
  const fim = '<div class="fim">' + (rap && !semCostume(est) ? '<button type="button" class="linkbtn" data-fim="mes">Trazer a lista do mês</button>' : '')
    + (!rap && sugestoesParaVer(est) ? '<button type="button" class="linkbtn" data-fim="sug">Ver sugestões de quantidade</button>' : '')
    + '<button type="button" class="linkbtn" data-fim="fechar">Fechar lista sem salvar</button></div>';
  if (!S.carregado) {
    list.innerHTML = status() === 'offline'
      ? '<p class="empty">Sem internet para buscar a lista pela primeira vez.<br>Assim que a conexão voltar ela aparece aqui.</p>'
      : '<div class="spin"><i></i>Carregando a lista…</div>';
  } else if (!h && rap) {
    list.innerHTML = '<p class="empty r">O que está faltando em casa?<br>Escreva no campo de busca ou toque numa sugestão.</p>' + sugestoes(its, true) + fim;
  } else if (!h) {
    list.innerHTML = '<p class="empty">A lista está vazia.<br>Escreva no campo acima para pôr o primeiro item.</p>' + fim;
  } else {
    const tudo = c.tot && c.on + c.nt === c.tot;
    // Tudo pego: quem convida a finalizar é o botão do cartão do topo (e o aviso, uma vez, ao marcar o último item).
    list.innerHTML = (rap ? sugestoes(its, false) : '')
      + (tudo && !c.on ? '<p class="empty" style="padding-bottom:0">Nada mais para pegar.</p>' : '') + h
      + (rap ? '<p class="dica">Toque no item para marcar. Arraste para a esquerda para tirar da compra; para a direita para dizer que não tinha. Segure o dedo para editar.</p>'
        : '<p class="dica">Toque no item para marcar. Arraste para a esquerda para apagar; para a direita para dizer que não tinha ou tirar desta compra. Segure o dedo para editar.</p>')
      + fim;
  }
  flash = new Set();

  // cartão de progresso
  $('cSelo').hidden = !rap;
  $('cProg').textContent = !S.carregado ? '…' : c.on ? `${c.on} de ${c.tot} pegos`
    : rap ? (c.tot ? `${c.tot} ${c.tot === 1 ? 'item' : 'itens'} na compra` : 'Nada na compra ainda')
      : `${c.tot} ${c.tot === 1 ? 'item' : 'itens'} na lista`;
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
  // Limpar só aparece quando há o que limpar; fechar a lista tem botão próprio, sempre à mão
  // (menu ⋮ na pele Material 3, link no cartão na pele iOS, e o link no fim da lista nas duas).
  const limpar = rap ? c.tot > 0 : (c.on > 0 || c.nt > 0);
  $('btnLimpar').textContent = rap ? 'Esvaziar' : 'Limpar'; $('btnLimpar').hidden = !limpar;
  // O link do cartão existe sempre na pele iOS; na Material 3, enquanto nada foi pego (abriu só para olhar: a saída
  // tem de estar à vista sem abrir o menu nem rolar a lista inteira). Depois disso fica no menu ⋮ e no fim da lista.
  $('btnFechar').classList.toggle('so-ios', c.on > 0);

  // Estou na lista, ou na tela inicial (lista fechada, ou aberta por outra pessoa e eu ainda não entrei)?
  const aberta = est.aberta !== false, den = dentro();
  renderPend(est);
  if (den) renderSugCard(est, c.on > 0); else if ($('sugCard').innerHTML) $('sugCard').innerHTML = '';
  $('dlMerc').innerHTML = (est.mercados || []).map(m => `<option value="${esc(m)}">`).join('');

  if (!den && modo) setModo(false);   // a lista fechou (aqui ou no outro celular) ou saí dela: solta a tela e sai do modo compra
  if (!den && busca) { busca = ''; $('q').value = ''; renderBusca(); }
  $('aberta').hidden = !den; $('fechada').hidden = den;
  $('btnInicio').hidden = !(den && podeSair());
  if (!den) renderInicio(est);
  if (aberta && $('sNova').classList.contains('open')) fecharFolha();   // o outro celular abriu a lista enquanto eu escolhia
  // Botão flutuante (pele Material 3): na lista é "Adicionar" (estendido só com a lista vazia); na tela inicial, com a
  // lista fechada, é "Nova lista". Com a lista aberta por outra pessoa ele some: o caminho é o cartão "Abrir a lista"
  // (abrir outra lista por cima apagaria a compra em andamento).
  // Tela inicial, pele Material 3: começar a lista é no botão flutuante "Nova lista" enquanto ele não tapa nada. Na
  // casa nova (sem nenhuma compra), ou quando o conteúdo chega até ele (tela baixa, vários cartões), o mesmo botão
  // fica na própria tela, com o nome escrito, e o flutuante some: nada fica escondido atrás dele.
  $('vLista').classList.remove('nova-na-tela');
  $('vLista').classList.toggle('sem-fab', !den && (aberta || !est.ultima));
  $('vLista').classList.toggle('inicio', !den);
  $('fabTxt').textContent = den ? 'Adicionar' : 'Nova lista';
  $('fab').setAttribute('aria-label', den ? 'Adicionar item' : 'Nova lista');
  $('vLista').classList.toggle('fab-ext', S.carregado && (den ? !h : true));
  $('vLista').classList.toggle('nova-na-tela', S.carregado && !den && fabTapa());   // medido com o flutuante na tela
  if (busca) renderBusca();
}

// O aviso dos cupons guardados (um de cada vez): na lista fica no topo; na tela inicial, depois da última compra.
function avisoCupom(est) {
  const p = est.pendentes || [], pr = p.find(x => x.pronto);
  const dm = s => esc(String(s || '').split('-').reverse().slice(0, 2).join('/'));
  if (!p.length || semAcesso()) return '';
  // Mais de 3 dias esperando (o servidor marca 'velho' e para de tentar sozinho): tentar de novo ou desistir.
  if (!pr && p.every(x => x.velho)) {
    return `<div class="banner">${ico('relogio')}<span class="t">${p.length === 1 ? 'A SEFAZ não entregou o cupom de ' + dm(p[0].em) : 'A SEFAZ não entregou ' + p.length + ' cupons'}<small>Já faz dias. Toque para tentar de novo, importar o arquivo da nota ou desistir.</small></span><button type="button" class="pill" data-pend>Ver</button></div>`;
  }
  return pr
    ? `<div class="banner ok">${ico('okCirc')}<span class="t">O cupom de ${dm(pr.em)} chegou na SEFAZ<small>Toque para importar com os preços exatos.</small></span><button type="button" class="pill" data-pend>Importar</button></div>`
    : `<div class="banner">${ico('relogio')}<span class="t">${p.length === 1 ? 'Cupom de ' + dm(p[0].em) + ' esperando a SEFAZ' : p.length + ' cupons esperando a SEFAZ'}<small>O mercado tem até 24 h para enviar. O app confere sozinho e avisa aqui.</small></span><button type="button" class="pill" data-pend>Tentar</button></div>`;
}
function abrirPendente() {
  const p = E().pendentes || [], p0 = p.find(x => x.pronto) || p[0];
  if (p0) abrirCupom(p0.url);
}

function renderPend(est) {
  let h = '';
  if (semAcesso()) {
    // A chave foi recusada: alguém tirou o acesso dos outros celulares. A fila guardada continua no aparelho.
    h += `<div class="banner red">${ico('erro')}<span class="t">Este celular perdeu o acesso à ${esc(aLista(nomeLista()))}.<small>Peça um convite novo a alguém da lista.</small></span><button type="button" class="pill" id="pConvite">Tenho um convite</button></div>`;
  } else if (status() === 'erro' && mensagemErro()) {
    h += `<div class="banner red">${ico('erro')}<span class="t">${esc(mensagemErro())}<small>Suas alterações ficam guardadas neste aparelho.</small></span><button type="button" class="pill" id="pAjustes">Ajustes</button></div>`;
  }
  // Na lista, o aviso dos cupons guardados vem aqui; na tela inicial ele é o terceiro bloco (renderInicio).
  if (dentro()) h += avisoCupom(est);
  if ($('pend').innerHTML !== h) $('pend').innerHTML = h;
  if ($('pAjustes')) $('pAjustes').onclick = () => $('btnConfig').click();
  if ($('pConvite')) $('pConvite').onclick = () => dispatchEvent(new CustomEvent('mercado:entrada', { detail: 'codigo' }));
}

// O botão flutuante "Nova lista" ficaria em cima do conteúdo da tela inicial? (com a tela parada no topo)
// Só na pele Material 3 (na iOS ele não existe) e só quando ele está na tela.
function fabTapa() {
  const fab = $('fab'), ult = $('fechada').lastElementChild;
  if (!ult || !fab || !fab.getClientRects().length) return false;
  // offsetTop: o lugar do botão na tela, sem contar o encolher ao rolar nem o subir junto com um aviso.
  return ult.getBoundingClientRect().bottom + scrollY > fab.offsetTop - 8;
}

/* ---------- tela inicial ---------- */
// No máximo três blocos, nesta ordem: (1) a lista que está aberta e em que este celular ainda não entrou;
// (2) a última compra, com o resumo; (3) um aviso que pede ação (cupom guardado). Começar uma lista é no botão
// "Nova lista" (flutuante na pele Material 3; no corpo da tela na pele iOS, que não tem botão flutuante).
function renderInicio(est) {
  const u = est.ultima, aberta = est.aberta !== false;
  let h = '';
  if (!S.carregado) {
    h = status() === 'offline'
      ? '<p class="empty">Sem internet para buscar a lista pela primeira vez.<br>Assim que a conexão voltar ela aparece aqui.</p>'
      : '<div class="spin"><i></i>Carregando…</div>';
    if ($('fechada').innerHTML !== h) $('fechada').innerHTML = h;
    return;
  }
  if (aberta) {
    const c = cartaoAberta(est, eu()), ab = est.abertura || {};
    const ha = ab.em ? haQuanto(ab.em, agoraServidor()) : '';
    h += `<section class="ini-aberta" aria-label="Lista aberta"><div class="ini-quem"><span class="ini-av" aria-hidden="true">${c.minha ? ico('mes') : esc(c.inicial)}</span>`
      + `<div><b>${esc(c.titulo)}</b><small class="num">${esc(c.detalhe)}${ha ? ' · ' + esc(ha === 'agora' ? 'agora há pouco' : ha) : ''}</small></div></div>`
      + (c.itens ? `<div class="ini-prog" role="progressbar" aria-label="Itens pegos" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(c.pegos / c.itens * 100)}"><i style="width:${(c.pegos / c.itens * 100).toFixed(1)}%"></i></div>` : '')
      + `<button type="button" class="ini-btn" data-ini="entrar">${esc(c.botao)}</button></section>`;
  }
  if (u) {
    const t = textoDoResumo(u, eu()), total = Number(u.total) || 0, n = Number(u.itens) || 0;
    const linha = [n + (n === 1 ? ' item' : ' itens'), u.tipo === 'rapida' ? 'compra rápida' : u.tipo === 'mes' ? 'compra do mês' : '', u.origem === 'cupom' ? 'cupom fiscal' : ''].filter(Boolean);
    // Com uma lista aberta na tela, a última compra encolhe para uma linha: o aviso que pede ação (cupom) tem de
    // caber na primeira dobra junto com o cartão da lista.
    if (aberta) {
      const selo = t && t.selos.length ? t.selos.map(s => s.t).join(' · ') : '';
      h += `<section class="ini-ult mini" aria-label="Última compra"><div class="ini-mini-t"><div class="ini-over">Última compra · ${esc(dataCurta(u.data))}</div>`
        + `<div class="ini-sub num">${esc([total > 0 ? brl(total) : '', linha[0], selo].filter(Boolean).join(' · '))}</div></div>`
        + `<button type="button" class="pill" data-ini="${t ? 'resumo' : 'hist'}">${t ? 'Resumo' : 'Histórico'}</button></section>`;
    } else h += `<section class="ini-ult" aria-label="Última compra"><div class="ini-over">Última compra · ${esc(dataLonga(u.data))}</div>`
      + `<div class="ini-tot num">${total > 0 ? esc(brl(total)) : esc(linha.shift())}</div>`
      + `<div class="ini-sub">${esc([u.mercado].concat(linha).filter(Boolean).join(' · '))}</div>`
      + (t ? `<div class="ini-selos">${t.selos.map(s => `<span class="ini-selo ${s.bom ? 'bom' : ''}">${s.bom ? ico('ok') : ''}${esc(s.t)}</span>`).join('')}</div>` : '')
      + `<div class="ini-acts"><button type="button" class="pill" data-ini="${t ? 'resumo' : 'hist'}">${t ? 'Ver resumo' : 'Ver no histórico'}</button>`
      + (u.origem !== 'cupom' ? '<button type="button" class="lk-mini" data-ini="cupom">Importar o cupom</button>' : '') + '</div></section>';
  } else if (!aberta) {
    h += `<section class="ini-vazio"><div class="ini-vazio-ic" aria-hidden="true">🛒</div><h2>Nenhuma compra ainda</h2>`
      + `<p>Toque em “${semCostume(est) ? 'Fazer a lista' : 'Nova lista'}” para começar. Depois de finalizar, o resumo da compra aparece aqui.</p></section>`;
  }
  // O botão de começar a lista na própria tela: sempre na pele iOS (que não tem botão flutuante); na Material 3, na
  // casa nova e quando o flutuante taparia o conteúdo (classe nova-na-tela, ver renderLista).
  if (!aberta) h += `<button type="button" class="big ${u ? 'so-ios ' : ''}ini-nova" data-ini="nova">${semCostume(est) ? 'Fazer a lista' : 'Nova lista'}</button>`;
  h += avisoCupom(est);
  if (!aberta) h += notaFechada();
  if ($('fechada').innerHTML !== h) $('fechada').innerHTML = h;
}
function aoTocarInicio(e) {
  const t = e.target instanceof Element ? e.target : null; if (!t) return;
  if (t.closest('[data-pend]')) { abrirPendente(); return; }
  const b = t.closest('[data-ini]'); if (!b) return;
  const a = b.dataset.ini;
  if (a === 'entrar') entrarNaLista();
  else if (a === 'resumo') { if (!abrirResumo()) document.querySelector('[data-tab=vHist]').click(); }
  else if (a === 'hist') document.querySelector('[data-tab=vHist]').click();
  else if (a === 'cupom') abrirCupom();
  else if (a === 'nova') abrirNova();
}

// As duas formas de começar uma lista (folha do botão "Nova lista").
function cartoesNova(est) {
  const n = est.itens.filter(i => i.padrao > 0).length;
  // Sem itens de costume, um caminho só: a compra rápida, com as sugestões para tocar.
  if (semCostume(est)) return `<button type="button" class="abrir prim" data-nova="rapida"><span class="ic2">${ico('mes')}</span><span><b>Fazer a lista</b><small>Toque no que está faltando em casa</small></span>${ico('chev')}</button>`;
  return `<button type="button" class="abrir prim" data-nova="mes"><span class="ic2">${ico('mes')}</span><span><b>Compra do mês</b><small>Começa com os ${n} itens que vocês costumam comprar</small></span>${ico('chev')}</button>`
    + (servidorNovo() ? `<button type="button" class="abrir" data-nova="rapida"><span class="ic2">${ico('raio')}</span><span><b>Compra rápida</b><small>Começa vazia: ponha só o que está faltando</small></span>${ico('chev')}</button>` : '');
}
function escolherNova(e) {
  const b = e.target.closest('[data-nova]'); if (!b) return;
  if ($('sNova').classList.contains('open')) fecharFolha();
  if (b.dataset.nova === 'rapida') abrirRapida(); else abrirMes();
}
function abrirNova() {
  if (!servidorNovo()) { abrirMes(); return; }
  if (semCostume(E())) { abrirRapida(); return; }
  $('nBody').innerHTML = cartoesNova(E());
  abrirFolha('sNova');
}

/* ---------- ações ---------- */
let tudoAvisada = '';                  // a lista (id da abertura) que já recebeu o aviso "Tudo pego!" neste aparelho
let avisoTudo = false, tAvisoTudo = 0; // o aviso "Tudo pego! · Finalizar compra" está na tela
// Esse aviso sai da tela assim que a pessoa vai finalizar por qualquer caminho, ou a lista fecha: não fica um botão
// "Finalizar compra" em cima do resumo da compra que acabou de ser finalizada.
function tiraAvisoTudo() {
  if (!avisoTudo) return;
  avisoTudo = false; clearTimeout(tAvisoTudo);
  const m = $('toast'), b = m && m.querySelector('button');
  if (m && !m.hidden && b && b.textContent === 'Finalizar compra') fecharAviso();
}
function marcar(it) {
  if (it.qtd <= 0) { abrirItem(it); return; }
  const outro = it.pego && it.por && it.por !== eu() ? it.por : '';
  enviar({ t: 'marcar', item: it.id, valor: !it.pego });
  vibrar(it.pego ? 6 : 10);
  // O último item acabou de ser marcado: oferece finalizar (o convite também fica no topo da lista).
  // Uma vez por lista aberta: desmarcar e marcar de novo (ou ir pondo e marcando na compra rápida) não repete o aviso.
  if (!it.pego) {
    const lista = (E().abertura && E().abertura.id) || '1';
    const c = contas(itensVisiveis());
    if (ofereceFinalizar(c, rapida(), lista, tudoAvisada)) {
      tudoAvisada = lista; avisoTudo = true;
      clearTimeout(tAvisoTudo); tAvisoTudo = setTimeout(() => { avisoTudo = false; }, 6500);
      toast(textoTudoPego(c), 'Finalizar compra', abrirFinalizar, { ms: 6000 });
    }
  }
  else tiraAvisoTudo();   // desmarcou: o convite para finalizar deixou de valer
  if (outro) toast(`${it.nome} voltou para a lista (${outro} tinha pegado).`, 'Desfazer', () => enviar({ t: 'marcar', item: it.id, valor: true }));
}

// Some da tela na hora, mas só vai para o servidor depois de 6 s (ou ao sair do app), para dar tempo de desfazer:
// enquanto isso nada mudou de verdade, então o Desfazer devolve o item exatamente como estava.
function adiar(id, op, msg) {
  apagando[id] = { op, t: setTimeout(() => { delete apagando[id]; enviar(op); }, 6000) };
  renderLista();
  toast(msg, 'Desfazer', () => { const a = apagando[id]; if (!a) return; clearTimeout(a.t); delete apagando[id]; renderLista(); }, { destrutivo: true });
}
export function apagar(id) {
  const it = acha(id); if (!it || apagando[id]) return;
  vibrar(12);
  adiar(id, { t: 'remover', item: id }, `${it.nome} saiu da lista.`);
}
function apagaJa() {
  Object.keys(apagando).forEach(id => { const a = apagando[id]; clearTimeout(a.t); delete apagando[id]; enviar(a.op); });
}

// Compra rápida: tirar um item que já foi pego (por mim ou pelo outro) espera o tempo do Desfazer antes de ir para o
// servidor. Tirar desmarca, e nenhuma op devolveria o "pego por Fulano" de outra pessoa.
function tirarPego(it) {
  if (!rapida() || !it.pego || it.qtd <= 0 || apagando[it.id]) return false;
  vibrar(8);
  adiar(it.id, { t: 'ajustar', item: it.id, qtd: 0 }, `${it.nome} saiu desta compra.`);
  return true;
}

function pular(id) {
  const it = acha(id); if (!it) return;
  if (tirarPego(it)) return;
  const antes = it.qtd, novo = antes > 0 ? 0 : (it.padrao > 0 ? it.padrao : 1), meu = it.pego && it.por === eu();
  enviar({ t: 'ajustar', item: id, qtd: novo });
  toast(novo ? `${it.nome} volta para esta compra.` : rapida() ? `${it.nome} saiu desta compra.` : `${it.nome} fica de fora desta vez.`, 'Desfazer', () => {
    enviar({ t: 'ajustar', item: id, qtd: antes });
    if (meu) enviar({ t: 'marcar', item: id, valor: true });   // tirar da compra desmarca; o desfazer devolve o que eu tinha pegado
  });
}

// Toque numa sugestão da compra rápida: o item entra com a quantidade de costume (ou 1).
function porNaCompra(id) {
  const it = acha(id); if (!it || it.qtd > 0) return;
  enviar({ t: 'ajustar', item: id, qtd: it.padrao > 0 ? it.padrao : 1 });
  vibrar(8); flash.add(id); renderLista();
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
  if (q <= 0 && tirarPego(it)) { ajustando = null; return; }
  const meu = it.pego && it.por === eu();
  enviar({ t: 'ajustar', item: id, qtd: q });
  vibrar(6);
  if (q <= 0) {
    ajustando = null;
    toast(rapida() ? `${it.nome} saiu desta compra.` : `${it.nome} fica de fora desta vez.`, 'Desfazer', () => {
      enviar({ t: 'ajustar', item: id, qtd: it.qtd });
      if (meu) enviar({ t: 'marcar', item: id, valor: true });   // zerar desmarca; o desfazer devolve o que eu tinha pegado
    });
  }
}
function armaAjuste(id) {
  ajustando = id; clearTimeout(tAjuste);
  if (id) tAjuste = setTimeout(() => { ajustando = null; renderLista(); }, 4000);
}

// Fecha a lista sem salvar. O Desfazer devolve a compra como estava (itens pegos e por quem, quantidades, observações,
// "não tinha" e se era compra rápida): manda a op 'restaurar' com o retrato tirado antes de fechar e com o id da op
// 'fecharLista' (campo 'de'). No servidor vale o retrato que ele mesmo tirou naquele fechar, que inclui o que o outro
// celular fez enquanto este estava sem internet; o retrato daqui serve para a tela e de reserva. Funciona sem internet
// (as duas ops ficam na fila) e não passa por cima se o outro celular já tiver aberto, fechado ou finalizado a lista.
function fecharJa() {
  apagaJa();   // o que estava esperando o tempo de desfazer (apagar, tirar da compra) vai antes, para o retrato sair certo
  const foto = retratoDaCompra(E()), eraModo = modo, novo = servidorNovo();
  if (busca) limpaBusca(false);
  const fechou = enviar({ t: 'fecharLista' }); setModo(false); scrollTo(0, 0);
  toast('Lista fechada.', 'Desfazer', () => {
    if (!novo) { abrirMes(); return; }          // servidor ainda antigo: só sabe reabrir a lista do mês
    enviar({ t: 'restaurar', de: fechou.id, modo: foto.modo, itens: foto.itens });
    marcarMinhaAbertura();
    if (eraModo) setModo(true);
    renderLista();
    toast('Lista reaberta como estava.');
  }, { destrutivo: true });
}
function fechar() {
  const rap = rapida(), its = itensVisiveis().filter(i => i.qtd > 0), n = its.filter(i => i.pego).length;
  if (n) {
    pedir('Fechar sem salvar?', n === 1 ? 'O item marcado é desmarcado e nada vai para o histórico.' : `Os ${n} itens marcados são desmarcados e nada vai para o histórico.`, 'Fechar', fecharJa, true);
  } else if (rap ? its.length : E().itens.some(i => i.qtd !== i.padrao || i.obs || i.falta)) {
    pedir('Fechar sem salvar?', rap ? 'Os itens desta compra rápida saem da lista e nada vai para o histórico.' : 'As quantidades ajustadas e as observações desta compra voltam ao de costume.', 'Fechar', fecharJa, true);
  } else fecharJa();
}
function abrirMes() { enviar({ t: 'abrirLista' }); marcarMinhaAbertura(); renderLista(); toast('Compra do mês aberta.', 'Desfazer', fecharJa); }
function abrirRapida() {
  enviar({ t: 'abrirLista', modo: 'rapida' });
  marcarMinhaAbertura(); renderLista();
  scrollTo(0, 0);
  toast('Compra rápida aberta.', 'Desfazer', fecharJa);
  // A busca é o caminho principal: já fica com o cursor. Sem rolar a tela: o selo "Compra rápida" do cartão tem de
  // continuar à vista (na pele iOS a busca fica abaixo do cartão).
  semRolar = true;
  try { $('q').focus({ preventScroll: true }); } finally { semRolar = false; }
}
// Compra rápida → compra do mês, sem perder o que já está na compra (op 'abrirLista' com manter).
function trazerMes() {
  const n = E().itens.filter(i => i.qtd <= 0 && i.padrao > 0).length;
  pedir('Trazer a lista do mês?', `Entram os ${n} itens de costume que ainda não estão nesta compra. O que já está aqui, pego ou não, continua como está.`, 'Trazer',
    () => { enviar({ t: 'abrirLista', manter: true }); toast('A lista do mês entrou nesta compra.'); });
}
function limparTudo() {
  if (rapida()) pedir('Esvaziar a compra?', 'Tira todos os itens desta compra rápida. Nada vai para o histórico.', 'Esvaziar', () => enviar({ t: 'limpar' }), true);
  else pedir('Limpar marcações?', 'Desmarca tudo e volta cada item para a quantidade de costume. Nada vai para o histórico.', 'Limpar', () => enviar({ t: 'limpar' }), true);
}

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
  if (x < -W * .5) { poeX(s.w, -W); setTimeout(() => (rapida() ? pular(id) : apagar(id)), 180); return; }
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
    const sg = t.closest('[data-sug]');
    if (sg) { porNaCompra(sg.dataset.sug); return; }
    const fm = t.closest('[data-fim]');
    if (fm) { const f = fm.dataset.fim; if (f === 'mes') trazerMes(); else if (f === 'sug') abrirSugestoes(); else fechar(); return; }
    const su = t.closest('[data-sg]');
    if (su) { aplicarUma(su.dataset.sg); return; }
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
  const p = parseEntrada(busca), est = E(), r = achados(p), rap = rapida();
  let h = '';
  if (p.nome && !r.exato) {
    const sec = adivinha(p.nome, est.itens, est.pistas) || 'Outros';
    h += `<button type="button" class="srow novo" data-novo="1"><span class="mais-ic" aria-hidden="true">+</span><span class="txt"><span class="nm">Adicionar “${esc(p.nome)}”</span><small>${p.qtd ? esc(qtxt(p.qtd, p.un || 'un')) + ' · ' : ''}${esc(sec)}${rap ? ' · só nesta compra' : ''}</small></span></button>`;
  }
  r.lista.forEach(i => {
    let st, ja = false;
    if (i.qtd <= 0) st = rap ? 'toque para pôr na compra' : 'fora desta compra · toque para trazer de volta';
    else if (i.pego) { st = i.por && i.por !== eu() ? `já pego por ${i.por}` : 'você já pegou'; ja = true; }
    else if (i.falta) st = 'não tinha no mercado';
    else st = 'na lista, falta pegar';
    if (outraUnidade(p, i)) st += ` · ${contaEm(i)}, não em ${p.un}`;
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
  if (it) colapso[it.qtd <= 0 && it.padrao <= 0 ? AVULSOS : it.secao] = false;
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

// "2 kg cebola" com a Cebola contada em unidades: a quantidade digitada não serve. Em vez de sumir calada, o app diz.
const outraUnidade = (p, it) => !!(p.qtd && p.un && p.un !== it.un && qtdNaUnidade(p, it.un) == null);
const NOME_UN = { un: 'unidades', kg: 'kg', g: 'gramas', L: 'litros', ml: 'ml', pct: 'pacotes', cx: 'caixas', dz: 'dúzias' };
const qUn = (q, un) => qtxt(q, un) + (un === 'un' ? ' un' : '');
const contaEm = it => `aqui esse item é contado em ${NOME_UN[it.un] || it.un}`;

function escolher(it, p) {
  const qd = qtdNaUnidade(p, it.un), outra = outraUnidade(p, it);
  if (it.qtd <= 0) {
    const q = qd || (it.padrao > 0 ? it.padrao : 1);
    enviar({ t: 'ajustar', item: it.id, qtd: q });
    flash.add(it.id);
    if (outra) toast(`${it.nome} entrou com ${qUn(q, it.un)}: ${contaEm(it)}, não em ${p.un}. Toque na quantidade para mudar.`, null, null, { ms: 6000 });
    else toast(rapida() ? `${it.nome} entrou na compra.` : `${it.nome} voltou para esta compra.`);
    limpaBusca(true); return;
  }
  if (outra) {
    limpaBusca(false); mostrarNaLista(it.id);
    toast(`${it.nome} continua com ${qUn(it.qtd, it.un)}: ${contaEm(it)}, não em ${p.un}. Toque na quantidade para mudar.`, null, null, { ms: 6000 });
    return;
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
  const qtd = p.qtd || 1, rap = rapida();
  // Item criado numa compra rápida entra com quantidade de costume 0: não passa a vir na compra do mês
  // (continua na busca e nas sugestões; dá para mudar em Editar).
  enviar({ t: 'salvarItem', item: id, d: { nome: p.nome, secao, padrao: rap ? 0 : qtd, un: p.un || 'un', qtd, preco: null, obs: '' } });
  vibrar(10);
  flash.add(id);
  limpaBusca(true);
  toast(rap ? `${p.nome} entrou só nesta compra, não na lista do mês.` : `${p.nome} entrou em ${secao}.`, 'Editar', () => { const it = acha(id); if (it) abrirItem(it); });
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
    if (semRolar) return;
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
  if (E().aberta === false) { abrirNova(); return; }
  if (!dentro()) entrarNaLista();   // lista aberta por outra pessoa: o atalho "novo item" entra nela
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
  tiraAvisoTudo();
  if (E().aberta === false) return;   // já foi finalizada (aqui ou no outro celular)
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
    fecharFolha(); tiraAvisoTudo();
    if (E().aberta === false) return;   // o outro celular finalizou enquanto esta folha estava aberta
    apagaJa();   // item apagado ou tirado da compra há menos de 6 s não entra na compra finalizada
    enviar({ t: 'finalizar', compra: uid8(), info });
    setModo(false); invalidarHistorico(); scrollTo(0, 0);
    const semNet = status() === 'offline';
    // O resumo da compra abre na hora (o outro celular vê o mesmo quando o estado chegar lá).
    setTimeout(() => {
      const abriu = resumoDeAgora();
      if (semNet) toast('Compra guardada. Vai para o histórico quando a internet voltar.');
      else if (!abriu) toast('Compra salva no histórico. Lista pronta para a próxima.');
    }, 80);
  };
  abrirFolha('sFin');
}

/* ---------- atividade ---------- */
const VERBO = { pegou: 'pegou', soltou: 'devolveu', faltou: 'não achou', adicionou: 'adicionou', removeu: 'apagou', finalizou: 'finalizou a compra', abriu: 'abriu a lista', fechou: 'fechou a lista', reabriu: 'reabriu a lista como estava', entrou: 'entrou na lista' };
// 'abriu' com nome = jeito de abrir (o app antigo em cache mostra "abriu a lista compra rápida", que ainda se entende).
const ABRIU = { 'compra rápida': 'abriu uma compra rápida', 'lista do mês': 'trouxe a lista do mês' };
// 'importou' = cupom antigo guardado só no histórico (o app antigo em cache mostra a palavra crua, que ainda se entende).
const importou = x => x.t === 'importou' ? 'guardou no histórico um cupom antigo' + (x.n ? ' de' : '') : '';
function renderAtividade() {
  const a = E().atividade || [], agora = agoraServidor(), meu = eu();
  $('aBody').innerHTML = a.length
    ? `<div class="group">${a.map(x => {
      const q = String(x.q || ''), sou = q === meu, abriu = x.t === 'abriu' && ABRIU[x.n];
      return `<div class="arow"><span class="av ${sou ? 'eu' : ''}" aria-hidden="true">${esc((q || '?').charAt(0).toUpperCase())}</span><span class="txt">${esc(sou ? 'Você' : (q || 'Alguém'))} ${esc(abriu || importou(x) || VERBO[x.t] || x.t)}${x.n && !abriu ? ' <b>' + esc(x.n) + '</b>' : ''}<small>${esc(haQuanto(x.em, agora))}</small></span></div>`;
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
// Enviar lista, Limpar e Fechar lista saem do corpo da tela nessa pele. "Fechar lista sem salvar" está sempre lá;
// "Limpar marcações" só quando há o que limpar; "Trazer a lista do mês" só na compra rápida.
function ligaMenu() {
  const menu = $('menuTopo'), bm = $('btnMais'), itens = () => Array.from(menu.querySelectorAll('button:not([hidden])'));
  const fecha = foco => { if (menu.hidden) return; menu.hidden = true; bm.setAttribute('aria-expanded', 'false'); if (foco) bm.focus(); };
  bm.onclick = e => {
    if (!menu.hidden) { fecha(); return; }
    const rap = rapida();
    $('mMes').hidden = !rap || semCostume(E());
    $('mInicio').hidden = !podeSair();
    $('mLimpar').hidden = $('btnLimpar').hidden;
    $('mLimpar').querySelector('span').textContent = rap ? 'Esvaziar a compra' : 'Limpar marcações';
    menu.hidden = false; bm.setAttribute('aria-expanded', 'true');
    if (!e.detail) itens()[0].focus();   // aberto pelo teclado: o foco entra no menu
  };
  $('mShare').onclick = () => { fecha(); enviarLista(); };
  $('mMes').onclick = () => { fecha(); trazerMes(); };
  $('mLimpar').onclick = () => { fecha(); limparTudo(); };
  $('mFechar').onclick = () => { fecha(); fechar(); };
  $('mInicio').onclick = () => { fecha(); irParaInicio(); };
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
  if (novaAbertura()) return;
  // Na tela inicial (lista de outra pessoa em que ainda não entrei) o cartão já conta o andamento: sem avisos a cada item.
  if (!dentro()) return;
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

// Outra pessoa abriu uma lista enquanto este celular estava no app: além do cartão da tela inicial, um aviso com
// "Abrir", só para quem está em outra aba (Histórico, Relatórios). Uma vez por abertura.
let aberturaVista = null;
function novaAbertura() {
  const est = E(), ab = est.abertura;
  if (aberturaVista === null) { aberturaVista = (ab && ab.id) || ''; return false; }
  if (!sabeAbertura() || est.aberta === false || !ab || !ab.id || ab.id === aberturaVista) return false;
  aberturaVista = ab.id;
  if (ab.por === eu() || dentro()) return false;
  vibrar(30);
  // Na aba Lista o cartão "Fulano abriu uma compra · Abrir a lista" já está na tela: o aviso seria a mesma coisa de novo.
  if (!$('vLista').hidden) return true;
  toast(`${ab.por || 'Alguém'} abriu uma ${est.modo === 'rapida' ? 'compra rápida' : 'compra do mês'}.`, 'Abrir', () => {
    if ($('vLista').hidden) document.querySelector('[data-tab=vLista]').click();
    entrarNaLista();
  });
  return true;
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
  $('fab').onclick = () => { if (E().aberta !== false) scrollTo(0, 0); focarBusca(); };
  $('fechada').addEventListener('click', aoTocarInicio);
  $('pend').addEventListener('click', e => { if (e.target instanceof Element && e.target.closest('[data-pend]')) abrirPendente(); });
  $('btnInicio').onclick = irParaInicio;
  novaAbertura();   // guarda a abertura que já estava na tela ao abrir o app (essa não vira aviso)
  $('nBody').addEventListener('click', escolherNova);
  ligaMenu();
  iniciarSugestoes(() => renderLista());
  // Pele Material 3: a onda do progresso é um traço SVG dentro da barra (o CSS decide quando ela aparece).
  let onda = 'M2 5Q12 11 22 5'; for (let x = 42; x <= 1202; x += 20) onda += 'T' + x + ' 5';
  $('cBar').innerHTML = `<svg class="so-m3 onda-svg" aria-hidden="true"><path pathLength="1200" d="${onda}"/></svg>`;
  // Os ícones das linhas dependem da pele: se ela mudar em Ajustes, desenha de novo.
  addEventListener('mercado:pele', () => { renderLista(); if ($('sAtiv').classList.contains('open')) renderAtividade(); });
  $('btnCupom').onclick = () => abrirCupom();
  $('btnFin').onclick = abrirFinalizar;
  $('btnLimpar').onclick = limparTudo;
  $('btnFechar').onclick = fechar;
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { pedirTela(); renderLista(); } });
  // Tela inicial: o botão "Nova lista" encolhe ou estende conforme o que cabe (celular virado, janela mudou de tamanho).
  addEventListener('resize', () => { if (!dentro() && !$('vLista').hidden) renderLista(); });

  setFiltro(filtro);
  if (modo && !dentro()) modo = false;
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
    if (!dentro() ? E().aberta !== false : E().itens.some(i => i.pego && i.por && i.por !== eu())) renderLista();
  }, 30000);
  renderLista();
}
