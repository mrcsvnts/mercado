// Ajustes (#sConfig), tema e a tela de boas-vindas do primeiro acesso.

import { $, esc, ic, toast, pedir, abrirFolha, pref, salvarPref, vibrar, compartilhar, copiar, carregarScript, haQuanto, VERSAO } from './util.js';
import { S, enviar, aoMudar, eu, definirEu, pendentes, status, sair, ultimaSincronia, sincronizar } from './store.js';
import { chamar, conexao, salvarConexao, lerCodigo, linkConvite } from './api.js';
import { atualizarTela } from './ui-lista.js';
import { ico } from './icones.js';
import { CORES, aplicarPele, pintarBarra } from './pele.js';

/* ---------- tema ---------- */
export function aplicarTema() {
  const t = pref('tema');
  const raiz = document.documentElement;
  if (t === 'claro') raiz.dataset.theme = 'light'; else if (t === 'escuro') raiz.dataset.theme = 'dark'; else delete raiz.dataset.theme;
  // A barra do sistema acompanha o tema, a pele e a cor escolhidos.
  pintarBarra();
}

/* ---------- ajustes ---------- */
function desenha() {
  const est = S.estado, n = pendentes(), st = status(), tema = pref('tema'), pele = pref('pele'), cor = pref('cor');
  const temWake = 'wakeLock' in navigator, temVib = !!navigator.vibrate;
  const ult = ultimaSincronia();
  const secs = est.secoes;
  $('gBody').innerHTML = `
    <div class="lbl">Você</div>
    <div class="form"><div class="f"><span>Seu nome</span><input id="gNome" class="r" value="${esc(eu())}" maxlength="20" autocomplete="given-name" autocapitalize="words" aria-label="Seu nome" style="max-width:60%"></div></div>
    <p class="note">É o nome que aparece para a outra pessoa quando você pega um item.</p>

    <div class="lbl">Convidar</div>
    <div class="form">
      <div class="f"><button type="button" class="lk" id="gConv">Enviar convite para outro celular</button></div>
      <div class="f"><button type="button" class="lk" id="gCopia">Copiar link do convite</button></div>
      <div class="f"><button type="button" class="lk" id="gQr">Mostrar QR code do convite</button></div>
    </div>
    <div id="gQrBox" hidden style="background:#fff;border-radius:16px;padding:12px;margin:12px auto 0;max-width:300px"></div>
    <p class="note">Quem abrir o link entra na lista de vocês. Mande só para quem é de casa.</p>

    <div class="lbl">Durante a compra</div>
    <div class="form">
      <label class="f"><span>Manter a tela acesa<small>${temWake ? 'No modo compra, o celular não apaga a tela.' : 'Este navegador não permite manter a tela acesa.'}</small></span><input type="checkbox" class="chave" id="gTela" ${pref('tela', '1') !== '0' ? 'checked' : ''} ${temWake ? '' : 'disabled'}></label>
      <label class="f"><span>Vibração<small>${temVib ? 'Um toque curto ao marcar e quando o outro pega um item.' : 'Este aparelho não vibra pelo navegador.'}</small></span><input type="checkbox" class="chave" id="gVib" ${pref('vibra', '1') !== '0' ? 'checked' : ''} ${temVib ? '' : 'disabled'}></label>
    </div>

    <div class="lbl">Compra do mês</div>
    <div class="form">
      <label class="f"><span>Sugerir quantidades<small>Pelo que vocês levaram nos últimos meses. Nada muda sozinho: o app só sugere.</small></span><input type="checkbox" class="chave" id="gSug" ${pref('sug', '1') !== '0' ? 'checked' : ''}></label>
    </div>

    <div class="lbl">Tema</div>
    <div class="seg tres" role="group" aria-label="Tema" id="gTema">
      <button type="button" data-t="" aria-pressed="${!tema}">Automático</button><button type="button" data-t="claro" aria-pressed="${tema === 'claro'}">Claro</button><button type="button" data-t="escuro" aria-pressed="${tema === 'escuro'}">Escuro</button>
    </div>
    <p class="note">No automático, acompanha o claro ou escuro do celular.</p>
    <div class="lbl">Visual</div>
    <div class="seg tres" role="group" aria-label="Visual do app" id="gPele">
      <button type="button" data-p="" aria-pressed="${pele !== 'm3' && pele !== 'ios'}">Automático</button><button type="button" data-p="m3" aria-pressed="${pele === 'm3'}">Material 3</button><button type="button" data-p="ios" aria-pressed="${pele === 'ios'}">iOS</button>
    </div>
    <p class="note">No automático, o celular Android e o computador usam Material 3; o iPhone e o iPad, o visual iOS.</p>
    <div class="so-m3">
      <div class="lbl">Cores</div>
      <div class="cores" role="group" aria-label="Cor do app" id="gCor">${CORES.map(c => `<button type="button" class="cor" data-c="${esc(c.id)}" aria-pressed="${(CORES.some(x => x.id && x.id === cor) ? cor : '') === c.id}" aria-label="${esc(c.nome)}" title="${esc(c.nome)}" style="--amostra:${esc(c.amostra)}"><i></i><span>${esc(c.nome)}</span></button>`).join('')}</div>
    </div>

    <div class="lbl">Ordem das seções</div>
    <div class="form" id="gSecs">${secs.map((s, i) => `<div class="f sec-ord"><span>${ic(s)}${esc(s)}</span><button type="button" class="ord" data-i="${i}" data-d="-1" aria-label="Subir ${esc(s)}" ${i ? '' : 'disabled'}>${ico('cima')}</button><button type="button" class="ord" data-i="${i}" data-d="1" aria-label="Descer ${esc(s)}" ${i < secs.length - 1 ? '' : 'disabled'}>${ico('baixo')}</button></div>`).join('')}</div>
    <p class="note">Deixe na ordem dos corredores do mercado de vocês. Vale para os dois celulares.</p>

    <div class="lbl">Sobre</div>
    <div class="form">
      <div class="f"><span>Versão do app</span><span class="num" style="flex:none;color:var(--sec)">${esc(VERSAO)}</span></div>
      <div class="f"><span>Sincronia<small>${esc(st === 'offline' ? 'Sem internet agora.' : st === 'erro' ? 'O servidor recusou a conexão.' : ult ? 'Última resposta do servidor ' + haQuanto(ult) + '.' : 'Ainda sem resposta do servidor.')} ${n ? esc(n + (n > 1 ? ' alterações esperando' : ' alteração esperando') + ' para subir.') : 'Nada esperando para subir.'}</small></span><button type="button" class="pill" id="gSync">Sincronizar</button></div>
      <div class="f"><button type="button" class="lk" id="gAtual">Procurar atualização do app</button></div>
    </div>
    <button type="button" class="big red" id="gSair">Sair desta conexão</button>
    <p class="note">Sair apaga a lista guardada neste aparelho. A lista de vocês continua salva e dá para entrar de novo com um convite.</p>`;

  $('gNome').onchange = () => {
    const v = $('gNome').value.trim();
    if (!v) { $('gNome').value = eu(); return; }
    definirEu(v); sincronizar(); toast('Nome salvo.');
  };
  $('gConv').onclick = async () => {
    const r = await compartilhar({ title: 'Mercado', text: 'Entre na nossa lista do mercado:', url: linkConvite() });
    if (r === 'copiado') toast('Convite copiado. Cole na conversa com a pessoa.');
    else if (r === 'falhou') toast('Não consegui compartilhar o convite.');
  };
  $('gCopia').onclick = async () => toast((await copiar(linkConvite())) ? 'Link do convite copiado.' : 'Não consegui copiar o link.');
  $('gQr').onclick = async () => {
    const box = $('gQrBox');
    if (!box.hidden) { box.hidden = true; box.innerHTML = ''; $('gQr').textContent = 'Mostrar QR code do convite'; return; }
    try {
      if (!window.qrcode) await carregarScript('vendor/qrcode.js');
      const qr = window.qrcode(0, 'M'); qr.addData(linkConvite()); qr.make();
      box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 8, scalable: true });
      box.hidden = false; $('gQr').textContent = 'Esconder QR code';
      box.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } catch (_) { toast('Não consegui montar o QR code.'); }
  };
  $('gTela').onchange = () => { salvarPref('tela', $('gTela').checked ? '1' : '0'); atualizarTela(); };
  $('gVib').onchange = () => { salvarPref('vibra', $('gVib').checked ? '1' : '0'); vibrar(20); };
  // Ligar de novo também desfaz um "Agora não" antigo: as sugestões voltam a aparecer na lista.
  $('gSug').onchange = () => { salvarPref('sug', $('gSug').checked ? '1' : '0'); if ($('gSug').checked) salvarPref('sugVista', null); dispatchEvent(new Event('mercado:sug')); };
  $('gTema').onclick = e => {
    const b = e.target.closest('[data-t]'); if (!b) return;
    salvarPref('tema', b.dataset.t || null); aplicarTema();
    $('gTema').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  };
  $('gPele').onclick = e => {
    const b = e.target.closest('[data-p]'); if (!b) return;
    salvarPref('pele', b.dataset.p || null); aplicarPele();
    const y = $('gBody').scrollTop; desenha(); $('gBody').scrollTop = y;   // os ícones desta folha também mudam com a pele
  };
  $('gCor').onclick = e => {
    const b = e.target.closest('[data-c]'); if (!b) return;
    salvarPref('cor', b.dataset.c || null); aplicarPele();
    $('gCor').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  };
  $('gSecs').onclick = e => {
    const b = e.target.closest('.ord'); if (!b || b.disabled) return;
    const i = Number(b.dataset.i), j = i + Number(b.dataset.d), ordem = S.estado.secoes.slice();
    if (j < 0 || j >= ordem.length) return;
    const tmp = ordem[i]; ordem[i] = ordem[j]; ordem[j] = tmp;
    enviar({ t: 'secoes', ordem });
    vibrar(6);
  };
  $('gSync').onclick = () => { sincronizar(); toast('Sincronizando…'); setTimeout(() => { if (aberto()) desenha(); }, 1500); };
  $('gAtual').onclick = async () => {
    if (!('serviceWorker' in navigator)) { toast('Este navegador não guarda o app para uso sem internet.'); return; }
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) { location.reload(); return; }
      await reg.update();
      if (!reg.installing && !reg.waiting) toast('Você já está na versão mais nova.');
    } catch (_) { toast('Sem internet para procurar atualização.'); }
  };
  $('gSair').onclick = () => {
    const k = pendentes();
    pedir('Sair desta conexão?', k ? `Há ${k} ${k > 1 ? 'alterações que ainda não subiram' : 'alteração que ainda não subiu'} e ${k > 1 ? 'serão perdidas' : 'será perdida'}.` : 'Este aparelho deixa de ver a lista até entrar de novo com um convite.', 'Sair', () => { sair(); location.reload(); }, true);
  };
}

const aberto = () => $('sConfig').classList.contains('open');

export function abrirConfig() { desenha(); abrirFolha('sConfig'); }

export function iniciarConfig() {
  $('btnConfig').onclick = abrirConfig;
  // A ordem das seções pode mudar no outro celular enquanto a folha está aberta.
  let chave = '';
  aoMudar(info => {
    if (!aberto() || (info && (info.origem === 'presenca' || info.origem === 'status'))) return;
    const nova = S.estado.secoes.join('|');
    if (nova === chave) return;
    chave = nova;
    const foco = document.activeElement && document.activeElement.id === 'gNome';
    if (!foco) { const y = $('gBody').scrollTop; desenha(); $('gBody').scrollTop = y; }
  });
}

/* ---------- boas-vindas ---------- */
// Mostra a tela de primeiro acesso e só resolve quando a conexão foi validada com 'ping'.
export function boasVindas(codigoInicial) {
  return new Promise(resolve => {
    const v = $('vBoas'), nome = $('bNome'), cod = $('bCod'), btn = $('bEntrar'), err = $('bErro');
    document.body.classList.add('sem-conexao');
    v.hidden = false;
    nome.value = eu();
    const guardada = conexao();
    if (codigoInicial) cod.value = codigoInicial;
    else if (guardada) cod.value = linkConvite(guardada).split('#c=')[1] || '';
    const falha = m => { err.textContent = m; err.hidden = false; btn.disabled = false; btn.textContent = 'Entrar na lista'; };

    async function entrar() {
      err.hidden = true;
      const n = nome.value.trim();
      if (!n) { falha('Escreva seu nome para a outra pessoa saber quem pegou cada item.'); nome.focus(); return; }
      const c = lerCodigo(cod.value);
      if (!c) { falha('Esse código não parece certo. Copie o convite inteiro e cole de novo.'); cod.focus(); return; }
      btn.disabled = true; btn.textContent = 'Conectando…';
      try {
        await chamar('ping', {}, { con: c, quem: n, espera: 20000 });
      } catch (e) {
        falha(e.codigo === 'chave' ? 'O código foi recusado. Peça um convite novo para quem configurou a lista.'
          : e.codigo === 'rede' ? 'Sem internet agora. Conecte o celular e tente de novo.'
          : (e.message || 'Não consegui conectar. Tente de novo.'));
        return;
      }
      salvarConexao(c); definirEu(n);
      v.hidden = true; document.body.classList.remove('sem-conexao');
      btn.disabled = false; btn.textContent = 'Entrar na lista';
      resolve();
    }
    btn.onclick = entrar;
    nome.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); if (cod.value.trim()) entrar(); else cod.focus(); } };
    if (codigoInicial && nome.value.trim()) entrar();
    else setTimeout(() => (nome.value ? cod : nome).focus(), 200);
  });
}
