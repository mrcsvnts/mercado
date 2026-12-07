// Cupom fiscal (NFC-e): lê o QR ao vivo pela câmera, por foto ou por link colado,
// busca os produtos na SEFAZ (pelo servidor da lista), deixa revisar e salva a compra no histórico.
// Quando a SEFAZ não entrega (pede "não sou um robô", ou a nota saiu em contingência), a pessoa baixa a nota no site
// da SEFAZ e importa aqui: arquivo XML, página salva (HTML) ou o texto da página colado. O servidor lê (ação
// 'lerNota') e daí em diante a conferência é a mesma. O arquivo é tratado só como texto (ver js/inicio.js).

import { $, esc, brl, n2, dataLonga, dataCurta, toast, erro, vibrar, abrirFolha, fecharFolha, folhaAberta, carregarScript } from './util.js';
import { chaveVelha, chaveDaUrl, linkSefaz } from './ops.js';
import { prepararNota, textoDoArquivo, erroDaNota, avisoNotaCortada, MAX_ARQUIVO_NOTA, MSG_NOTA_GRANDE } from './inicio.js';
import { chamar } from './api.js';
import { S, enviar, sincronizar, substituirEstado, status } from './store.js';
import { invalidarHistorico } from './ui-hist.js';
import { ico } from './icones.js';

let nota = null;          // cupom em revisão
let deAgora = false;      // a pessoa disse que o cupom antigo é da compra de agora (volta ao fluxo normal)
let tipoSel = '';         // cupom antigo: 'mes' | 'rapida'
let passo = 0;            // muda a cada troca de tela; respostas atrasadas de uma tela antiga são ignoradas
let ligado = false;

const semRede = () => navigator.onLine === false || status() === 'offline';
const ehLink = t => /^https?:\/\/\S+$/i.test(String(t || '').trim());
const temCamera = () => !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
// O servidor da lista já sabe ler a nota por arquivo? (é o mesmo que manda 'abertura' no estado)
const sabeNota = () => S.base.sabeAbertura === true;
const tipoInicial = n => (n.substituir ? (n.substituir.rapida ? 'rapida' : 'mes') : n.tipo === 'mes' || n.tipo === 'rapida' ? n.tipo : 'mes');

// O passo a passo de importar o arquivo. Com o link do QR em mãos, o primeiro passo já abre a nota no site.
function passos(url) {
  const site = url && linkSefaz(url)
    ? `<a class="lk-site" href="${esc(url)}" ${window.Capacitor ? '' : 'target="_blank"'} rel="noopener noreferrer">Abra a nota no site da SEFAZ</a>`
    : 'Abra a nota no site da SEFAZ (aponte a câmera do celular para o QR do cupom)';
  return `<ol class="passos"><li>${site} e marque “Não sou um robô”.</li><li>Baixe a nota (arquivo XML) ou copie a página inteira.</li><li>Volte aqui e escolha o arquivo, ou cole o texto.</li></ol>`;
}

function espera(texto) {
  pararCamera();
  $('cOk').hidden = true;
  $('cBody').innerHTML = `<div class="spin"><i></i>${esc(texto)}</div>`;
}

/* ---------- jsQR (reserva para quando o aparelho não tem leitor nativo) ---------- */
let pJsQR = null;
function jsqr() {
  if (typeof globalThis.jsQR === 'function') return Promise.resolve(globalThis.jsQR);
  if (!pJsQR) {
    pJsQR = carregarScript('vendor/jsQR.js').then(() => {
      if (typeof globalThis.jsQR !== 'function') throw new Error('Leitor de QR indisponível.');
      return globalThis.jsQR;
    }).catch(e => { pJsQR = null; throw e; });
  }
  return pJsQR;
}

let pNativo = null;
// Leitor de QR do próprio aparelho (BarcodeDetector), quando existe.
function nativo() {
  if (!pNativo) {
    pNativo = (async () => {
      if (!('BarcodeDetector' in globalThis)) return null;
      try {
        const f = await globalThis.BarcodeDetector.getSupportedFormats();
        return f.includes('qr_code') ? new globalThis.BarcodeDetector({ formats: ['qr_code'] }) : null;
      } catch (_) { return null; }
    })();
  }
  return pNativo;
}

/* ---------- câmera ao vivo ---------- */
const cam = { stream: null, video: null, timer: 0, id: 0, tocha: false };

function pararCamera() {
  cam.id++;
  clearTimeout(cam.timer); cam.timer = 0;
  if (cam.stream) { try { cam.stream.getTracks().forEach(t => t.stop()); } catch (_) {} }
  if (cam.video) { try { cam.video.pause(); cam.video.srcObject = null; } catch (_) {} }
  cam.stream = null; cam.video = null; cam.tocha = false;
}

function motivoCamera(e) {
  const n = (e && e.name) || '';
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'A câmera está bloqueada para este app. Libere a câmera nas permissões do celular ou use uma das opções abaixo.';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'Não achei câmera neste aparelho. Use uma das opções abaixo.';
  if (n === 'NotReadableError') return 'A câmera está em uso por outro app. Feche o outro app ou use uma das opções abaixo.';
  return 'Não consegui abrir a câmera. Use uma das opções abaixo.';
}

async function abrirCamera() {
  pararCamera();
  nota = null; passo++;
  const meu = passo, id = cam.id;
  $('cOk').hidden = true;
  $('cBody').innerHTML = `
    ${semRede() ? '<div class="warn laranja">Sem internet agora. Pode ler o QR mesmo assim: o app guarda o cupom e importa quando a conexão voltar.</div>' : ''}
    <div class="qr-cam" id="cCam">
      <video id="cVideo" playsinline muted autoplay aria-label="Imagem da câmera"></video>
      <div class="qr-mira" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
      <button type="button" class="qr-tocha" id="cTocha" aria-pressed="false" hidden>${ico('lanterna')}<span>Lanterna</span></button>
      <div class="qr-dica" id="cDica" role="status">Abrindo a câmera…</div>
    </div>
    <p class="note">Aponte para o QR code do cupom. Ele é lido sozinho; não precisa tirar foto.</p>
    <button type="button" class="big ghost" id="cGal">Escolher foto</button>
    <button type="button" class="big ghost" id="cColar">Colar o link</button>`;
  $('cGal').onclick = escolherFoto;
  $('cColar').onclick = () => inicio();

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
    });
  } catch (e) {
    if (meu === passo) inicio(motivoCamera(e), { vermelho: true });
    return;
  }
  // Fechou a folha ou trocou de tela enquanto o celular pedia a permissão: solta a câmera na hora.
  if (meu !== passo || id !== cam.id || folhaAberta() !== 'sCupom' || !$('cVideo')) {
    stream.getTracks().forEach(t => t.stop());
    return;
  }
  const video = $('cVideo');
  cam.stream = stream; cam.video = video;
  video.srcObject = stream;
  try { await video.play(); } catch (_) {}
  if (id !== cam.id) return;
  $('cDica').textContent = 'Aponte para o QR code do cupom';

  // Lanterna, só se a câmera tiver.
  const track = stream.getVideoTracks()[0];
  let caps = {};
  try { caps = (track.getCapabilities && track.getCapabilities()) || {}; } catch (_) {}
  if (caps.torch) {
    const b = $('cTocha');
    b.hidden = false;
    b.onclick = async () => {
      const liga = !cam.tocha;
      try {
        await track.applyConstraints({ advanced: [{ torch: liga }] });
        cam.tocha = liga; b.setAttribute('aria-pressed', String(liga));
      } catch (_) { toast('Não consegui ligar a lanterna.'); }
    };
  }

  const det = await nativo();
  let leitor = null;
  if (!det) {
    try { leitor = await jsqr(); }
    catch (_) { if (id === cam.id) inicio('Não consegui carregar o leitor de QR. Escolha uma foto ou cole o link.', { vermelho: true }); return; }
  }
  if (id !== cam.id) return;

  const tela = document.createElement('canvas');
  const ctx2 = tela.getContext('2d', { willReadFrequently: true });
  let avisouOutro = 0, volta = 0;

  const olhar = async () => {
    if (id !== cam.id) return;
    let texto = '';
    try {
      if (video.readyState >= 2 && video.videoWidth) {
        if (det) {
          const r = await det.detect(video);
          if (r && r.length) texto = r[0].rawValue || '';
        } else {
          // Alterna entre o quadro inteiro e o miolo ampliado (QR de cupom é denso e costuma ficar pequeno).
          const vw = video.videoWidth, vh = video.videoHeight, miolo = volta++ % 2 === 1;
          const lado = Math.min(vw, vh) * (miolo ? 0.6 : 1);
          const sx = (vw - lado) / 2, sy = (vh - lado) / 2;
          const k = Math.min(1, 720 / lado);
          tela.width = tela.height = Math.round(lado * k);
          ctx2.drawImage(video, sx, sy, lado, lado, 0, 0, tela.width, tela.height);
          const r = leitor(ctx2.getImageData(0, 0, tela.width, tela.height).data, tela.width, tela.height, { inversionAttempts: 'dontInvert' });
          if (r && r.data) texto = r.data;
        }
      }
    } catch (_) {}
    if (id !== cam.id) return;
    texto = String(texto || '').trim();
    if (texto) {
      if (ehLink(texto)) {
        vibrar(40);
        pararCamera();
        lerCupom(texto);
        return;
      }
      if (Date.now() - avisouOutro > 2500 && $('cDica')) {
        avisouOutro = Date.now();
        $('cDica').textContent = 'Esse QR não é de cupom fiscal. Procure o QR no fim do cupom.';
      }
    }
    cam.timer = setTimeout(olhar, det ? 120 : 160);
  };
  olhar();
}

/* ---------- tela inicial (sem câmera): foto ou link ---------- */
// opc: {vermelho, guardar:url (oferece guardar para depois), descartar:url (cupom que já estava guardado)}
function inicio(msg, opc = {}) {
  pararCamera();
  nota = null; passo++;
  $('cOk').hidden = true;
  const off = semRede();
  $('cBody').innerHTML = `
    ${msg ? `<div class="warn ${opc.vermelho ? 'red' : opc.laranja ? 'laranja' : ''}" role="${opc.bom ? 'status' : 'alert'}">${esc(msg)}</div>`
      : off ? '<div class="warn laranja">Sem internet agora. Buscar o cupom na SEFAZ precisa de conexão; o app pode guardar o link e importar depois.</div>'
      : '<p class="note" style="margin-top:4px">Leia o QR code do cupom. O app busca os produtos na SEFAZ, cruza com a lista e salva a compra no histórico com os preços exatos.</p>'}
    ${opc.importar ? `<button type="button" class="big" id="cImportar">Importar arquivo da nota</button>${passos(opc.url)}` : ''}
    ${opc.guardar ? `<button type="button" class="big ${opc.importar ? 'ghost' : ''}" id="cGuardar">Guardar para importar depois</button>` : ''}
    ${opc.guardar || opc.repetir ? '<button type="button" class="big ghost" id="cDeNovo">Tentar de novo</button>' : ''}
    ${temCamera() ? `<button type="button" class="big ${opc.guardar || opc.importar ? 'ghost' : ''}" id="cCamera">Ler o QR com a câmera</button>` : ''}
    <button type="button" class="big ghost" id="cGal">Escolher foto</button>
    <div class="lbl">Ou cole o link do QR</div>
    <div class="form"><div class="f"><input id="cLink" placeholder="http://nfce.sefaz.pe.gov.br/…" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Link do QR do cupom" enterkeyhint="go"></div></div>
    <button type="button" class="big ghost" id="cLer">Ler link</button>
    ${!opc.importar && sabeNota() ? '<p class="note">A SEFAZ não entregou o cupom? Baixe a nota no site dela e importe o arquivo.</p><button type="button" class="big ghost" id="cImportar">Importar arquivo da nota</button>' : ''}
    ${opc.descartar ? '<button type="button" class="big red" id="cDescartar">Desistir deste cupom</button>' : ''}`;
  if ($('cCamera')) $('cCamera').onclick = abrirCamera;
  if ($('cImportar')) $('cImportar').onclick = () => importar('', { url: opc.url });
  $('cGal').onclick = escolherFoto;
  const ler = () => {
    const u = $('cLink').value.trim();
    if (!u) { $('cLink').focus(); return; }
    if (!ehLink(u)) { toast('Isso não parece o link do QR do cupom.'); return; }
    lerCupom(u);
  };
  $('cLer').onclick = ler;
  $('cLink').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); ler(); } };
  const url = opc.guardar || opc.repetir;
  if ($('cDeNovo')) $('cDeNovo').onclick = () => lerCupom(url, opc.guardado);
  if ($('cGuardar')) $('cGuardar').onclick = () => {
    enviar({ t: 'guardarCupom', url: opc.guardar });
    fecharFolha();
    toast('Cupom guardado. Ele fica no topo da lista para importar depois.');
  };
  if ($('cDescartar')) $('cDescartar').onclick = () => {
    enviar({ t: 'descartarPendente', url: opc.descartar });
    fecharFolha();
    toast('Cupom tirado da espera.');
  };
}

/* ---------- importar o arquivo da nota (ou colar o texto) ---------- */
let colado = '';          // o texto que a pessoa colou, para devolver a tela igual se a leitura falhar
let urlNota = '';         // link do QR que a SEFAZ não entregou (o passo 1 abre a nota no site)
function importar(msg, opc = {}) {
  pararCamera();
  nota = null; passo++;
  $('cOk').hidden = true;
  if (opc.url) urlNota = String(opc.url);
  $('cBody').innerHTML = `
    ${msg ? `<div class="warn ${opc.laranja ? 'laranja' : 'red'}" role="alert">${esc(msg)}</div>` : ''}
    ${passos(urlNota)}
    <button type="button" class="big" id="nArq">Escolher o arquivo da nota</button>
    <div class="lbl">Ou cole o texto da nota</div>
    <div class="form"><div class="f"><textarea id="nTxt" rows="4" placeholder="Abra a nota, copie a página inteira e cole aqui" aria-label="Texto da nota" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea></div></div>
    <button type="button" class="big ghost" id="nLer">Ler o texto colado</button>
    <button type="button" class="big ghost" id="nVoltar">Voltar ao QR code</button>`;
  $('nTxt').value = colado;
  $('nTxt').oninput = () => { colado = $('nTxt').value; };
  $('nArq').onclick = () => { $('arqNota').value = ''; $('arqNota').click(); };
  $('nLer').onclick = () => {
    colado = $('nTxt').value;
    if (!colado.trim()) { $('nTxt').focus(); toast('Cole o texto da nota no campo.'); return; }
    lerNota(colado);
  };
  $('nVoltar').onclick = () => inicio();
}

async function aoEscolherArquivo() {
  const f = $('arqNota').files[0];
  $('arqNota').value = '';
  if (!f || folhaAberta() !== 'sCupom') return;
  if (f.size > MAX_ARQUIVO_NOTA) { importar(MSG_NOTA_GRANDE); return; }
  if (String(f.type || '').indexOf('image/') === 0) { importar('Esse arquivo é uma foto. Para ler o QR por foto, volte e toque em “Escolher foto”. Aqui entra o arquivo da nota (XML) ou a página salva.'); return; }
  espera('Abrindo o arquivo…');
  const meu = ++passo;
  let texto = '';
  try { texto = textoDoArquivo(await f.arrayBuffer()); }
  catch (_) { if (meu === passo) importar('Não consegui abrir esse arquivo.'); return; }
  if (meu !== passo) return;
  lerNota(texto);
}

// Manda a nota (já enxuta) para o servidor ler. Daqui segue a conferência de sempre.
async function lerNota(texto) {
  const p = prepararNota(texto);
  if (!p.ok) { importar(p.erro); return; }
  if (semRede()) { importar('Sem internet agora. Ler a nota precisa de conexão; tente de novo quando ela voltar.', { laranja: true }); return; }
  espera('Lendo a nota…');
  const meu = ++passo;
  try {
    const r = await chamar('lerNota', { conteudo: p.conteudo }, { espera: 60000 });
    if (meu !== passo) return;
    if (!r.nota || !Array.isArray(r.nota.linhas) || !r.nota.linhas.length) throw new Error('Não achei os produtos nesse arquivo. Baixe a nota no site da SEFAZ (arquivo XML), ou copie a página inteira da nota e cole aqui.');
    nota = r.nota; deAgora = false; colado = ''; urlNota = '';
    tipoSel = tipoInicial(nota);
    revisar();
  } catch (e) {
    if (meu !== passo) return;
    importar(erroDaNota(e), { laranja: e.codigo === 'rede' || e.codigo === 'demora' });
  }
}

/* ---------- foto ---------- */
function escolherFoto() {
  // Com a câmera ao vivo na tela, troca para a tela sem câmera: se a pessoa desistir de escolher a foto,
  // não fica um visor preto dizendo "aponte para o QR" sem ler nada.
  if ($('cCam')) inicio(); else pararCamera();
  const f = $('foto');
  f.removeAttribute('capture');   // sem "capture" o celular deixa escolher entre galeria e câmera
  f.click();
}

async function aoEscolherFoto() {
  const f = $('foto').files[0];
  $('foto').value = '';
  if (!f || folhaAberta() !== 'sCupom') return;
  espera('Procurando o QR code na foto…');
  const meu = ++passo;
  let u = '';
  try { u = await lerQRdaFoto(f); }
  catch (_) { if (meu === passo) inicio('Não consegui abrir a foto.', { vermelho: true }); return; }
  if (meu !== passo) return;
  if (!u) { inicio('Não achei o QR code. Chegue mais perto, com o QR inteiro e sem reflexo.', { vermelho: true }); return; }
  if (!ehLink(u)) { inicio('O QR dessa foto não é de cupom fiscal.', { vermelho: true }); return; }
  lerCupom(u);
}

async function lerQRdaFoto(file) {
  const img = await new Promise((ok, ko) => {
    const i = new Image();
    i.onload = () => ok(i);
    i.onerror = () => { URL.revokeObjectURL(i.src); ko(new Error('foto')); };
    i.src = URL.createObjectURL(file);
  });
  try {
    const det = await nativo();
    if (det) {
      try { const r = await det.detect(img); if (r && r.length && r[0].rawValue) return String(r[0].rawValue).trim(); } catch (_) {}
    }
    const leitor = await jsqr();
    const tenta = (max, corte) => {
      let sx = 0, sy = 0, sw = img.width, sh = img.height;
      if (corte) { sw *= corte; sh *= corte; sx = (img.width - sw) / 2; sy = (img.height - sh) / 2; }
      const k = Math.min(1, max / Math.max(sw, sh)), c = document.createElement('canvas');
      c.width = Math.round(sw * k); c.height = Math.round(sh * k);
      const x = c.getContext('2d', { willReadFrequently: true });
      x.drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
      const r = leitor(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: 'attemptBoth' });
      return r && r.data ? String(r.data).trim() : '';
    };
    return tenta(1200) || tenta(1800, 0.6) || tenta(2400) || tenta(900, 0.4) || '';
  } finally { URL.revokeObjectURL(img.src); }
}

/* ---------- busca na SEFAZ ---------- */
// guardado = true quando o link veio de um cupom que já estava na espera (banner do topo da lista).
async function lerCupom(url, guardado) {
  url = String(url || '').trim();
  const jaGuardado = guardado || (S.estado.pendentes || []).some(p => p.url === url);
  // Cupom de meses atrás não fica "guardado para depois" (o servidor também recusa): só dá para tentar ler de novo.
  const velho = chaveVelha(chaveDaUrl(url));
  let extra = jaGuardado ? { descartar: url, repetir: url, guardado: true } : velho ? { repetir: url } : { guardar: url };
  if (semRede()) {
    inicio(jaGuardado
      ? 'Sem internet agora. O cupom continua guardado; o app importa quando a conexão voltar.'
      : velho ? 'Sem internet agora. Buscar o cupom na SEFAZ precisa de conexão. Leia este cupom de novo quando a conexão voltar.'
        : 'Sem internet agora. Buscar o cupom na SEFAZ precisa de conexão. Guarde o link e importe depois.',
    { laranja: true, ...extra });
    return;
  }
  espera('Buscando o cupom na SEFAZ…');
  const meu = ++passo;
  try {
    const r = await chamar('lerCupom', { url }, { espera: 60000 });
    if (meu !== passo) return;
    if (!r.nota || !Array.isArray(r.nota.linhas)) throw new Error('O servidor da lista respondeu de um jeito inesperado.');
    nota = r.nota; deAgora = false;
    // Tipo da compra: o da compra que o cupom vai substituir; sem ela, o palpite do servidor pelo tamanho da nota.
    tipoSel = tipoInicial(nota);
    revisar();
  } catch (e) {
    if (meu !== passo) return;
    // A consulta automática falhou na SEFAZ (ela bloqueou, não respondeu, ou ainda não tem a nota): o servidor novo
    // manda 'importar', e a saída é oferecida na hora, com o passo a passo.
    const imp = e.importar === true && sabeNota() ? { importar: true, url } : { url };
    extra = { ...extra, ...imp };
    if (e.codigo === 'pendente') {
      // O servidor já guardou o cupom; puxa o estado para o aviso aparecer no topo da lista.
      sincronizar();
      inicio((e.motivo === 'contingencia'
        ? 'Esse cupom saiu em contingência: o mercado estava sem conexão com a SEFAZ e ainda não mandou a nota. Pode levar até o dia seguinte.'
        : 'A SEFAZ ainda não tem esse cupom. O mercado pode levar algumas horas para enviar, às vezes até o dia seguinte.')
        + ' O cupom ficou guardado e o app avisa quando der para importar.' + (imp.importar ? ' Se a nota já aparece no site da SEFAZ, dá para importar o arquivo agora.' : ''),
      { laranja: true, descartar: url, repetir: url, guardado: true, ...imp });
    } else if (e.codigo === 'rede') {
      inicio(jaGuardado
        ? 'Sem internet agora. O cupom continua guardado; tente de novo quando a conexão voltar.'
        : velho ? 'Sem internet agora. Leia este cupom de novo quando a conexão voltar.'
          : 'Sem internet agora. Guarde o link e importe quando a conexão voltar.',
      { laranja: true, ...extra });
    } else if (e.codigo === 'velho') {
      // Cupom de meses atrás que a SEFAZ não devolveu: sem "guardar para depois".
      inicio(e.message || 'A SEFAZ não devolveu esse cupom.', jaGuardado ? { vermelho: true, descartar: url, repetir: url, guardado: true, ...imp } : { vermelho: true, repetir: url, ...imp });
    } else {
      inicio((e && e.message) || 'Não consegui ler esse cupom.', { vermelho: true, ...extra });
    }
  }
}

/* ---------- revisão ---------- */
function opcoesItens(sel) {
  const est = S.estado, g = {};
  est.itens.forEach(i => (g[i.secao] = g[i.secao] || []).push(i));
  const secs = est.secoes.filter(s => g[s]).concat(Object.keys(g).filter(s => est.secoes.indexOf(s) < 0));
  return secs.map(s => `<optgroup label="${esc(s)}">${g[s].map(i => `<option value="${esc(i.id)}" ${i.id === sel ? 'selected' : ''}>${esc(i.nome)}</option>`).join('')}</optgroup>`).join('');
}

function etiqueta(li) {
  const v = li.querySelector('[data-f=alvo]').value, t = li.querySelector('[data-tag]');
  li.querySelector('[data-novo]').hidden = v !== '__novo';
  t.className = 'tag ' + (v === '__novo' ? 'new' : v === '__so' ? 'no' : 'ok');
  t.textContent = v === '__novo' ? 'novo' : v === '__so' ? 'só histórico' : 'na lista';
}

// Cupom de uma compra rápida (a que ele substitui, ou a que está aberta quando não substitui nenhuma): o servidor
// atualiza só os preços e não mexe na quantidade de costume da lista do mês. A caixa fica desligada para dizer isso.
// Cupom antigo (mais de 3 dias, pelo servidor) entra "só no histórico": a lista, as quantidades e os preços de agora
// não mudam. Vale também quando ele substitui uma compra lançada pelo app (troca a compra no histórico e só).
// Não vale quando a pessoa diz que é a compra de agora.
const soHistorico = () => !!(nota && nota.antiga && !deAgora);
const vaiSubstituir = () => { const cs = $('cSubst'); return !!(cs && cs.checked); };
function ajustaModo() {
  const h = soHistorico();
  if ($('cPadraoBox')) $('cPadraoBox').hidden = h;
  // Substituindo, o tipo (compra do mês ou rápida) já começa no da compra substituída; dá para mudar.
  if ($('cHistTxt')) $('cHistTxt').textContent = vaiSubstituir()
    ? 'Ele troca a compra lançada pelo app no histórico. A lista, as quantidades e os preços de agora não mudam.'
    : 'Ele entra só no histórico: a lista, as quantidades e os preços de agora não mudam.';
}

function ajustaPadrao() {
  ajustaModo();
  const cp = $('cPadrao'); if (!cp || !nota) return;
  const cs = $('cSubst'), est = S.estado;
  const rap = cs && cs.checked ? !!(nota.substituir && nota.substituir.rapida) : (est.aberta !== false && est.modo === 'rapida');
  if (rap) { if (!cp.disabled) cp.dataset.era = cp.checked ? '1' : ''; cp.checked = false; cp.disabled = true; }
  else if (cp.disabled) { cp.disabled = false; cp.checked = cp.dataset.era !== ''; }
  $('cPadraoNota').textContent = rap ? 'Compra rápida: só os preços são atualizados. A lista do mês continua como está.'
    : 'Os preços sempre são atualizados. Desmarque se foi uma compra fora do comum.';
}

function revisar() {
  pararCamera();
  const est = S.estado, ids = new Set(est.itens.map(i => i.id));
  const linhas = nota.linhas;
  linhas.forEach(l => { if (l.itemId && !ids.has(l.itemId)) l.itemId = ''; });
  const casados = linhas.filter(l => l.itemId).length;
  let h = `<div class="card"><b style="font-size:18px">${esc(nota.mercado || 'Cupom fiscal')}</b><div class="note num" style="margin:4px 0 0">${esc(dataLonga(nota.data))} · ${linhas.length} ${linhas.length === 1 ? 'produto' : 'produtos'} · <b style="color:var(--fg)">${esc(brl(nota.total))}</b></div></div>`;
  if (nota.jaImportado) h += '<div class="warn red">Esse cupom já está no histórico.</div>';
  else if (nota.parecida) h += '<div class="warn laranja">Já existe no histórico um cupom deste dia com o mesmo valor. Confira se não é o mesmo antes de salvar.</div>';
  const corte = avisoNotaCortada(nota);
  if (corte) h += `<div class="warn laranja" id="cCorte">${esc(corte)}</div>`;
  const hist = soHistorico();   // os produtos sem par começam em "Só no histórico"
  if (hist) {
    h += `<div id="cHist"><div class="warn">Cupom antigo, de ${esc(dataLonga(nota.data))}. <span id="cHistTxt"></span></div>
      <div class="lbl">Que compra foi essa?</div>
      <div class="seg" role="group" aria-label="Tipo da compra" id="cTipo"><button type="button" data-tp="mes" aria-pressed="${tipoSel === 'mes'}">Compra do mês</button><button type="button" data-tp="rapida" aria-pressed="${tipoSel === 'rapida'}">Compra rápida</button></div>
      <p class="note">O app usa as compras do mês para aprender quanto a casa gasta. <button type="button" class="lk-mini" id="cAgora">Não é antigo: é a compra de agora</button></p></div>`;
  }
  h += '<div class="form mt">';
  if (nota.substituir) h += `<label class="check"><input type="checkbox" id="cSubst" checked><span>Substituir a compra de ${esc(dataLonga(nota.substituir.data || nota.data))} lançada pelo app (${esc(brl(nota.substituir.total))}) pelos valores do cupom<small style="display:block;color:var(--sec);font-size:13px;margin-top:2px">Se for outra compra, desmarque: as duas ficam no histórico.</small></span></label>`;
  h += `<label class="check" id="cPadraoBox" style="${nota.substituir ? 'border-top:.5px solid var(--sep)' : ''}"><input type="checkbox" id="cPadrao" checked><span>Atualizar a lista com as quantidades do cupom<small id="cPadraoNota" style="display:block;color:var(--sec);font-size:13px;margin-top:2px"></small></span></label></div>`;
  h += `<p class="note">${casados} de ${linhas.length} produtos já batem com a lista. Nos outros, escolha o item certo, ponha como item novo ou deixe só no histórico.</p><div class="lbl">Produtos</div><div class="group">`;
  linhas.forEach((l, ix) => {
    h += `<div class="linha" data-ix="${ix}"><div class="hd"><span class="cup">${esc(l.nomeCupom)}</span><span class="v num">${esc(n2(l.qtd))} × ${esc(brl(l.unit))}</span></div><span class="tag" data-tag></span>
      <select data-f="alvo" aria-label="Item da lista"><option value="__novo" ${l.itemId || hist ? '' : 'selected'}>+ Item novo na lista</option><option value="__so" ${!l.itemId && hist ? 'selected' : ''}>Só no histórico</option>${opcoesItens(l.itemId)}</select>
      <div class="pair" data-novo><input class="in" data-f="nome" value="${esc(l.nomeNovo)}" aria-label="Nome do item novo" maxlength="60" autocomplete="off"><select data-f="secao" aria-label="Seção">${est.secoes.map(s => `<option ${s === l.secao ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></div></div>`;
  });
  h += `</div><button type="button" class="big" id="cSalvar" ${nota.jaImportado ? 'disabled' : ''}>Salvar no histórico</button>`;
  $('cBody').innerHTML = h;
  $('cOk').hidden = !!nota.jaImportado;
  $('cBody').querySelectorAll('.linha').forEach(etiqueta);
  ajustaPadrao();
  if ($('cSubst')) $('cSubst').onchange = ajustaPadrao;
  if ($('cTipo')) $('cTipo').onclick = e => {
    const b = e.target.closest('[data-tp]'); if (!b) return;
    tipoSel = b.dataset.tp;
    $('cTipo').querySelectorAll('[data-tp]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  };
  if ($('cAgora')) $('cAgora').onclick = () => { deAgora = true; revisar(); };
  $('cSalvar').onclick = salvarCupom;
  const c = $('cBody').closest('.content'); if (c) c.scrollTop = 0;
}

async function salvarCupom() {
  if (!nota || nota.jaImportado || !$('cPadrao')) return;
  const n = nota;
  const decisoes = [...$('cBody').querySelectorAll('.linha')].map(li => {
    const l = n.linhas[li.dataset.ix], v = li.querySelector('[data-f=alvo]').value;
    const d = { nomeCupom: l.nomeCupom, qtd: l.qtd, un: l.unApp, unit: l.unit, total: l.total, secao: l.secao };
    if (v === '__so') d.acao = 'so';
    else if (v === '__novo') { d.acao = 'novo'; d.nome = li.querySelector('[data-f=nome]').value.trim(); d.secao = li.querySelector('[data-f=secao]').value; }
    else { d.acao = 'item'; d.itemId = v; }
    return d;
  });
  const soHist = soHistorico();
  const opc = { substituirId: $('cSubst') && $('cSubst').checked ? n.substituir.id : '', atualizarPadrao: !soHist && $('cPadrao').checked };
  // Só para o servidor que entende (o que mandou 'antiga'): cupom antigo entra só no histórico, com o tipo escolhido.
  if ('antiga' in n) { opc.soHistorico = soHist; if (soHist) opc.tipo = tipoSel; }
  const env = { chave: n.chave, data: n.data, mercado: n.mercado, total: n.total, url: n.url };
  // Guarda o que a pessoa escolheu para devolver a tela igual se o salvamento falhar.
  n.linhas.forEach((l, ix) => {
    const d = decisoes[ix];
    l.itemId = d.acao === 'item' ? d.itemId : '';
    if (d.acao === 'novo') { l.nomeNovo = d.nome || l.nomeNovo; l.secao = d.secao; }
    l.soHist = d.acao === 'so';
  });
  espera('Salvando a compra…');
  const meu = ++passo;
  try {
    const r = await chamar('confirmarCupom', { nota: env, decisoes, opc }, { espera: 90000 });
    invalidarHistorico();
    if (r.estado) substituirEstado(r.estado); else sincronizar();
    if (soHist) {
      // Cupom antigo: a folha fica aberta para subir o próximo em seguida. O aviso vai na própria folha; o toast
      // (que cobriria o campo de colar o próximo link) só aparece se a folha já foi fechada.
      const dm = dataCurta(n.data);
      if (meu === passo && folhaAberta() === 'sCupom') inicio(`Cupom de ${dm} guardado no histórico. Se tiver outro, é só ler em seguida.`, { bom: true });
      else toast(`Cupom de ${dm} guardado no histórico.`);
      return;
    }
    if (meu === passo && folhaAberta() === 'sCupom') fecharFolha();
    toast('Compra do cupom salva no histórico.');
  } catch (e) {
    erro(e.codigo === 'rede' ? new Error('Sem internet agora. A compra não foi salva; tente de novo.') : e);
    if (meu !== passo) return;      // a folha foi fechada no meio: só avisa
    nota = n;
    revisar();
    $('cBody').querySelectorAll('.linha').forEach(li => {
      if (n.linhas[li.dataset.ix].soHist) { li.querySelector('[data-f=alvo]').value = '__so'; etiqueta(li); }
    });
  }
}

/* ---------- ligações feitas uma vez ---------- */
function ligar() {
  if (ligado) return;
  ligado = true;
  $('foto').addEventListener('change', aoEscolherFoto);
  $('arqNota').addEventListener('change', aoEscolherArquivo);
  $('cOk').addEventListener('click', salvarCupom);
  $('cBody').addEventListener('change', e => {
    const li = e.target.closest && e.target.closest('.linha');
    if (li && e.target.dataset.f === 'alvo') etiqueta(li);
  });
  // A câmera nunca fica ligada com a folha fechada ou com o app em segundo plano.
  const aoFechar = () => { if (!$('sCupom').classList.contains('open')) { pararCamera(); passo++; } };
  new MutationObserver(aoFechar).observe($('sCupom'), { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && cam.stream) { pararCamera(); if (folhaAberta() === 'sCupom') inicio(); }
  });
  addEventListener('pagehide', pararCamera);
}

// Abre a folha do cupom. Com url (cupom que estava guardado), já tenta buscar na SEFAZ.
export function abrirCupom(url) {
  ligar();
  pararCamera();
  nota = null; deAgora = false; colado = ''; urlNota = '';
  $('cOk').hidden = true;
  $('cBody').textContent = '';
  abrirFolha('sCupom');
  if (url) lerCupom(String(url), true);
  else if (temCamera()) abrirCamera();
  else inicio();
}
