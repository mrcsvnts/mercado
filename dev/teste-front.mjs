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
const SG = await import(pathToFileURL(path.join(AQUI, '..', 'app', 'js', 'sugestao.js')).href);
const OPS = await import(pathToFileURL(path.join(AQUI, '..', 'app', 'js', 'ops.js')).href);
const UTIL = await import(pathToFileURL(path.join(AQUI, '..', 'app', 'js', 'util.js')).href);
const INI = await import(pathToFileURL(path.join(AQUI, '..', 'app', 'js', 'inicio.js')).href);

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
// A abertura da lista (quem abriu e o id; a hora não: os relógios são diferentes) e os campos novos da última compra.
const abCanon = e => (e.abertura ? { id: e.abertura.id, por: e.abertura.por } : null);
const ultimaMais = e => (e.ultima ? { id: e.ultima.id, por: e.ultima.por, tipo: e.ultima.tipo, resumo: e.ultima.resumo } : null);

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
    iguais(abCanon(local), abCanon(resp.estado), 'abertura da lista igual (id e quem abriu)');
    if (opc.ultima !== false) iguais(ultimaCanon(local), ultimaCanon(resp.estado), 'última compra igual');
    if (opc.ultima !== false) iguais(ultimaMais(local), ultimaMais(resp.estado), 'id, quem finalizou, tipo e resumo da última compra iguais');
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
  {
    // O link do QR só tem letras comuns; e a espera guarda no máximo 2000 letras de link ao todo (igual no servidor).
    const antes = (local.pendentes || []).length;
    await passo('link com ideograma, acento, aspas ou barra invertida não fica guardado', 'Bia', [
      op('guardarCupom', { url: url1 + '&x=中中中' }), op('guardarCupom', { url: url1 + '&x=é' }),
      op('guardarCupom', { url: url1 + '&x="a"' }), op('guardarCupom', { url: url1 + '&x=a\\b' }),
    ]);
    ok((local.pendentes || []).length === antes, 'e a fila de pendentes continua do mesmo tamanho');
    const longo = i => { const u = 'http://nfce.sefaz.pe.gov.br/nfce/consulta?p=' + ('2666' + String(i).repeat(44)).slice(0, 44) + '|2|1|1|'; return u + 'a'.repeat(390 - u.length); };
    const longos = [1, 2, 3, 4, 5, 6, 7].map(longo);
    await passo('links compridos: a espera para de aceitar quando passaria de 2000 letras', 'Ana', longos.map(url => op('guardarCupom', { url })));
    ok((local.pendentes || []).length === antes + 5, 'entram 5 de 390 letras (veio ' + ((local.pendentes || []).length - antes) + ')');
    await passo('descartar os compridos', 'Ana', longos.map(url => op('descartarPendente', { url })));
    ok((local.pendentes || []).length === antes, 'a espera volta ao que era');
  }
  {
    // A chave traz o ano e o mês da nota (AAMM): cupom de meses atrás não entra na espera, nem aqui nem no servidor.
    const ha6 = new Date(); ha6.setDate(15); ha6.setMonth(ha6.getMonth() - 6);
    const aamm = String(ha6.getFullYear()).slice(2) + String(ha6.getMonth() + 1).padStart(2, '0');
    const chaveAntiga = ('26' + aamm + '7'.repeat(44)).slice(0, 44);
    const agora = new Date(); const aammHoje = String(agora.getFullYear()).slice(2) + String(agora.getMonth() + 1).padStart(2, '0');
    ok(OPS.chaveVelha(chaveAntiga) === true && OPS.chaveVelha(('26' + aammHoje + '7'.repeat(44)).slice(0, 44)) === false && OPS.chaveVelha('123') === false && OPS.chaveVelha('') === false, 'chaveVelha: nota de 6 meses atrás é velha; a deste mês e chave inválida, não');
    const antes = (local.pendentes || []).length;
    await passo('cupom de meses atrás não fica guardado para depois', 'Ana', [op('guardarCupom', { url: 'http://nfce.sefaz.pe.gov.br/nfce/consulta?p=' + chaveAntiga + '|2|1|1|X' })]);
    ok((local.pendentes || []).length === antes && !(local.pendentes || []).some(p => p.chave === chaveAntiga), 'e a fila de pendentes continua do mesmo tamanho');
  }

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

  console.log('\nSugestão: o que o servidor entrega');
  {
    ok(typeof local.hv === 'number' && SG.servidorSugere(local), 'o estado traz a versão do histórico (hv)');
    let h = await api({ acao: 'historico', quem: 'Ana' });
    ok(h.ok && h.tipos && typeof h.hv === 'number' && h.hv === local.hv, 'o histórico traz os tipos e a mesma versão do estado', '    veio hv ' + h.hv + ' e ' + local.hv);
    ok(h.compras.length > 0 && h.compras.every(c => h.tipos[c.id] === 'mes' || h.tipos[c.id] === 'rapida'), 'toda compra tem tipo: do mês ou rápida');
    const feira = h.compras.find(c => c.mercado === 'Feira');
    ok(feira && h.tipos[feira.id] === 'rapida', 'compra finalizada no modo rápido fica como compra rápida');
    const bairro = h.compras.find(c => c.mercado === 'Mercado do Bairro');
    ok(bairro && h.tipos[bairro.id] === 'mes', 'compra finalizada com a lista do mês fica como compra do mês');
    const hvAntes = h.hv;
    await passo('mudar o tipo de uma compra (o espelho não muda nada)', 'Ana', [op('tipoCompra', { compra: feira.id, tipo: 'mes' })], { ultima: false });
    h = await api({ acao: 'historico', quem: 'Ana' });
    ok(h.tipos[feira.id] === 'mes' && h.hv > hvAntes && local.hv === h.hv, 'o tipo muda e a versão do histórico sobe');
    await passo('tipo inválido e compra que não existe são ignorados', 'Ana', [op('tipoCompra', { compra: feira.id, tipo: 'semanal' }), op('tipoCompra', { compra: 'naoexist', tipo: 'rapida' })], { ultima: false });
    h = await api({ acao: 'historico', quem: 'Ana' });
    ok(h.tipos[feira.id] === 'mes', 'continua compra do mês');
    const hv2 = h.hv;
    await passo('mexer na lista não sobe a versão do histórico', 'Ana', [op('ajustar', { item: id('Fubá'), qtd: 2 })]);
    ok(local.hv === hv2, 'hv igual depois de ajustar um item');
    // O módulo aceita o histórico do servidor do jeito que ele vem.
    const hist = { compras: h.compras.map(c => ({ ...c, tipo: h.tipos[c.id] })), itens: h.itens };
    const r2 = SG.sugerir(hist, local.itens, '2025-04-15');
    ok(r2.nivel === 'aprendendo' && r2.nMes >= 1 && r2.lista.length === 0, 'com o histórico curto do servidor: ainda aprendendo, nenhuma sugestão', '    veio ' + JSON.stringify({ n: r2.nivel, m: r2.nMes }));
  }
}

// O cálculo da sugestão (app/js/sugestao.js), sem servidor: históricos montados à mão.
function testesDaSugestao() {
  const { sugerir } = SG;
  const HOJE = '2026-12-04';
  const DATAS = ['2026-04-05', '2026-05-03', '2026-06-07', '2026-07-05', '2026-08-02', '2026-09-06', '2026-10-04', '2026-11-08'];
  const item = (id, padrao, un, secao, preco) => ({ id, nome: id, padrao, un: un || 'un', secao: secao || 'Mercearia', preco: preco == null ? null : preco });
  const ITENS = [
    item('arroz', 3, 'un', 'Mercearia', 20), item('feijao', 2, 'un', 'Mercearia', 8), item('cafe', 4, 'un', 'Mercearia', 15),
    item('sabao', 1, 'un', 'Limpeza', 12), item('amaciante', 1, 'un', 'Limpeza', 10), item('vela', 1, 'un', 'Outros', 5),
    item('tomate', 1, 'kg', 'Verduras e legumes', 6), item('ovos', 0, 'un', 'Mercearia', 18), item('acucar', 10, 'un', 'Mercearia', null),
    item('novidade', 1, 'un', 'Outros', 9), item('queijo', 1, 'kg', 'Mercearia', 40), item('nunca', 1, 'un', 'Outros', 2),
  ];
  // O que entra em cada uma das 8 compras do mês (null = não entrou).
  const SERIE = {
    arroz: [5, 5, 5, 5, 5, 5, 5, 5], feijao: [2, 2, 2, 2, 2, 2, 2, 2], cafe: [2, 2, 2, 2, 2, 2, 2, 2],
    sabao: [1, null, 1, null, 1, null, 1, null], amaciante: [null, 1, null, 1, null, 1, null, 1], vela: [1, null, null, null, null, null, null, null],
    tomate: [1.3, 1.7, 1.45, 1.6, 1.25, 1.8, 1.5, 1.55], ovos: [1, 1, 1, 1, 1, 1, 1, 1], acucar: [11, 11, 11, 11, 11, 11, 11, 11],
    novidade: [null, null, null, null, null, null, null, 1],
  };
  // Histórico com as últimas n compras do mês.
  function monta(n, serie) {
    serie = serie || SERIE;
    const compras = [], itens = [];
    for (let k = 8 - n; k < 8; k++) {
      compras.push({ id: 'c' + k, data: DATAS[k], tipo: 'mes', total: 500 + k, itens: 0 });
      Object.keys(serie).forEach(i => { const q = serie[i][k]; if (q != null) itens.push({ c: 'c' + k, i, q, u: ITENS.find(x => x.id === i).un }); });
    }
    return { compras, itens };
  }
  const junta = (h, compras, itens) => ({ compras: h.compras.concat(compras), itens: h.itens.concat(itens || []) });

  console.log('\nSugestão: pouco histórico');
  let r = sugerir({ compras: [], itens: [] }, ITENS, HOJE);
  ok(r.nivel === 'aprendendo' && r.nMes === 0 && r.faltam === 4 && r.lista.length === 0 && r.diasDesde === null, '0 compras: aprendendo, faltam 4, nada sugerido');
  r = sugerir(null, ITENS, HOJE);
  ok(r.nivel === 'aprendendo' && r.lista.length === 0 && r.porItem.arroz.q === 3, 'sem histórico nenhum (null): não quebra e fica o de costume');
  ok(sugerir(monta(8), null, HOJE).lista.length === 0 && sugerir(monta(8), [], '').lista.length === 0, 'sem itens ou sem data: não quebra');
  [1, 2, 3].forEach(n => {
    r = sugerir(monta(n), ITENS, HOJE);
    ok(r.nivel === 'aprendendo' && r.nMes === n && r.faltam === 4 - n && r.lista.length === 0, n + ' compra(s) do mês: aprendendo, faltam ' + (4 - n), '    veio ' + JSON.stringify({ n: r.nivel, m: r.nMes, f: r.faltam, l: r.lista.length }));
    ok(ITENS.every(i => r.porItem[i.id].q === i.padrao && r.porItem[i.id].tipo === 'igual' && !r.porItem[i.id].muda), n + ' compra(s): todo item fica com a quantidade de costume');
  });
  ok(r.gasto.costume > 0 && r.gasto.sugerido === r.gasto.costume, 'aprendendo: a estimativa de gasto é a do costume');
  r = sugerir(monta(4), ITENS, HOJE);
  ok(r.nivel === 'media' && r.nMes === 4 && r.faltam === 0, '4 compras do mês: começa a sugerir, com confiança média');
  ok(r.porItem.arroz.tipo === 'mais' && r.porItem.arroz.q === 4 && r.porItem.arroz.nivel === 'media', '4 compras: arroz (costume 3, levou 5) sobe só até 4: ainda puxa para o costume', '    veio ' + JSON.stringify(r.porItem.arroz));
  ok(r.lista.every(S => S.tipo === 'mais' || S.tipo === 'menos'), '4 compras: ainda não manda tirar nem voltar item', '    veio ' + r.lista.map(S => S.id + ':' + S.tipo));

  console.log('\nSugestão: 8 compras do mês');
  const h8 = monta(8);
  r = sugerir(h8, ITENS, HOJE);
  const P = r.porItem;
  ok(r.nivel === 'alta' && r.nMes === 8 && r.intervalo === 32 && r.diasDesde === 26 && r.furos.length === 0, '8 compras: nível alto, intervalo típico 32 dias, 26 dias desde a última', '    veio ' + JSON.stringify({ n: r.nivel, m: r.nMes, T: r.intervalo, d: r.diasDesde }));
  ok(P.arroz.tipo === 'mais' && P.arroz.q === 5 && P.arroz.classe === 'sempre' && P.arroz.nivel === 'alta' && P.arroz.muda, 'comprado sempre, acima do costume: sugere mais (3 → 5)', '    veio ' + JSON.stringify(P.arroz));
  ok(/levaram 5, 5, 5 e 5/.test(P.arroz.motivo) && P.arroz.vezes === 6 && P.arroz.de === 6, 'a explicação mostra o que foi levado nos últimos meses', '    veio ' + P.arroz.motivo);
  ok(P.feijao.tipo === 'igual' && P.feijao.q === 2 && !P.feijao.muda, 'comprado sempre igual ao costume: nada a sugerir');
  ok(P.cafe.tipo === 'menos' && P.cafe.q === 3, 'comprado sempre, abaixo do costume: sugere menos (4 → 3)', '    veio ' + JSON.stringify(P.cafe));
  ok(P.acucar.tipo === 'igual' && P.acucar.q === 10, 'diferença pequena (10 → 11) não vira sugestão');
  ok(P.sabao.classe === 'asVezes' && P.sabao.tipo === 'igual' && P.sabao.q === 1, 'comprado mês sim, mês não, e já está na vez: fica na lista', '    veio ' + JSON.stringify(P.sabao));
  ok(P.amaciante.classe === 'asVezes' && P.amaciante.tipo === 'pular' && P.amaciante.q === 0 && P.amaciante.nivel === 'media', 'comprado mês sim, mês não, e entrou na última: talvez não precise', '    veio ' + JSON.stringify(P.amaciante));
  ok(/uns 2 meses/.test(P.amaciante.motivo), 'e a explicação diz de quanto em quanto tempo entra', '    veio ' + P.amaciante.motivo);
  ok(P.vela.classe === 'raro' && P.vela.tipo === 'pular' && /só em 1 dos últimos 8 meses/.test(P.vela.motivo), 'comprado uma vez, lá atrás: quase nunca entra', '    veio ' + JSON.stringify(P.vela));
  ok(P.novidade.tipo === 'igual' && P.novidade.q === 1 && !P.novidade.muda && /aprendendo este item/.test(P.novidade.motivo), 'comprado uma vez, agora: item novo fica com o costume (sem zero pelos meses em que não existia)', '    veio ' + JSON.stringify(P.novidade));
  ok(P.nunca.tipo === 'igual' && P.nunca.q === 1 && !P.nunca.muda, 'item que nunca apareceu nas notas: fica o de costume');
  ok(P.tomate.tipo === 'mais' && P.tomate.q === 1.5 && Math.abs(P.tomate.q / 0.5 - Math.round(P.tomate.q / 0.5)) < 1e-9, 'kg com fração: sugestão em passos de 0,5 (1 → 1,5)', '    veio ' + JSON.stringify(P.tomate));
  ok(P.ovos.tipo === 'voltar' && P.ovos.q === 1 && P.ovos.muda, 'fora da lista do mês (costume 0) mas comprado sempre: sugere voltar', '    veio ' + JSON.stringify(P.ovos));
  ok(JSON.stringify(r.lista.map(S => S.id)) === JSON.stringify(['arroz', 'cafe', 'tomate', 'amaciante', 'vela', 'ovos']), 'a lista de sugestões traz só o que muda: quantidades, depois "talvez não", depois "voltar"', '    veio ' + r.lista.map(S => S.id));
  // costume: 3×20 + 2×8 + 4×15 + 12 + 10 + 5 + 6 + 9 + 40 + 2 = 220; sugerido: 5×20 + 16 + 3×15 + 12 + 10 + 5 + 1,5×6 + 9 + 40 + 2 = 248
  // "Talvez não precise" (amaciante, vela) não é descontado: na folha essas vêm desmarcadas.
  ok(r.gasto.costume === 220 && r.gasto.sugerido === 248 && r.gasto.semPreco === 1 && r.gasto.comPreco === 10, 'estimativa de gasto: 220 pelo costume, 248 com as trocas de quantidade, 1 item sem preço', '    veio ' + JSON.stringify(r.gasto));
  ok(JSON.stringify(r.gasto.ultimas) === '[505,506,507]', 'e os totais das três últimas compras do mês');
  ok(SG.fraseCurta(P.arroz) === 'de costume 3, sugestão 5' && SG.fraseCurta(P.tomate) === 'de costume 1 kg, sugestão 1,5 kg' && SG.fraseCurta(P.vela) === 'talvez não precise desta vez' && SG.fraseCurta(P.feijao) === '', 'frases curtas das sugestões');

  console.log('\nSugestão: compra rápida, ordem e repetição');
  {
    const s3 = { ...SERIE, arroz: [3, 3, 3, 3, 3, 3, 3, 3], tomate: [1, 1, 1, 1, 1, 1, 1, 1] };
    const base = monta(8, s3);
    const semRapida = sugerir(base, ITENS, HOJE);
    ok(semRapida.porItem.arroz.tipo === 'igual' && semRapida.porItem.tomate.tipo === 'igual', 'sem compra rápida: arroz 3 e tomate 1 ficam como estão');
    // Uma reposição no meio de cada mês: 1 arroz e 1 kg de tomate.
    const rap = [], li = [];
    DATAS.forEach((d, k) => {
      const dia = d.slice(0, 8) + '20';
      rap.push({ id: 'r' + k, data: dia, tipo: 'rapida', total: 30, itens: 2 });
      li.push({ c: 'r' + k, i: 'arroz', q: 1, u: 'un' }, { c: 'r' + k, i: 'tomate', q: 1, u: 'kg' });
    });
    const com = sugerir(junta(base, rap, li), ITENS, HOJE);
    ok(com.nMes === semRapida.nMes && com.intervalo === semRapida.intervalo && com.diasDesde === semRapida.diasDesde, 'compra rápida no meio do mês não mexe no intervalo nem na conta das compras do mês');
    ok(com.porItem.arroz.tipo === 'mais' && com.porItem.arroz.q === 4 && /reposto no meio do mês/.test(com.porItem.arroz.motivo), 'mas conta como consumo: arroz 3 + 1 reposto vira sugestão de 4', '    veio ' + JSON.stringify(com.porItem.arroz));
    ok(com.porItem.tomate.tipo === 'igual' && com.porItem.tomate.q === 1, 'perecível: a reposição não aumenta a compra do mês', '    veio ' + JSON.stringify(com.porItem.tomate));
    ok(JSON.stringify(com.gasto.ultimas) === JSON.stringify(semRapida.gasto.ultimas), 'e o total das compras rápidas não entra nas "últimas compras do mês"');
    const hoje2 = sugerir(junta(base, [{ id: 'rx', data: '2026-11-28', tipo: 'rapida', total: 9, itens: 1 }], [{ c: 'rx', i: 'feijao', q: 1, u: 'un' }]), ITENS, HOJE);
    ok(hoje2.porItem.feijao.recente && hoje2.porItem.feijao.recente.dias === 6 && hoje2.porItem.feijao.recente.q === 1 && !hoje2.porItem.arroz.recente, 'avisa o que foi comprado há poucos dias numa compra rápida');
    // Sem o tipo gravado (compras de antes): compra grande é a do mês, pequena é rápida.
    const semTipo = junta(base, rap, li);
    semTipo.compras = semTipo.compras.map(c => ({ ...c, tipo: undefined, itens: c.id[0] === 'c' ? 12 : 2 }));
    const st = sugerir(semTipo, ITENS, HOJE);
    ok(st.nMes === 8 && st.porItem.arroz.q === 4, 'sem tipo gravado: o tamanho da compra decide (12 linhas = do mês, 2 = rápida)', '    veio ' + st.nMes);
    ok(SG.tipoDaCompra({ itens: 10 }, 20) === 'mes' && SG.tipoDaCompra({ itens: 9 }, 30) === 'rapida' && SG.tipoDaCompra({ itens: 7 }, 5) === 'rapida' && SG.tipoDaCompra({ tipo: 'rapida', itens: 50 }, 10) === 'rapida' && SG.tipoDaCompra({ tipo: 'mes', itens: 1 }, 10) === 'mes', 'tipoDaCompra: vale o gravado; sem ele, pelo menos 8 linhas e 40% do costume');

    // Nota antiga que entra fora de ordem: o resultado não depende da ordem em que as compras foram guardadas.
    const baralha = a => a.map((x, i) => [(i * 5 + 3) % 7 + i / 1000, x]).sort((p, q) => p[0] - q[0]).map(p => p[1]);
    const fora = { compras: baralha(h8.compras), itens: baralha(h8.itens) };
    ok(fora.compras[0].id !== h8.compras[0].id && JSON.stringify(sugerir(fora, ITENS, HOJE)) === JSON.stringify(r), 'nota antiga fora de ordem: mesma sugestão');
    // Subir a compra mais antiga por último (como vai acontecer com as notas dos outros meses).
    const depois = { compras: monta(7).compras.concat(h8.compras.slice(0, 1)), itens: monta(7).itens.concat(h8.itens.filter(x => x.c === 'c0')) };
    ok(JSON.stringify(sugerir(depois, ITENS, HOJE)) === JSON.stringify(r), 'a nota mais antiga subindo por último dá o mesmo que tudo em ordem');
    // A mesma compra duas vezes na lista (mesmo id) conta uma vez só.
    const dup = { compras: h8.compras.concat(h8.compras.slice(2, 5)), itens: h8.itens };
    ok(JSON.stringify(sugerir(dup, ITENS, HOJE)) === JSON.stringify(r), 'compra repetida (mesmo id) conta uma vez só');
    // Compra com data no futuro ou sem data fica de fora.
    const ruim = junta(h8, [{ id: 'f1', data: '2027-01-10', tipo: 'mes', total: 1 }, { id: 'f2', data: '', tipo: 'mes', total: 1 }, null], [{ c: 'f1', i: 'arroz', q: 99, u: 'un' }, null]);
    ok(JSON.stringify(sugerir(ruim, ITENS, HOJE)) === JSON.stringify(r), 'compra com data no futuro, sem data ou vazia é ignorada');
  }

  console.log('\nSugestão: ciclos');
  {
    // Compra do mês feita em dois mercados (3 dias depois): é a mesma compra do mês.
    const dois = junta(h8, [{ id: 'm2', data: '2026-09-09', tipo: 'mes', total: 100, itens: 9 }], [{ c: 'm2', i: 'arroz', q: 2, u: 'un' }]);
    const rd = sugerir(dois, ITENS, HOJE);
    ok(rd.nMes === 8 && rd.intervalo === r.intervalo && rd.porItem.arroz.ultimas[1] === 7, 'duas compras do mês a 3 dias uma da outra contam como uma', '    veio ' + JSON.stringify({ m: rd.nMes, u: rd.porItem.arroz.ultimas }));
    // Faltam as notas de julho e agosto: o intervalo comprido fica de fora, não vira "comprou pouco".
    const furo = { compras: h8.compras.filter(c => c.id !== 'c3' && c.id !== 'c4'), itens: h8.itens.filter(x => x.c !== 'c3' && x.c !== 'c4') };
    const rf = sugerir(furo, ITENS, HOJE);
    ok(rf.nMes === 6 && rf.furos.length === 1 && rf.furos[0].de === '2026-06-07' && rf.furos[0].ate === '2026-09-06', 'mês sem nota no meio: o buraco é reconhecido', '    veio ' + JSON.stringify(rf.furos));
    ok(rf.porItem.arroz.q === 4 && rf.porItem.arroz.n === 5, 'e o ciclo furado não entra na conta', '    veio ' + JSON.stringify(rf.porItem.arroz));
    // Logo depois da compra do mês, o ciclo em andamento ainda não conta.
    const cedo = sugerir(h8, ITENS, '2026-11-12');
    ok(cedo.diasDesde === 4 && cedo.porItem.novidade.n === 0 && cedo.porItem.arroz.n === 7, '4 dias depois da compra do mês: o mês em andamento ainda não entra na conta', '    veio ' + JSON.stringify({ d: cedo.diasDesde, n: cedo.porItem.arroz.n }));
    const c = SG.ciclos([{ id: 'a', data: '2026-01-01', tipo: 'mes' }, { id: 'b', data: '2026-01-31', tipo: 'mes' }, { id: 'x', data: '2026-01-15', tipo: 'rapida' }], '2026-02-10');
    ok(c.ancoras.length === 2 && c.ciclos.length === 2 && c.T === 30 && c.ciclos[0].d === 30 && c.ciclos[1].aberto && c.ciclos[1].usa === false, 'ciclos(): âncoras, intervalo e ciclo em andamento');
  }

  console.log('\nSugestão: unidades');
  {
    ok(SG.converter(500, 'g', 'kg') === 0.5 && SG.converter(1.5, 'L', 'ml') === 1500 && SG.converter(1, 'dz', 'un') === 12 && SG.converter(2, 'kg', 'kg') === 2, 'converter: g↔kg, L↔ml, dz→un');
    ok(SG.converter(2, 'un', 'kg', 'ARROZ TIPO 1 5KG') === 10 && SG.converter(3, 'un', 'L', 'OLEO SOJA 900ML') === 2.7 && SG.converter(2, 'un', 'kg', 'ARROZ') === null && SG.converter(1, 'kg', 'L') === null, 'converter: unidade vira peso só quando o nome do cupom diz o tamanho');
    ok(SG.embalagem('LEITE INTEGRAL 1L', 'ml') === 1000 && SG.embalagem('CAFE 500 G', 'kg') === 0.5 && SG.embalagem('QUEIJO', 'kg') === null && SG.embalagem('REFRI 2L', 'kg') === null, 'embalagem: lê o tamanho escrito no nome');
    ok(SG.arredondar(2.31, 'un') === 3 && SG.arredondar(2.29, 'un') === 2 && SG.arredondar(1.3, 'kg', true) === 1.5 && SG.arredondar(1.2, 'kg', true) === 1 && SG.arredondar(250, 'g') === 300, 'arredondar: pelo passo da unidade');
    ok(SG.mediana([3, 1, 2]) === 2 && SG.mediana([1, 2, 3, 4]) === 2.5 && SG.medianaPond([1, 5, 9], [1, 1, 5]) === 9 && SG.dias('2026-01-31', '2026-03-01') === 29, 'mediana, mediana com pesos e dias');
    // Queijo: a lista está em kg; a nota traz ora em kg, ora "2 un" com o tamanho no nome.
    const q1 = { compras: h8.compras, itens: h8.itens.concat(h8.compras.map((c, k) => ({ c: c.id, i: 'queijo', q: k % 2 ? 2 : 1, u: k % 2 ? 'un' : 'kg', o: 'QUEIJO MUSSARELA 500G' }))) };
    const rq = sugerir(q1, ITENS, HOJE).porItem.queijo;
    ok(!rq.unMista && rq.tipo === 'igual' && rq.ultimas.every(v => v === 1), 'nota em "un" com o tamanho no nome é convertida para kg (2 × 500 g = 1 kg)', '    veio ' + JSON.stringify(rq));
    const q2 = { compras: h8.compras, itens: h8.itens.concat(h8.compras.map(c => ({ c: c.id, i: 'queijo', q: 3, u: 'un', o: 'QUEIJO MUSSARELA' }))) };
    const rm = sugerir(q2, ITENS, HOJE).porItem.queijo;
    ok(rm.unMista && !rm.muda && rm.q === 1 && rm.vezes === 6, 'nota em unidade que não dá para somar: conta a presença e não sugere quantidade', '    veio ' + JSON.stringify(rm));
  }

  console.log('\nSugestão: perecível reposto em compra rápida');
  {
    // Tomate: só entrou em 1 das 8 compras do mês, mas a casa compra 1 kg em 3 compras rápidas todo mês.
    const base = monta(8, { ...SERIE, tomate: [null, null, null, null, null, null, null, 1] });
    const rap = [], li = [];
    DATAS.forEach((d, k) => [12, 18, 25].forEach(dia => {
      const idc = 'q' + k + '_' + dia;
      rap.push({ id: idc, data: d.slice(0, 8) + dia, tipo: 'rapida', total: 8, itens: 1 });
      li.push({ c: idc, i: 'tomate', q: 1, u: 'kg' });
    }));
    const rp = sugerir(junta(base, rap, li), ITENS, HOJE), T = rp.porItem.tomate;
    ok(T.tipo === 'igual' && T.q === 1 && !T.muda && T.nivel !== 'alta' && T.classe !== 'sempre', 'item que a casa compra toda semana em compra rápida não vira "talvez não precise"', '    veio ' + JSON.stringify(T));
    ok(/compras rápidas/.test(T.motivo) && !/Quase nunca/.test(T.motivo) && !rp.lista.some(S => S.id === 'tomate'), 'e a explicação diz que ele entra nas compras rápidas', '    veio ' + T.motivo);
    // Perecível que não tem reposição e sumiu das compras do mês continua podendo sair.
    const some = sugerir(monta(8, { ...SERIE, tomate: [1, null, null, null, null, null, null, null] }), ITENS, HOJE).porItem.tomate;
    ok(some.tipo === 'pular' && some.classe === 'raro' && some.nivel === 'media', 'perecível sem reposição que quase nunca entra: aí sim "talvez não precise"', '    veio ' + JSON.stringify(some));
  }

  console.log('\nSugestão: item que oscila');
  {
    const IT2 = [item('fj', 3), item('oleo', 2), item('leite', 2), item('sal', 3)];
    const mk = (n, serie) => {
      const compras = [], itens = [];
      for (let k = 8 - n; k < 8; k++) {
        compras.push({ id: 'c' + k, data: DATAS[k], tipo: 'mes', total: 100, itens: 10 });
        Object.keys(serie).forEach(i => { if (serie[i][k] != null) itens.push({ c: 'c' + k, i, q: serie[i][k], u: 'un' }); });
      }
      return { compras, itens };
    };
    const S2 = { fj: [2, 4, 2, 4, 2, 4, 2, 4], oleo: [2, 3, 2, 2, 3, 3, 2, 3], leite: [2, 2, 3, 3, 3, 3, 3, 3], sal: [1, 1, 1, 1, 1, 1, 1, 1] };
    // Depois do mês de 4 (8 compras) e depois do mês de 2 (as 7 primeiras, vistas um mês antes).
    const par = sugerir(mk(8, S2), IT2, HOJE).porItem;
    const h7 = mk(8, S2); h7.compras = h7.compras.slice(0, 7); h7.itens = h7.itens.filter(x => x.c !== 'c7');
    const impar = sugerir(h7, IT2, '2026-11-06').porItem;
    ok(par.fj.tipo === 'igual' && par.fj.q === 3 && impar.fj.tipo === 'igual' && impar.fj.q === 3, 'quem alterna 2 e 4 (costume 3) não recebe sugestão em nenhum dos dois meses', '    veio ' + JSON.stringify([par.fj.q, par.fj.tipo, impar.fj.q, impar.fj.tipo]));
    ok(par.fj.nivel !== 'alta' && impar.fj.nivel !== 'alta', 'e a confiança de um item que oscila não é alta', '    veio ' + par.fj.nivel + ' / ' + impar.fj.nivel);
    ok(par.oleo.tipo === 'igual' && par.oleo.q === 2 && impar.oleo.tipo === 'igual', 'ora 2, ora 3 (costume 2): o costume já está dentro do que a casa leva', '    veio ' + JSON.stringify(par.oleo));
    ok(par.leite.tipo === 'mais' && par.leite.q === 3 && par.leite.muda, 'mudou de verdade (6 meses levando 3, costume 2): sugere 3', '    veio ' + JSON.stringify(par.leite));
    // Sempre 1 com costume 3: a sugestão vai só até 2 e a explicação diz por quê.
    const s6 = sugerir(mk(6, S2), IT2, HOJE).porItem.sal;
    ok(s6.tipo === 'menos' && s6.q === 2 && /levaram 1, 1, 1 e 1\./.test(s6.motivo) && /muda aos poucos: por enquanto sugere 2\./.test(s6.motivo), 'sugestão a meio caminho (levou sempre 1, costume 3, sugere 2) vem com a explicação', '    veio ' + JSON.stringify(s6));
    ok(!/aos poucos/.test(r.porItem.arroz.motivo), 'quando a sugestão já é o que foi levado, a explicação não fala em "aos poucos"', '    veio ' + r.porItem.arroz.motivo);
    // 300 casas levando 2 ou 3 ao acaso: quase nunca o app deve propor mudar com confiança alta.
    let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    let mudou = 0, alta = 0, total = 0;
    for (let c = 0; c < 300; c++) {
      const s = { oleo: DATAS.map(() => (rnd() < 0.5 ? 2 : 3)) };
      const o = sugerir(mk(8, s), IT2, HOJE).porItem.oleo;
      total++; if (o.muda) { mudou++; if (o.nivel === 'alta') alta++; }
    }
    ok(mudou / total < 0.25 && alta / total < 0.1, 'item ao acaso entre 2 e 3: o app raramente propõe mudar, e quase nunca com confiança alta', '    mudou ' + mudou + ', alta ' + alta + ' de ' + total);
  }

  console.log('\nSugestão: embalagens do cupom');
  {
    ok(SG.porEmbalagem('OVOS BRANCOS C/12') === 12 && SG.porEmbalagem('OVOS BCO BDJ 30 UN') === 30 && SG.porEmbalagem('OVOS VERMELHOS DZ') === 12 && SG.porEmbalagem('AGUA MIN 500ML FD 12') === 12 && SG.porEmbalagem('BISC RECH COM 12G') === null && SG.porEmbalagem('CAFE 500G') === null, 'porEmbalagem: C/12, 30 UN, DZ, FD 12; "COM 12G" e "500G" não são contagem');
    ok(SG.embalagem('CERV LATA 350ML C/12', 'L') === 4.2 && SG.embalagem('IOG GREGO 4X100G', 'kg') === 0.4 && SG.embalagem('FEIJAO 1KG TP1 PCT 10KG', 'kg') === 10 && SG.embalagem('LEITE UHT 1L C/12', 'L') === 12 && SG.embalagem('MIX 1KG 300G', 'kg') === null, 'embalagem: multiplica pela contagem; dois tamanhos só valem quando um é o fardo do outro');
    ok(SG.converter(2, 'un', 'dz', 'OVOS BRANCOS C/12') === 2 && SG.converter(2, 'un', 'dz', 'OVOS BRANCOS') === null && SG.converter(1, 'cx', 'L', 'CERV LATA 350ML C/12') === 4.2, 'converter: bandeja com 12 = 1 dúzia; sem a contagem no nome não converte; caixa de latas vira litros');
    ok(SG.converter(3, 'un', 'pct', 'CAFE PILAO 500G') === 3 && SG.converter(2, 'un', 'cx', 'SABAO PO') === 2 && SG.converter(2, 'pct', 'un', 'BISCOITO') === 2 && SG.converter(1, 'cx', 'un', 'CERV C/12') === null && SG.converter(1.35, 'kg', 'un', 'BANANA') === null, 'converter: un, pct e cx valem uma pela outra; caixa "C/12" para item em un e kg para un não convertem');
    const IT3 = [item('ovo', 2, 'dz'), item('cerv', 4, 'L', 'Bebidas'), item('cafe2', 2, 'pct'), item('sab', 1, 'cx', 'Limpeza'), item('ban', 12, 'un', 'Frutas')];
    const li = [];
    h8.compras.forEach(c => li.push(
      { c: c.id, i: 'ovo', q: 2, u: 'un', o: 'OVOS BRANCOS C/12' }, { c: c.id, i: 'cerv', q: 1, u: 'cx', o: 'CERV LATA 350ML C/12' },
      { c: c.id, i: 'cafe2', q: 3, u: 'un', o: 'CAFE PILAO 500G' }, { c: c.id, i: 'sab', q: 1, u: 'un', o: 'SABAO PO OMO' }, { c: c.id, i: 'ban', q: 1.35, u: 'kg', o: 'BANANA PRATA' }));
    const P3 = sugerir({ compras: h8.compras, itens: li }, IT3, HOJE).porItem;
    ok(P3.ovo.tipo === 'igual' && P3.ovo.ultimas.every(v => v === 2) && !P3.ovo.unMista, 'ovos em dz, cupom "C/12" 2 UN: conta 2 dúzias (não sugere reduzir)', '    veio ' + JSON.stringify(P3.ovo));
    ok(P3.cerv.tipo === 'igual' && P3.cerv.ultimas.every(v => v === 4.2), 'cerveja em L, cupom 1 CX de 12 latas de 350 ml: conta 4,2 L', '    veio ' + JSON.stringify(P3.cerv));
    ok(P3.cafe2.tipo === 'mais' && P3.cafe2.q === 3 && !P3.cafe2.unMista, 'café em pct, cupom em UN: 3 por mês vira sugestão de 3', '    veio ' + JSON.stringify(P3.cafe2));
    ok(P3.sab.tipo === 'igual' && !P3.sab.unMista && P3.sab.nivel === 'alta', 'sabão em cx, cupom em UN: conta normalmente');
    ok(P3.ban.unMista && !P3.ban.muda && /em kg e na lista ele está em un/.test(P3.ban.motivo), 'item em un com cupom em kg: sem sugestão, e a explicação diz as duas unidades', '    veio ' + P3.ban.motivo);
  }

  console.log('\nSugestão: ciclo em andamento comprido e data impossível');
  {
    // 5 compras do mês de 5 kg e depois 150 dias só de compras rápidas: o "último mês" não soma tudo.
    const IT4 = [item('arroz', 5, 'kg')];
    const ds = ['2026-03-07', '2026-04-06', '2026-05-06', '2026-06-05', '2026-07-05'];
    const compras = ds.map((d, k) => ({ id: 'm' + k, data: d, tipo: 'mes', total: 100, itens: 10 }));
    const itens = ds.map((d, k) => ({ c: 'm' + k, i: 'arroz', q: 5, u: 'kg' }));
    ['2026-07-15', '2026-07-25', '2026-08-20', '2026-09-20', '2026-10-20', '2026-11-20'].forEach((d, k) => {
      compras.push({ id: 'q' + k, data: d, tipo: 'rapida', total: 30, itens: 1 }); itens.push({ c: 'q' + k, i: 'arroz', q: 5, u: 'kg' });
    });
    const ra = sugerir({ compras, itens }, IT4, HOJE), A = ra.porItem.arroz;
    const cc = SG.ciclos(compras, HOJE);
    ok(cc.ciclos[4].aberto && cc.ciclos[4].d === 152 && cc.ciclos[4].teto === 30 && cc.ciclos[0].teto === null, 'ciclo em andamento de 152 dias: ganha teto de um intervalo típico (30 dias)');
    ok(JSON.stringify(A.ultimas) === '[5,5,5,15]', 'e o último "mês" soma só o que entrou nesses 30 dias (5 + 2 reposições), não os 5 meses', '    veio ' + JSON.stringify(A.ultimas));
    // Data que não existe (só por edição manual da planilha): a compra é ignorada e nada vira NaN.
    const ruim = junta(h8, [{ id: 'x1', data: '2025-06-99', tipo: 'mes', total: 1, itens: 9 }, { id: 'x2', data: '2026-02-30', tipo: 'mes', total: 1, itens: 9 }, { id: 'x3', data: '2026-13-01', tipo: 'mes', total: 1, itens: 9 }], [{ c: 'x1', i: 'arroz', q: 50, u: 'un' }]);
    const rr = sugerir(ruim, ITENS, HOJE);
    ok(JSON.stringify(rr) === JSON.stringify(r) && Number.isFinite(rr.intervalo) && rr.nMes === 8, 'compra com data impossível (2025-06-99, 30 de fevereiro) é ignorada: intervalo continua um número');
  }

  console.log('\nDatas com ano');
  ok(UTIL.dataLonga('2026-05-18', '2026-12-04') === 'seg, 18 de maio' && UTIL.dataLonga('2025-12-18', '2026-12-04') === 'qui, 18 de dezembro de 2025', 'dataLonga: data de outro ano leva o ano', '    veio ' + UTIL.dataLonga('2025-12-18', '2026-12-04'));
  ok(UTIL.dataCurta('2026-05-18', '2026-12-04') === '18/05' && UTIL.dataCurta('2025-12-18', '2026-12-04') === '18/12/2025', 'dataCurta: idem (18/12/2025)');

  console.log('\nAvisos: tempo na tela');
  {
    const t = UTIL.tempoDoAviso;
    const longo = 'Sem internet agora. Ligue o Wi-Fi ou os dados e toque no link de novo.';
    ok(t('Nome salvo.') === 2800 && t('') === 2800, 'aviso curto fica 2,8 s');
    ok(t(longo) >= 5500 && t(longo) <= 9000, 'aviso comprido fica o tempo de ler (' + t(longo) + ' ms para ' + longo.length + ' letras)');
    ok(t('x'.repeat(500)) === 9000, 'no máximo 9 s');
    ok(t(longo, null, { ms: 3000 }) === 3000 && t('Feito.', null, { forte: true }) === 6000, 'opc.ms manda; aviso forte, pelo menos 6 s');
    // Desfazer: curto (4 s), ou 6 s quando a ação é destrutiva (fechar a lista, apagar um item).
    ok(t('Arroz fica de fora desta vez.', 'Desfazer') === 4000 && UTIL.AVISO_COM_BOTAO === 4000, 'aviso com botão (Desfazer) fica 4 s');
    ok(t('Lista fechada.', 'Desfazer', { destrutivo: true }) === 6000 && UTIL.AVISO_DESTRUTIVO === 6000, 'Desfazer de ação destrutiva fica 6 s');
    ok(t('x'.repeat(300), 'Desfazer') === 4000 && t(longo, 'Editar') === 4000, 'texto comprido não estica o aviso com botão');
    ok(t('Tudo pego!', 'Finalizar compra', { ms: 6000 }) === 6000 && t('Atualização pronta', 'Recarregar', { forte: true }) === 6000, 'com botão, opc.ms e forte continuam mandando');
  }

  console.log('\nSugestão: servidor antigo');
  ok(SG.servidorSugere({ hv: 0 }) === true && SG.servidorSugere({ hv: 7 }) === true, 'servidor novo (manda hv): sugestões ligadas');
  ok(SG.servidorSugere({}) === false && SG.servidorSugere({ hv: null }) === false && SG.servidorSugere(null) === false, 'servidor antigo (sem hv): sugestões escondidas');
}

// Regras da tela inicial (app/js/inicio.js), sem servidor: a lista que não abre sozinha, o resumo da compra e o
// arquivo da nota antes de ir para o servidor.
function testesDoInicio() {
  console.log('\nA lista não abre sozinha (estado "já entrei" por aparelho e por lista)');
  {
    const { estouDentro, temAbertura, lerEntrada, cartaoAberta } = INI;
    const item = (id, qtd, mais) => ({ id, secao: 'Outros', nome: 'Item ' + id, padrao: 1, un: 'un', qtd, pego: false, por: '', quando: null, ordem: Number(id.slice(1)), preco: null, obs: '', falta: false, ...(mais || {}) });
    const base = { v: 1, aberta: false, modo: 'completa', abertura: null, ultima: null, mercados: [], secoes: ['Outros'], unidades: ['un'], atividade: [], itens: [item('i1', 1), item('i2', 1), item('i3', 1)] };
    ok(estouDentro(base, 'Ana', null) === false && estouDentro(null, 'Ana', null) === false, 'lista fechada: ninguém está dentro');
    ok(estouDentro({ ...base, aberta: true }, 'Bia', null) === true && estouDentro({ ...base, aberta: true, abertura: undefined }, 'Bia', null) === true, 'sem "abertura" (servidor antigo, ou lista aberta antes da atualização): entra direto, como sempre foi');
    const abrir = op('abrirLista');
    let e = aplicarOp(base, abrir, 'Ana');
    const idA = OPS.curto(abrir.id);
    ok(e.abertura && e.abertura.id === idA && idA.length === 8 && e.abertura.por === 'Ana' && temAbertura(e), 'abrir a lista cria a abertura de quem abriu, com id curto da operação');
    ok(estouDentro(e, 'Ana', null) === true, 'quem criou a lista entra direto');
    ok(estouDentro(e, 'Bia', null) === false, 'no outro celular a lista NÃO abre sozinha');
    ok(estouDentro(e, '', null) === false, 'sem nome não entra por engano');
    const entrou = JSON.stringify({ id: idA, dentro: true });
    ok(estouDentro(e, 'Bia', entrou) === true && estouDentro(e, 'Bia', lerEntrada(entrou)) === true, 'depois do toque em "Abrir a lista", continua dentro ao reabrir o app (guardado no aparelho)');
    ok(estouDentro(e, 'Ana', { id: idA, dentro: false }) === false, 'quem abriu e voltou para a tela inicial fica na tela inicial (a lista segue aberta)');
    ok(lerEntrada('{oi') === null && lerEntrada('{"id":7}') === null && lerEntrada(null) === null && lerEntrada('{"id":""}') === null && estouDentro(e, 'Bia', '{lixo') === false, 'lixo guardado no aparelho é ignorado');
    // Fechar sem salvar e Desfazer: é a MESMA lista (quem já tinha entrado continua dentro).
    const fecha = op('fecharLista');
    let f = aplicarOp(e, fecha, 'Ana');
    ok(f.aberta === false && f.abertura && f.abertura.id === idA && estouDentro(f, 'Bia', entrou) === false && !temAbertura(f), 'lista fechada: a abertura fica guardada, mas ninguém está "dentro"');
    f = aplicarOp(f, op('restaurar', { de: fecha.id, modo: 'completa', itens: [] }), 'Ana');
    ok(f.aberta === true && f.abertura.id === idA && estouDentro(f, 'Bia', entrou) === true, 'Desfazer reabre a mesma lista: quem já tinha entrado continua nela');
    // Trazer a lista do mês para a compra rápida não é lista nova.
    const rap = op('abrirLista', { modo: 'rapida' });
    let r = aplicarOp(base, rap, 'Bia');
    const idR = OPS.curto(rap.id);
    r = aplicarOp(r, op('abrirLista', { manter: true }), 'Ana');
    ok(r.abertura.id === idR && r.abertura.por === 'Bia' && estouDentro(r, 'Ana', { id: idR, dentro: true }), '"Trazer a lista do mês" mantém a mesma abertura');
    // Finalizar encerra; a lista seguinte é outra e volta a pedir o toque.
    let g = aplicarOp(e, op('marcar', { item: 'i1', valor: true }), 'Bia');
    g = aplicarOp(g, op('finalizar', { compra: hex8(), info: { mercado: '', data: '2026-12-05', total: '' } }), 'Bia');
    ok(g.aberta === false && g.abertura === null, 'finalizar apaga a abertura');
    const outra = op('abrirLista');
    g = aplicarOp(g, outra, 'Ana');
    ok(OPS.curto(outra.id) !== idA && estouDentro(g, 'Bia', entrou) === false && estouDentro(g, 'Ana', entrou) === true, 'lista nova: quem tinha entrado na anterior volta a ver só o cartão; quem abriu entra');

    const c = cartaoAberta({ ...e, itens: Array.from({ length: 34 }, (_, k) => item('i' + (k + 1), 1)) }, 'Bia');
    ok(c.titulo === 'Ana abriu uma compra do mês' && c.detalhe === '34 itens' && c.botao === 'Abrir a lista' && c.inicial === 'A' && !c.minha, 'cartão: "Ana abriu uma compra do mês · 34 itens", botão "Abrir a lista"', '    veio ' + JSON.stringify(c));
    const c2 = cartaoAberta({ ...r, itens: [item('i1', 2, { pego: true, por: 'Ana' }), item('i2', 1, { falta: true }), item('i3', 0), item('i4', 1)] }, 'Bia');
    ok(c2.titulo === 'Sua compra do mês está aberta' && c2.detalhe === '3 itens · 1 já pego · 1 não tinha' && c2.botao === 'Voltar para a lista' && c2.minha && c2.itens === 3 && c2.pegos === 1, 'cartão de quem abriu e saiu: "Sua compra do mês está aberta", só conta o que está na compra', '    veio ' + JSON.stringify(c2));
    const c3 = cartaoAberta({ ...e, itens: [item('i1', 1, { pego: true, por: 'Ana' })], abertura: { id: 'x', por: '' } }, 'Bia');
    ok(c3.titulo === 'Alguém abriu uma compra do mês' && c3.detalhe === '1 item · tudo pego' && cartaoAberta({ ...e, itens: [] }, 'Bia').detalhe === 'Ainda sem itens', 'cartão: sem nome vira "Alguém"; lista vazia e tudo pego têm texto próprio');
  }

  console.log('\nResumo da compra (texto da folha e "já vi")');
  {
    const { resumoLimpo, textoDoResumo, resumoPorVer, RESUMO_NOVO_MS } = INI;
    ok(resumoLimpo(null) === null && resumoLimpo('x') === null && resumoLimpo([]) === null && textoDoResumo({ total: 10 }, 'Ana') === null, 'compra antiga (sem resumo): nada a mostrar');
    const certo = textoDoResumo({ resumo: { pegos: 34, comPreco: 30, faltou: [], nFaltou: 0, semPegar: [], nSemPegar: 0, quem: { Ana: 20, Bia: 14 } } }, 'Bia');
    ok(certo.certo && certo.titulo === 'Tudo certo!' && certo.frase === 'Os 34 itens da lista foram pegos.' && certo.pegosTxt === '34 itens pegos' && certo.semPreco === 4, 'tudo certo: título, frase e quantos estão sem preço', '    veio ' + JSON.stringify(certo));
    ok(JSON.stringify(certo.quem) === JSON.stringify([{ nome: 'Ana', n: 20, eu: false }, { nome: 'Bia', n: 14, eu: true }]) && JSON.stringify(certo.selos) === '[{"t":"Tudo certo","bom":true}]', 'quem pegou vem em ordem, marcando quem sou eu');
    const nomes = Array.from({ length: 20 }, (_, k) => 'Item ' + (k + 1));
    const ruim = textoDoResumo({ resumo: { pegos: 10, comPreco: 10, faltou: nomes, nFaltou: 23, semPegar: ['Sal'], nSemPegar: 1, quem: { Ana: 10 } } }, 'Ana');
    ok(!ruim.certo && ruim.titulo === 'Compra finalizada' && ruim.frase === '23 itens não tinham no mercado e 1 ficou sem pegar.' && ruim.faltou.n === 23 && ruim.faltou.nomes.length === 20 && ruim.faltou.mais === 3 && ruim.semPegar.mais === 0, 'faltou no mercado e ficou sem pegar: contagens inteiras e "e mais 3"', '    veio ' + JSON.stringify([ruim.frase, ruim.faltou.mais]));
    ok(ruim.quem.length === 0 && JSON.stringify(ruim.selos.map(s => s.t)) === '["23 não tinha","1 sem pegar"]', 'uma pessoa só, e fui eu: não mostra "quem pegou"; selos para a tela inicial');
    ok(textoDoResumo({ resumo: { pegos: 1, comPreco: 1, faltou: [], nFaltou: 0, semPegar: [], nSemPegar: 0, quem: { Ana: 1 } } }, 'Bia').quem.length === 1, 'uma pessoa só, e foi a outra: mostra');
    const sujo = resumoLimpo({ pegos: '7', comPreco: 99, faltou: ['<b>Oi</b>', 5, '', null, 'x'.repeat(200)], nFaltou: -3, semPegar: 'não é lista', nSemPegar: 'a', quem: { '<i>': 2, Ana: 'x', Bia: -1 } });
    ok(sujo.pegos === 7 && sujo.comPreco === 7 && sujo.faltou.length === 2 && sujo.faltou[1].length === 60 && sujo.nFaltou === 2 && sujo.semPegar.length === 0 && sujo.nSemPegar === 0 && JSON.stringify(sujo.quem) === '{"<i>":2}', 'resumo torto (planilha mexida à mão) é conferido campo a campo e não derruba a tela', '    veio ' + JSON.stringify(sujo));
    // O espelho monta o mesmo resumo que a folha mostra ao finalizar.
    const it = (id, mais) => ({ id, secao: 'Outros', nome: 'Item ' + id, padrao: 1, un: 'un', qtd: 1, pego: false, por: '', quando: null, ordem: Number(id.slice(1)), preco: null, obs: '', falta: false, ...(mais || {}) });
    let e = { v: 1, aberta: true, modo: 'rapida', abertura: { id: 'aaaa0000', por: 'Ana', em: 1 }, ultima: null, mercados: [], secoes: ['Outros'], unidades: ['un'], atividade: [],
      itens: [it('i1', { pego: true, por: 'Ana', preco: 5 }), it('i2', { pego: true, por: 'Bia' }), it('i3', { falta: true }), it('i4'), it('i5', { qtd: 0 })] };
    const compra = hex8();
    e = aplicarOp(e, op('finalizar', { compra, info: { mercado: 'Mercado X', data: '2026-12-05', total: '' } }), 'Bia');
    const u = e.ultima, t = textoDoResumo(u, 'Bia');
    ok(u.id === compra && u.por === 'Bia' && u.tipo === 'rapida' && u.total === 5 && t && !t.certo && t.pegos === 2 && t.semPreco === 1 && t.faltou.nomes[0] === 'Item i3' && t.semPegar.nomes[0] === 'Item i4' && t.quem.length === 2, 'finalizar no aparelho já deixa o resumo pronto para a folha (pegos, não tinha, sem pegar, quem)', '    veio ' + JSON.stringify(u));
    const agora = u.em + 60000;
    ok(resumoPorVer(u, '', agora) === true && resumoPorVer(u, 'outra', agora) === true, 'resumo de compra que acabou de acontecer e que este aparelho não viu: abre');
    ok(resumoPorVer(u, compra, agora) === false, 'já visto neste aparelho: não abre de novo');
    ok(resumoPorVer(u, '', u.em + RESUMO_NOVO_MS + 1) === false, 'primeiro uso com compra velha (mais de 12 h): não pula na tela');
    ok(resumoPorVer({ ...u, resumo: undefined }, '', agora) === false && resumoPorVer({ ...u, id: '' }, '', agora) === false && resumoPorVer({ ...u, em: null }, '', agora) === false && resumoPorVer(null, '', agora) === false, 'servidor antigo (sem id, sem resumo ou sem hora): nada abre sozinho');
    // Excluir a última compra faz a anterior voltar a ser "a última": ela já foi vista (é mais antiga), não pula de novo.
    const { lerVisto } = INI;
    const A = { ...u, id: 'compraA', em: u.em }, B = { ...u, id: 'compraB', em: u.em + 600000 }, depois = B.em + 60000;
    const vistoB = JSON.stringify({ id: B.id, em: B.em });
    ok(resumoPorVer(A, vistoB, depois) === false, 'excluída a compra B, a compra A (anterior, já vista) não abre o resumo de novo');
    ok(resumoPorVer(B, JSON.stringify({ id: A.id, em: A.em }), depois) === true && resumoPorVer(B, vistoB, depois) === false, 'compra mais nova que a última vista abre; a mesma não');
    ok(resumoPorVer({ ...A, id: 'cupomC', em: B.em + 1000 }, vistoB, depois) === true && resumoPorVer(A, { id: B.id, em: B.em }, depois) === false, 'vale a hora da compra, guardada junto com o id (texto ou objeto)');
    ok(JSON.stringify(lerVisto('abc')) === '{"id":"abc","em":0}' && JSON.stringify(lerVisto(vistoB)) === vistoB && lerVisto('') === null && lerVisto(null) === null && lerVisto('{lixo') === null && lerVisto('{"id":7}') === null && lerVisto({ id: 'x', em: 'y' }).em === 0,
      '"já vi" guardado: id com a hora; só o id (texto puro) também serve; lixo é ignorado');

    // "Tudo pego! · Finalizar compra": uma vez por lista aberta.
    const { ofereceFinalizar, entradaDeDono } = INI;
    ok(ofereceFinalizar({ on: 3, nt: 0, tot: 3 }, false, 'ab1', '') === true && ofereceFinalizar({ on: 2, nt: 1, tot: 3 }, false, 'ab1', '') === true, 'último item marcado (contando os "não tinha"): oferece finalizar');
    ok(ofereceFinalizar({ on: 3, nt: 0, tot: 3 }, false, 'ab1', 'ab1') === false && ofereceFinalizar({ on: 3, nt: 0, tot: 3 }, true, '', '1') === false, 'desmarcar e marcar de novo na mesma lista não repete o aviso (com ou sem id de abertura)');
    ok(ofereceFinalizar({ on: 3, nt: 0, tot: 3 }, false, 'ab2', 'ab1') === true, 'lista nova: avisa de novo');
    ok(ofereceFinalizar({ on: 2, nt: 0, tot: 3 }, false, 'ab1', '') === false && ofereceFinalizar({ on: 0, nt: 3, tot: 3 }, false, 'ab1', '') === false && ofereceFinalizar({ on: 0, nt: 0, tot: 0 }, false, 'ab1', '') === false && ofereceFinalizar(null, false, 'ab1', '') === false,
      'ainda falta item, nada pego ou lista vazia: não oferece');
    ok(ofereceFinalizar({ on: 1, nt: 0, tot: 1 }, true, 'ab1', '') === false && ofereceFinalizar({ on: 2, nt: 0, tot: 2 }, true, 'ab1', '') === true && ofereceFinalizar({ on: 1, nt: 0, tot: 1 }, false, 'ab1', '') === true,
      'compra rápida (põe e marca um de cada vez): com um item só não oferece; a partir do segundo, uma vez');

    // O aviso só fica enquanto for verdade, e só diz "Tudo pego!" quando tudo foi pego mesmo.
    const { nadaAPegar, textoTudoPego, avisoNotaCortada } = INI;
    ok(nadaAPegar({ on: 3, nt: 0, tot: 3 }) === true && nadaAPegar({ on: 1, nt: 1, tot: 2 }) === true, 'tudo pego (ou pego + "não tinha"): o aviso pode ficar na tela');
    ok(nadaAPegar({ on: 2, nt: 0, tot: 3 }) === false && nadaAPegar({ on: 3, nt: 0, tot: 4 }) === false && nadaAPegar({ on: 1, nt: 0, tot: 2 }) === false && nadaAPegar({ on: 0, nt: 2, tot: 2 }) === false && nadaAPegar({ on: 0, nt: 0, tot: 0 }) === false && nadaAPegar(null) === false,
      'desmarcou um item, desfez um "não tinha", entrou item novo ou a lista esvaziou: o aviso "Finalizar compra" sai da tela');
    ok(textoTudoPego({ on: 3, nt: 0, tot: 3 }) === 'Tudo pego!' && textoTudoPego(null) === 'Tudo pego!', 'tudo pego de verdade: "Tudo pego!"');
    ok(textoTudoPego({ on: 1, nt: 1, tot: 2 }) === 'Nada mais a pegar' && textoTudoPego({ on: 5, nt: 3, tot: 8 }) === 'Nada mais a pegar', 'com item que não tinha no mercado o aviso não diz "Tudo pego!"', '    veio ' + textoTudoPego({ on: 1, nt: 1, tot: 2 }));
    {
      const fonte = fs.readFileSync(path.join(AQUI, '..', 'app', 'js', 'ui-lista.js'), 'utf8');
      ok(fonte.includes('if (avisoTudo && !nadaAPegar(c)) tiraAvisoTudo()') && fonte.includes("toast(textoTudoPego(c), 'Finalizar compra'") && !fonte.includes("toast('Tudo pego!'"), 'a lista confere o aviso a cada vez que redesenha e usa o texto calculado');
    }
    // Nota com mais produtos do que o app lê: a conferência avisa.
    ok(avisoNotaCortada({ cortados: 50, linhas: new Array(300).fill({}) }) === 'Nota muito grande: o app leu os primeiros 300 produtos e 50 ficaram de fora. O total é o da nota inteira, então não bate com a soma dos produtos abaixo.', 'nota cortada: frase diz quantos foram lidos e quantos ficaram de fora');
    ok(/e 1 ficou de fora/.test(avisoNotaCortada({ cortados: 1, linhas: [{}] })) && avisoNotaCortada({ linhas: [{}] }) === '' && avisoNotaCortada({ cortados: 0, linhas: [{}] }) === '' && avisoNotaCortada({ cortados: 'x', linhas: [{}] }) === '' && avisoNotaCortada({ cortados: -3, linhas: [{}] }) === '' && avisoNotaCortada(null) === '',
      'nota normal, servidor antigo (sem o campo) ou valor torto: sem aviso');

    // Quem abriu entra direto e o aparelho já anota: corrigir o próprio nome depois não devolve à tela inicial.
    const casa = { aberta: true, modo: 'rapida', abertura: { id: 'casa0001', por: 'Carla', em: 1 }, itens: [] };
    ok(entradaDeDono(casa, 'Carla', null) === 'casa0001' && entradaDeDono(casa, 'Carla', '{"id":"outra","dentro":false}') === 'casa0001', 'quem abriu (inclusive a lista que nasce com a casa) e ainda não tem nada anotado: anota a entrada');
    ok(entradaDeDono(casa, 'Bia', null) === '' && entradaDeDono(casa, '', null) === '' && entradaDeDono({ ...casa, aberta: false }, 'Carla', null) === '' && entradaDeDono({ aberta: true }, 'Carla', null) === '',
      'lista de outra pessoa, sem nome, lista fechada ou servidor antigo: nada a anotar');
    ok(entradaDeDono(casa, 'Carla', { id: 'casa0001', dentro: false }) === '' && entradaDeDono(casa, 'Carla', { id: 'casa0001', dentro: true }) === '', 'o que o aparelho já decidiu nesta lista (entrou, ou voltou para a tela inicial) não é mexido');
    const anotado = JSON.stringify({ id: entradaDeDono(casa, 'Carla', null), dentro: true });
    ok(INI.estouDentro(casa, 'Carlinha', null) === false && INI.estouDentro(casa, 'Carlinha', anotado) === true, 'com a entrada anotada, trocar o nome para "Carlinha" não tira a pessoa da própria lista (sem a anotação, tiraria)');

    // Arquivo estragado escolhido em "Importar arquivo da nota": a tela não trava.
    {
      const t0 = Date.now();
      const r1 = INI.prepararNota('<b>' + '<a '.repeat(700000)), r2 = INI.prepararNota('<infNFe>' + '<imposto>'.repeat(250000)), r3 = INI.prepararNota('<b>' + '<!--'.repeat(500000));
      ok(Date.now() - t0 < 3000 && [r1, r2, r3].every(r => r.ok === false && r.erro === INI.MSG_NOTA_GRANDE), 'arquivo estragado de 2.000.000 de letras (tags que abrem e não fecham): recusado como "grande demais" sem demora (' + (Date.now() - t0) + ' ms)');
    }
  }

  console.log('\nArquivo da nota: o que o app confere antes de mandar');
  {
    const { prepararNota, textoDoArquivo, erroDaNota, MSG_NOTA_GRANDE, MSG_NOTA_VAZIA } = INI;
    const xml = fs.readFileSync(path.join(AQUI, 'nfce-exemplo.xml'), 'utf8');
    const p = prepararNota(xml);
    ok(p.ok && p.conteudo.length < xml.length && /<xProd>ARROZ BRANCO TIPO 1 5KG<\/xProd>/.test(p.conteudo) && !/<imposto|<enderEmit|<!--/.test(p.conteudo) && /<vNF>96\.60<\/vNF>/.test(p.conteudo), 'XML de exemplo: sai enxuto (sem impostos, endereço e comentários) e com os produtos e o total', '    ' + xml.length + ' → ' + (p.conteudo || '').length);
    ok(prepararNota('').erro === MSG_NOTA_VAZIA && prepararNota('   \n ').erro === MSG_NOTA_VAZIA && prepararNota(null).erro === MSG_NOTA_VAZIA, 'vazio: pede o arquivo ou o texto');
    ok(/PDF/.test(prepararNota('%PDF-1.7\n1 0 obj').erro || ''), 'PDF escolhido por engano: explica que o app não lê PDF');
    ok(prepararNota('PK\u0003\u0004abc').ok === false && prepararNota('abc\u0000\u0000def').ok === false, 'arquivo binário (zip, imagem) não vai para o servidor');
    ok(prepararNota('x'.repeat(OPS.MAX_NOTA_LETRAS + 1)).erro === MSG_NOTA_GRANDE, 'acima de 190.000 letras depois de enxugar: avisa no app, sem gastar o pedido');
    const aspas = prepararNota('"'.repeat(120000));
    ok(aspas.ok === false && aspas.erro === MSG_NOTA_GRANDE, 'texto que cabe em letras mas estoura o pedido (200.000) depois de escapado: avisa no app');
    const grande = '<html><head><style>' + 'a{color:red}'.repeat(30000) + '</style><script>' + 'var x=1;'.repeat(30000) + '</script></head><body><table><tr class="l" style="x" onclick="y()"><td>ARROZ</td></tr></table></body></html>';
    const pg = prepararNota(grande);
    ok(grande.length > 400000 && pg.ok && pg.conteudo.length < 200 && /<tr class="l"><td>ARROZ<\/td>/.test(pg.conteudo) && !/onclick|style|script/.test(pg.conteudo), 'página salva de 600 mil letras: scripts, estilos e atributos saem e ela cabe no pedido', '    ficou com ' + (pg.conteudo || '').length);
    const comEntidade = '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><nfeProc><NFe><infNFe Id="NFe1"><det><prod><xProd>&e;</xProd></prod></det></infNFe></NFe></nfeProc>';
    ok(prepararNota(comEntidade).ok === true && /<!DOCTYPE/.test(prepararNota(comEntidade).conteudo), 'o app não interpreta o XML (é só texto): DOCTYPE e entidades seguem como estão para o servidor recusar');
    // Bytes → texto
    const enc = new TextEncoder();
    ok(textoDoArquivo(enc.encode('<xProd>FEIJÃO PRETO</xProd>')) === '<xProd>FEIJÃO PRETO</xProd>', 'arquivo em UTF-8 (o XML da SEFAZ)');
    const comMarca = new Uint8Array([0xef, 0xbb, 0xbf, ...enc.encode('<a>é</a>')]);
    ok(prepararNota(textoDoArquivo(comMarca)).conteudo === '<a>é</a>', 'marca de ordem de bytes (BOM) no começo do arquivo não atrapalha');
    ok(textoDoArquivo(new Uint8Array([0x41, 0xc7, 0xda, 0x43, 0x41, 0x52])) === 'AÇÚCAR', 'página salva em Windows-1252 (acentos de um byte) é lida com os acentos certos');
    const u16 = new Uint8Array([0xff, 0xfe, 0x50, 0x00, 0xc3, 0x00, 0x4f, 0x00]);
    ok(textoDoArquivo(u16) === 'PÃO' && textoDoArquivo(u16.buffer) === 'PÃO' && textoDoArquivo(new Uint8Array(0)) === '', 'UTF-16 com marca, ArrayBuffer e arquivo vazio');
    // Mensagens de erro da leitura
    const er = (codigo, message) => Object.assign(new Error(message), { codigo });
    ok(/servidor da lista ainda não sabe/.test(erroDaNota(er('erro', 'Atualize o app: ele pediu algo que o servidor não conhece.'))), 'servidor antigo (não conhece "lerNota"): mensagem própria, sem mandar "atualizar o app"');
    ok(erroDaNota(er('nota', 'Não achei os produtos nesse arquivo.')) === 'Não achei os produtos nesse arquivo.' && /Sem internet/.test(erroDaNota(er('rede', 'x'))) && erroDaNota(er('erro', 'Pedido grande demais.')) === MSG_NOTA_GRANDE && /demorando/.test(erroDaNota(er('demora', 'x'))), 'erro do servidor passa como veio; sem internet, demora e pedido grande têm frase própria');
  }
}

// A nota por arquivo de ponta a ponta: o que o app prepara (inicio.js) é lido pelo servidor (ação 'lerNota') e dá a
// mesma nota da consulta pelo QR; depois segue o confirmarCupom de sempre.
async function testesDaNota() {
  console.log('\nNota por arquivo: do aparelho ao servidor');
  const xml = fs.readFileSync(path.join(AQUI, 'nfce-exemplo.xml'));
  const CHAVE = '26261211222333000181650010000123451123456780';
  const p = INI.prepararNota(INI.textoDoArquivo(new Uint8Array(xml)));
  let r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: p.conteudo });
  ok(r.ok === true && r.nota && r.nota.origem === 'arquivo' && r.nota.url === '' && r.nota.chave === CHAVE, 'o XML de exemplo, preparado pelo app, é lido pelo servidor (chave, origem "arquivo")', '    ' + JSON.stringify(r).slice(0, 300));
  const n = r.nota || { linhas: [] };
  ok(n.linhas.length === 7 && n.total === 96.6 && n.data === '2026-12-01' && /exemplo/i.test(n.mercado) && n.linhas[0].nomeCupom === 'ARROZ BRANCO TIPO 1 5KG' && n.linhas[0].unit === 27.9 && n.linhas[1].qtd === 2 && n.linhas[1].total === 14.98, '7 produtos (o repetido vem somado), total 96,60, data e mercado certos', '    veio ' + JSON.stringify([n.linhas.length, n.total, n.data, n.mercado, n.linhas.slice(0, 2)]));
  const q = await api({ acao: 'lerCupom', quem: 'Ana', url: 'http://nfce.sefaz.pe.gov.br/nfce/consulta?p=' + CHAVE + '|2|1|1|ABCDEF' });
  const canon = x => JSON.stringify((x.linhas || []).map(l => [l.nomeCupom, l.qtd, l.un, l.unit, l.total, l.itemId, l.secao, l.nomeNovo, l.unApp]));
  ok(q.ok === true && canon(q.nota) === canon(n) && q.nota.total === n.total && q.nota.mercado === n.mercado && q.nota.chave === n.chave, 'é a mesma nota que a consulta pelo QR devolve (produtos, casamento com a lista, total, mercado, chave)', '    QR ' + JSON.stringify([q.nota && [q.nota.total, q.nota.mercado, q.nota.data, q.nota.chave], [n.total, n.mercado, n.data, n.chave], canon(q.nota || {}) === canon(n)]));
  // O arquivo inteiro, sem enxugar, dá a mesma nota.
  const cru = await api({ acao: 'lerNota', quem: 'Ana', conteudo: xml.toString('utf8') });
  ok(cru.ok === true && canon(cru.nota) === canon(n), 'enxugar no app não muda o que o servidor entende');
  // Conteúdo hostil: o app manda como texto e o servidor recusa.
  const mal = INI.prepararNota('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]>' + xml.toString('utf8').replace(/^<\?xml[^>]*>/, ''));
  r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: mal.conteudo });
  ok(mal.ok && r.ok === false && r.codigo === 'nota' && INI.erroDaNota(Object.assign(new Error(r.erro), { codigo: r.codigo })) === r.erro, 'XML com DOCTYPE/ENTITY: recusado pelo servidor com código "nota", e a frase dele vai para a tela', '    ' + JSON.stringify(r).slice(0, 200));
  r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: INI.prepararNota('Oi, tudo bem? Isto não é uma nota.').conteudo });
  ok(r.ok === false && r.codigo === 'nota' && /produtos/.test(r.erro), 'texto que não é nota: "Não achei os produtos…"');
  // Daí em diante é o fluxo de sempre: confirmar grava a compra e a mesma nota vira duplicata.
  const decisoes = n.linhas.map(l => ({ nomeCupom: l.nomeCupom, qtd: l.qtd, un: l.unApp, unit: l.unit, total: l.total, secao: l.secao, acao: 'so' }));
  r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: { chave: n.chave, data: n.data, mercado: n.mercado, total: n.total, url: n.url }, decisoes, opc: { substituirId: '', atualizarPadrao: false, soHistorico: !!n.antiga, tipo: 'rapida' } });
  const hn = await api({ acao: 'historico', quem: 'Ana' });
  const cn = (hn.compras || []).find(c => c.origem === 'cupom' && c.total === 96.6 && c.data === n.data);
  ok(r.ok === true && !!r.estado && !!cn && cn.itens === 7, 'confirmar a nota importada grava a compra no histórico, como cupom', '    ' + JSON.stringify([r.ok, cn, (hn.compras || []).length]).slice(0, 400));
  r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: p.conteudo });
  ok(r.ok === true && r.nota.jaImportado === true, 'importar o mesmo arquivo de novo: o app mostra "já está no histórico" (duplicata pela chave)');
  r = await api({ acao: 'excluirTudo', quem: 'Ana' }).catch(() => null);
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

    // Versão do histórico: vem do servidor novo; estado de servidor antigo (sem 'hv') desliga as sugestões.
    ok(typeof st.S.base.hv === 'number' && SG.servidorSugere(st.S.base), 'o motor guarda a versão do histórico (hv)');
    st.substituirEstado({ ...st.S.base, v: st.S.base.v + 1000, hv: undefined });
    ok(st.S.base.hv === null && !SG.servidorSugere(st.S.base) && st.S.base.itens.length > 0, 'estado de servidor antigo: hv fica null e o resto segue igual');
    // Servidor publicado antes do app: o estado guardado pelo app antigo não tem 'hv' e a versão está em dia.
    // O app novo, ao abrir, pede o estado inteiro uma vez e o 'hv' chega sem ninguém mexer na lista.
    const vServ = (await api({ acao: 'ping', quem: 'Ana' })).v;
    const guardado = JSON.parse(mem.get('mercado:estado'));
    delete guardado.hv; guardado.v = vServ;
    st.sair();
    ok(!mem.has('mercado:conexao') && !mem.has('mercado:listas') && !mem.has('mercado:estado'), 'sair da única lista apaga a conexão e o que estava guardado dela');
    mem.set('mercado:conexao', JSON.stringify({ u: '/api', k: 'dev' }));
    mem.set('mercado:estado', JSON.stringify(guardado)); mem.set('mercado:fila', '[]');
    // A lista da janela é lida uma vez, na carga da página: aqui a "página nova" é o segundo import do motor.
    (await import(pathToFileURL(path.join(AQUI, '..', 'app', 'js', 'api.js')).href)).fixarAtiva();
    const st2 = await import(pathToFileURL(path.join(AQUI, '..', 'app', 'js', 'store.js')).href + '?abertura=2');
    ok(st2.S.carregado && st2.S.base.hv === null && st2.S.base.v === vServ && st2.S.base.sabeModo === true, '(preparo: app novo abre com o estado guardado pelo app antigo, sem hv, na versão do servidor)');
    st2.iniciar();
    ok(await ate(() => st2.S.base.hv != null, 5000) && SG.servidorSugere(st2.S.base), 'o hv chega na primeira sincronia, sem ninguém mexer na lista');
    // O mesmo para as casas: o estado guardado pelo app do commit anterior já tem 'hv' e 'modo', mas não tem 'casa'.
    // Sem pedir o estado inteiro, Ajustes ficaria sem "Nome da lista", "Pessoas" e "Segurança" até alguém mexer na lista.
    const g3 = JSON.parse(mem.get('mercado:estado'));
    delete g3.casa; delete g3.pessoas; g3.v = (await api({ acao: 'ping', quem: 'Ana' })).v;
    st2.sair();
    mem.set('mercado:conexao', JSON.stringify({ u: '/api', k: 'dev' }));
    mem.set('mercado:estado', JSON.stringify(g3)); mem.set('mercado:fila', '[]');
    (await import(pathToFileURL(path.join(AQUI, '..', 'app', 'js', 'api.js')).href)).fixarAtiva();
    const st3 = await import(pathToFileURL(path.join(AQUI, '..', 'app', 'js', 'store.js')).href + '?abertura=3');
    ok(st3.S.carregado && st3.S.base.casa === null && st3.S.base.hv != null && st3.S.base.sabeModo === true && st3.S.base.v === g3.v, '(preparo: estado guardado pelo app anterior, com hv e sem casa, na versão do servidor)');
    st3.iniciar();
    ok(await ate(() => !!st3.S.base.casa, 5000) && st3.S.base.casa.id === '0' && st3.S.base.pessoas.length > 0, 'a casa (nome da lista e pessoas) chega na primeira sincronia, sem ninguém mexer na lista', '    veio ' + JSON.stringify([st3.S.base.casa, st3.S.base.pessoas]));

    console.log('\nAbertura da lista e resumo, pelo motor');
    ok(st3.S.base.sabeAbertura === true && 'abertura' in st3.S.base, 'o motor guarda a abertura e sabe que o servidor a conhece');
    if (st3.S.estado.aberta !== false) { st3.enviar({ t: 'fecharLista' }); await ate(() => st3.pendentes() === 0, 5000); }
    const abre = st3.enviar({ t: 'abrirLista' });
    const ab0 = st3.S.estado.abertura;
    ok(ab0 && ab0.id === OPS.curto(abre.id) && ab0.por === st3.eu(), 'abrir a lista: na hora, a tela já sabe o id da abertura e que fui eu');
    ok(INI.estouDentro(st3.S.estado, st3.eu(), null) === true && INI.estouDentro(st3.S.estado, 'Bia', null) === false, 'eu entro direto; no celular da Bia aparece só o cartão');
    await ate(() => st3.pendentes() === 0, 5000);
    ok(st3.S.base.abertura && st3.S.base.abertura.id === OPS.curto(abre.id) && st3.S.base.abertura.por === st3.eu(), 'o servidor confirma a mesma abertura (mesmo id)');
    ok(JSON.parse(mem.get('mercado:estado')).abertura.id === OPS.curto(abre.id) && JSON.parse(mem.get('mercado:estado')).sabeAbertura === true, 'e ela fica guardada no aparelho (ao reabrir o app a decisão é imediata)');
    // A Bia abre outra lista por cima (lista nova): eu deixo de estar "dentro" pela regra de quem abriu.
    const abreBia = op('abrirLista', { modo: 'rapida' });
    await api({ acao: 'sync', quem: 'Bia', v: 0, ops: [op('fecharLista'), abreBia] });
    ok(await ate(() => st3.S.base.abertura && st3.S.base.abertura.id === OPS.curto(abreBia.id), 8000), 'a lista nova da Bia chega com outra abertura');
    const euEntrei = { id: OPS.curto(abre.id), dentro: true };
    ok(INI.estouDentro(st3.S.estado, st3.eu(), euEntrei) === false && INI.cartaoAberta(st3.S.estado, st3.eu()).titulo === 'Bia abriu uma compra rápida', 'lista nova aberta pela Bia: volto a ver só o cartão "Bia abriu uma compra rápida"');
    // Finalizar: o resumo sai na hora e o servidor devolve o mesmo.
    const tres = st3.S.estado.itens.slice(0, 3);
    tres.forEach(i => st3.enviar({ t: 'ajustar', item: i.id, qtd: 1 }));
    st3.enviar({ t: 'marcar', item: tres[0].id, valor: true });
    st3.enviar({ t: 'falta', item: tres[1].id, valor: true });
    const compra = hex8();
    st3.enviar({ t: 'finalizar', compra, info: { mercado: 'Mercado do Teste', data: '2026-12-05', total: '' } });
    const u = st3.S.estado.ultima;
    const tx = INI.textoDoResumo(u, st3.eu());
    ok(u && u.id === compra && st3.S.estado.abertura === null && tx && !tx.certo && tx.pegos === 1 && tx.faltou.n === 1 && tx.semPegar.n === 1 && tx.faltou.nomes[0] === tres[1].nome, 'finalizar: o resumo (1 pego, 1 não tinha, 1 sem pegar) existe na hora, antes da resposta do servidor', '    veio ' + JSON.stringify(u && u.resumo));
    await ate(() => st3.pendentes() === 0, 8000);
    const ub = st3.S.base.ultima;
    ok(ub && ub.id === compra && ub.por === st3.eu() && ub.tipo === 'rapida' && JSON.stringify(INI.resumoLimpo(ub.resumo)) === JSON.stringify(INI.resumoLimpo(u.resumo)), 'o servidor devolve a mesma compra (id) com o mesmo resumo: é o que o outro celular mostra', '    servidor ' + JSON.stringify(ub));
    ok(INI.resumoPorVer(ub, '', Date.now()) === true && INI.resumoPorVer(ub, compra, Date.now()) === false, 'no outro celular o resumo abre uma vez; em quem finalizou (já viu) não abre de novo');
    const hist = await api({ acao: 'historico', quem: 'Ana' });
    const ch = (hist.compras || []).find(c => String(c.id) === compra);
    ok(ch && JSON.stringify(INI.resumoLimpo(ch.resumo)) === JSON.stringify(INI.resumoLimpo(ub.resumo)), 'o histórico guarda o resumo da compra (fica acessível depois)');

    // Consulta automática bloqueada pela SEFAZ: o erro chega ao app com o motivo e com "importar".
    const A3 = await import(pathToFileURL(path.join(AQUI, '..', 'app', 'js', 'api.js')).href);
    let erroB = null;
    try { await A3.chamar('lerCupom', { url: 'http://nfce.sefaz.pe.gov.br/nfce/consulta?p=26261211222333000181650010000777771777777770|2|1|1|X&sefaz=bloqueio' }); } catch (e) { erroB = e; }
    ok(erroB && erroB.codigo === 'erro' && erroB.motivo === 'bloqueio' && erroB.importar === true && /Importar arquivo da nota/.test(erroB.message), 'SEFAZ pediu "não sou um robô": o erro traz motivo "bloqueio", importar = true e cita o botão "Importar arquivo da nota"', '    veio ' + JSON.stringify(erroB && [erroB.codigo, erroB.motivo, erroB.importar, erroB.message]));
    let erroF = null;
    try { await A3.chamar('lerCupom', { url: 'http://nfce.sefaz.pe.gov.br/nfce/consulta?p=26261211222333000181650010000777781777777780|2|1|1|X&sefaz=fora' }); } catch (e) { erroF = e; }
    ok(erroF && erroF.motivo === 'fora' && erroF.importar === true, 'SEFAZ fora do ar: motivo "fora", também oferece importar');
    let erroL = null;
    try { await A3.chamar('lerCupom', { url: 'https://exemplo.invalid/nota' }); } catch (e) { erroL = e; }
    ok(erroL && erroL.motivo === undefined && erroL.importar === undefined, 'link que não é da SEFAZ: sem motivo e sem oferecer importar');
    // E a nota por arquivo, pelo caminho do app (chave da lista, quem, versão).
    const lida = await A3.chamar('lerNota', { conteudo: INI.prepararNota(fs.readFileSync(path.join(AQUI, 'nfce-exemplo.xml'), 'utf8')).conteudo });
    ok(lida.ok === true && lida.nota.linhas.length === 7 && lida.nota.origem === 'arquivo', 'chamar("lerNota") pelo app devolve a nota pronta para a conferência');

    // App novo abrindo com o estado guardado pelo app anterior (sem "abertura"): pede o estado inteiro uma vez.
    const g4 = JSON.parse(mem.get('mercado:estado'));
    delete g4.abertura; delete g4.sabeAbertura; g4.v = (await api({ acao: 'ping', quem: 'Ana' })).v;
    st3.sair();
    mem.set('mercado:conexao', JSON.stringify({ u: '/api', k: 'dev' }));
    mem.set('mercado:estado', JSON.stringify(g4)); mem.set('mercado:fila', '[]');
    A3.fixarAtiva();
    const st4 = await import(pathToFileURL(path.join(AQUI, '..', 'app', 'js', 'store.js')).href + '?abertura=4');
    ok(st4.S.carregado && st4.S.base.sabeAbertura === false && st4.S.base.abertura === null && st4.S.base.v === g4.v, '(preparo: estado guardado pelo app anterior, sem abertura, na versão do servidor)');
    ok(INI.estouDentro({ ...st4.S.base, aberta: true }, 'Bia', null) === true, 'enquanto o servidor não conta de quem é a lista, o app entra direto (como antes)');
    st4.iniciar();
    ok(await ate(() => st4.S.base.sabeAbertura === true, 5000), 'a abertura chega na primeira sincronia, sem ninguém mexer na lista');
    // Estado de servidor antigo (sem o campo): sabeAbertura fica falso e nada quebra.
    st4.substituirEstado({ ...st4.S.base, v: st4.S.base.v + 1000, abertura: undefined, sabeAbertura: undefined, ultima: { data: '2026-12-01', mercado: 'X', total: 10, itens: 2, origem: 'app' } });
    ok(st4.S.base.sabeAbertura === false && st4.S.base.abertura === null && INI.textoDoResumo(st4.S.base.ultima, 'Ana') === null && INI.resumoPorVer(st4.S.base.ultima, '', Date.now()) === false, 'servidor antigo: sem abertura e sem resumo, o app segue como antes (entra direto, nada abre sozinho)');
    st4.sair();
  } finally { globalThis.fetch = fetchReal; }
}

// Convites e várias listas no mesmo aparelho (api.js + store.js), contra o servidor local.
// Cada "página aberta" é um import novo do motor (store.js?…): ele fixa a lista ativa na carga, como no navegador.
async function testesDasListas() {
  console.log('\nConvite: o que o app entende (lerConvite) e a mensagem enviada');
  const mem = new Map();
  const ouv = {};
  let recargas = 0;
  const poe = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  poe('localStorage', { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => { mem.set(k, String(v)); }, removeItem: k => { mem.delete(k); } });
  poe('document', { hidden: false, addEventListener() {} });
  poe('addEventListener', (t, fn) => { (ouv[t] = ouv[t] || []).push(fn); });
  poe('location', { href: BASE + '/', origin: BASE, pathname: '/', reload() { recargas++; } });
  const dorme = ms => new Promise(r => setTimeout(r, ms));
  const ate = async (cond, ms) => { const fim = Date.now() + ms; while (Date.now() < fim) { if (cond()) return true; await dorme(50); } return cond(); };
  const raiz = pathToFileURL(path.join(AQUI, '..', 'app', 'js')).href;
  const A = await import(raiz + '/api.js');
  let nPagina = 0;
  // "Abre o app": a lista ativa é relida do aparelho e o motor sobe do zero.
  const abre = async () => { A.fixarAtiva(); for (const k of Object.keys(ouv)) delete ouv[k]; return import(raiz + '/store.js?pagina=' + (++nPagina) + '-' + process.pid); };
  const idem = () => crypto.randomBytes(12).toString('hex');
  const HEX = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
  const lj = k => JSON.parse(mem.get(k) || 'null');
  const fetchReal = globalThis.fetch;

  try {
    A.usarApi('/api');
    let c = A.lerConvite('https://exemplo.test/app/#j=k7qp3m-' + HEX + '&c=K7QP3M&de=Maria&p=Jos%C3%A9');
    ok(c && c.tipo === 'token' && c.token === 'k7qp3m-' + HEX && c.codigo === 'K7QP3M' && c.de === 'Maria' && c.para === 'José', 'link #j=…&c=…&de=…&p=…: convite, código, quem convidou e para quem', '    veio ' + JSON.stringify(c));
    c = A.lerConvite('#j=0-' + HEX + '&c=K7QP3M');
    ok(c && c.tipo === 'token' && c.token === '0-' + HEX && !c.de && !c.para, 'convite da casa antiga (0-…) também é entendido');
    ok(['k7qp3m', 'K7Q P3M', 'K7Q-P3M', '  k7q p3m  '].every(t => { const x = A.lerConvite(t); return x && x.tipo === 'codigo' && x.codigo === 'K7QP3M'; }), 'código digitado em minúsculas, com espaço ou com hífen');
    c = A.lerConvite('K7O P3M');
    ok(c && c.tipo === 'malformado' && c.motivo === 'letras', 'código com a letra O: aviso próprio, sem perguntar ao servidor');
    ok(['K7Q', 'K7QP3', 'K7QP3MXX'].every(t => { const x = A.lerConvite(t); return x && x.tipo === 'malformado' && x.motivo === 'curto'; }), 'código com menos (ou mais) de 6 caracteres: aviso próprio');
    ok(A.lerConvite('') === null && A.lerConvite('isto não é um convite, é só uma frase') === null, 'texto qualquer não é convite');
    ok(A.codigoBonito('K7QP3M') === 'K7Q P3M', 'o código aparece em dois grupos: K7Q P3M');

    const conv = { convite: 'k7qp3m-' + HEX, codigo: 'K7QP3M', de: 'Maria', para: 'José' };
    const msg = A.textoConvite(conv, 'https://exemplo.test/app/');
    const linhas = msg.split('\n');
    ok(linhas[0] === 'Oi, José! Entre na nossa lista de compras do mercado. É só tocar no link:', 'mensagem do convite começa pelo nome de quem recebe', '    veio ' + linhas[0]);
    ok(linhas[1] === 'https://exemplo.test/app/#j=k7qp3m-' + HEX + '&c=K7QP3M&de=Maria&p=Jos%C3%A9', 'o link vai sozinho numa linha, com o acento codificado', '    veio ' + linhas[1]);
    ok(linhas[2] === '' && linhas[3] === 'Se pedir um código, digite: K7Q P3M' && /ícone do Mercado/.test(linhas[linhas.length - 1]), 'depois vêm o código e, por último, a linha do ícone');
    c = A.lerConvite(msg);
    ok(c && c.tipo === 'token' && c.token === conv.convite && c.codigo === 'K7QP3M' && c.para === 'José' && c.de === 'Maria', 'a mensagem inteira colada entra pelo convite do link (não pelo código)', '    veio ' + JSON.stringify(c));
    c = A.lerConvite(msg.replace(/\n/g, ' '));
    ok(c && c.tipo === 'token' && c.para === 'José', 'e também colada num campo de uma linha só');
    c = A.lerConvite(linhas.slice(3).join('\n'));
    ok(c && c.tipo === 'codigo' && c.codigo === 'K7QP3M', 'só o fim da mensagem ("digite: K7Q P3M") entra pelo código');
    const semNome = A.textoConvite({ convite: conv.convite, codigo: 'K7QP3M', de: 'Maria' }, 'https://exemplo.test/app/');
    ok(semNome.startsWith('Oi! ') && !/[&]p=/.test(semNome), 'sem o nome de quem recebe: começa por "Oi!" e o link sai sem p=');
    ok(/de=D%27%C3%81vila%20%28m%C3%A3e%29/.test(A.linkConvite({ convite: conv.convite, codigo: 'K7QP3M', de: "D'Ávila (mãe)" }, 'x/')), 'nome com apóstrofo e parênteses não quebra o link');

    const b64 = o => Buffer.from(JSON.stringify(o), 'utf8').toString('base64url');
    c = A.lerConvite(BASE + '/#c=' + b64({ u: BASE + '/api', k: 'dev' }));
    ok(c && c.tipo === 'antigo' && c.con.k === 'dev', 'link antigo (#c=) do servidor do config continua valendo');
    c = A.lerConvite('#c=' + b64({ u: 'https://outro.example/exec', k: 'dev' }));
    ok(c && c.tipo === 'outro', 'link antigo apontando para outro servidor é recusado');
    A.usarApi('');
    c = A.lerConvite(b64({ u: 'https://outro.example/exec', k: 'dev' }));
    ok(c && c.tipo === 'antigo', 'sem servidor no config (desenvolvimento), o código antigo de qualquer servidor é aceito');
    A.usarApi('/api');

    console.log('\nListas no aparelho: migração da conexão antiga');
    const cfg = fs.readFileSync(path.join(AQUI, '..', 'app', 'config.js'), 'utf8');
    ok(/export const API = '';/.test(cfg) && !/script\.google\.com\/macros\/s\/[\w-]{10,}/.test(cfg), 'app/config.js vai vazio para o repositório (a URL entra na publicação)');
    const sw = fs.readFileSync(path.join(AQUI, '..', 'app', 'sw.js'), 'utf8');
    const modulos = fs.readdirSync(path.join(AQUI, '..', 'app', 'js')).filter(n => n.endsWith('.js'));
    ok(/'config\.js'/.test(sw) && modulos.every(n => sw.includes("'js/" + n + "'")), 'o service worker guarda o config.js e todos os módulos do app', '    faltou ' + modulos.filter(n => !sw.includes("'js/" + n + "'")).join(', '));
    const fluxo = fs.readFileSync(path.join(AQUI, '..', '.github', 'workflows', 'pages.yml'), 'utf8');
    ok(/vars\.MERCADO_API_URL/.test(fluxo) && /app\/config\.js/.test(fluxo), 'a publicação grava app/config.js a partir da variável MERCADO_API_URL');

    // Aparelho como estava antes da atualização: conexão {u,k}, estado e uma alteração presa na fila.
    const e0 = (await api({ acao: 'sync', quem: 'Ana', v: -1, ops: [] })).estado;
    const arroz = e0.itens.find(i => i.nome === 'Arroz');
    const presa = { id: uuid(), em: Date.now(), t: 'ajustar', item: arroz.id, obs: 'presa antes da atualização' };
    mem.clear();
    mem.set('mercado:conexao', JSON.stringify({ u: BASE + '/api', k: 'dev' }));
    mem.set('mercado:estado', JSON.stringify(e0)); mem.set('mercado:fila', JSON.stringify([presa])); mem.set('mercado:eu', 'Ana');
    let st = await abre();
    let l = lj('mercado:listas');
    ok(Array.isArray(l) && l.length === 1 && l[0].id === '0' && l[0].nome === 'Nossa lista' && l[0].k === 'dev' && !('u' in l[0]), 'a conexão antiga vira a lista "0", sem endereço próprio (igual ao do config)', '    veio ' + JSON.stringify(l));
    ok(mem.get('mercado:ativa') === '0' && mem.has('mercado:conexao'), 'ela passa a ser a lista que abre, e a conexão antiga fica no lugar');
    ok(st.idLista() === '0' && st.S.carregado && st.pendentes() === 1, 'o estado e a fila pendente guardados continuam valendo');
    st.iniciar();
    ok(await ate(() => st.pendentes() === 0, 6000) && st.S.base.itens.find(i => i.id === arroz.id).obs === 'presa antes da atualização', 'a alteração presa sobe com a chave antiga, sem passo manual');
    ok(st.S.base.casa && st.S.base.casa.id === '0' && Array.isArray(st.S.base.pessoas) && st.S.base.pessoas.includes('Ana'), 'o estado traz a casa e as pessoas da lista');
    st.sair();
    mem.clear();
    mem.set('mercado:conexao', JSON.stringify({ u: 'https://outro.example/exec', k: 'x1' }));
    A.fixarAtiva();
    l = lj('mercado:listas');
    ok(l.length === 1 && l[0].u === 'https://outro.example/exec' && A.conexao().u === 'https://outro.example/exec', 'conexão antiga de OUTRO servidor guarda o endereço dela');

    console.log('\nLista nova, convite e entrada');
    mem.clear(); mem.set('mercado:eu', 'Ana'); A.fixarAtiva();
    ok(A.conexao() === null && A.listas().length === 0, 'aparelho sem lista: nada conectado');
    let erro = null;
    try { await A.chamarPublico('criarCasa', { quem: 'Ana', idem: 'curto' }); } catch (e) { erro = e; }
    ok(erro && erro.codigo === 'erro', 'criar sem identificador válido é recusado');
    const idemA = idem();
    const rA = await A.chamarPublico('criarCasa', { quem: 'Ana', idem: idemA }, { espera: 90000 });
    const rA2 = await A.chamarPublico('criarCasa', { quem: 'Ana', idem: idemA }, { espera: 90000 });
    ok(/^[a-z2-9]{6}\.[0-9a-f]{32}$/.test(rA.k) && rA.casa.nome === 'Lista de Ana' && A.idDaChave(rA.k) === rA.casa.id, 'criar devolve a chave "<id>.<segredo>" e a lista se chama "Lista de Ana"', '    veio ' + JSON.stringify(rA));
    ok(rA2.k === rA.k && rA2.casa.id === rA.casa.id, 'repetir a criação com o mesmo identificador devolve a mesma lista (toque duplo, reenvio)');
    const idA = rA.casa.id;
    const zeroAntes = JSON.stringify((await api({ acao: 'sync', quem: 'Ana', v: -1, ops: [] })).estado.itens);
    ok(A.guardarLista({ id: idA, nome: rA.casa.nome, k: rA.k }, true) === true && mem.get('mercado:ativa') === idA && !('u' in lj('mercado:listas')[0]), 'a lista nova fica guardada, sem endereço próprio, e é a que abre');
    st = await abre();
    st.iniciar();
    ok(await ate(() => st.S.carregado, 6000) && st.idLista() === idA, 'o motor abre a lista nova');
    ok(st.S.base.aberta === true && st.S.base.modo === 'rapida' && st.S.base.itens.length > 20 && st.S.base.itens.every(i => i.qtd === 0 && i.padrao === 0), 'ela nasce aberta, em modo rápido, só com sugestões (nada "de costume")');
    ok(mem.has('mercado:estado:' + idA) && !mem.has('mercado:estado'), 'o estado dela fica em chave própria (mercado:estado:<id>)');
    const itA = st.S.base.itens[0];
    st.enviar({ t: 'ajustar', item: itA.id, qtd: 2 });
    ok(lj('mercado:fila:' + idA).length === 1 && !mem.has('mercado:fila'), 'e a fila também');
    ok(await ate(() => st.pendentes() === 0, 6000) && st.S.base.itens.find(i => i.id === itA.id).qtd === 2, 'o que se mexe nela sobe para ela');
    ok(JSON.stringify((await api({ acao: 'sync', quem: 'Ana', v: -1, ops: [] })).estado.itens) === zeroAntes, 'e nada muda na lista "0"');
    st.enviar({ t: 'nomeLista', nome: '  =Casa da mãe  ' });
    ok(st.nomeLista() === 'Casa da mãe', 'trocar o nome da lista aparece na hora');
    ok(await ate(() => st.pendentes() === 0 && st.S.base.casa.nome === 'Casa da mãe', 6000) && lj('mercado:listas')[0].nome === 'Casa da mãe', 'o servidor confirma e o nome guardado no aparelho acompanha');

    const cv = await A.chamar('convidar', {}, {});
    ok(/^[a-z2-9]{6}-[0-9a-f]{32}$/.test(cv.convite) && /^[A-HJKMNP-Z2-9]{6}$/.test(cv.codigo) && cv.convite.split('-')[0] === idA && cv.ate > Date.now(), 'convidar devolve o convite, o código curto e a validade');
    const cv2 = await A.chamar('convidar', {}, {});
    ok(cv2.convite === cv.convite && cv2.codigo === cv.codigo, 'abrir "Convidar" de novo renova o mesmo convite (o link já enviado continua valendo)');
    const lido = A.lerConvite(A.textoConvite({ convite: cv.convite, codigo: cv.codigo, de: 'Ana', para: 'Bia' }, BASE + '/'));
    const outroAparelho = idem();
    const eB = await A.chamarPublico('entrar', { quem: lido.para, convite: lido.token, idem: outroAparelho });
    ok(eB.k === rA.k && eB.casa.id === idA && eB.de === 'Ana', 'quem recebe a mensagem entra pelo link e ganha a chave da lista');
    const eB2 = await A.chamarPublico('entrar', { quem: 'Carla', convite: cv.codigo.toLowerCase().slice(0, 3) + ' ' + cv.codigo.toLowerCase().slice(3), idem: idem() });
    ok(eB2.k === rA.k, 'e pelo código digitado em minúsculas, com espaço');
    erro = null;
    try { await A.chamarPublico('entrar', { quem: 'Ana', convite: cv.convite, idem: idem() }); } catch (e) { erro = e; }
    ok(erro && erro.codigo === 'nome', 'nome que já está na lista: o servidor pergunta (código "nome")');
    const eu2 = await A.chamarPublico('entrar', { quem: 'Ana', convite: cv.convite, idem: idem(), mesmo: true });
    ok(eu2.k === rA.k, '"Sou eu" (mesmo:true) entra');
    erro = null;
    try { await A.chamarPublico('entrar', { quem: 'Dora', convite: idA + '-' + HEX, idem: idem() }); } catch (e) { erro = e; }
    ok(erro && erro.codigo === 'convite', 'convite que não existe: código "convite"');
    ok(await ate(() => (st.S.base.pessoas || []).includes('Bia') && st.S.base.atividade.some(a => a.t === 'entrou' && a.q === 'Bia'), 6000), 'quem já estava na lista vê a pessoa nova em Pessoas e "entrou na lista" na atividade');

    console.log('\nSó você na lista: trocar de nome e sair');
    ok(st.soEuNaLista() === false, 'com outras pessoas na lista, não há aviso de "só você"');
    for (const q of st.S.base.pessoas.filter(n => n !== 'Ana')) await A.chamar('sair', {}, { quem: q });
    ok(await ate(() => st.S.base.pessoas.join() === 'Ana', 6000) && st.soEuNaLista() === true, 'as outras pessoas saíram (o app delas avisa o servidor): quem ficou passa a ver o aviso de "só você está nesta lista"');
    st.definirEu('Ana Maria');
    ok(st.eu() === 'Ana Maria' && st.S.base.pessoas.join() === 'Ana' && st.soEuNaLista() === true && lj('mercado:era:' + idA) === 'Ana', 'trocar o próprio nome: na hora, o nome antigo não conta como outra pessoa (o aviso continua)');
    st.sincronizar();
    ok(await ate(() => st.S.base.pessoas.join() === 'Ana Maria' && !mem.has('mercado:era:' + idA), 6000) && st.soEuNaLista() === true, 'o servidor troca o nome antigo pelo novo em Pessoas, o app para de mandar o antigo e o aviso continua');
    st.definirEu('Aninha'); st.definirEu('Ana');
    ok(lj('mercado:era:' + idA) === 'Ana Maria' && st.soEuNaLista() === true, 'duas trocas seguidas antes de sincronizar: vale o nome que o servidor conhece');
    st.definirEu('Ana Maria');
    ok(!mem.has('mercado:era:' + idA), 'voltar ao nome que o servidor conhece desfaz o aviso de troca');
    st.definirEu('Ana'); st.sincronizar();
    ok(await ate(() => st.S.base.pessoas.join() === 'Ana' && !mem.has('mercado:era:' + idA), 6000), '(de volta a "Ana")');
    await A.chamar('sync', { ops: [] }, { quem: 'Bia' });
    st.enviar({ t: 'ajustar', item: itA.id, qtd: 3 });
    ok(await ate(() => st.pendentes() === 0 && st.S.base.pessoas.join() === 'Ana,Bia', 6000) && st.soEuNaLista() === false, 'com outra pessoa de volta na lista, o aviso some');

    console.log('\nUma janela, uma lista');
    // Resposta com o 'c' de outra casa: nada é gravado e a página recarrega.
    const estadoAntes = mem.get('mercado:estado:' + idA), vAntes = st.S.base.v;
    recargas = 0;
    let trocaC = true;
    globalThis.fetch = async (...a) => {
      const r = await fetchReal(...a);
      if (!trocaC) return r;
      const j = await r.json(); j.c = 'zzzzzz'; j.v = 999999; j.estado = { ...(j.estado || st.S.base), v: 999999, itens: [] };
      return { ok: true, status: 200, json: async () => j };
    };
    st.sincronizar();
    ok(await ate(() => recargas > 0, 4000), 'resposta de outra casa: a página recarrega');
    ok(mem.get('mercado:estado:' + idA) === estadoAntes && st.S.base.v === vAntes && st.S.base.itens.length > 0, 'e o estado dela nunca é gravado');
    trocaC = false; globalThis.fetch = fetchReal;
    st.substituirEstado({ ...st.S.base, v: vAntes + 50, itens: [], casa: { id: 'zzzzzz', nome: 'Outra' } });
    ok(st.S.base.v === vAntes && st.S.base.itens.length > 0, 'estado inteiro de outra casa (cupom, pendentes) também é descartado');

    // Duas listas no aparelho: a "0" (do dono) e a nova. Outra janela troca a que abre: esta recarrega.
    A.guardarLista({ id: '0', nome: 'Nossa lista', k: 'dev' });
    st = await abre();
    st.iniciar();
    await ate(() => st.S.carregado && st.ultimaSincronia() > 0, 6000);
    ok(st.idLista() === idA && A.listas().length === 2, 'com duas listas guardadas, abre a que estava ativa');
    recargas = 0;
    mem.set('mercado:ativa', '0');                                // a outra janela trocou de lista
    (ouv.storage || []).forEach(fn => fn({ key: 'mercado:ativa' }));
    ok(recargas === 1, 'outra janela trocou de lista: esta para e recarrega');
    st.enviar({ t: 'ajustar', item: itA.id, qtd: 5 });
    await dorme(500);
    ok(lj('mercado:fila:' + idA).length === 1 && !lj('mercado:fila'), 'depois disso nenhum pedido sai desta janela: a fila da lista A espera, guardada na chave dela');
    mem.set('mercado:ativa', idA);

    console.log('\nTrocar de lista e subir a fila da que não está aberta');
    // Abre a lista "0" com a fila de A presa: drenarInativas sobe a de A com a chave de A.
    ok(A.trocarLista('0') && mem.get('mercado:ativa') === '0', 'trocar grava qual lista abre');
    ok(A.filaGuardada(idA) === 1, 'Ajustes sabe quantas alterações da outra lista esperam para subir');
    st = await abre();
    ok(st.idLista() === '0' && A.conexao().k === 'dev', 'a página nova abre a lista "0"');
    st.iniciar();
    ok(await ate(() => A.filaGuardada(idA) === 0, 6000), 'a fila da lista que não está aberta sobe sozinha, com a chave dela');
    const estA = (await api({ k: rA.k, acao: 'sync', quem: 'Ana', v: -1, ops: [] })).estado;
    ok(estA.itens.find(i => i.id === itA.id).qtd === 5, 'e a alteração chega na lista certa');
    await ate(() => st.S.carregado && st.ultimaSincronia() > 0, 6000);
    ok(st.S.base.casa.id === '0' && st.S.base.itens.some(i => i.nome === 'Arroz') && !st.S.base.itens.some(i => i.id === itA.id && i.qtd === 5), 'a lista aberta não recebe nada da outra');
    ok(lj('mercado:estado:' + idA) && mem.has('mercado:estado'), 'trocar e voltar preserva o que cada uma tinha guardado');

    console.log('\nAcesso tirado e a volta pelo convite');
    A.trocarLista(idA);
    st = await abre();
    st.iniciar();
    await ate(() => st.ultimaSincronia() > 0, 6000);
    const nova = await api({ k: rA.k, acao: 'trocarChave', quem: 'Bia' });   // outro celular tirou o acesso dos demais
    ok(nova.ok && nova.k !== rA.k, '(preparo: outro celular trocou a chave da lista)');
    st.enviar({ t: 'ajustar', item: itA.id, qtd: 7 });
    ok(await ate(() => st.semAcesso(), 6000) && st.status() === 'erro', 'chave recusada: a lista fica marcada como sem acesso');
    ok(lj('mercado:listas').find(x => x.id === idA).semAcesso === true && st.pendentes() === 1 && lj('mercado:fila:' + idA).length === 1, 'a marca vai para o aparelho e a fila NÃO é apagada');
    ok(lj('mercado:listas').find(x => x.id === '0').semAcesso !== true, 'a outra lista não é afetada');
    // Alguém da lista manda um convite novo; este aparelho entra com "sou eu" e só a chave muda.
    const cvN = await api({ k: nova.k, acao: 'convidar', quem: 'Bia' });
    const volta = await A.chamarPublico('entrar', { quem: 'Ana', convite: cvN.convite, idem: A.aparelho(), mesmo: true });
    ok(volta.k === nova.k && A.guardarLista({ id: volta.casa.id, nome: volta.casa.nome, k: volta.k }, true), 'o convite novo devolve a chave nova');
    ok(lj('mercado:listas').length === 2 && !lj('mercado:listas').find(x => x.id === idA).semAcesso && lj('mercado:fila:' + idA).length === 1, 'troca só a chave daquela lista: nada duplica, a marca some e a fila fica');
    st = await abre();
    st.iniciar();
    ok(await ate(() => st.pendentes() === 0 && !st.semAcesso(), 6000) && st.S.base.itens.find(i => i.id === itA.id).qtd === 7, 'ao abrir de novo, o que estava preso sobe com a chave nova');
    const ap = A.aparelho();
    ok(/^[A-Za-z0-9]{20}$/.test(ap) && A.aparelho() === ap && mem.get('mercado:aparelho') === ap, 'o identificador do aparelho é criado uma vez e reaproveitado');

    console.log('\nTirar o acesso dos outros com um poll no caminho');
    {
      // Um poll de rotina sai com a chave antiga e só chega ao servidor DEPOIS da troca: volta recusado. Quem foi
      // recusada foi a chave antiga, não este celular.
      // Todos os polls são segurados por mais de um intervalo (3 s): o desta página com certeza está entre eles.
      const presos = []; let segurar = true;
      globalThis.fetch = async (u, o) => {
        if (segurar && o && /"acao":"sync"/.test(String(o.body))) await new Promise(r => { presos.push(r); });
        return fetchReal(u, o);
      };
      const ultima = st.ultimaSincronia();
      await dorme(3800);
      ok(presos.length >= 1 && st.ultimaSincronia() === ultima, '(preparo: o poll desta página saiu com a chave antiga e ainda não chegou ao servidor)');
      segurar = false;
      const soltar = () => presos.forEach(r => r());
      const kAntes = A.conexao().k;
      const troca = await A.chamar('trocarChave', {}, { espera: 30000 });
      A.atualizarLista(idA, { k: String(troca.k) });
      st.sincronizar();
      soltar();
      await dorme(700);
      ok(troca.k !== kAntes && A.conexao().k === troca.k, '(preparo: a chave foi trocada por este celular)');
      ok(!st.semAcesso() && st.status() !== 'erro' && st.mensagemErro() === '' && !lj('mercado:listas').find(x => x.id === idA).semAcesso,
        'o poll antigo recusado não marca ESTE celular como sem acesso', '    veio ' + JSON.stringify([st.semAcesso(), st.status(), st.mensagemErro()]));
      st.enviar({ t: 'ajustar', item: itA.id, qtd: 8 });
      ok(await ate(() => st.pendentes() === 0, 6000) && st.S.base.itens.find(i => i.id === itA.id).qtd === 8 && st.S.base.pessoas.join() === 'Ana', 'e ele segue sincronizando sozinho com a chave nova (em "Pessoas" fica só quem tirou o acesso)');
      globalThis.fetch = fetchReal;
      nova.k = troca.k;

      console.log('\nFila da lista fechada: tenta de novo quando o app volta para a tela');
      A.trocarLista('0');
      st = await abre();
      mem.set('mercado:fila:' + idA, JSON.stringify([{ id: uuid(), em: Date.now(), t: 'ajustar', item: itA.id, qtd: 9 }]));
      let cair = true;
      globalThis.fetch = async (u, o) => { if (cair && o && String(o.body).includes(troca.k)) throw new Error('servidor fora'); return fetchReal(u, o); };
      st.iniciar();
      await ate(() => st.ultimaSincronia() > 0, 6000); await dorme(400);
      ok(st.idLista() === '0' && A.filaGuardada(idA) === 1, '(preparo: ao abrir, o servidor falhou para a lista fechada e a alteração dela ficou esperando)');
      cair = false;
      (ouv.pageshow || []).forEach(fn => fn());                    // o app volta do segundo plano
      ok(await ate(() => A.filaGuardada(idA) === 0, 6000), 'ao voltar para a tela, a fila da lista fechada sobe (antes, só ao fechar e abrir o app)');
      const estA2 = (await api({ k: troca.k, acao: 'sync', quem: 'Ana', v: -1, ops: [] })).estado;
      ok(estA2.itens.find(i => i.id === itA.id).qtd === 9, 'e a alteração chega na lista certa');
      globalThis.fetch = fetchReal;
      A.trocarLista(idA);
      st = await abre();
      st.iniciar();
      await ate(() => st.ultimaSincronia() > 0, 6000);
    }

    console.log('\nOutra janela, limite de listas e sair');
    mem.set('mercado:listas', JSON.stringify(lj('mercado:listas').map(x => x.id === idA ? { ...x, k: idA + '.' + HEX } : x)));
    ok(A.conferirAparelho() === 'chave' && A.conexao().k === idA + '.' + HEX, 'outra janela recebeu chave nova para esta lista: a cópia da memória acompanha');
    A.guardarLista({ id: idA, nome: 'Casa da mãe', k: nova.k });
    for (const x of ['aaaaaa', 'bbbbbb', 'cccccc']) A.guardarLista({ id: x, nome: 'L ' + x, k: x + '.' + HEX });
    ok(A.listas().length === 5 && A.guardarLista({ id: 'dddddd', nome: 'Sexta', k: 'dddddd.' + HEX }) === false && A.listas().length === 5, 'o aparelho guarda no máximo 5 listas');
    ok(A.guardarLista({ id: '../x', nome: 'x', k: 'k' }) === false, 'id de lista fora do formato não é guardado');
    ['aaaaaa', 'bbbbbb', 'cccccc'].forEach(x => A.removerLista(x));
    const pesAntes = (await api({ k: nova.k, acao: 'sync', quem: 'Ana', v: -1, ops: [] })).estado.pessoas;
    const avisou = await st.avisarSaida();
    const pesDepois = (await api({ k: nova.k, acao: 'sync', quem: 'Bia', v: -1, ops: [] })).estado.pessoas;
    ok(avisou === true && pesAntes.includes('Ana') && !pesDepois.includes('Ana'), 'ao sair, o app avisa o servidor e o nome some de Pessoas para quem ficou');
    const sobraram = st.sair();
    ok(sobraram === 1 && A.listas().length === 1 && A.listas()[0].id === '0' && mem.get('mercado:ativa') === '0', 'sair da lista aberta, com outra guardada, ativa a outra');
    ok(!mem.has('mercado:estado:' + idA) && !mem.has('mercado:fila:' + idA) && mem.has('mercado:estado'), 'só o que era da lista que saiu é apagado');
    ok(A.conferirAparelho() === 'trocou', 'a janela que ficou sem lista sabe que tem de recarregar');
    st = await abre();
    ok(st.idLista() === '0' && st.S.carregado, 'a página nova abre a lista que sobrou, com o estado dela');
    ok(st.sair() === 0 && !mem.has('mercado:listas') && !mem.has('mercado:ativa') && !mem.has('mercado:estado') && mem.get('mercado:eu') === 'Ana', 'sair da última lista volta às boas-vindas; o nome e as preferências ficam');
  } finally { globalThis.fetch = fetchReal; }
}

let servidor = null;
try {
  servidor = await sobeServidor();
  testesDaSugestao();
  testesDoInicio();
  await testes();
  await testesDaNota();
  await testesDoMotor();
  await testesDasListas();
} catch (e) {
  falhou++;
  console.error('\nERRO: ' + (e && e.stack || e));
} finally {
  if (servidor) { servidor.removeAllListeners('exit'); servidor.kill(); }
  try { fs.unlinkSync(DADOS); } catch (_) {}
}
console.log('\n' + passou + ' verificações passaram, ' + falhou + ' falharam.');
process.exit(falhou ? 1 : 0);
