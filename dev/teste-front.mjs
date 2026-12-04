// Paridade cliente/servidor: o espelho do aparelho (app/js/ops.js) tem de dar o mesmo
// resultado que o servidor (Codigo.gs, rodando no servidor local) para as mesmas operações.
//   node dev/teste-front.mjs
// Sobe dev/servidor.js numa porta de teste, com dados limpos num arquivo temporário. Sem dependências.

import { spawn } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const { aplicarOp, retratoDaCompra } = await import(pathToFileURL(path.join(AQUI, '..', 'app', 'js', 'ops.js')).href);

const PORTA = 5198;
const BASE = 'http://127.0.0.1:' + PORTA;
const DADOS = path.join(os.tmpdir(), 'mercado-front-' + process.pid + '.json');

let passou = 0, falhou = 0;
function ok(cond, nome, detalhe) {
  if (cond) { passou++; console.log('  ok   ' + nome); }
  else { falhou++; console.log('  FALHOU  ' + nome + (detalhe ? '\n' + detalhe : '')); }
}

const uuid = () => crypto.randomUUID();
const hex8 = () => crypto.randomBytes(4).toString('hex');
let relogio = Date.now();
const op = (t, campos) => ({ id: uuid(), t, em: ++relogio, ...(campos || {}) });

async function api(corpo) {
  const r = await fetch(BASE + '/api', {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow',
    body: JSON.stringify({ k: 'dev', ...corpo }),
  });
  return r.json();
}

function sobeServidor() {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(AQUI, 'servidor.js'), '--porta=' + PORTA, '--dados=' + DADOS, '--limpar'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let saida = '';
    const t = setTimeout(() => { p.kill(); reject(new Error('O servidor não subiu em 10 s.\n' + saida)); }, 10000);
    p.stdout.on('data', d => { saida += d; if (/Servidor pronto/.test(saida)) { clearTimeout(t); resolve(p); } });
    p.stderr.on('data', d => { saida += d; });
    p.on('exit', c => { clearTimeout(t); reject(new Error('O servidor saiu (código ' + c + ').\n' + saida)); });
  });
}

// O que se compara de cada item. 'quando' vira "tem ou não tem" (os relógios são diferentes).
const itemCanon = i => ({
  id: String(i.id), secao: i.secao, nome: i.nome, padrao: i.padrao, un: i.un, qtd: i.qtd, pego: i.pego === true, por: i.por || '',
  quando: !!i.quando, ordem: i.ordem, preco: i.preco == null ? null : i.preco, obs: i.obs || '', falta: i.falta === true,
});
const itensCanon = e => e.itens.map(itemCanon).sort((a, b) => a.ordem - b.ordem || (a.id < b.id ? -1 : 1));
const ativCanon = e => (e.atividade || []).map(a => ({ q: a.q, t: a.t, n: a.n }));
const pendCanon = e => (e.pendentes || []).map(p => ({ url: p.url, chave: p.chave }));
const ultimaCanon = e => e.ultima ? { data: e.ultima.data, mercado: e.ultima.mercado, total: e.ultima.total, itens: e.ultima.itens, origem: e.ultima.origem } : null;

function diferencas(a, b) {
  const out = [];
  const ma = new Map(a.map(i => [i.id, i])), mb = new Map(b.map(i => [i.id, i]));
  for (const [id, x] of ma) {
    const y = mb.get(id);
    if (!y) { out.push('    só no cliente: ' + JSON.stringify(x)); continue; }
    const campos = Object.keys(x).filter(k => JSON.stringify(x[k]) !== JSON.stringify(y[k]));
    if (campos.length) out.push('    ' + x.nome + ' (' + id + '): ' + campos.map(k => k + ' cliente=' + JSON.stringify(x[k]) + ' servidor=' + JSON.stringify(y[k])).join('; '));
  }
  for (const [id, y] of mb) if (!ma.has(id)) out.push('    só no servidor: ' + JSON.stringify(y));
  return out.join('\n');
}

async function testes() {
  // Estado de partida: o que o servidor manda na primeira sincronização.
  let r = await api({ acao: 'sync', quem: 'Ana', v: -1, ops: [] });
  ok(r.ok === true && r.estado && Array.isArray(r.estado.itens) && r.estado.itens.length > 5, 'primeira sincronização devolve o estado com os itens');
  let local = r.estado;
  let v = r.v;
  const id = nome => { const i = local.itens.find(x => x.nome === nome); if (!i) throw new Error('item de teste não existe: ' + nome); return i.id; };

  // Manda as ops ao servidor, aplica as mesmas no espelho e compara.
  // opc: {ultima:false} não compara "última compra" nem os mercados (o espelho não mexe neles ao excluir compra;
  // o app recebe os dois do servidor na resposta).
  async function passo(nome, quem, ops, opc = {}) {
    const resp = await api({ acao: 'sync', quem, v, ops });
    if (!resp.ok || !resp.estado) { ok(false, nome, '    resposta do servidor: ' + JSON.stringify(resp).slice(0, 300)); return resp; }
    v = resp.v;
    const feitos = new Set(resp.feitos || []);
    ok(ops.every(o => feitos.has(o.id)), nome + ' — todas as ops voltaram em "feitos"');
    ops.forEach(o => { local = aplicarOp(local, o, quem); });
    const a = itensCanon(local), b = itensCanon(resp.estado);
    ok(JSON.stringify(a) === JSON.stringify(b), nome + ' — itens iguais', diferencas(a, b));
    const iguais = (x, y, o_que) => ok(JSON.stringify(x) === JSON.stringify(y), nome + ' — ' + o_que, '    cliente:  ' + JSON.stringify(x) + '\n    servidor: ' + JSON.stringify(y));
    iguais(local.aberta, resp.estado.aberta, 'lista aberta/fechada igual');
    iguais(local.modo === 'rapida' ? 'rapida' : 'completa', resp.estado.modo, 'modo da lista igual');
    iguais(local.secoes, resp.estado.secoes, 'ordem das seções igual');
    iguais(pendCanon(local), pendCanon(resp.estado), 'cupons pendentes iguais');
    iguais(ativCanon(local), ativCanon(resp.estado), 'atividade igual');
    if (opc.ultima !== false) iguais(ultimaCanon(local), ultimaCanon(resp.estado), 'última compra igual');
    if (opc.ultima !== false) iguais((local.mercados || []).slice().sort(), (resp.estado.mercados || []).slice().sort(), 'mercados iguais');
    if (opc.avisos != null) ok((resp.avisos || []).length === opc.avisos, nome + ' — ' + opc.avisos + ' aviso(s) do servidor');
    local = resp.estado;   // como o app: o estado do servidor vira a base (uma divergência não contamina os passos seguintes)
    return resp;
  }

  console.log('\nMarcar e conflito');
  await passo('Ana pega Arroz', 'Ana', [op('marcar', { item: id('Arroz'), valor: true })]);
  await passo('Bia tenta pegar Arroz (conflito)', 'Bia', [op('marcar', { item: id('Arroz'), valor: true })], { avisos: 1 });
  await passo('Ana marca Arroz de novo (nada muda)', 'Ana', [op('marcar', { item: id('Arroz'), valor: true })], { avisos: 0 });
  await passo('Bia solta o Arroz da Ana', 'Bia', [op('marcar', { item: id('Arroz'), valor: false })]);
  await passo('Bia solta o que não está pego (nada muda)', 'Bia', [op('marcar', { item: id('Café'), valor: false })]);
  await passo('lote: Bia pega três', 'Bia', [
    op('marcar', { item: id('Arroz'), valor: true }), op('marcar', { item: id('Café'), valor: true }), op('marcar', { item: id('Atum'), valor: true }),
  ]);
  await passo('item que não existe não derruba o lote', 'Ana', [
    op('marcar', { item: 'naoexist', valor: true }), op('marcar', { item: id('Trigo'), valor: true }), op('remover', { item: 'naoexist' }),
    op('ajustar', { item: 'naoexist', qtd: 3 }), op('falta', { item: 'naoexist', valor: true }),
  ]);

  console.log('\nNão tinha');
  await passo('falta em item pego desmarca', 'Ana', [op('falta', { item: id('Trigo'), valor: true })]);
  await passo('falta em item solto', 'Bia', [op('falta', { item: id('Sardinha'), valor: true })]);
  await passo('tinha, sim', 'Bia', [op('falta', { item: id('Sardinha'), valor: false })]);
  await passo('marcar limpa a falta', 'Ana', [op('marcar', { item: id('Trigo'), valor: true })]);
  await passo('falta em item pego por outra pessoa', 'Ana', [op('falta', { item: id('Atum'), valor: true })]);

  console.log('\nAjustar');
  await passo('quantidade', 'Ana', [op('ajustar', { item: id('Fubá'), qtd: 2.5 })]);
  await passo('quantidade zero desmarca', 'Bia', [op('ajustar', { item: id('Café'), qtd: 0 })]);
  await passo('quantidade negativa vira zero', 'Bia', [op('ajustar', { item: id('Gelatina'), qtd: -3 })]);
  await passo('quantidade vazia não mexe', 'Bia', [op('ajustar', { item: id('Fubá'), qtd: '' })]);
  await passo('preço e observação', 'Ana', [op('ajustar', { item: id('Arroz'), preco: 6.49, obs: '  Tio João 5 kg  ' })]);
  await passo('preço em texto e observação longa', 'Ana', [op('ajustar', { item: id('Fubá'), preco: '3.2', obs: 'x'.repeat(120) })]);
  await passo('preço vazio limpa', 'Ana', [op('ajustar', { item: id('Fubá'), preco: '' })]);
  await passo('preço null limpa; observação vazia limpa', 'Ana', [op('ajustar', { item: id('Arroz'), preco: null, obs: '' })]);
  await passo('observação com "=" ou "+" na frente e espaços no meio', 'Ana', [op('ajustar', { item: id('Fubá'), obs: ' =SOMA(1;2)   x ' }), op('ajustar', { item: id('Trigo'), obs: '++ barato' })]);
  await passo('observação que parece data ou número', 'Ana', [op('ajustar', { item: id('Fubá'), obs: '1/2' }), op('ajustar', { item: id('Trigo'), obs: '5,50' })]);
  await passo('preço de volta', 'Ana', [op('ajustar', { item: id('Arroz'), preco: 6.49 }), op('ajustar', { item: id('Trigo'), preco: 4 })]);

  console.log('\nSalvar item');
  const novo1 = hex8(), novo2 = hex8(), novo3 = hex8();
  await passo('item novo completo', 'Ana', [op('salvarItem', { item: novo1, d: { nome: 'Alcatra', secao: 'Carnes, aves e peixes', padrao: 2, un: 'kg', qtd: 2, preco: 39.9, obs: 'em bife' } })]);
  await passo('item novo com nome sujo, seção e unidade inválidas', 'Bia', [op('salvarItem', { item: novo2, d: { nome: '  Papel   alumínio  ', secao: 'Não existe', padrao: 1, un: 'rolo', preco: null, obs: '' } })]);
  await passo('item novo sem nome é ignorado', 'Bia', [op('salvarItem', { item: hex8(), d: { nome: '   ', secao: 'Outros', padrao: 1, un: 'un' } })]);
  await passo('item novo com "=" no nome; e nome que é só "="', 'Bia', [
    op('salvarItem', { item: hex8(), d: { nome: '=Leite  de coco', secao: 'Mercearia', padrao: 1, un: 'un', obs: '=x' } }),
    op('salvarItem', { item: hex8(), d: { nome: ' =+ ', secao: 'Outros', padrao: 1, un: 'un' } }),
  ]);
  await passo('item novo só com nome', 'Bia', [op('salvarItem', { item: novo3, d: { nome: 'Vela' } })]);
  await passo('editar sem qtd/preço/obs mantém os três', 'Bia', [op('salvarItem', { item: novo1, d: { nome: 'Alcatra em bife', secao: 'Carnes, aves e peixes', padrao: 3, un: 'kg' } })]);
  await passo('editar com tudo (como a folha do item manda)', 'Ana', [op('salvarItem', { item: novo1, d: { nome: 'Alcatra', secao: 'Congelados', padrao: 1, un: 'pct', qtd: 4, preco: null, obs: '' } })]);
  await passo('pegar e editar com qtd 0 desmarca', 'Ana', [
    op('marcar', { item: novo1, valor: true }),
    op('salvarItem', { item: novo1, d: { nome: 'Alcatra', secao: 'Congelados', padrao: 1, un: 'pct', qtd: 0, preco: '12,5', obs: 'x' } }),
  ]);
  await passo('editar com preço vazio limpa o preço', 'Ana', [op('salvarItem', { item: novo1, d: { nome: 'Alcatra', secao: 'Congelados', padrao: 1, un: 'pct', qtd: 1, preco: '' } })]);
  await passo('remover', 'Bia', [op('remover', { item: novo3 })]);
  await passo('criar, pegar e ajustar no mesmo lote', 'Bia', (() => {
    const n = hex8();
    return [op('salvarItem', { item: n, d: { nome: 'Guardanapo', secao: 'Limpeza', padrao: 2, un: 'pct', qtd: 2, preco: 3.5, obs: '' } }),
      op('marcar', { item: n, valor: true }), op('ajustar', { item: n, qtd: 3 })];
  })());

  console.log('\nSeções e cupons guardados');
  {
    const ordem = local.secoes.slice().reverse();
    await passo('ordem invertida', 'Ana', [op('secoes', { ordem })]);
    await passo('ordem com nome desconhecido, repetido e faltando', 'Ana', [op('secoes', { ordem: ['Frutas', 'Inventada', 'Frutas', 'Bebidas'] })]);
  }
  const chave44 = '2' + '6'.repeat(43);
  const url1 = 'http://nfce.sefaz.pe.gov.br/nfce/consulta?p=' + chave44 + '|2|1|1|ABCDEF';
  await passo('guardar cupom', 'Ana', [op('guardarCupom', { url: url1 })]);
  await passo('guardar o mesmo cupom de novo (não duplica)', 'Bia', [op('guardarCupom', { url: 'http://nfce.sefaz.pe.gov.br/nfce/consulta?p=' + chave44 + '|2|1|9|ZZZ' }), op('guardarCupom', { url: '   ' })]);
  await passo('descartar cupom', 'Bia', [op('descartarPendente', { url: url1 })]);
  await passo('link que não é da SEFAZ-PE não fica guardado', 'Bia', [
    op('guardarCupom', { url: 'https://evil.example/x?sefaz.pe.gov.br&p=' + chave44 }), op('guardarCupom', { url: 'https://sefaz.pe.gov.br.evil.example/?p=' + chave44 }),
    op('guardarCupom', { url: 'https://a@evil.example/#sefaz.pe.gov.br' }),
  ]);

  console.log('\nFinalizar, limpar, abrir e fechar');
  await passo('finalizar com itens pegos (total = soma dos preços)', 'Ana', [op('finalizar', { compra: hex8(), info: { data: '2025-03-10', mercado: '  Mercado do Bairro  ', total: '' } })]);
  await passo('finalizar sem nada pego: aviso e nada muda', 'Ana', [op('finalizar', { compra: hex8(), info: { data: '2025-03-11', mercado: 'Outro', total: 10 } })], { avisos: 1 });
  await passo('abrir lista', 'Bia', [op('abrirLista')]);
  await passo('pegar, faltar e ajustar na lista nova', 'Bia', [
    op('marcar', { item: id('Arroz'), valor: true }), op('marcar', { item: id('Café'), valor: true }),
    op('falta', { item: id('Atum'), valor: true }), op('ajustar', { item: id('Arroz'), qtd: 5, obs: 'integral' }),
  ]);
  await passo('limpar', 'Ana', [op('limpar')]);
  await passo('pegar de novo e fechar a lista', 'Ana', [op('marcar', { item: id('Arroz'), valor: true }), op('fecharLista')]);
  await passo('abrir, pegar e finalizar com total informado, no mesmo lote', 'Bia', [
    op('abrirLista'), op('marcar', { item: id('Arroz'), valor: true }), op('marcar', { item: id('Trigo'), valor: true }),
    op('falta', { item: id('Trigo'), valor: true }), op('marcar', { item: id('Fubá'), valor: true }),
    op('finalizar', { compra: 'abcd1234', info: { data: '2025-03-12', mercado: 'Atacado', total: 87.456 } }),
  ]);
  await passo('abrir a lista depois de finalizar', 'Bia', [op('abrirLista')]);
  await passo('excluir compra (o espelho não muda nada)', 'Ana', [op('excluirCompra', { compra: 'abcd1234' })], { ultima: false });
  await passo('operação desconhecida é ignorada', 'Ana', [op('inventada', { item: id('Arroz') })], { ultima: false });

  console.log('\nCompra rápida');
  const it = nome => local.itens.find(i => i.nome === nome);
  await passo('fechar a lista do mês', 'Ana', [op('fecharLista')]);
  await passo('abrir compra rápida', 'Ana', [op('abrirLista', { modo: 'rapida' })]);
  ok(local.aberta === true && local.modo === 'rapida' && local.itens.every(i => i.qtd === 0 && !i.pego && !i.falta && i.obs === ''), 'compra rápida abre vazia: tudo com quantidade 0');
  ok(local.atividade[0].t === 'abriu' && local.atividade[0].n === 'compra rápida', 'atividade: abriu uma compra rápida');
  await passo('Ana põe Tomate e Cebola e pega o Tomate', 'Ana', [
    op('ajustar', { item: id('Tomate'), qtd: 1 }), op('ajustar', { item: id('Cebola'), qtd: 2 }), op('marcar', { item: id('Tomate'), valor: true }),
  ]);
  await passo('Bia pega a Cebola, põe Arroz com observação e Café que não tinha', 'Bia', [
    op('marcar', { item: id('Cebola'), valor: true }), op('ajustar', { item: id('Arroz'), qtd: 3, obs: 'integral' }),
    op('ajustar', { item: id('Café'), qtd: 1 }), op('falta', { item: id('Café'), valor: true }),
  ]);
  const pilha = hex8();
  await passo('item novo na compra rápida entra com quantidade de costume 0', 'Bia', [op('salvarItem', { item: pilha, d: { nome: 'Pilha', secao: 'Outros', padrao: 0, un: 'un', qtd: 2, preco: null, obs: '' } })]);
  ok(it('Pilha').padrao === 0 && it('Pilha').qtd === 2, 'Pilha: de costume 0, nesta compra 2');

  console.log('\nFechar e desfazer (restaurar)');
  {
    const antes = JSON.stringify(itensCanon(local));
    const retrato = retratoDaCompra(local);
    ok(retrato.modo === 'rapida' && retrato.itens.length === 5, 'o retrato leva só os 5 itens da compra', '    veio ' + JSON.stringify(retrato).slice(0, 300));
    await passo('fechar com itens pegos por duas pessoas', 'Ana', [op('fecharLista')]);
    ok(local.aberta === false && local.modo !== 'rapida' && local.itens.every(i => !i.pego), 'fechou e voltou ao modo normal');
    const desfaz = op('restaurar', retrato);
    await passo('desfazer: restaurar devolve a compra', 'Ana', [desfaz]);
    ok(JSON.stringify(itensCanon(local)) === antes, 'itens, quem pegou, quantidades, observação e falta voltaram como estavam', diferencas(JSON.parse(antes), itensCanon(local)));
    ok(local.aberta === true && local.modo === 'rapida', 'a lista reabriu como compra rápida');
    ok(it('Tomate').por === 'Ana' && it('Cebola').por === 'Bia' && it('Arroz').obs === 'integral' && it('Café').falta === true && it('Pilha').qtd === 2, 'cada um continua dono do que pegou');
    ok(local.atividade[0].t === 'reabriu', 'atividade: reabriu');
    // A mesma op de novo (reenvio) e outra 'restaurar' com a lista já aberta: nada muda.
    const rep = await api({ acao: 'sync', quem: 'Ana', v, ops: [desfaz] });
    ok(rep.ok && (rep.feitos || []).includes(desfaz.id) && !rep.estado, 'restaurar reenviada (mesmo id) não é aplicada de novo');
    await passo('outra restaurar com a lista aberta não mexe em nada', 'Bia', [op('restaurar', { modo: 'completa', itens: [] })]);
    ok(JSON.stringify(itensCanon(local)) === antes && local.modo === 'rapida', 'a lista aberta fica como estava');
    await passo('fechar e restaurar no mesmo lote (feito sem internet)', 'Bia', [op('fecharLista'), op('restaurar', retratoDaCompra(local))]);
    ok(JSON.stringify(itensCanon(local)) === antes && local.modo === 'rapida' && local.aberta === true, 'o lote fecha e devolve tudo');
    // Como o app manda: 'restaurar' aponta (campo 'de') para a op fecharLista que está desfazendo.
    const f1 = op('fecharLista');
    await passo('fechar e restaurar apontando para o fechar (campo "de")', 'Ana', [f1, op('restaurar', { de: f1.id, ...retratoDaCompra(local) })]);
    ok(JSON.stringify(itensCanon(local)) === antes && local.modo === 'rapida' && local.aberta === true, 'com "de" o lote também devolve tudo');
    const f2 = op('fecharLista');
    await passo('fechar, e depois restaurar com "de" em outro lote', 'Bia', [f2]);
    await passo('…o restaurar chega no lote seguinte', 'Bia', [op('restaurar', { de: f2.id, ...retratoDaCompra({ ...local, modo: 'rapida', itens: JSON.parse(antes) }) })]);
    ok(JSON.stringify(itensCanon(local)) === antes && local.modo === 'rapida' && local.aberta === true, 'em lotes separados também devolve tudo');
    // O fechar que já encontrou a lista fechada (o outro fechou ou finalizou antes): o desfazer dele não reabre nada.
    const foto = retratoDaCompra(local);
    await passo('o outro celular fecha antes', 'Bia', [op('fecharLista')]);
    const f3 = op('fecharLista');
    await passo('fechar o que já estava fechado + restaurar com "de" não reabre', 'Ana', [f3, op('restaurar', { de: f3.id, ...foto })]);
    ok(local.aberta === false && local.itens.every(i => !i.pego && i.qtd === i.padrao), 'a lista continua fechada e zerada');
    await passo('sem "de", o restaurar com a lista fechada devolve o retrato da op', 'Ana', [op('restaurar', foto)]);
    ok(JSON.stringify(itensCanon(local)) === antes && local.modo === 'rapida' && local.aberta === true, 'compra de volta para os próximos passos');
  }

  console.log('\nItem fora da compra não é marcado');
  {
    const fora = local.itens.find(i => i.qtd === 0 && !i.pego);
    await passo('marcar item com quantidade 0 (tela atrasada): aviso e nada muda', 'Bia', [op('marcar', { item: fora.id, valor: true })], { avisos: 1 });
    ok(!local.itens.find(i => i.id === fora.id).pego, 'o item continua fora da compra e sem dono');
  }

  console.log('\nLimpar, trazer a lista do mês e finalizar a compra rápida');
  await passo('limpar numa compra rápida esvazia a compra', 'Ana', [op('limpar')]);
  ok(local.aberta === true && local.modo === 'rapida' && local.itens.every(i => i.qtd === 0 && !i.pego && !i.falta && i.obs === ''), 'continua compra rápida, vazia (não traz a lista do mês)');
  await passo('põe Tomate, pega, tira a Cebola e traz a lista do mês', 'Ana', [
    op('ajustar', { item: id('Tomate'), qtd: 4, obs: 'maduro' }), op('marcar', { item: id('Tomate'), valor: true }),
    op('ajustar', { item: id('Cebola'), qtd: 2 }), op('ajustar', { item: id('Cebola'), qtd: 0 }),
    op('abrirLista', { manter: true }),
  ]);
  ok(local.modo !== 'rapida' && it('Tomate').pego && it('Tomate').por === 'Ana' && it('Tomate').qtd === 4 && it('Tomate').obs === 'maduro', 'trazer a lista do mês preserva o que já estava na compra');
  ok(it('Arroz').qtd === it('Arroz').padrao && it('Cebola').qtd === it('Cebola').padrao && it('Pilha').qtd === 0, 'o resto volta à quantidade de costume (Pilha, de costume 0, fica de fora)');
  await passo('abrirLista com manter na lista do mês já aberta não faz nada', 'Bia', [op('ajustar', { item: id('Cebola'), qtd: 0 }), op('abrirLista', { manter: true })]);
  ok(it('Cebola').qtd === 0 && it('Tomate').pego, 'o que estava "fora desta vez" continua fora');
  await passo('abrirLista com manter que chega com a lista fechada não reabre nada', 'Ana', [op('fecharLista'), op('abrirLista', { manter: true })]);
  ok(local.aberta === false && local.atividade[0].t === 'fechou', 'a lista continua fechada');
  await passo('…nem depois de a compra ter sido finalizada pelo outro', 'Ana', [
    op('abrirLista', { modo: 'rapida' }), op('ajustar', { item: id('Tomate'), qtd: 1 }), op('marcar', { item: id('Tomate'), valor: true }),
    op('finalizar', { compra: hex8(), info: { data: '2025-03-19', mercado: 'Feira', total: 3 } }), op('abrirLista', { manter: true }),
  ]);
  ok(local.aberta === false && local.ultima.mercado === 'Feira', 'finalizada e fechada; o "trazer a lista do mês" atrasado não abriu a lista do mês');
  await passo('compra rápida: pôr, pegar e finalizar', 'Bia', [
    op('abrirLista', { modo: 'rapida' }), op('ajustar', { item: id('Tomate'), qtd: 2, preco: 5 }), op('ajustar', { item: id('Cebola'), qtd: 1 }),
    op('marcar', { item: id('Tomate'), valor: true }),
    op('finalizar', { compra: hex8(), info: { data: '2025-03-20', mercado: 'Feira', total: '' } }),
  ]);
  ok(local.aberta === false && local.modo !== 'rapida' && local.ultima.itens === 1 && local.ultima.total === 10, 'finalizar a compra rápida registra só o que foi pego e volta ao modo normal');
  ok(local.itens.every(i => i.qtd === i.padrao), 'depois de finalizar cada item volta à quantidade de costume');
  await passo('cliente antigo: abrirLista sem modo, com uma compra rápida aberta', 'Ana', [op('abrirLista', { modo: 'rapida' }), op('ajustar', { item: id('Tomate'), qtd: 1 }), op('abrirLista')]);
  ok(local.aberta && local.modo !== 'rapida' && local.itens.every(i => i.qtd === i.padrao && !i.pego), 'abre a lista do mês inteira, zerada');
  await passo('restaurar com item que não existe mais e campos estranhos', 'Ana', [op('fecharLista'), op('restaurar', { modo: 'completa', itens: [
    { id: 'naoexist', qtd: 3, pego: true, por: 'Ana' }, null, 'x',
    { id: id('Arroz'), qtd: -2, pego: true, por: 'Ana', obs: ' =x ', falta: true },
    { id: id('Fubá'), pego: true, por: '  Nome   muito comprido demais para caber  ', quando: 'ontem', falta: true },
    { id: id('Trigo'), qtd: '2.5', pego: 'sim', falta: true, obs: 'y'.repeat(100) },
  ] })]);
  ok(it('Arroz').qtd === 0 && !it('Arroz').pego && it('Arroz').por === '' && it('Fubá').pego && !it('Fubá').falta && it('Fubá').por.length <= 20 && it('Trigo').qtd === 2.5 && !it('Trigo').pego && it('Trigo').falta, 'restaurar limpa o que recebe como as outras ops');
  await passo('volta ao normal', 'Ana', [op('limpar')]);

  console.log('\nReenvio');
  {
    const o = op('marcar', { item: id('Café'), valor: true });
    await passo('primeira vez', 'Ana', [o], { ultima: false });
    const antes = JSON.stringify(itensCanon(local));
    const resp = await api({ acao: 'sync', quem: 'Bia', v, ops: [o] });
    ok(resp.ok && (resp.feitos || []).includes(o.id), 'op repetida volta em "feitos"');
    const est = resp.estado || (await api({ acao: 'sync', quem: 'Bia', v: -1, ops: [] })).estado;
    ok(JSON.stringify(itensCanon(est)) === antes, 'op repetida (mesmo id, outra pessoa) não é aplicada de novo');
  }

  console.log('\nItem pego sem dono (marcado pelo app antigo)');
  {
    const cafe = id('Café');
    const semDono = { ...local, itens: local.itens.map(i => (i.id === cafe ? { ...i, pego: true, por: '' } : i)) };
    const depois = aplicarOp(semDono, op('marcar', { item: cafe, valor: true }), 'Ana');
    ok(depois.itens.find(i => i.id === cafe).por === '', 'o espelho não troca o dono de item pego sem dono (o servidor avisa o conflito)');
  }
}

// O motor (app/js/store.js) de verdade, com o mínimo de navegador de mentira, contra o servidor local.
async function testesDoMotor() {
  console.log('\nMotor offline (store.js)');
  const mem = new Map();
  const poe = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  poe('localStorage', { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => { mem.set(k, String(v)); }, removeItem: k => { mem.delete(k); } });
  poe('document', { hidden: false, addEventListener() {} });
  poe('addEventListener', () => {});
  poe('location', { href: BASE + '/' });
  mem.set('mercado:conexao', JSON.stringify({ u: '/api', k: 'dev' }));
  mem.set('mercado:eu', 'Maria   Aparecida Santos Silva');     // nome antigo, fora da regra do servidor
  // Rede de mentira: 'perder' respostas chegam ao servidor mas não voltam.
  const fetchReal = globalThis.fetch; let perder = 0;
  globalThis.fetch = async (...a) => { const r = await fetchReal(...a); if (perder > 0) { perder--; throw new Error('resposta perdida'); } return r; };
  const dorme = ms => new Promise(r => setTimeout(r, ms));
  const ate = async (cond, ms) => { const fim = Date.now() + ms; while (Date.now() < fim) { if (cond()) return true; await dorme(50); } return cond(); };
  try {
    const st = await import(pathToFileURL(path.join(AQUI, '..', 'app', 'js', 'store.js')).href);
    ok(st.eu() === 'Maria Aparecida Sant', 'nome guardado é cortado como no servidor (20, espaços juntos)', '    veio ' + JSON.stringify(st.eu()));
    st.iniciar();
    ok(await ate(() => st.S.carregado, 5000), 'o motor carrega o estado');
    ok(st.S.base.sabeModo === true && st.S.base.modo === 'completa', 'o motor sabe que o servidor conhece a compra rápida');
    const item = () => st.S.estado.itens.find(i => i.nome === 'Arroz');
    const idA = item().id;

    // Marcar com nome comprido: o servidor grava o mesmo nome que o app usa.
    if (item().pego) { st.enviar({ t: 'marcar', item: idA, valor: false }); await ate(() => st.pendentes() === 0, 5000); }
    st.enviar({ t: 'marcar', item: idA, valor: true });
    await ate(() => st.pendentes() === 0, 5000);
    ok(st.S.base.itens.find(i => i.id === idA).por === st.eu(), 'o que eu pego volta do servidor com o meu nome');
    ok(typeof st.S.base.presenca[st.eu()] === 'number', 'a presença tem o meu nome');

    // Toque no + com a resposta anterior perdida: o segundo toque não pode sumir.
    const q0 = item().qtd;
    perder = 1;
    st.enviar({ t: 'ajustar', item: idA, qtd: q0 + 1 });
    await ate(() => perder === 0, 5000); await dorme(100);       // o servidor aplicou; a resposta não chegou
    ok(st.pendentes() === 1, 'a op sem resposta continua na fila');
    st.enviar({ t: 'ajustar', item: idA, qtd: q0 + 2 });           // segundo toque, durante a espera para tentar de novo
    ok(st.pendentes() === 2 && item().qtd === q0 + 2, 'o segundo toque vira outra op (não é fundido na que já saiu)');
    await ate(() => st.pendentes() === 0, 8000);
    ok(st.pendentes() === 0 && st.S.base.itens.find(i => i.id === idA).qtd === q0 + 2, 'depois da sincronia vale o segundo toque', '    veio ' + st.S.base.itens.find(i => i.id === idA).qtd + ', esperava ' + (q0 + 2));

    // Toques seguidos que ainda não saíram continuam virando uma op só.
    const antes = st.pendentes();
    st.enviar({ t: 'ajustar', item: idA, qtd: q0 + 3 }); st.enviar({ t: 'ajustar', item: idA, qtd: q0 + 4 });
    ok(st.pendentes() === antes + 1, 'dois toques seguidos antes do envio viram uma op só');
    await ate(() => st.pendentes() === 0, 5000);
    ok(st.S.base.itens.find(i => i.id === idA).qtd === q0 + 4, 'e vale o último');

    // Resposta atrasada (versão mais antiga) não substitui o estado mais novo.
    const vAgora = st.S.base.v;
    st.substituirEstado({ ...st.S.base, v: vAgora - 1, itens: [] });
    ok(st.S.base.v === vAgora && st.S.base.itens.length > 0, 'estado com versão mais antiga é ignorado');

    // Outra aba gravou uma op na fila: esta não apaga a da outra ao gravar a sua.
    const alheia = { id: uuid(), em: Date.now(), t: 'ajustar', item: idA, obs: 'da outra aba' };
    mem.set('mercado:fila', JSON.stringify([alheia]));
    st.enviar({ t: 'ajustar', item: idA, preco: 9.99 });
    const disco = JSON.parse(mem.get('mercado:fila'));
    ok(disco.length === 2 && disco[0].id === alheia.id, 'a fila guardada por outra aba é preservada');
    await ate(() => st.pendentes() === 0, 5000);
    const fim = st.S.base.itens.find(i => i.id === idA);
    ok(fim.obs === 'da outra aba' && fim.preco === 9.99, 'e as duas ops chegam ao servidor');

    // Fechar + Desfazer: o estado que volta do servidor não é "novidade do outro celular".
    st.enviar({ t: 'abrirLista' });
    await ate(() => st.pendentes() === 0, 5000);
    const outro = st.S.estado.itens.filter(i => i.id !== idA && i.qtd > 0);
    const infos = [];
    const larga = st.aoMudar(i => { if (i && i.origem === 'servidor') infos.push(i); });
    await api({ acao: 'sync', quem: 'Bia', v: 0, ops: [op('marcar', { item: outro[0].id, valor: true }), op('falta', { item: outro[1].id, valor: true })] });
    ok(await ate(() => infos.some(i => i.pegos.length === 1) && infos.some(i => i.faltas.length === 1), 8000), 'o que a Bia pega ou não acha chega como novidade');
    infos.length = 0;
    const foto = retratoDaCompra(st.S.estado);
    const fechou = st.enviar({ t: 'fecharLista' });
    await ate(() => st.pendentes() === 0, 5000);
    st.enviar({ t: 'restaurar', de: fechou.id, modo: foto.modo, itens: foto.itens });
    ok(st.S.estado.aberta === true && st.S.estado.itens.find(i => i.id === outro[0].id).por === 'Bia', 'o Desfazer reabre na hora, na tela, com o item da Bia');
    await ate(() => st.pendentes() === 0, 5000);
    const volta = st.S.base;
    ok(volta.aberta === true && volta.itens.find(i => i.id === outro[0].id).por === 'Bia' && volta.itens.find(i => i.id === outro[1].id).falta === true, 'e o servidor confirma a lista como estava');
    ok(infos.length > 0 && infos.every(i => !i.pegos.length && !i.faltas.length), 'fechar e desfazer não disparam "Bia pegou…" nem "Não tinha…"', '    veio ' + JSON.stringify(infos.map(i => [i.pegos.length, i.faltas.length])));
    larga();
    st.sair();
  } finally { globalThis.fetch = fetchReal; }
}

let servidor = null;
try {
  servidor = await sobeServidor();
  await testes();
  await testesDoMotor();
} catch (e) {
  falhou++;
  console.error('\nERRO: ' + (e && e.stack || e));
} finally {
  if (servidor) { servidor.removeAllListeners('exit'); servidor.kill(); }
  try { fs.unlinkSync(DADOS); } catch (_) {}
}
console.log('\n' + passou + ' verificações passaram, ' + falhou + ' falharam.');
process.exit(falhou ? 1 : 0);
