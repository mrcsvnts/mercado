// Sugestões de quantidade na tela: o aviso no topo da compra do mês, a etiqueta na linha do item,
// a folha "Sugestões" (aceitar todas ou uma a uma) e o bloco na folha do item.
// A conta é de sugestao.js (pura), em cima do histórico guardado no aparelho por ui-hist.js: funciona sem internet.
// Nada é aplicado sozinho. Aceitar = op 'ajustar' (vale só nesta compra); a quantidade de costume só muda na folha do item.

import { $, esc, brl, qtxt, hojeISO, dataLonga, toast, abrirFolha, fecharFolha, pref, salvarPref, vibrar } from './util.js';
import { S, enviar, aoMudar } from './store.js';
import { sugerir, servidorSugere, MIN_MES } from './sugestao.js';
import { historicoGuardado, atualizarHistorico, aoMudarHistorico } from './ui-hist.js';
import { abrirCupom } from './ui-cupom.js';
import { ico } from './icones.js';

let memo = null, memoK = '';

// Ligadas? Servidor que entrega o tipo das compras + a chave "Sugerir quantidades" de Ajustes.
export const sugestoesLigadas = () => servidorSugere(S.base) && pref('sug', '1') !== '0';

// O resultado de sugerir() para a lista de agora (ou null: desligado, servidor antigo ou histórico ainda não baixado).
export function sugestaoAtual() {
  if (!sugestoesLigadas() || !S.carregado) return null;
  const H = historicoGuardado();
  if (!H) return null;
  const itens = S.estado.itens, hoje = hojeISO();
  const k = [H.hv, H.v, H.compras.length, H.itens.length, H.compras.map(c => c.tipo ? c.tipo[0] : '-').join(''), hoje,
    itens.map(i => i.id + ':' + i.padrao + i.un + (i.preco || '') + i.secao.length).join('|')].join('#');
  if (k !== memoK) { memoK = k; memo = sugerir(H, itens, hoje); }
  return memo;
}

const mexido = i => i.pego || i.falta || i.qtd !== i.padrao;
const compraDoMes = est => est.aberta !== false && est.modo !== 'rapida';

// As sugestões que ainda valem para a compra aberta: o item continua como a lista do mês o trouxe
// (quem já mexeu na quantidade ou pegou o item decidiu por conta própria).
function validas(est) {
  const R = sugestaoAtual();
  if (!R || R.nivel === 'aprendendo' || !compraDoMes(est)) return [];
  const por = {}; est.itens.forEach(i => { por[i.id] = i; });
  return R.lista.filter(s => { const i = por[s.id]; return i && !mexido(i); });
}

// "Agora não": o aviso some até o histórico mudar (a próxima compra do mês vem depois de uma compra finalizada).
const chaveVista = () => { const H = historicoGuardado(); return H ? String(H.hv) + ':' + H.compras.length : ''; };
const dispensada = () => pref('sugVista') === chaveVista() && chaveVista() !== '';

// Para a linha do item na lista: {q, texto} da sugestão de mudar a quantidade, {pular:true}, ou null.
export function dicaDaLinha(i, est) {
  if (!sugestoesLigadas() || dispensada() || mexido(i) || !compraDoMes(est)) return null;
  const R = sugestaoAtual(), s = R && R.nivel !== 'aprendendo' ? R.porItem[i.id] : null;
  if (!s || !s.muda) return null;
  if (s.tipo === 'pular') return { pular: true };
  if (s.tipo === 'mais' || s.tipo === 'menos') return { q: s.q, texto: qtxt(s.q, i.un) };
  return null;
}

// Quantas sugestões há para ver (para o link no fim da lista, depois de um "Agora não").
export const sugestoesParaVer = est => validas(est).length;

const plural = (n, um, varios) => n + ' ' + (n === 1 ? um : varios);
const aprendeu = R => `${plural(R.nMes, 'compra do mês guardada', 'compras do mês guardadas')} de ${MIN_MES}`;
// Já tem compras do mês que chegue, mas falta a nota de algum mês no meio: é isso que segura as sugestões.
const temFuro = R => R.nMes >= MIN_MES && R.furos.length > 0;
const furoTxt = R => `Parece faltar o cupom de algum mês entre ${dataLonga(R.furos[0].de)} e ${dataLonga(R.furos[0].ate)}`;
// "deve dar uns R$ …": só quando a maior parte da lista tem preço guardado (senão o número engana).
const semPrecoTxt = g => (g.semPreco ? plural(g.semPreco, 'item sem preço ficou de fora', 'itens sem preço ficaram de fora') : '');
const estimativaVale = g => g.sugerido > 0 && g.comPreco >= g.semPreco;

/* ---------- aviso no topo da compra do mês ---------- */
// quieto = já tem item pego (a pessoa está no mercado): o lembrete de "ainda aprendendo" sai da frente.
export function renderSugCard(est, quieto) {
  const el = $('sugCard'); if (!el) return;
  const R = sugestaoAtual();
  let h = '';
  if (R && compraDoMes(est)) {
    if (R.nivel === 'aprendendo') {
      if (!quieto) h = `<p class="note sug-nota">As quantidades são as de costume. ${temFuro(R) ? esc(furoTxt(R)) + ': com ele o app consegue sugerir as quantidades.' : 'O app ainda está aprendendo o que a casa gasta: ' + esc(aprendeu(R)) + '.'} <button type="button" class="lk-mini" id="sgAntigo">Subir cupom antigo</button></p>`;
    } else {
      const l = validas(est), mud = l.filter(s => s.tipo === 'mais' || s.tipo === 'menos').length;
      if (l.length && !dispensada()) {
        const tit = mud ? plural(mud, 'sugestão de quantidade', 'sugestões de quantidade') : plural(l.length, 'sugestão para esta compra', 'sugestões para esta compra');
        h = `<div class="banner ok">${ico('okCirc')}<span class="t">${esc(tit)}<small>Pelo que vocês levaram nas últimas ${R.nMes} compras do mês${estimativaVale(R.gasto) ? ' · deve dar uns ' + esc(brl(R.gasto.sugerido)) + (R.gasto.semPreco ? ' (' + esc(semPrecoTxt(R.gasto)) + ')' : '') : ''}.</small></span><button type="button" class="pill" id="sgVer">Ver</button></div>`;
      }
    }
  }
  if (el.innerHTML !== h) el.innerHTML = h;
  if ($('sgVer')) $('sgVer').onclick = abrirSugestoes;
  if ($('sgAntigo')) $('sgAntigo').onclick = () => abrirCupom();
}

/* ---------- lista fechada: quanto falta aprender, ou quanto deve dar a próxima ---------- */
export function notaFechada() {
  const R = sugestaoAtual();
  if (!R) return '';
  if (R.nivel === 'aprendendo') {
    return `<div class="warn sug-aprende">${temFuro(R)
      ? `${esc(furoTxt(R))}. Com ele o app consegue sugerir as quantidades.`
      : `O app está aprendendo o que vocês compram: ${esc(aprendeu(R))}. Com ${MIN_MES} ele começa a sugerir as quantidades. Os cupons dos meses passados também contam.`}`
      + '<button type="button" class="lk-mini" data-antigo>Subir cupom antigo</button></div>';
  }
  const g = R.gasto, partes = [];
  if (R.diasDesde != null) partes.push(`Faz ${plural(R.diasDesde, 'dia', 'dias')} da última compra do mês; vocês costumam ir a cada ${R.intervalo}.`);
  if (estimativaVale(g)) partes.push(`Pelos preços guardados, a próxima deve dar uns ${brl(g.sugerido)}${g.semPreco ? ' (' + semPrecoTxt(g) + ')' : ''}.`);
  return partes.length ? `<p class="note sug-nota">${esc(partes.join(' '))}</p>` : '';
}

/* ---------- aceitar ---------- */
function aplicar(lista, est) {
  const por = {}; est.itens.forEach(i => { por[i.id] = i; });
  const feitas = [];
  lista.forEach(s => {
    const i = por[s.id]; if (!i || i.qtd === s.q) return;
    feitas.push({ id: i.id, antes: i.qtd });
    enviar({ t: 'ajustar', item: i.id, qtd: s.q });
  });
  return feitas;
}
const desfazer = feitas => () => feitas.forEach(f => enviar({ t: 'ajustar', item: f.id, qtd: f.antes }));

// Toque na etiqueta "sugere 4" da linha: vale só nesta compra.
export function aplicarUma(id) {
  const est = S.estado, s = validas(est).find(x => x.id === id);
  if (!s) return;
  const f = aplicar([s], est);
  if (!f.length) return;
  vibrar(8);
  toast(`${s.nome}: ${qtxt(s.q, s.un)} nesta compra.`, 'Desfazer', desfazer(f));
}

/* ---------- folha "Sugestões" ---------- */
function linhaFolha(s, marcada) {
  const de = qtxt(s.costume, s.un), para = s.tipo === 'pular' ? 'fora desta vez' : qtxt(s.q, s.un);
  return `<label class="check"><input type="checkbox" data-sg="${esc(s.id)}" ${marcada ? 'checked' : ''}><span><b>${esc(s.nome)}</b>`
    + `<span class="num sug-q"> ${s.tipo === 'voltar' ? esc(para) : esc(de) + ' → ' + esc(para)}</span><small>${esc(s.motivo)}</small></span></label>`;
}

// Quanto a compra deve dar com as sugestões de 'ids' aplicadas (as outras ficam na quantidade de costume).
export function gastoCom(R, lista, ids, itens) {
  const preco = {}; itens.forEach(i => { preco[i.id] = i.preco; });
  let v = R.gasto.costume;
  lista.forEach(s => { if (ids.has(s.id) && preco[s.id] > 0) v += ((s.tipo === 'pular' ? 0 : s.q) - s.costume) * preco[s.id]; });
  return Math.round(v * 100) / 100;
}

export function abrirSugestoes() {
  const est = S.estado, R = sugestaoAtual(), l = validas(est);
  if (!R) return;
  const grupo = (tit, itens, marcada) => itens.length ? `<div class="lbl">${esc(tit)}</div><div class="form">${itens.map(s => linhaFolha(s, marcada)).join('')}</div>` : '';
  const g = R.gasto;
  let h = `<p class="note" style="margin-top:4px">Pelo que vocês levaram nas últimas ${R.nMes} compras do mês${R.diasDesde != null ? `. A última foi há ${plural(R.diasDesde, 'dia', 'dias')}; vocês costumam ir a cada ${R.intervalo}` : ''}.</p>`;
  if (R.furos.length) h += `<div class="warn laranja">${esc(furoTxt(R))}. Com ele as sugestões ficam melhores.</div>`;
  if (!l.length) h += '<p class="empty">Nenhuma sugestão agora: as quantidades de costume estão de acordo com o que vocês têm levado.</p>';
  h += grupo('Mudar a quantidade', l.filter(s => s.tipo === 'mais' || s.tipo === 'menos'), true);
  h += grupo('Talvez não precise desta vez', l.filter(s => s.tipo === 'pular'), false);
  h += grupo('Costumam levar e não está na lista do mês', l.filter(s => s.tipo === 'voltar'), false);
  // A conta acompanha as caixas marcadas: é o que o botão "Usar as marcadas" vai aplicar.
  const marcadas = () => new Set([...$('sgBody').querySelectorAll('[data-sg]')].filter(c => c.checked).map(c => c.dataset.sg));
  const ult = g.ultimas.filter(v => v > 0).map(v => brl(v));
  const gastoTxt = () => {
    const v = g.costume > 0 ? gastoCom(R, l, marcadas(), est.itens) : 0;
    return (v > 0 ? `Com as sugestões marcadas a compra deve dar uns ${brl(v)}${v !== g.costume ? ' (com as quantidades de costume, ' + brl(g.costume) + ')' : ''}, pelos preços guardados.${g.semPreco ? ' ' + semPrecoTxt(g).replace(/^./, c => c.toUpperCase()) + ' da conta.' : ''} ` : '')
      + (ult.length ? 'As últimas compras do mês ficaram em ' + ult.join(', ') + '.' : '');
  };
  if (g.costume > 0 || ult.length) h += '<p class="note" id="sgGasto"></p>';
  if (l.length) {
    h += '<button type="button" class="big" id="sgUsar">Usar as marcadas nesta compra</button><button type="button" class="big ghost" id="sgNao">Agora não</button>'
      + '<p class="note">Vale só para esta compra. Para mudar a quantidade de costume, abra o item.</p>';
  }
  $('sgBody').innerHTML = h;
  $('sgOk').hidden = !l.length;
  if ($('sgGasto')) { $('sgGasto').textContent = gastoTxt(); $('sgBody').onchange = () => { if ($('sgGasto')) $('sgGasto').textContent = gastoTxt(); }; }
  const usar = () => {
    const ids = marcadas();
    const f = aplicar(l.filter(s => ids.has(s.id)), S.estado);
    fecharFolha();
    if (!f.length) { toast('Nenhuma sugestão marcada.'); return; }
    vibrar(10);
    toast(f.length === 1 ? '1 quantidade ajustada nesta compra.' : `${f.length} quantidades ajustadas nesta compra.`, 'Desfazer', desfazer(f));
  };
  if ($('sgUsar')) $('sgUsar').onclick = usar;
  $('sgOk').onclick = usar;
  if ($('sgNao')) $('sgNao').onclick = () => {
    const antes = pref('sugVista', '');
    salvarPref('sugVista', chaveVista());
    fecharFolha();
    dispatchEvent(new Event('mercado:sug'));
    toast('Tudo bem: ficam as quantidades de costume. As sugestões continuam no fim da lista.', 'Desfazer', () => {
      salvarPref('sugVista', antes || null);
      dispatchEvent(new Event('mercado:sug'));
    });
  };
  abrirFolha('sSug');
}

/* ---------- bloco na folha do item ---------- */
// Devolve o HTML (ou '' para esconder). Os botões levam data-usar="qtd" | "padrao" e data-v com a quantidade.
// A sugestão é para a compra do mês: numa compra rápida o bloco não aparece; com a lista fechada não há "nesta compra".
export function blocoDoItem(it, est = S.estado) {
  const R = sugestaoAtual(), s = R && it ? R.porItem[it.id] : null;
  if (!s || (est.aberta !== false && est.modo === 'rapida')) return '';
  const aberta = compraDoMes(est);
  const recente = s.recente ? ` Vocês compraram ${esc(qtxt(s.recente.q, s.recente.un))} ${s.recente.dias <= 0 ? 'hoje' : 'há ' + plural(s.recente.dias, 'dia', 'dias')}, numa compra rápida.` : '';
  if (R.nivel === 'aprendendo') return `<p class="note sug-nota">Sugestão de quantidade: ${temFuro(R) ? esc(furoTxt(R).replace(/^P/, 'p')) + '. Com ele o app consegue sugerir.' : 'o app ainda está aprendendo (' + esc(aprendeu(R)) + ').'}${recente}</p>`;
  if (!s.muda) return s.motivo || recente ? `<p class="note sug-nota">${esc(s.motivo)}${recente}</p>` : '';
  const q = s.tipo === 'pular' ? 0 : s.q;
  return `<div class="warn sug-item"><b>Sugestão: ${s.tipo === 'pular' ? 'fora desta vez' : esc(qtxt(s.q, s.un))}</b> · ${esc(s.motivo)}${s.confianca ? ' (' + esc(s.confianca) + ')' : ''}${recente}`
    + '<div class="sug-b">' + (aberta ? `<button type="button" class="lk-mini" data-usar="qtd" data-v="${q}">Usar nesta compra</button>` : '')
    + (s.tipo !== 'voltar' && q > 0 ? `<button type="button" class="lk-mini" data-usar="padrao" data-v="${q}">Passar a ser o de costume</button>` : '') + '</div></div>';
}

/* ---------- início ---------- */
// redesenha: função da lista (o histórico chegou ou mudou → as sugestões mudam).
export function iniciarSugestoes(redesenha) {
  aoMudarHistorico(() => { memoK = ''; redesenha(); });
  aoMudar(info => { if (info && info.origem === 'servidor' && sugestoesLigadas()) atualizarHistorico(); });
  addEventListener('mercado:sug', () => { memoK = ''; redesenha(); });
  if (sugestoesLigadas()) atualizarHistorico();
}
