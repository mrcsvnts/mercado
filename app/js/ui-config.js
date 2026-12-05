// Ajustes (#sConfig) e tema. O primeiro acesso e os convites ficam em ui-entrada.js e ui-convite.js.

import { $, esc, ic, toast, pedir, abrirFolha, fecharFolha, pref, salvarPref, vibrar, haQuanto, VERSAO } from './util.js';
import { S, enviar, aoMudar, eu, definirEu, pendentes, status, sair, ultimaSincronia, sincronizar, esvaziar, idLista, nomeLista, semAcesso, soEuNaLista, avisarSaida } from './store.js';
import { chamar, listas, atualizarLista, trocarLista, filaGuardada, apiConfig, MAX_LISTAS } from './api.js';
import { abrirEntrada } from './ui-entrada.js';
import { abrirConvidar } from './ui-convite.js';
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
// Pelo que o servidor conta, só esta pessoa está na lista? (a conta fica no store.js: soEuNaLista)
export const soEu = () => soEuNaLista();
const notaSair = () => (soEu()
  ? 'Só você está nesta lista. Antes de sair, convide alguém: sem outra pessoa (ou outro celular seu) nela, ninguém consegue voltar.'
  : 'Sair tira esta lista deste celular. Ela continua salva para as outras pessoas, e dá para voltar com um convite novo.');
function desenha() {
  const est = S.estado, n = pendentes(), st = status(), tema = pref('tema'), pele = pref('pele'), cor = pref('cor');
  const temWake = 'wakeLock' in navigator, temVib = !!navigator.vibrate;
  const ult = ultimaSincronia();
  const secs = est.secoes;
  const id = idLista(), todas = listas(), nome = nomeLista();
  // Servidor ainda antigo (não manda 'casa'): sem nome de lista, convite novo nem troca de chave.
  const novo = !!S.base.casa;
  const gente = (est.pessoas || []).filter(Boolean);
  const espera = k => k + (k > 1 ? ' alterações esperando' : ' alteração esperando') + ' para subir';
  const linhaLista = l => {
    const k = l.id === id ? n : filaGuardada(l.id);
    const sub = [l.id === id ? 'Aberta agora' : '', l.semAcesso ? 'Sem acesso: peça um convite novo' : '', k ? espera(k) : ''].filter(Boolean).join(' · ');
    return `<div class="f"><button type="button" class="lk ${l.id === id ? 'atual' : ''}" data-lista="${esc(l.id)}" ${l.id === id ? 'aria-current="true"' : ''}><span>${esc(l.id === id ? nome : l.nome)}${sub ? '<small>' + esc(sub) + '</small>' : ''}</span></button></div>`;
  };
  $('gBody').innerHTML = `
    <div class="lbl">Você</div>
    <div class="form"><div class="f"><span>Seu nome</span><input id="gNome" class="r" value="${esc(eu())}" maxlength="20" autocomplete="given-name" autocapitalize="words" aria-label="Seu nome" style="max-width:60%"></div></div>
    <p class="note">É o nome que aparece para as outras pessoas da lista quando você pega um item.</p>

    <div class="lbl">Esta lista</div>
    <div class="form">
      ${novo ? `<div class="f"><span>Nome da lista</span><input id="gLista" class="r" value="${esc(nome)}" maxlength="30" autocomplete="off" autocapitalize="sentences" aria-label="Nome da lista" style="max-width:60%"></div>` : ''}
      <div class="f"><button type="button" class="lk" id="gConv">Convidar alguém</button></div>
      ${gente.length ? `<div class="f"><span>Pessoas<small>${esc(gente.join(', '))}</small></span></div>` : ''}
    </div>
    <p class="note">Quem recebe o convite entra nesta lista. Mande só para quem é de casa.${id && id !== '0' ? ` Identificação da lista: <b class="num">${esc(id)}</b>. Se perder o acesso, informe isto a quem mantém o app.` : ''}</p>

    <div class="lbl" id="gListasLbl">${todas.length > 1 ? 'Listas neste celular' : 'Outras listas'}</div>
    <div class="form" id="gListas">
      ${todas.length > 1 ? todas.map(linhaLista).join('') : ''}
      <div class="f"><button type="button" class="lk" id="gOutra">Entrar em outra lista</button></div>
      ${apiConfig() ? '<div class="f"><button type="button" class="lk" id="gCriar">Criar outra lista</button></div>' : ''}
    </div>
    ${todas.length > 1 ? '<p class="note">Toque numa lista para trocar. O que você mexeu em cada uma fica guardado.</p>' : ''}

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
    <p class="note">Deixe na ordem dos corredores do mercado de vocês. Vale para todos os celulares da lista.</p>

    <div class="lbl">Sobre</div>
    <div class="form">
      <div class="f"><span>Versão do app</span><span class="num" style="flex:none;color:var(--sec)">${esc(VERSAO)}</span></div>
      <div class="f"><span>Sincronia<small>${esc(st === 'offline' ? 'Sem internet agora.' : st === 'erro' ? 'O servidor recusou a conexão.' : ult ? 'Última resposta do servidor ' + haQuanto(ult) + '.' : 'Ainda sem resposta do servidor.')} ${n ? esc(n + (n > 1 ? ' alterações esperando' : ' alteração esperando') + ' para subir.') : 'Nada esperando para subir.'}</small></span><button type="button" class="pill" id="gSync">Sincronizar</button></div>
      <div class="f"><button type="button" class="lk" id="gAtual">Procurar atualização do app</button></div>
    </div>
    ${novo ? `<div class="lbl">Segurança</div>
    <div class="form"><div class="f"><button type="button" class="lk" id="gTirar">Tirar o acesso dos outros celulares</button></div></div>
    <p class="note">Use se um celular foi perdido ou se entrou alguém que não devia.</p>` : ''}
    <button type="button" class="big red" id="gSair">Sair desta lista</button>
    <p class="note" id="gSairNota">${esc(notaSair())}</p>`;

  $('gNome').onchange = () => {
    const v = $('gNome').value.trim();
    if (!v) { $('gNome').value = eu(); return; }
    definirEu(v); sincronizar(); toast('Nome salvo.');
    // O aviso de "só você está nesta lista" não depende do nome: redesenha só a nota, sem tirar o foco do campo.
    if ($('gSairNota')) $('gSairNota').textContent = notaSair();
  };
  $('gNome').onblur = () => setTimeout(confereFolha, 0);
  if ($('gLista')) $('gLista').onblur = () => setTimeout(confereFolha, 0);
  if ($('gLista')) $('gLista').onchange = () => {
    const v = $('gLista').value.replace(/\s+/g, ' ').trim().replace(/^[=+\-@\s]+/, '').slice(0, 30).trim();
    if (!v || v === nomeLista()) { $('gLista').value = nomeLista(); return; }
    enviar({ t: 'nomeLista', nome: v }); atualizarLista(idLista(), { nome: v });
    $('gLista').value = v; toast('Nome da lista salvo.');
  };
  $('gConv').onclick = () => {
    if (semAcesso()) { toast('Este celular perdeu o acesso a esta lista. Peça um convite novo a alguém da lista.'); return; }
    abrirConvidar();
  };
  $('gListas').onclick = e => {
    const b = e.target.closest('[data-lista]'); if (!b) return;
    const l = listas().find(x => x.id === b.dataset.lista);
    if (l && l.id !== idLista()) trocarPara(l);
  };
  // A tela de entrada toma o lugar do app; a folha de Ajustes fecha antes.
  const entrada = estado => { fecharFolha(); setTimeout(() => abrirEntrada(estado), 60); };
  const cheio = () => { if (listas().length < MAX_LISTAS) return false; toast('Este celular já guarda ' + MAX_LISTAS + ' listas. Saia de uma para entrar em outra.', null, null, { ms: 6000 }); return true; };
  $('gOutra').onclick = () => { if (!cheio()) entrada(apiConfig() ? 'codigo' : 'antigo'); };
  if ($('gCriar')) $('gCriar').onclick = () => { if (!cheio()) entrada('nova'); };
  if ($('gTirar')) $('gTirar').onclick = () => {
    pedir('Tirar o acesso dos outros celulares?', 'Todos os outros celulares saem desta lista e vão precisar de um convite novo. Use se um celular foi perdido ou se entrou alguém que não devia.', 'Tirar o acesso', async () => {
      toast('Tirando o acesso…');
      try {
        const r = await chamar('trocarChave', {}, { espera: 30000 });
        atualizarLista(idLista(), { k: String(r.k) });
        sincronizar();
        toast('Pronto. Só este celular continua na lista. Convide os outros de novo.', null, null, { ms: 6000 });
      } catch (e) {
        toast(e.codigo === 'rede' || e.codigo === 'demora' ? 'Sem internet agora. Tente de novo quando a conexão voltar.' : (e.message || 'Não deu certo. Tente de novo.'), null, null, { ms: 6000 });
      }
    }, true);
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
    const k = pendentes(), so = soEu(S.estado), idL = idLista();
    // Quem sai sendo a única pessoa não tem a quem pedir convite: o aviso diz isso, e não "só com convite novo".
    pedir('Sair de ' + nomeLista() + '?', (so
      ? 'Só você está nesta lista. Se este é o único celular com ela, ao sair ninguém mais consegue abrir a lista nem as compras guardadas. Antes de sair, toque em Convidar alguém e ponha outra pessoa (ou outro celular seu) na lista.'
        + (idL && idL !== '0' ? ' Se sair assim mesmo, anote antes a identificação da lista: ' + idL + '.' : '')
      : 'Este celular deixa de ver esta lista. Para voltar, só com convite novo.')
      + (k ? ` Há ${k} ${k > 1 ? 'alterações que ainda não subiram' : 'alteração que ainda não subiu'} e ${k > 1 ? 'serão perdidas' : 'será perdida'}.` : ''),
    so ? 'Sair assim mesmo' : 'Sair', async () => {
      // Avisa o servidor (o nome sai de "Pessoas" dos outros celulares) e sai; sem internet, sai do mesmo jeito.
      toast('Saindo…'); await avisarSaida(); sair(); location.reload();
    }, true);
  };
}

// Troca a lista aberta neste celular: tenta subir o que falta desta, grava qual abre e recarrega a página.
let trocando = false;
async function trocarPara(l) {
  if (trocando) return;
  trocando = true;
  toast('Trocando para ' + l.nome + '…');
  const sobra = navigator.onLine === false || semAcesso() ? pendentes() : await esvaziar(5000);
  trocando = false;
  const vai = () => { trocarLista(l.id); location.reload(); };
  if (sobra) pedir('Trocar mesmo assim?', `Há ${sobra} ${sobra > 1 ? 'alterações desta lista que ainda não subiram. Elas ficam guardadas e sobem' : 'alteração desta lista que ainda não subiu. Ela fica guardada e sobe'} quando houver internet.`, 'Trocar', vai);
  else vai();
}

// Com duas ou mais listas, quando a aberta não é a primeira do aparelho: um selo diz em qual a pessoa está.
function desenhaSelo() {
  const b = $('seloLista'); if (!b) return;
  const todas = listas(), id = idLista();
  const mostra = todas.length > 1 && todas[0].id !== id;
  b.hidden = !mostra;
  if (mostra) b.textContent = 'Você está em: ' + nomeLista() + ' · Trocar';
}

const aberto = () => $('sConfig').classList.contains('open');

export function abrirConfig(alvo) {
  desenha(); abrirFolha('sConfig');
  if (alvo && $(alvo)) setTimeout(() => { try { $(alvo).scrollIntoView({ block: 'start' }); } catch (_) {} }, 80);
}

export function iniciarConfig() {
  $('btnConfig').onclick = () => abrirConfig();
  $('seloLista').onclick = () => abrirConfig('gListasLbl');
  desenhaSelo();
  aoMudar(info => {
    if (info && info.origem === 'servidor') desenhaSelo();
    if (!aberto() || (info && (info.origem === 'presenca' || info.origem === 'status'))) return;
    confereFolha();
  });
}

// A ordem das seções, o nome da lista e as pessoas podem mudar no outro celular enquanto a folha está aberta.
// Com o cursor num campo, a folha não é redesenhada na hora (apagaria o que a pessoa digita): fica para quando o
// cursor sair do campo, e por isso a marca só anda quando a folha foi mesmo redesenhada.
let marcaFolha = '';
function confereFolha() {
  if (!aberto()) return;
  const nova = S.estado.secoes.join('|') + '#' + nomeLista() + '#' + (S.estado.pessoas || []).join('|');
  if (nova === marcaFolha) return;
  const foco = document.activeElement && /^(gNome|gLista)$/.test(document.activeElement.id);
  if (foco) { if ($('gSairNota')) $('gSairNota').textContent = notaSair(); return; }
  marcaFolha = nova;
  const y = $('gBody').scrollTop; desenha(); $('gBody').scrollTop = y;
}
