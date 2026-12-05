// Folha do item: nome, quantidade desta compra, de costume, unidade, preço, observação, seção, apagar.

import { $, esc, n2, parseN, ic, toast, abrirFolha, fecharFolha, uid8, adivinha, passo } from './util.js';
import { S, enviar } from './store.js';
import { apagar } from './ui-lista.js';
import { blocoDoItem } from './ui-sug.js';

let atual = null, secSel = 'Outros', unSel = 'un', secManual = false, ligado = false;
let padAntes = null;      // quantidade de costume de antes do toque em "Passar a ser o de costume" (para voltar atrás)

function desenhaUn() {
  $('iUn').innerHTML = S.estado.unidades.map(u => `<button type="button" aria-pressed="${u === unSel}" data-u="${esc(u)}">${esc(u)}</button>`).join('');
}
function desenhaSec() {
  const secs = S.estado.secoes.slice();
  if (secs.indexOf(secSel) < 0) secs.push(secSel);
  $('iSec').innerHTML = secs.map(s => `<button type="button" class="tile" aria-pressed="${s === secSel}" data-s="${esc(s)}">${ic(s)}<span>${esc(s)}</span></button>`).join('');
}

function salvar() {
  const nome = $('iNome').value.trim();
  if (!nome) { $('iNome').focus(); return; }
  const padrao = Math.max(0, parseN($('iPad').value) || 0);
  const q = parseN($('iQtd').value);
  const d = {
    nome, secao: secSel, un: unSel, padrao,
    qtd: atual ? Math.max(0, q == null ? padrao : q) : padrao,
    preco: parseN($('iPreco').value), obs: $('iObs').value.trim(),
  };
  const era = atual, id = atual ? atual.id : uid8();
  fecharFolha();
  enviar({ t: 'salvarItem', item: id, d });
  if (era) {
    const falta = $('iFalta').checked && d.qtd > 0;
    if (falta !== !!era.falta) enviar({ t: 'falta', item: id, valor: falta });
  } else toast(`${nome} entrou em ${secSel}.`);
}

function liga() {
  if (ligado) return;
  ligado = true;
  $('iUn').onclick = e => { const b = e.target.closest('[data-u]'); if (b) { unSel = b.dataset.u; desenhaUn(); } };
  $('iSec').onclick = e => {
    const b = e.target.closest('[data-s]'); if (!b) return;
    secSel = b.dataset.s; secManual = true; $('iAuto').hidden = true; desenhaSec();
  };
  $('iNome').addEventListener('input', () => {
    if (atual || secManual) return;
    const g = adivinha($('iNome').value, S.estado.itens, S.estado.pistas);
    if (g && g !== secSel) { secSel = g; desenhaSec(); }
    $('iAuto').hidden = !g;
  });
  $('iNome').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); salvar(); } });
  $('sItem').querySelectorAll('[data-step]').forEach(b => {
    b.onclick = () => {
      const inp = b.dataset.step === 'qtd' ? $('iQtd') : $('iPad');
      const v = parseN(inp.value) || 0;
      inp.value = n2(Math.max(0, Math.round((v + Number(b.dataset.d) * passo(unSel)) * 1000) / 1000));
      if (b.dataset.step === 'padrao' && !atual) $('iQtd').value = inp.value;
    };
  });
  // Sugestão de quantidade: os botões só preenchem os campos; quem grava é o Salvar.
  $('iSug').onclick = e => {
    const b = e.target.closest('[data-usar]'); if (!b) return;
    const v = n2(Number(b.dataset.v) || 0);
    if (b.dataset.usar === 'padrao') {
      if (padAntes == null) padAntes = $('iPad').value;
      $('iPad').value = v; $('iQtd').value = v;
    } else {
      // Mudou de ideia depois de "Passar a ser o de costume": a quantidade de costume volta a ser a de antes.
      if (padAntes != null) { $('iPad').value = padAntes; padAntes = null; }
      $('iQtd').value = v;
    }
    $('iSug').querySelectorAll('[data-usar]').forEach(x => { x.disabled = x === b; });
  };
  $('iOk').onclick = salvar;
  $('iDel').onclick = () => { const it = atual; fecharFolha(); if (it) apagar(it.id); };
}

// abrirItem(item) edita; abrirItem(null, {nome, qtd, un}) começa um item novo.
export function abrirItem(it, pre = {}) {
  liga();
  atual = it || null; padAntes = null;
  $('iTit').textContent = it ? 'Item' : 'Novo item';
  $('iNome').value = it ? it.nome : (pre.nome || '');
  $('iPad').value = n2(it ? it.padrao : (pre.qtd || 1));
  $('iQtd').value = n2(it ? it.qtd : (pre.qtd || 1));
  $('iPreco').value = it && it.preco ? it.preco.toFixed(2).replace('.', ',') : '';
  $('iObs').value = it ? (it.obs || '') : '';
  $('iFalta').checked = !!(it && it.falta);
  $('iAgoraBox').hidden = !it;
  $('iFaltaBox').hidden = !it || S.estado.aberta === false;
  $('iDel').hidden = !it;
  const sug = it ? blocoDoItem(it) : '';
  $('iSug').innerHTML = sug; $('iSug').hidden = !sug;
  unSel = it ? it.un : (pre.un || 'un');
  secSel = it ? it.secao : (adivinha(pre.nome || '', S.estado.itens, S.estado.pistas) || 'Outros');
  secManual = !!it; $('iAuto').hidden = true;
  desenhaUn(); desenhaSec();
  abrirFolha('sItem');
  if (!it) setTimeout(() => $('iNome').focus(), 330);
}
