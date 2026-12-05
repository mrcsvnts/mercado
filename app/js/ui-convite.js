// Folha "Convidar" (#sConvite) e o cartão "Deixe o Mercado na tela do celular" de quem acabou de entrar.
// O convite é um só por lista: abrir a folha renova o prazo dele, sem trocar o link nem o código já enviados.

import { $, esc, toast, pedir, abrirFolha, fecharFolha, compartilhar, carregarScript, abrirWhatsApp } from './util.js';
import { chamar, linkConvite, textoConvite, codigoBonito } from './api.js';
import { eu } from './store.js';
import { peloIcone, noApk, iphoneNoSafari } from './ui-entrada.js';

let conv = null;          // {convite, codigo, ate} do servidor
let depoisDeCriar = false;

const dados = () => ({ convite: conv.convite, codigo: conv.codigo, de: eu(), para: $('cvPara') ? $('cvPara').value : '' });

// "sábado, 12 de dezembro"
function ateQuando(ms) {
  try { return new Date(Number(ms)).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }); } catch (_) { return ''; }
}

function desenha(erro) {
  $('cvTit').textContent = depoisDeCriar ? 'Sua lista está pronta' : 'Convidar';
  $('cvFechar').textContent = depoisDeCriar ? 'Agora não' : 'Fechar';
  const topo = depoisDeCriar ? '<p class="cv-sub">Convide quem mais vai usar. Assim você também não perde a lista se trocar de celular.</p>' : '';
  if (erro) {
    $('cvBody').innerHTML = topo + `<div class="warn red" role="alert">${esc(erro)}</div><button type="button" class="big" id="cvDeNovo">Tentar de novo</button>`;
    $('cvDeNovo').onclick = buscar;
    return;
  }
  if (!conv) { $('cvBody').innerHTML = topo + '<div class="spin"><i></i>Preparando o convite…</div>'; return; }
  const ate = ateQuando(conv.ate);
  $('cvBody').innerHTML = topo + `
    <div class="lbl">Para quem é?</div>
    <div class="form"><div class="f"><input id="cvPara" placeholder="Nome da pessoa (opcional)" maxlength="20" autocomplete="off" autocapitalize="words" enterkeyhint="done" aria-label="Nome da pessoa (opcional)"></div></div>
    <p class="note">Com o nome, a pessoa entra com um toque só.</p>
    <button type="button" class="big" id="cvZap">Enviar pelo WhatsApp</button>
    <button type="button" class="big ghost" id="cvOutro">Enviar de outro jeito</button>
    <div class="warn cartao-cod"><span>Código do convite</span><b class="cod-grande num" id="cvCod">${esc(codigoBonito(conv.codigo))}</b></div>
    <p class="note">Se o link não abrir, a pessoa abre o Mercado, toca em Tenho um convite e digita este código.${ate ? ' Vale até ' + esc(ate) + '.' : ''}</p>
    <div class="form">
      <div class="f"><button type="button" class="lk" id="cvQr">Mostrar QR code</button></div>
      <div class="f"><button type="button" class="lk red" id="cvCancela">Cancelar este convite</button></div>
    </div>
    ${depoisDeCriar ? '<button type="button" class="linkbtn" data-close>Agora não</button>' : ''}
    <div id="cvQrBox" hidden style="background:#fff;border-radius:16px;padding:12px;margin:12px auto 0;max-width:300px"></div>`;
  $('cvPara').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('cvPara').blur(); } };
  $('cvPara').oninput = () => { const b = $('cvQrBox'); if (!b.hidden) { b.hidden = true; b.innerHTML = ''; $('cvQr').textContent = 'Mostrar QR code'; } };
  $('cvZap').onclick = () => abrirWhatsApp(textoConvite(dados()));
  $('cvOutro').onclick = async () => {
    const r = await compartilhar({ text: textoConvite(dados()) });
    if (r === 'copiado') toast('Convite copiado. Cole na conversa com a pessoa.');
    else if (r === 'falhou') toast('Não consegui compartilhar o convite.');
  };
  $('cvQr').onclick = async () => {
    const box = $('cvQrBox');
    if (!box.hidden) { box.hidden = true; box.innerHTML = ''; $('cvQr').textContent = 'Mostrar QR code'; return; }
    try {
      if (!window.qrcode) await carregarScript('vendor/qrcode.js');
      const qr = window.qrcode(0, 'M'); qr.addData(linkConvite(dados())); qr.make();
      box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 8, scalable: true });
      box.hidden = false; $('cvQr').textContent = 'Esconder QR code';
      box.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } catch (_) { toast('Não consegui montar o QR code.'); }
  };
  $('cvCancela').onclick = () => pedir('Cancelar este convite?', 'O link e o código que você já mandou param de funcionar.', 'Cancelar convite', async () => {
    try { await chamar('cancelarConvite', {}, { espera: 30000 }); conv = null; if ($('sConvite').classList.contains('open')) fecharFolha(); toast('Convite cancelado.'); }
    catch (e) { toast(e.codigo === 'rede' || e.codigo === 'demora' ? 'Sem internet agora. Tente de novo quando a conexão voltar.' : (e.message || 'Não consegui cancelar o convite.')); }
  }, true);
}

async function buscar() {
  conv = null; desenha();
  try {
    const r = await chamar('convidar', {}, { espera: 30000 });
    conv = { convite: String(r.convite), codigo: String(r.codigo), ate: r.ate };
    desenha();
  } catch (e) {
    desenha(e.codigo === 'rede' || e.codigo === 'demora' ? 'Sem internet agora. O convite precisa de conexão para ser criado.' : (e.message || 'Não consegui preparar o convite. Tente de novo.'));
  }
}

// opc.depoisDeCriar: a folha abre sozinha logo depois de criar a lista, com outro título.
export function abrirConvidar(opc = {}) {
  depoisDeCriar = !!opc.depoisDeCriar;
  abrirFolha('sConvite');
  buscar();
}

/* ---------- instalar ---------- */
// O navegador avisa quando o app pode ser instalado; o aviso fica guardado para o botão "Instalar".
let instalar = null;
if (typeof addEventListener === 'function') {
  addEventListener('beforeinstallprompt', e => { instalar = e; const b = $('insBtn'); if (b) b.hidden = false; });
  addEventListener('appinstalled', () => { instalar = null; const c = $('avisoLista'); if (c) c.innerHTML = ''; });
}

// Uma vez só, para quem acabou de entrar pelo convite: como deixar o ícone na tela e abrir por ele dali em diante.
export function cartaoInstalar(recado) {
  const c = $('avisoLista');
  if (!c || peloIcone() || noApk()) return;
  const cod = recado && recado.codigo ? codigoBonito(recado.codigo) : '';
  const texto = iphoneNoSafari()
    ? 'Toque em Compartilhar e depois em Adicionar à Tela de Início.' + (cod ? ' Ao abrir pelo ícone, toque em Tenho um convite e digite ' + cod + '.' : '')
    : 'Da próxima vez, abra pelo ícone do Mercado, não pelo link do convite.';
  c.innerHTML = `<div class="card instala"><b>Deixe o Mercado na tela do celular</b><p>${esc(texto)}</p>
    <div class="acts"><button type="button" class="btn" id="insBtn" ${instalar ? '' : 'hidden'}>Instalar</button><button type="button" class="btn soft" id="insFecha">Entendi</button></div></div>`;
  $('insFecha').onclick = () => { c.innerHTML = ''; };
  $('insBtn').onclick = async () => {
    const ev = instalar; if (!ev) return;
    instalar = null;
    try { await ev.prompt(); } catch (_) {}
    c.innerHTML = '';
  };
}
