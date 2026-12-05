// Primeiro acesso e convites (#vBoas): "Tenho um convite", lista nova, chegada pelo link do convite,
// nome repetido e a volta de quem perdeu o acesso. Também trata o convite que chega com o app já conectado.
// Entrar ou criar sempre termina gravando a lista no aparelho e recarregando a página: cada janela trabalha
// com uma lista só, fixada na carga (ver api.js).

import { $, esc, toast, pedir, carregarScript, abrirWhatsApp } from './util.js';
import { eu, definirEu } from './store.js';
import {
  apiConfig, chamar, chamarPublico, lerConvite, listas, guardarLista, trocarLista, removerLista, aparelho, aleatorio,
  codigoBonito, codigoLimpo, idDaChave, nomeLimpo, mesmaApi, mesmoEndereco, conexao, MAX_LISTAS,
} from './api.js';

const K_CRIANDO = 'mercado:criando', K_CONV = 'mercado:convite', K_RECADO = 'mercado:recado';
const CHEIO = 'Este celular já guarda ' + MAX_LISTAS + ' listas. Saia de uma em Ajustes para entrar em outra.';
const SEM_REDE = 'Sem internet agora. Ligue o Wi-Fi ou os dados do celular e toque em Tentar de novo.';
const DEMORA = 'Está demorando. Aguarde um instante e toque em Tentar de novo.';
const VENCIDO = 'Esse convite não vale mais. Peça outro a quem convidou você.';
const PEDIR_OUTRO = 'Oi! O convite da lista do mercado venceu. Pode me mandar outro?';

/* ---------- pequenos guardados ---------- */
const sessao = {
  ler(k) { try { return JSON.parse(sessionStorage.getItem(k) || 'null'); } catch (_) { return null; } },
  gravar(k, v) { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, JSON.stringify(v)); } catch (_) {} },
};
// O convite aberto pelo link fica só na memória e na sessão da aba, até entrar ou falhar de vez.
export const conviteGuardado = () => { const c = sessao.ler(K_CONV); return c && c.tipo ? c : null; };
export const esquecerConvite = () => sessao.gravar(K_CONV, null);
// Recado para a página que abre depois de recarregar ("Pronto! Você está na lista…").
const deixarRecado = r => sessao.gravar(K_RECADO, r);
export function pegarRecado() { const r = sessao.ler(K_RECADO); sessao.gravar(K_RECADO, null); return r && r.t ? r : null; }

// A criação em andamento: o mesmo 'idem' vale em todas as repetições, mesmo fechando e abrindo o app.
function criando() {
  try {
    const c = JSON.parse(localStorage.getItem(K_CRIANDO) || 'null');
    return c && /^[A-Za-z0-9]{16,40}$/.test(c.idem || '') && Date.now() - Number(c.em) < 86400000 ? c : null;
  } catch (_) { return null; }
}
function guardarCriando(c) { try { if (c) localStorage.setItem(K_CRIANDO, JSON.stringify(c)); else localStorage.removeItem(K_CRIANDO); } catch (_) {} }

// Pede ao navegador para não apagar os dados do app sozinho (sem esperar a resposta).
function persistir() { try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (_) {} }
function recarregar() { try { location.reload(); } catch (_) {} }
const dorme = ms => new Promise(r => setTimeout(r, ms));

const ehIphone = () => /iPhone|iPad|iPod/.test(navigator.userAgent || '') || (/Macintosh/.test(navigator.userAgent || '') && navigator.maxTouchPoints > 1);
export const peloIcone = () => navigator.standalone === true || (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches);
export const noApk = () => !!window.Capacitor;
export const iphoneNoSafari = () => ehIphone() && !peloIcone();

/* ---------- a tela ---------- */
// dentro = o app já tem lista e nome (a tela foi aberta por Ajustes): "Voltar" devolve ao app.
const T = { estado: '', conv: null, dentro: false, ocupado: false, nome: '', volta: '', lido: null, aoVoltarRede: null };

if (typeof addEventListener === 'function') {
  // A rede voltou com a tela parada num "Sem internet": tenta sozinho (entrar e criar podem ser repetidos sem risco).
  addEventListener('online', () => { const f = T.aoVoltarRede; T.aoVoltarRede = null; if (f && !$('vBoas').hidden && !T.ocupado) f(); });
}

const ERRO = '<div class="warn red" id="bErro" role="alert" hidden></div><div id="bExtra"></div>';
const VOLTAR = '<button type="button" class="linkbtn" id="bVoltar">Voltar</button>';
const campoNome = rotulo => `<div class="lbl">${rotulo}</div>
  <div class="form"><div class="f"><input id="bNome" placeholder="Seu nome" autocomplete="given-name" autocapitalize="words" maxlength="20" enterkeyhint="next" aria-label="Seu nome"></div></div>`;
const cartaoCodigo = (texto, codigo) => `<div class="warn cartao-cod"><span>${texto}</span><b class="cod-grande num">${esc(codigoBonito(codigo))}</b></div>`;

function falha(msg, botao) {
  const e = $('bErro'); if (!e) { toast(Array.isArray(msg) ? msg.join(' ') : msg); return; }
  e.textContent = ''; e.className = 'warn red';
  (Array.isArray(msg) ? msg : [msg]).forEach(t => { const p = document.createElement('p'); p.textContent = t; e.appendChild(p); });
  e.hidden = false;
  const b = principal();
  if (b && botao) b.textContent = botao;
  try { e.scrollIntoView({ block: 'nearest' }); } catch (_) {}
}
// Recado que não é erro ("ainda estou criando…").
function aviso(msg) { falha(msg); const e = $('bErro'); if (e) e.className = 'warn laranja'; }
function limpaErro() { const e = $('bErro'); if (e) { e.hidden = true; e.textContent = ''; } const x = $('bExtra'); if (x) x.innerHTML = ''; T.aoVoltarRede = null; }
const principal = () => $('bEntrar') || $('bCriar') || $('bSouEu') || $('bContinuar');
function ocupar(texto) { T.ocupado = true; const b = principal(); if (b) { b.dataset.txt = b.dataset.txt || b.textContent; b.textContent = texto; b.disabled = true; } }
function desocupar() { T.ocupado = false; const b = principal(); if (b) { b.disabled = false; if (b.dataset.txt) b.textContent = b.dataset.txt; } }

// Abre a tela. estado: 'inicio' | 'nova' | 'codigo' | 'convite' | 'antigo' | 'soNome' (vazio = o que couber).
export function abrirEntrada(estado, conv) {
  T.dentro = !!conexao() && !!eu();
  T.conv = conv || null; T.lido = null; T.nome = '';
  if (conv && conv.tipo === 'token' && !T.dentro) sessao.gravar(K_CONV, conv);
  mostrar(estado || (!apiConfig() ? 'antigo' : criando() && !listas().length ? 'nova' : 'inicio'));
}

export function fecharEntrada() {
  pararCamera();
  T.aoVoltarRede = null;
  $('vBoas').hidden = true;
  document.body.classList.remove('sem-conexao');
}

function voltar() {
  if (T.dentro) { fecharEntrada(); return; }
  esquecerConvite(); T.conv = null; T.lido = null;
  mostrar(apiConfig() ? 'inicio' : 'antigo');
}

function mostrar(estado) {
  pararCamera();
  T.estado = estado; T.ocupado = false; T.aoVoltarRede = null;
  const v = $('vBoas'), conv = T.conv || {};
  const nome = T.nome || eu() || conv.para || (criando() || {}).quem || '';
  let titulo = 'Mercado', h = '';

  if (estado === 'inicio') {
    h = `<p class="boas-txt">A lista de compras da casa, no celular de todo mundo.</p>
      <p class="boas-perg">Alguém da sua casa já usa o Mercado e convidou você?</p>
      <button type="button" class="big" id="bTenho">Tenho um convite</button>
      <button type="button" class="big ghost" id="bNova">Começar uma lista nova</button>`;
  } else if (estado === 'nova') {
    titulo = T.dentro ? 'Outra lista' : 'Lista nova';
    h = (T.dentro
      ? `<div class="lbl">Nome da lista</div>
         <div class="form"><div class="f"><input id="bLista" placeholder="Ex.: Casa da mãe" autocomplete="off" autocapitalize="sentences" maxlength="30" enterkeyhint="done" aria-label="Nome da lista"></div></div>
         <p class="note">Vai começar uma lista nova, vazia. A lista de agora continua guardada neste celular.</p>`
      : campoNome('Como você se chama?')
        + '<p class="note">Vai começar uma lista nova, vazia. Se alguém da sua casa já usa o Mercado, volte e toque em Tenho um convite.</p>')
      + ERRO
      + `<button type="button" class="big" id="bCriar">${T.dentro ? 'Criar lista' : 'Criar minha lista'}</button>
         <p class="note">Sua lista fica guardada no servidor de quem mantém este app.</p>` + VOLTAR;
  } else if (estado === 'codigo') {
    titulo = 'Entrar com convite';
    h = (T.dentro ? '' : campoNome('Seu nome'))
      + `<div class="lbl">Código do convite</div>
         <div class="form"><div class="f"><input id="bCodigo" class="cod-campo" placeholder="ABC 234" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" maxlength="700" enterkeyhint="go" aria-label="Código do convite"></div></div>
         <button type="button" class="big ghost" id="bColar">Colar convite</button>
         <p class="note">São 6 letras e números. Estão na mensagem do convite. Se preferir, copie a mensagem inteira e toque em Colar convite.</p>
         <div id="bCam"></div>` + ERRO
      + `<button type="button" class="big" id="bEntrar">Entrar na lista</button>
         <button type="button" class="linkbtn" id="bQr">Ler QR code</button>` + (T.dentro || apiConfig() ? VOLTAR : '');
  } else if (estado === 'convite') {
    titulo = conv.de ? conv.de + ' convidou você' : 'Você foi convidado';
    const iph = iphoneNoSafari() && conv.codigo;
    h = '<p class="boas-txt">É a lista de compras da casa. O que um escreve, o outro vê na hora.</p>'
      + campoNome('Seu nome')
      + (iph ? cartaoCodigo('No iPhone, o melhor é usar pelo ícone: toque em Compartilhar, depois em Adicionar à Tela de Início. Abra o Mercado pelo ícone, toque em Tenho um convite e digite', conv.codigo) : '')
      + ERRO
      + `<button type="button" class="big ${iph ? 'ghost' : ''}" id="bEntrar">${iph ? 'Entrar por aqui mesmo' : 'Entrar na lista'}</button>`
      + (!iph && conv.codigo ? cartaoCodigo('Usa o aplicativo Mercado instalado? Abra o aplicativo, toque em Tenho um convite e digite', conv.codigo) : '')
      + VOLTAR;
  } else if (estado === 'nome') {
    titulo = 'Esse nome já está na lista';
    h = `<p class="boas-txt">Já tem <b>${esc(T.nome)}</b> nesta lista. É você, em outro celular?</p>` + ERRO
      + '<button type="button" class="big" id="bSouEu">Sou eu</button>'
      + (T.dentro ? '' : '<button type="button" class="big ghost" id="bOutroNome">Usar outro nome</button>') + VOLTAR;
  } else if (estado === 'soNome') {
    titulo = 'Como você se chama?';
    h = '<p class="boas-txt">É o nome que aparece para as outras pessoas da lista quando você pega um item.</p>'
      + campoNome('Seu nome') + ERRO + '<button type="button" class="big" id="bContinuar">Continuar</button>';
  } else {   // 'antigo': código de conexão (app sem servidor no config, ou link antigo #c=)
    titulo = apiConfig() ? 'Entrar com convite' : 'Mercado';
    h = (apiConfig() ? '' : '<p class="boas-txt">A lista de compras da casa, no celular de todo mundo.</p>')
      + (T.dentro ? '' : campoNome('Como você se chama?'))
      + `<div class="lbl">Código de conexão</div>
         <div class="form"><div class="f"><textarea id="bCod" rows="3" placeholder="Cole aqui o código ou o link do convite" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Código de conexão"></textarea></div></div>`
      + ERRO + '<button type="button" class="big" id="bEntrar">Entrar na lista</button>' + (apiConfig() || T.dentro ? VOLTAR : '');
  }

  document.body.classList.add('sem-conexao');
  v.hidden = false; v.dataset.estado = estado;
  $('bTit').textContent = titulo;
  $('bCorpo').innerHTML = h;
  try { scrollTo(0, 0); } catch (_) {}

  const n = $('bNome');
  if (n) {
    n.value = nome;
    n.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); const c = $('bCodigo') || $('bCod'); if (c && !c.value.trim()) c.focus(); else (principal() || n).click(); } };
  }
  if ($('bVoltar')) $('bVoltar').onclick = voltar;
  if ($('bTenho')) $('bTenho').onclick = () => mostrar('codigo');
  if ($('bNova')) $('bNova').onclick = () => mostrar('nova');
  if ($('bCriar')) $('bCriar').onclick = () => criar();
  if ($('bLista')) $('bLista').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); criar(); } };
  if ($('bEntrar')) $('bEntrar').onclick = () => tentarEntrar(false);
  if ($('bSouEu')) $('bSouEu').onclick = () => tentarEntrar(true);
  if ($('bOutroNome')) $('bOutroNome').onclick = () => { const antes = T.nome; T.nome = ''; mostrar(T.volta || 'codigo'); const c = $('bNome'); if (c) { c.value = antes; c.focus(); c.select(); } };
  if ($('bContinuar')) $('bContinuar').onclick = () => {
    const q = nomeLimpo($('bNome').value);
    if (!q) { falha('Escreva seu nome primeiro.'); $('bNome').focus(); return; }
    definirEu(q); recarregar();
  };
  if ($('bCod')) { if (conv.bruto) $('bCod').value = conv.bruto; }
  if ($('bCodigo')) ligaCodigo();

  // No aplicativo (APK) o convite chega digitado: o cursor já fica no campo do código. No resto, no nome que falta.
  const foco = estado === 'codigo' && (noApk() || T.dentro || nome) ? $('bCodigo') : estado === 'nova' && T.dentro ? $('bLista') : (n && !n.value ? n : null);
  if (foco) setTimeout(() => { try { foco.focus(); } catch (_) {} }, 250);
}

/* ---------- campo do código: digitar, colar, QR ---------- */
function ligaCodigo() {
  const c = $('bCodigo');
  if (T.conv && T.conv.codigo && T.conv.tipo === 'codigo') c.value = codigoBonito(T.conv.codigo);
  // Convite colado (ou lido pelo QR) antes de a tela ser redesenhada ("Usar outro nome"): volta ao campo, pronto
  // para entrar, sem a pessoa ter de colar de novo.
  else if (T.conv && (T.conv.tipo === 'token' || T.conv.tipo === 'antigo')) {
    c.value = T.conv.codigo ? codigoBonito(T.conv.codigo) : 'Convite colado';
    T.lido = { conv: T.conv, texto: c.value };
  }
  // Enquanto são só letras e números (até 6), mostra em maiúsculas e em dois grupos: "K7Q P3M".
  c.oninput = () => {
    T.lido = null;
    const l = codigoLimpo(c.value);
    if (l.length <= 6 && /^[A-Z0-9]*$/.test(l)) c.value = l.length > 3 ? l.slice(0, 3) + ' ' + l.slice(3) : l;
  };
  // Mensagem inteira colada: o campo de uma linha engoliria as quebras e grudaria o nome no resto.
  c.addEventListener('paste', e => {
    const t = e.clipboardData && e.clipboardData.getData('text');
    if (!t) return;
    e.preventDefault();
    colado(t);
  });
  c.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); tentarEntrar(false); } };
  $('bColar').onclick = async () => {
    limpaErro();
    let t = '';
    try { t = await navigator.clipboard.readText(); } catch (_) { t = ''; }
    if (!t || !t.trim()) { falha('Não consegui colar sozinho. Toque no campo do código, segure o dedo e escolha Colar.'); c.focus(); return; }
    colado(t);
  };
  $('bQr').onclick = abrirCamera;
}

// Texto colado ou lido da câmera: guarda o convite entendido e mostra o código dele no campo.
function colado(texto) {
  const c = $('bCodigo'), conv = lerConvite(texto);
  limpaErro();
  if (conv && (conv.tipo === 'token' || conv.tipo === 'antigo')) {
    c.value = conv.codigo ? codigoBonito(conv.codigo) : 'Convite colado';
    T.lido = { conv, texto: c.value };
    const n = $('bNome');
    if (n && !n.value.trim() && conv.para) n.value = conv.para;
    toast('Convite colado. Agora toque em Entrar na lista.');
  } else if (conv && conv.tipo === 'codigo') {
    c.value = codigoBonito(conv.codigo); T.lido = null;
  } else {
    c.value = String(texto).replace(/\s+/g, ' ').trim().slice(0, 700); T.lido = null;
    avisoDoConvite(conv);
  }
}

// Diz o que há de errado com o que foi digitado, sem perguntar ao servidor. Devolve true se avisou.
function avisoDoConvite(conv) {
  if (!conv) { falha(T.estado === 'antigo' ? 'Esse código não parece certo. Copie o convite inteiro e cole de novo.' : 'Não entendi esse convite. Digite as 6 letras e números do código, ou copie a mensagem inteira e toque em Colar convite.'); return true; }
  if (conv.tipo === 'malformado') { falha(conv.motivo === 'letras' ? 'O código não usa as letras O, I e L nem os números 0 e 1. Confira na mensagem.' : 'O código tem 6 letras e números.'); return true; }
  if (conv.tipo === 'outro') { falha('Esse convite é de outro servidor e não vale neste app. Peça um convite novo a quem convidou você.'); return true; }
  return false;
}

let cam = null;
function pararCamera() {
  if (!cam) return;
  const c = cam; cam = null;
  clearTimeout(c.t);
  try { if (c.stream) c.stream.getTracks().forEach(t => t.stop()); } catch (_) {}
  const box = $('bCam'); if (box) box.innerHTML = '';
  if ($('bQr')) $('bQr').textContent = 'Ler QR code';
}
async function abrirCamera() {
  const box = $('bCam'); if (!box) return;
  if (cam) { pararCamera(); return; }
  limpaErro();
  const semCamera = 'Não consegui abrir a câmera. Digite o código ou toque em Colar convite.';
  if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) { falha(semCamera); return; }
  const meu = cam = { stream: null, t: 0 };
  box.innerHTML = '<div class="qr-cam"><video id="bVideo" playsinline muted autoplay aria-label="Imagem da câmera"></video><div class="qr-mira" aria-hidden="true"><i></i><i></i><i></i><i></i></div><div class="qr-dica" role="status">Aponte para o QR code do convite</div></div>';
  $('bQr').textContent = 'Fechar a câmera';
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } }); }
  catch (_) { if (cam === meu) { pararCamera(); falha(semCamera); } return; }
  if (cam !== meu || !$('bVideo')) { stream.getTracks().forEach(t => t.stop()); return; }
  meu.stream = stream;
  const video = $('bVideo');
  video.srcObject = stream;
  try { await video.play(); } catch (_) {}
  let det = null, leitor = null;
  try { if ('BarcodeDetector' in globalThis && (await globalThis.BarcodeDetector.getSupportedFormats()).includes('qr_code')) det = new globalThis.BarcodeDetector({ formats: ['qr_code'] }); } catch (_) { det = null; }
  if (!det) {
    try { if (typeof globalThis.jsQR !== 'function') await carregarScript('vendor/jsQR.js'); leitor = globalThis.jsQR; } catch (_) { leitor = null; }
    if (typeof leitor !== 'function') { if (cam === meu) { pararCamera(); falha('Não consegui carregar o leitor de QR. Digite o código ou toque em Colar convite.'); } return; }
  }
  const tela = document.createElement('canvas');
  const olhar = async () => {
    if (cam !== meu) return;
    let txt = '';
    try {
      if (video.readyState >= 2 && video.videoWidth) {
        if (det) { const r = await det.detect(video); txt = r && r[0] ? String(r[0].rawValue || '') : ''; }
        else {
          const w = Math.min(640, video.videoWidth), h = Math.round(w * video.videoHeight / video.videoWidth);
          tela.width = w; tela.height = h;
          const g = tela.getContext('2d', { willReadFrequently: true });
          g.drawImage(video, 0, 0, w, h);
          const r = leitor(g.getImageData(0, 0, w, h).data, w, h);
          txt = r ? String(r.data || '') : '';
        }
      }
    } catch (_) {}
    if (cam !== meu) return;
    const conv = txt ? lerConvite(txt) : null;
    if (conv && (conv.tipo === 'token' || conv.tipo === 'codigo' || conv.tipo === 'antigo')) { pararCamera(); colado(txt); return; }
    meu.t = setTimeout(olhar, 250);
  };
  olhar();
}

/* ---------- entrar ---------- */
async function tentarEntrar(mesmo) {
  if (T.ocupado) return;
  limpaErro();
  const quem = T.dentro ? eu() : nomeLimpo($('bNome') ? $('bNome').value : T.nome);
  if (!quem) { falha('Escreva seu nome primeiro.'); if ($('bNome')) $('bNome').focus(); return; }
  T.nome = quem;
  let conv = T.conv;
  if (T.estado === 'codigo' || T.estado === 'antigo') {
    const campo = $('bCodigo') || $('bCod');
    conv = T.lido && T.lido.texto === campo.value ? T.lido.conv : lerConvite(campo.value);
    if (!campo.value.trim()) { falha(T.estado === 'antigo' ? 'Cole o código ou o link do convite.' : 'Digite o código do convite. São 6 letras e números.'); campo.focus(); return; }
    if (avisoDoConvite(conv)) { campo.focus(); return; }
    T.conv = conv;
  }
  if (!conv) { mostrar(apiConfig() ? 'codigo' : 'antigo'); return; }
  if (T.estado !== 'nome') T.volta = T.estado;
  if (conv.tipo === 'antigo') await entrarAntigo(conv.con, quem);
  else await entrarCom(conv, quem, mesmo);
}

function concluir(r, quem, conv) {
  const id = String(r.casa.id), ja = listas().some(l => l.id === id);
  if (!ja && listas().length >= MAX_LISTAS) return false;
  guardarLista({ id, nome: r.casa.nome, k: r.k }, true);
  if (quem && quem !== eu()) definirEu(quem);
  persistir();
  esquecerConvite();
  deixarRecado({ t: ja ? 'voltou' : 'entrou', nome: r.casa.nome, codigo: (conv && conv.codigo) || '' });
  recarregar();
  return true;
}

const pedido = (conv, quem, mesmo) => chamarPublico('entrar', {
  quem, convite: conv.tipo === 'token' ? conv.token : conv.codigo, idem: aparelho(), ...(mesmo ? { mesmo: true } : {}),
}, { espera: 30000 });

// Pela tela (#vBoas): mostra os erros na caixa e deixa a pessoa tentar de novo.
async function entrarCom(conv, quem, mesmo) {
  const id = conv.tipo === 'token' ? conv.token.split('-')[0] : '';
  const tinha = !!id && listas().some(l => l.id === id && mesmaApi(l.u));
  if (id && !tinha && listas().length >= MAX_LISTAS) { falha(CHEIO); return; }
  ocupar('Entrando…');
  let r;
  try { r = await pedido(conv, quem, mesmo || tinha); }
  catch (e) {
    desocupar();
    if (e.codigo === 'nome') {
      // Quem perdeu o acesso e volta pelo código: o nome que já está lá é o deste mesmo celular.
      if (!mesmo && T.dentro && listas().some(l => l.semAcesso)) { await entrarCom(conv, quem, true); return; }
      mostrar('nome'); return;
    }
    if (e.codigo === 'convite') {
      esquecerConvite();
      // O código deste convite não vale mais: o cartão que manda digitá-lo no aplicativo sai da tela.
      document.querySelectorAll('#bCorpo .cartao-cod').forEach(x => x.remove());
      if (T.volta === 'convite') {
        falha(['Já entrou antes? Abra o Mercado pelo ícone na tela do celular.', 'Se não, este convite não vale mais. Peça outro a quem convidou você.']);
        $('bExtra').innerHTML = '<button type="button" class="big ghost" id="bPedir">Pedir outro convite pelo WhatsApp</button>';
        $('bPedir').onclick = () => abrirWhatsApp(PEDIR_OUTRO);
      } else falha(conv.tipo === 'codigo' ? 'Não achei esse código. Confira na mensagem do convite.' : VENCIDO);
    } else if (e.codigo === 'rede') { falha(SEM_REDE, 'Tentar de novo'); T.aoVoltarRede = () => tentarEntrar(mesmo); }
    else if (e.codigo === 'demora') falha(DEMORA, 'Tentar de novo');
    else falha(e.message || 'Não consegui entrar agora. Tente de novo.');
    return;
  }
  if (!concluir(r, quem, conv)) { desocupar(); falha(CHEIO); }
}

// Código de conexão antigo ({u,k}): confere a chave com um 'ping' e guarda.
async function entrarAntigo(con, quem) {
  const id = idDaChave(con.k), ja = listas().find(l => l.id === id);
  if (!ja && listas().length >= MAX_LISTAS) { falha(CHEIO); return; }
  ocupar('Conectando…');
  let r;
  try { r = await chamar('ping', {}, { con, quem, espera: 20000 }); }
  catch (e) {
    desocupar();
    if (e.codigo === 'chave') falha('O código foi recusado. Peça um convite novo a alguém da lista.');
    else if (e.codigo === 'rede') { falha(SEM_REDE, 'Tentar de novo'); T.aoVoltarRede = () => tentarEntrar(false); }
    else if (e.codigo === 'demora') falha(DEMORA, 'Tentar de novo');
    else falha(e.message || 'Não consegui conectar. Tente de novo.');
    return;
  }
  // Mesmo número de lista em outro servidor (só acontece sem config): o que estava guardado era de outra planilha.
  if (ja && !mesmoEndereco(ja.u, con.u)) removerLista(id);
  guardarLista({ id, nome: (r.casa && r.casa.nome) || (ja && ja.nome) || 'Nossa lista', k: con.k, u: con.u }, true);
  if (quem !== eu()) definirEu(quem);
  persistir(); esquecerConvite();
  deixarRecado({ t: ja ? 'voltou' : 'entrou', nome: (r.casa && r.casa.nome) || 'Nossa lista', codigo: '' });
  recarregar();
}

/* ---------- lista nova ---------- */
async function criar() {
  if (T.ocupado) return;
  limpaErro();
  const quem = T.dentro ? eu() : nomeLimpo($('bNome').value);
  if (!quem) { falha('Escreva seu nome primeiro.'); $('bNome').focus(); return; }
  const nomeLista = T.dentro ? String($('bLista').value || '').replace(/\s+/g, ' ').trim().slice(0, 30) : '';
  if (T.dentro && !nomeLista) { falha('Escreva um nome para a lista. Por exemplo: Casa da mãe.'); $('bLista').focus(); return; }
  if (listas().length >= MAX_LISTAS) { falha(CHEIO); return; }
  T.nome = quem;
  let c = criando();
  if (!c || c.quem !== quem || (c.nomeLista || '') !== nomeLista) { c = { idem: aleatorio(24), quem, nomeLista, em: Date.now() }; guardarCriando(c); }
  ocupar('Criando sua lista…');
  let fim = 0, r = null;
  for (;;) {
    try { r = await chamarPublico('criarCasa', { quem, idem: c.idem, ...(nomeLista ? { nomeLista } : {}) }, { espera: 90000 }); break; }
    catch (e) {
      if (e.codigo === 'pendente' || e.codigo === 'demora') {
        // O servidor ainda está montando a lista (ou a resposta se perdeu): espera e pergunta de novo, com o mesmo 'idem'.
        if (!fim) fim = Date.now() + 120000;
        if (Date.now() < fim) { aviso('Está demorando um pouco. Aguarde, estou terminando de criar a sua lista.'); await dorme(4000); if (T.estado !== 'nova') return; continue; }
        desocupar(); falha('Não consegui criar a lista agora.', 'Tentar de novo');
      } else if (e.codigo === 'rede') { desocupar(); falha(SEM_REDE, 'Tentar de novo'); T.aoVoltarRede = () => criar(); }
      else { desocupar(); falha(e.message || 'Não consegui criar a lista agora.', 'Tentar de novo'); }
      return;
    }
  }
  if (!guardarLista({ id: String(r.casa.id), nome: r.casa.nome, k: r.k }, true)) { desocupar(); falha(CHEIO); return; }
  guardarCriando(null);
  if (quem !== eu()) definirEu(quem);
  persistir(); esquecerConvite();
  deixarRecado({ t: 'criou', nome: r.casa.nome });
  recarregar();
}

/* ---------- convite que chega com o app já conectado ---------- */
// Nunca gasta o convite sem necessidade: se a chave guardada ainda vale, só troca de lista.
export async function conviteComAppAberto(conv) {
  if (!conv) return;
  const quem = eu();
  if (conv.tipo === 'antigo') { antigoComAppAberto(conv.con, quem); return; }
  if (conv.tipo !== 'token' && conv.tipo !== 'codigo') {
    toast(conv.tipo === 'outro' ? 'Esse convite é de outro servidor e não vale neste app.' : 'Esse link de convite não está certo. Peça outro a quem convidou você.');
    return;
  }
  if (conv.tipo === 'token') {
    const id = conv.token.split('-')[0];
    const tem = listas().find(l => l.id === id && mesmaApi(l.u));
    if (tem) {
      if (!tem.semAcesso) {
        try {
          await chamar('ping', {}, { con: { k: tem.k, u: tem.u }, espera: 20000 });
          if ((conexao() || {}).id === id) toast('Você já está nessa lista.');
          else { trocarLista(id); deixarRecado({ t: 'aviso', msg: 'Você já está nessa lista.' }); recarregar(); }
          return;
        } catch (e) {
          if (e.codigo !== 'chave') { toast(e.codigo === 'rede' || e.codigo === 'demora' ? 'Sem internet agora. Ligue o Wi-Fi ou os dados e toque no link de novo.' : (e.message || 'Não deu certo. Tente de novo.')); return; }
        }
      }
      entrarDeDentro(conv, quem, true);     // perdeu o acesso: o convite devolve a chave; estado e fila ficam
      return;
    }
    if (listas().length >= MAX_LISTAS) { toast(CHEIO, null, null, { ms: 7000 }); return; }
    pedir('Entrar em mais uma lista?', 'A sua lista atual continua guardada. Dá para trocar entre as duas em Ajustes.', 'Entrar', () => entrarDeDentro(conv, quem, false));
    return;
  }
  entrarDeDentro(conv, quem, false);
}

async function entrarDeDentro(conv, quem, mesmo) {
  toast('Entrando…');
  let r;
  try { r = await pedido(conv, quem, mesmo); }
  catch (e) {
    if (e.codigo === 'nome') pedir('Já tem ' + quem + ' nesta lista.', 'É você, em outro celular?', 'Sou eu', () => entrarDeDentro(conv, quem, true));
    else toast(e.codigo === 'convite' ? VENCIDO
      : e.codigo === 'rede' || e.codigo === 'demora' ? 'Sem internet agora. Ligue o Wi-Fi ou os dados e toque no link de novo.'
      : (e.message || 'Não consegui entrar agora. Tente de novo.'), null, null, { ms: 6000 });
    return;
  }
  if (!concluir(r, quem, conv)) toast(CHEIO, null, null, { ms: 7000 });
}

// Link antigo (#c=…) com o app conectado: mesma lista com chave nova troca só a chave; lista diferente entra como mais uma.
async function antigoComAppAberto(con, quem) {
  const id = idDaChave(con.k), ja = listas().find(l => l.id === id);
  if (ja && ja.k === con.k && mesmoEndereco(ja.u, con.u)) {
    if ((conexao() || {}).id === id) toast('Você já está nessa lista.');
    else { trocarLista(id); deixarRecado({ t: 'aviso', msg: 'Você já está nessa lista.' }); recarregar(); }
    return;
  }
  let r;
  try { r = await chamar('ping', {}, { con, quem, espera: 20000 }); }
  catch (e) { toast(e.codigo === 'chave' ? 'O convite foi recusado. Continuo na lista atual.' : 'Não consegui conferir o convite agora. Continuo na lista atual.'); return; }
  const nome = (r.casa && r.casa.nome) || (ja && ja.nome) || 'Nossa lista';
  const guarda = () => {
    if (ja && !mesmoEndereco(ja.u, con.u)) removerLista(id);
    if (!guardarLista({ id, nome, k: con.k, u: con.u }, true)) { toast(CHEIO, null, null, { ms: 7000 }); return; }
    deixarRecado({ t: ja ? 'voltou' : 'entrou', nome, codigo: '' });
    recarregar();
  };
  if (ja && mesmoEndereco(ja.u, con.u)) pedir('Usar o convite novo?', 'Este convite é da mesma lista, com um código novo. Nada do que está guardado neste aparelho se perde.', 'Usar', guarda);
  else if (ja) pedir('Trocar de lista?', 'Você abriu um convite de outra lista. Este aparelho sai de ' + ja.nome + ' e entra na do convite.', 'Trocar', guarda, true);
  else if (listas().length >= MAX_LISTAS) toast(CHEIO, null, null, { ms: 7000 });
  else pedir('Entrar em mais uma lista?', 'A sua lista atual continua guardada. Dá para trocar entre as duas em Ajustes.', 'Entrar', guarda);
}
