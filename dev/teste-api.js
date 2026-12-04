// Teste da API do Mercado contra o servidor local (que roda o Codigo.gs de verdade).
//   node dev/teste-api.js
// Sobe dev/servidor.js numa porta de teste, com dados limpos num arquivo temporário.
'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');

const PORTA = 5199;
const BASE = 'http://127.0.0.1:' + PORTA;
const DADOS = path.join(os.tmpdir(), 'mercado-teste-' + process.pid + '.json');

let passou = 0; let falhou = 0;
function ok(cond, nome) {
  if (cond) { passou++; console.log('  ok   ' + nome); }
  else { falhou++; console.log('  FALHOU  ' + nome); }
}
function igual(a, b, nome) {
  const certo = JSON.stringify(a) === JSON.stringify(b);
  ok(certo, nome + (certo ? '' : '  (veio ' + JSON.stringify(a) + ', esperava ' + JSON.stringify(b) + ')'));
}
function secao(t) { console.log('\n' + t); }

const uuid = () => crypto.randomUUID();
const hex8 = () => crypto.randomBytes(4).toString('hex');

async function api(corpo, chave) {
  const r = await fetch(BASE + '/api', {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow',
    body: JSON.stringify(Object.assign({ k: chave === undefined ? 'dev' : chave }, corpo)),
  });
  ok(r.status === 200 && /application\/json/.test(r.headers.get('content-type') || ''), 'resposta HTTP 200 em JSON (' + (corpo.acao || '?') + ')');
  return r.json();
}
let v = 0;   // versão que "o celular" tem
async function sync(quem, ops, versao) {
  const r = await api({ acao: 'sync', quem: quem, v: versao === undefined ? v : versao, ops: ops || [] });
  if (r.ok && typeof r.v === 'number') v = r.v;
  return r;
}
const op = (t, campos) => Object.assign({ id: uuid(), t: t, em: Date.now() }, campos || {});
const acha = (estado, nome) => estado.itens.find(i => i.nome === nome);
const porId = (estado, id) => estado.itens.find(i => i.id === id);

function sobeServidor() {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(__dirname, 'servidor.js'), '--porta=' + PORTA, '--dados=' + DADOS, '--limpar'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let saida = '';
    const t = setTimeout(() => { p.kill(); reject(new Error('O servidor não subiu em 10 s.\n' + saida)); }, 10000);
    p.stdout.on('data', d => { saida += d; if (/Servidor pronto/.test(saida)) { clearTimeout(t); resolve({ p: p, saida: () => saida }); } });
    p.stderr.on('data', d => { saida += d; process.stderr.write(d); });
    p.on('exit', c => { clearTimeout(t); reject(new Error('O servidor saiu (código ' + c + ').\n' + saida)); });
  });
}

async function testes(servidor) {
  let r; let e;

  secao('Servidor e arquivos estáticos');
  {
    const texto = servidor.saida();
    const m = texto.match(/#c=([A-Za-z0-9_-]+)/);
    ok(!!m, 'imprime o link com o código de conexão');
    const c = m ? JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')) : {};
    igual(c, { u: 'http://localhost:' + PORTA + '/api', k: 'dev' }, 'código de conexão é base64url de {u,k}');
    const g = await fetch(BASE + '/api?api=1').then(x => x.json());
    ok(g.ok === true && g.app === 'mercado' && typeof g.v === 'number', 'GET ?api=1 devolve {ok, app:"mercado", v}');
    // Abrir a URL do app da web no navegador (sem ?api): o app antigo só aparece com a chave.
    const pagina = q => fetch(BASE + '/api?pagina=1' + q).then(x => x.text());
    const semChave = await pagina('');
    ok(semChave === 'Mercado' && !/google\.script\.run/.test(semChave), 'doGet sem chave não entrega o app antigo (nem a lista)');
    ok((await pagina('&k=errada')) === 'Mercado', 'doGet com chave errada também não');
    ok(/google\.script\.run/.test(await pagina('&k=dev')), 'doGet com a chave certa entrega o app antigo');
    const fora = await fetch(BASE + '/..%2Fdev%2Fservidor.js');
    ok(fora.status === 403 || fora.status === 404, 'não serve arquivo fora da pasta app/');
  }

  secao('Ping e chave');
  r = await api({ acao: 'ping', quem: 'Ana' });
  ok(r.ok === true && typeof r.v === 'number', 'ping com a chave certa');
  r = await api({ acao: 'ping', quem: 'Ana' }, 'errada');
  ok(r.ok === false && r.codigo === 'chave' && !!r.erro, 'chave errada → codigo "chave"');
  r = await api({ acao: 'sync', quem: 'Ana', v: 0, ops: [] }, '');
  ok(r.ok === false && r.codigo === 'chave' && !r.estado, 'sem chave não devolve estado');
  r = await api({ acao: 'naoExiste', quem: 'Ana' });
  ok(r.ok === false && r.codigo === 'erro', 'ação desconhecida → codigo "erro"');
  {
    const cru = await fetch(BASE + '/api', { method: 'POST', body: 'isso não é json' }).then(x => x.json());
    ok(cru.ok === false && cru.codigo === 'erro', 'corpo que não é JSON → codigo "erro"');
  }

  secao('Sync inicial');
  r = await sync('Ana', [], 0);
  e = r.estado;
  ok(r.ok && !!e, 'sync inicial devolve o estado');
  igual(e && e.itens.length, 60, 'vêm os 60 itens iniciais');
  ok(e.itens.every(i => i.obs === '' && i.falta === false && i.pego === false && i.por === '' && i.quando === null), 'itens têm obs "", falta false e nada pego');
  ok(e.itens.every(i => /^[0-9a-f]{8}$/.test(i.id) && typeof i.qtd === 'number' && typeof i.ordem === 'number' && i.preco === null), 'itens têm id, qtd, ordem e preço vazio');
  igual(acha(e, 'Arroz') && [acha(e, 'Arroz').padrao, acha(e, 'Arroz').qtd, acha(e, 'Arroz').un, acha(e, 'Arroz').secao], [3, 3, 'un', 'Mercearia'], 'Arroz vem com a quantidade de costume');
  ok(e.v === r.v && r.v > 0, 'estado.v é a versão atual');
  ok(Array.isArray(e.secoes) && e.secoes.length === 13 && e.secoes[0] === 'Mercearia' && e.secoes[12] === 'Outros', 'seções na ordem padrão');
  ok(Array.isArray(e.unidades) && e.unidades.includes('kg') && Array.isArray(e.pistas) && e.pistas.length > 5, 'unidades e pistas');
  ok(e.aberta === true && e.ultima === null && e.mercados.length === 0 && e.pendentes.length === 0, 'lista aberta, sem compras nem pendentes');
  ok(Array.isArray(e.atividade) && e.atividade.length === 0, 'atividade começa vazia');
  ok(typeof e.presenca.Ana === 'number' && Date.now() - e.presenca.Ana < 5000, 'presença registra quem chamou');

  const arroz = acha(e, 'Arroz').id; const cafe = acha(e, 'Café').id; const fuba = acha(e, 'Fubá').id;
  const tomate = acha(e, 'Tomate').id; const atum = acha(e, 'Atum').id;

  secao('Poll leve');
  r = await sync('Ana', []);
  ok(r.ok && r.estado === undefined && r.v === v, 'sem ops e mesma versão: não devolve estado');
  ok(r.presenca && typeof r.presenca.Ana === 'number', 'poll leve devolve presença');
  r = await sync('Bia', []);
  ok(!r.estado && typeof r.presenca.Ana === 'number' && typeof r.presenca.Bia === 'number', 'presença mostra as duas pessoas');
  r = await sync('  Nome   muito comprido demais para caber  ', []);
  ok(Object.keys(r.presenca).some(n => n === 'Nome muito comprido '.slice(0, 20) || n.length <= 20) && !Object.keys(r.presenca).some(n => n.length > 20), 'nome é aparado em 20 caracteres');
  r = await sync('Maria das Dores Lim Santos', []);
  ok(typeof r.presenca['Maria das Dores Lim'] === 'number' && !Object.keys(r.presenca).some(n => n !== n.trim()), 'nome cortado em 20 não fica com espaço no fim');
  r = await api({ acao: 'sync', v: v, ops: [] });
  ok(r.ok && typeof r.presenca['Alguém'] === 'number', 'sem nome vira "Alguém"');

  secao('Marcar');
  const opMarca = op('marcar', { item: arroz, valor: true });
  const v0 = v;
  r = await sync('Ana', [opMarca]);
  e = r.estado;
  ok(r.ok && !!e && r.v === v0 + 1, 'marcar devolve estado e sobe a versão uma vez');
  igual(r.feitos, [opMarca.id], 'op entra em feitos');
  igual(r.avisos, [], 'sem avisos');
  ok(porId(e, arroz).pego === true && porId(e, arroz).por === 'Ana' && Math.abs(porId(e, arroz).quando - Date.now()) < 10000, 'Arroz pego por Ana, com hora');
  igual(e.atividade[0] && [e.atividade[0].q, e.atividade[0].t, e.atividade[0].n], ['Ana', 'pegou', 'Arroz'], 'atividade: Ana pegou Arroz');

  secao('Idempotência');
  r = await sync('Ana', [opMarca]);
  igual(r.feitos, [opMarca.id], 'op repetida volta em feitos');
  ok(r.v === v0 + 1 && r.estado === undefined, 'op repetida não muda a versão nem devolve estado');
  r = await sync('Ana', [], 0);
  igual(r.estado.atividade.length, 1, 'op repetida não duplica a atividade');

  secao('Conflito entre duas pessoas');
  const opBia = op('marcar', { item: arroz, valor: true });
  r = await sync('Bia', [opBia]);
  e = r.estado;
  igual(r.avisos, [{ op: opBia.id, item: arroz, msg: 'Ana já tinha pegado Arroz.' }], 'Bia recebe o aviso');
  igual(r.feitos, [opBia.id], 'a op do conflito entra em feitos');
  ok(porId(e, arroz).pego && porId(e, arroz).por === 'Ana', 'o dono continua sendo Ana');
  r = await sync('Ana', [op('marcar', { item: arroz, valor: true })]);
  igual(r.avisos, [], 'marcar de novo o que eu mesma peguei não gera aviso');
  r = await sync('Bia', [op('marcar', { item: arroz, valor: false })]);
  ok(porId(r.estado, arroz).pego === false && porId(r.estado, arroz).por === '', 'Bia pode soltar o item');
  igual(r.estado.atividade[0].t, 'soltou', 'atividade: soltou');
  r = await sync('Bia', [op('marcar', { item: arroz, valor: true })]);
  ok(porId(r.estado, arroz).por === 'Bia' && r.avisos.length === 0, 'depois de solto, Bia pega sem aviso');

  secao('Lote com várias ops (uma escrita, uma versão)');
  {
    const antes = v;
    const lote = [op('marcar', { item: cafe, valor: true }), op('marcar', { item: fuba, valor: true }),
      op('marcar', { item: 'naoexiste', valor: true }), op('tipoQueNaoExiste', {}), op('marcar', { item: tomate, valor: true })];
    r = await sync('Ana', lote);
    e = r.estado;
    igual(r.feitos, lote.map(o => o.id), 'todas as ops do lote em feitos, mesmo as que falham');
    igual(r.v, antes + 1, 'o lote inteiro sobe a versão uma vez só');
    ok(porId(e, cafe).pego && porId(e, fuba).pego && porId(e, tomate).pego, 'ops boas depois de uma ruim são aplicadas');
  }

  secao('Ajustar');
  r = await sync('Ana', [op('ajustar', { item: cafe, qtd: 2, preco: 18.9, obs: '  Marca boa  ' })]);
  e = r.estado;
  igual([porId(e, cafe).qtd, porId(e, cafe).preco, porId(e, cafe).obs, porId(e, cafe).pego], [2, 18.9, 'Marca boa', true], 'ajusta qtd, preço e obs');
  r = await sync('Ana', [op('ajustar', { item: cafe, obs: 'Outra' })]);
  igual([porId(r.estado, cafe).qtd, porId(r.estado, cafe).preco, porId(r.estado, cafe).obs], [2, 18.9, 'Outra'], 'só muda o campo enviado');
  r = await sync('Ana', [op('ajustar', { item: cafe, preco: null })]);
  igual(porId(r.estado, cafe).preco, null, 'preço null limpa');
  r = await sync('Ana', [op('ajustar', { item: cafe, preco: 20 }), op('ajustar', { item: cafe, preco: '' })]);
  igual(porId(r.estado, cafe).preco, null, 'preço "" limpa');
  r = await sync('Ana', [op('ajustar', { item: cafe, obs: ' =SOMA(A1:A9) ' })]);
  igual(porId(r.estado, cafe).obs, 'SOMA(A1:A9)', 'observação não começa com "=" (a planilha leria como fórmula)');
  r = await sync('Ana', [op('ajustar', { item: cafe, obs: '+ barato' })]);
  igual(porId(r.estado, cafe).obs, 'barato', 'nem com "+"');
  r = await sync('Ana', [op('ajustar', { item: cafe, obs: '1/2' })]);
  igual(porId(r.estado, cafe).obs, '1/2', 'observação "1/2" volta como texto');
  r = await sync('Ana', [op('ajustar', { item: cafe, qtd: 0 })]);
  igual([porId(r.estado, cafe).qtd, porId(r.estado, cafe).pego, porId(r.estado, cafe).por], [0, false, ''], 'qtd 0 também desmarca');
  igual(porId(r.estado, cafe).padrao, 1, 'ajustar não mexe na quantidade de costume');

  secao('Salvar item (novo e edição)');
  const novo = hex8();
  r = await sync('Bia', [op('salvarItem', { item: novo, d: { nome: '  Queijo coalho ', secao: 'Laticínios e frios', padrao: 2, un: 'pct', qtd: 2, preco: 12.5, obs: 'do bom' } })]);
  e = r.estado;
  igual(e.itens.length, 61, 'item novo entra na lista');
  igual(porId(e, novo) && [porId(e, novo).nome, porId(e, novo).secao, porId(e, novo).padrao, porId(e, novo).un, porId(e, novo).qtd, porId(e, novo).preco, porId(e, novo).obs, porId(e, novo).pego, porId(e, novo).falta],
    ['Queijo coalho', 'Laticínios e frios', 2, 'pct', 2, 12.5, 'do bom', false, false], 'item novo com o id gerado no celular');
  ok(porId(e, novo).ordem === Math.max(...e.itens.map(i => i.ordem)) && e.itens[e.itens.length - 1].id === novo, 'item novo vai para o fim');
  igual([e.atividade[0].q, e.atividade[0].t, e.atividade[0].n], ['Bia', 'adicionou', 'Queijo coalho'], 'atividade: adicionou');
  r = await sync('Bia', [op('salvarItem', { item: novo, d: { nome: 'Queijo coalho', secao: 'Seção inventada', padrao: 3, un: 'xx', qtd: 1, preco: '', obs: '' } })]);
  e = r.estado;
  igual(e.itens.length, 61, 'editar não duplica');
  igual([porId(e, novo).secao, porId(e, novo).padrao, porId(e, novo).un, porId(e, novo).qtd, porId(e, novo).preco, porId(e, novo).obs], ['Outros', 3, 'un', 1, null, ''], 'edição grava; seção e unidade desconhecidas viram padrão');
  r = await sync('Bia', [op('salvarItem', { item: hex8(), d: { nome: '   ', secao: 'Frutas' } })]);
  igual(r.estado.itens.length, 61, 'item sem nome é ignorado');
  const semQtd = hex8();
  r = await sync('Bia', [op('salvarItem', { item: semQtd, d: { nome: 'Uva', secao: 'Frutas', padrao: 2, un: 'kg' } })]);
  igual([porId(r.estado, semQtd).qtd, porId(r.estado, semQtd).preco, porId(r.estado, semQtd).obs], [2, null, ''], 'item novo sem qtd usa a de costume');
  {
    const formula = hex8();
    r = await sync('Bia', [op('salvarItem', { item: formula, d: { nome: '=HYPERLINK("x")', secao: 'Frutas', padrao: 1, un: 'un', obs: '==a' } })]);
    igual([porId(r.estado, formula).nome, porId(r.estado, formula).obs], ['HYPERLINK("x")', 'a'], 'nome e observação de item novo sem "=" na frente');
    r = await sync('Bia', [op('remover', { item: formula })]);
    igual(r.estado.itens.length, 62, 'item de teste removido');
  }

  secao('Remover');
  r = await sync('Bia', [op('remover', { item: semQtd })]);
  e = r.estado;
  ok(e.itens.length === 61 && !porId(e, semQtd), 'item removido');
  igual([e.atividade[0].t, e.atividade[0].n], ['removeu', 'Uva'], 'atividade: removeu');
  ok(porId(e, novo) && porId(e, arroz).por === 'Bia' && porId(e, tomate).pego, 'remover não bagunça as outras linhas');
  const opSome = op('marcar', { item: semQtd, valor: true });
  r = await sync('Ana', [opSome]);
  ok(r.ok && r.feitos[0] === opSome.id && r.estado.itens.length === 61, 'op em item removido é ignorada, mas entra em feitos');
  {
    const meio = acha(e, 'Sardinha').id;
    r = await sync('Ana', [op('remover', { item: meio }), op('marcar', { item: atum, valor: true })]);
    ok(r.estado.itens.length === 60 && !porId(r.estado, meio) && porId(r.estado, atum).pego && porId(r.estado, novo).nome === 'Queijo coalho', 'remover do meio + marcar no mesmo lote');
  }

  secao('Falta (não tinha no mercado)');
  r = await sync('Ana', [op('falta', { item: tomate, valor: true })]);
  e = r.estado;
  igual([porId(e, tomate).falta, porId(e, tomate).pego, porId(e, tomate).por], [true, false, ''], 'falta marca e solta o item');
  igual([e.atividade[0].t, e.atividade[0].n], ['faltou', 'Tomate'], 'atividade: faltou');
  r = await sync('Ana', [op('marcar', { item: tomate, valor: true })]);
  igual([porId(r.estado, tomate).falta, porId(r.estado, tomate).pego], [false, true], 'marcar limpa a falta');
  r = await sync('Ana', [op('falta', { item: tomate, valor: true }), op('falta', { item: tomate, valor: false })]);
  igual([porId(r.estado, tomate).falta, porId(r.estado, tomate).pego], [false, false], 'falta false desfaz');
  r = await sync('Ana', [op('falta', { item: tomate, valor: true })]);

  secao('Seções (ordem dos corredores)');
  r = await sync('Ana', [op('secoes', { ordem: ['Frutas', 'Não existe', 'Limpeza', 'Frutas'] })]);
  e = r.estado;
  igual(e.secoes.slice(0, 3), ['Frutas', 'Limpeza', 'Mercearia'], 'ordem escolhida primeiro, o resto no fim');
  ok(e.secoes.length === 13 && new Set(e.secoes).size === 13 && !e.secoes.includes('Não existe'), 'nomes desconhecidos e repetidos são ignorados');

  secao('Quem ficou para trás recebe o estado');
  r = await sync('Bia', [], 1);
  ok(!!r.estado && r.estado.v === r.v, 'versão antiga → vem o estado');
  r = await sync('Bia', []);
  ok(!r.estado, 'versão em dia → poll leve');

  secao('Finalizar → histórico');
  // Agora: Arroz (Bia, 3 un), Fubá (Ana, 4 un), Atum (Ana, 1 un) pegos; Tomate em falta.
  r = await sync('Ana', [op('ajustar', { item: arroz, preco: 5.5 }), op('ajustar', { item: fuba, preco: 2.25, qtd: 2 })]);
  const compra = hex8();
  const opFim = op('finalizar', { compra: compra, info: { data: '2026-11-30', mercado: ' Mercado Teste ', total: '' } });
  r = await sync('Ana', [opFim]);
  e = r.estado;
  igual(r.avisos, [], 'finalizar sem avisos');
  igual(e.ultima, { data: '2026-11-30', mercado: 'Mercado Teste', total: 21, itens: 3, origem: 'app' }, 'última compra: 3 itens, total somado (3×5,50 + 2×2,25)');
  ok(e.aberta === false, 'lista fecha ao finalizar');
  ok(e.itens.every(i => !i.pego && !i.falta && i.obs === '' && i.por === '' && i.qtd === i.padrao), 'lista reiniciada: nada pego, sem falta, sem obs, qtd de costume');
  igual(porId(e, arroz).preco, 5.5, 'o preço do item fica guardado');
  igual(e.mercados, ['Mercado Teste'], 'mercado entra na lista de mercados');
  igual([e.atividade[0].t, e.atividade[0].n], ['finalizou', 'Mercado Teste'], 'atividade: finalizou');
  let h = await api({ acao: 'historico', quem: 'Ana' });
  ok(h.ok && typeof h.v === 'number' && h.compras.length === 1, 'histórico tem a compra');
  igual(h.compras[0], { id: compra, data: '2026-11-30', mercado: 'Mercado Teste', total: 21, itens: 3, por: 'Ana', origem: 'app' }, 'compra com o id gerado no celular');
  igual(h.itens.length, 3, 'histórico tem os 3 itens (o que faltou não entra)');
  igual(h.itens.find(i => i.i === arroz), { c: compra, d: '2026-11-30', i: arroz, n: 'Arroz', s: 'Mercearia', q: 3, u: 'un', p: 5.5, t: 16.5 }, 'item do histórico no formato curto');
  igual(h.itens.find(i => i.i === atum) && [h.itens.find(i => i.i === atum).p, h.itens.find(i => i.i === atum).t], [null, null], 'item sem preço fica com p e t nulos');
  r = await sync('Ana', [op('finalizar', { compra: compra, info: { data: '2026-11-30', mercado: 'Outro', total: 99 } })]);
  h = await api({ acao: 'historico', quem: 'Ana' });
  igual(h.compras.length, 1, 'finalizar com o mesmo id de compra não duplica');
  const opVazia = op('finalizar', { compra: hex8(), info: { data: '2026-11-30', mercado: 'Vazio', total: 10 } });
  r = await sync('Ana', [opVazia]);
  ok(r.avisos.length === 1 && r.avisos[0].op === opVazia.id && /Nenhum item/.test(r.avisos[0].msg), 'finalizar sem nada pego → aviso');
  h = await api({ acao: 'historico', quem: 'Ana' });
  igual(h.compras.length, 1, 'e não cria compra');

  secao('Abrir, fechar e limpar a lista');
  r = await sync('Bia', [op('abrirLista')]);
  ok(r.estado.aberta === true && r.estado.atividade[0].t === 'abriu', 'abrirLista abre');
  r = await sync('Bia', [op('marcar', { item: arroz, valor: true }), op('ajustar', { item: arroz, qtd: 9, obs: 'integral' }), op('falta', { item: cafe, valor: true })]);
  igual([porId(r.estado, arroz).qtd, porId(r.estado, arroz).obs, porId(r.estado, cafe).falta], [9, 'integral', true], 'compra em andamento');
  r = await sync('Bia', [op('limpar')]);
  e = r.estado;
  ok(e.aberta === true && e.itens.every(i => !i.pego && !i.falta && i.obs === '' && i.qtd === i.padrao), 'limpar reinicia e mantém a lista aberta');
  r = await sync('Bia', [op('marcar', { item: arroz, valor: true })]);
  r = await sync('Bia', [op('fecharLista')]);
  e = r.estado;
  ok(e.aberta === false && e.itens.every(i => !i.pego) && e.atividade[0].t === 'fechou', 'fecharLista fecha e desmarca');
  h = await api({ acao: 'historico', quem: 'Ana' });
  igual(h.compras.length, 1, 'fechar não mexe no histórico');

  secao('Excluir compra');
  r = await sync('Ana', [op('excluirCompra', { compra: compra })]);
  ok(r.estado.ultima === null && r.estado.mercados.length === 0, 'estado sem última compra');
  h = await api({ acao: 'historico', quem: 'Ana' });
  igual([h.compras.length, h.itens.length], [0, 0], 'compra e itens saem do histórico');

  secao('Cupom fiscal');
  const chave = '26261211222333000181650010000123451123456780';
  const url = 'http://nfce.sefaz.pe.gov.br/nfce/consulta?p=' + chave + '|2|1|1|ABCDEF';
  r = await sync('Ana', [op('abrirLista'), op('marcar', { item: arroz, valor: true })]);
  r = await api({ acao: 'lerCupom', quem: 'Ana', url: url });
  const nota = r.nota;
  ok(r.ok && !!nota, 'lerCupom devolve a nota');
  igual([nota.chave, nota.mercado, nota.total, nota.url, nota.jaImportado, nota.substituir], [chave, 'Mercado exemplo', 96.6, url, false, null], 'cabeçalho da nota');
  ok(/^\d{4}-\d{2}-\d{2}$/.test(nota.data), 'data da nota');
  igual(nota.linhas.length, 7, '8 produtos, um repetido → 7 linhas');
  const molho = nota.linhas.find(l => /MOLHO/.test(l.nomeCupom));
  igual([molho.qtd, Math.round(molho.total * 100) / 100, molho.unit, molho.secao], [3, 8.97, 2.99, 'Molhos e enlatados'], 'repetidos somados');
  const lArroz = nota.linhas.find(l => /ARROZ/.test(l.nomeCupom));
  igual([lArroz.itemId, lArroz.unApp, lArroz.qtd, lArroz.unit], [arroz, 'un', 1, 27.9], 'Arroz do cupom casa com o Arroz da lista');
  const lTomate = nota.linhas.find(l => /^TOMATE/.test(l.nomeCupom));
  igual([lTomate.itemId, lTomate.unApp, lTomate.qtd, lTomate.secao], [tomate, 'kg', 0.845, 'Verduras e legumes'], 'Tomate por quilo');
  const lDet = nota.linhas.find(l => /DETERG/.test(l.nomeCupom));
  igual([lDet.itemId, lDet.secao, lDet.nomeNovo], ['', 'Limpeza', 'Deterg liq neutro'], 'produto fora da lista: seção adivinhada e nome arrumado');

  const decisoes = nota.linhas.map(l => {
    const base = { nomeCupom: l.nomeCupom, qtd: l.qtd, un: l.unApp, unit: l.unit, total: l.total, secao: l.secao };
    if (l === lDet) return Object.assign(base, { acao: 'novo', nome: 'Detergente' });
    if (l.itemId) return Object.assign(base, { acao: 'item', itemId: l.itemId });
    return Object.assign(base, { acao: 'so', nome: l.nomeNovo });
  });
  const vAntes = v;
  r = await api({ acao: 'confirmarCupom', quem: 'Bia', nota: nota, decisoes: decisoes, opc: { atualizarPadrao: true } });
  e = r.estado;
  ok(r.ok && !!e && r.v > vAntes && e.v === r.v, 'confirmarCupom devolve estado novo');
  igual(e.ultima && [e.ultima.mercado, e.ultima.total, e.ultima.itens, e.ultima.origem], ['Mercado exemplo', 96.6, 7, 'cupom'], 'última compra veio do cupom');
  ok(e.aberta === false && e.itens.every(i => !i.pego), 'o cupom encerra a compra aberta');
  igual([porId(e, arroz).preco, porId(e, arroz).padrao, porId(e, arroz).qtd], [27.9, 1, 1], 'preço e quantidade de costume atualizados pelo cupom');
  const det = acha(e, 'Detergente');
  igual(det && [det.secao, det.preco, det.padrao, det.un, det.obs, det.falta], ['Limpeza', 2.59, 2, 'un', '', false], 'item novo criado pelo cupom');
  igual(e.atividade[0] && [e.atividade[0].q, e.atividade[0].t], ['Bia', 'finalizou'], 'atividade: Bia finalizou pelo cupom');
  h = await api({ acao: 'historico', quem: 'Ana' });
  igual([h.compras.length, h.compras[0].origem, h.compras[0].por, h.itens.length], [1, 'cupom', 'Bia', 7], 'cupom no histórico');
  igual(h.itens.find(i => /^Molho/.test(i.n)) && h.itens.find(i => /^Molho/.test(i.n)).q, 3, 'molho com quantidade 3 no histórico');
  r = await api({ acao: 'lerCupom', quem: 'Ana', url: url });
  ok(r.ok && r.nota.jaImportado === true, 'ler de novo avisa que já foi importado');
  ok(r.nota.linhas.find(l => /DETERG/.test(l.nomeCupom)).itemId === det.id, 'o app aprendeu o apelido do produto novo');
  r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: nota, decisoes: decisoes, opc: {} });
  ok(r.ok === false && r.codigo === 'erro' && /já foi importado/.test(r.erro), 'confirmar duas vezes → erro');
  r = await api({ acao: 'lerCupom', quem: 'Ana', url: 'https://exemplo.com/cupom' });
  ok(r.ok === false && r.codigo === 'erro' && /Pernambuco/.test(r.erro), 'link de outro lugar → erro explicado');
  for (const falso of ['https://evil.example/x?sefaz.pe.gov.br', 'https://sefaz.pe.gov.br.evil.example/', 'https://a@evil.example/#sefaz.pe.gov.br',
    'https://nfce.sefaz.pe.gov.br@evil.example/', 'https://evil.example\\@nfce.sefaz.pe.gov.br/', 'ftp://nfce.sefaz.pe.gov.br/x']) {
    r = await api({ acao: 'lerCupom', quem: 'Ana', url: falso });
    ok(r.ok === false && r.codigo === 'erro' && /Pernambuco|não parece/.test(r.erro), 'link que só cita a SEFAZ é recusado: ' + falso);
  }
  r = await api({ acao: 'lerCupom', quem: 'Ana', url: 'HTTPS://NFCE.SEFAZ.PE.GOV.BR:443/nfce/consulta?p=' + chave + '|2|1|1|ABCDEF' });
  ok(r.ok && r.nota && r.nota.jaImportado === true, 'host da SEFAZ em maiúsculas e com porta é aceito');

  secao('Cupom pendente');
  const chaveP = '26261211222333000181650010000999991999999990';
  const urlP = 'http://nfce.sefaz.pe.gov.br/nfce/consulta?p=' + chaveP + '|2|1|1|PENDENTE';
  const vP = v;
  r = await api({ acao: 'lerCupom', quem: 'Ana', url: urlP });
  ok(r.ok === false && r.codigo === 'pendente' && /236/.test(r.erro), 'SEFAZ sem o cupom → codigo "pendente"');
  r = await sync('Ana', [], vP);
  ok(!!r.estado && r.estado.pendentes.length === 1 && r.estado.pendentes[0].url === urlP && r.estado.pendentes[0].chave === chaveP, 'cupom fica guardado como pendente');
  r = await api({ acao: 'verificarPendentes', quem: 'Ana' });
  ok(r.ok && !!r.estado && r.estado.pendentes.length === 1 && !r.estado.pendentes[0].pronto, 'verificarPendentes: continua pendente');
  r = await sync('Ana', [op('guardarCupom', { url: urlP })]);
  igual(r.estado.pendentes.length, 1, 'guardar o mesmo cupom não duplica');
  const urlG = 'http://nfce.sefaz.pe.gov.br/nfce/consulta?p=26261211222333000181650010000888881888888880|2|1|1|X';
  r = await sync('Ana', [op('guardarCupom', { url: urlG })]);
  igual(r.estado.pendentes.length, 2, 'guardarCupom guarda outro');
  r = await sync('Ana', [op('guardarCupom', { url: 'https://evil.example/x?sefaz.pe.gov.br&p=26261211222333000181650010000777771777777770' })]);
  igual(r.estado.pendentes.length, 2, 'guardarCupom não guarda link que não é da SEFAZ-PE');
  r = await api({ acao: 'verificarPendentes', quem: 'Ana' });
  ok(r.estado.pendentes.find(p => p.url === urlG).pronto === true, 'verificarPendentes marca como pronto o que a SEFAZ liberou');
  r = await sync('Ana', [op('descartarPendente', { url: urlP }), op('descartarPendente', { url: urlG })]);
  igual(r.estado.pendentes.length, 0, 'descartarPendente tira da lista');

  secao('Limites');
  {
    const muitas = [];
    for (let i = 0; i < 120; i++) muitas.push(op('marcar', { item: arroz, valor: i % 2 === 0 }));
    r = await sync('Ana', [op('abrirLista')].concat(muitas));
    igual(r.feitos.length, 121, 'lote grande: 121 ops');
    ok(r.estado.atividade.length === 30, 'atividade guarda no máximo 30');
    ok(r.estado.atividade[0].em >= r.estado.atividade[29].em && r.estado.atividade[0].t === 'soltou', 'atividade: mais recente primeiro');
    for (let k = 0; k < 2; k++) {
      const mais = []; for (let i = 0; i < 150; i++) mais.push(op('ajustar', { item: arroz, obs: 'x' + i }));
      r = await sync('Ana', mais);
    }
    ok(r.ok && r.feitos.length === 150, 'mais de 300 ops no total: o registro de ops vistas não estoura');
    const dados = JSON.parse(fs.readFileSync(DADOS, 'utf8'));
    igual(dados.props.opsVistas.split(',').length, 300, 'guarda só os últimos 300 ids');
    ok(dados.props.opsVistas.split(',').every(x => /^[0-9a-f]{8}$/.test(x)), 'cada id guardado tem 8 caracteres');
    igual(dados.props.esquemaApi, '2', 'migração das colunas marcada');
    const compras = dados.abas.find(a => a.nome === 'Compras');
    ok(compras.linhas.slice(1).every(l => typeof l[7] === 'string'), 'chave do cupom gravada como texto');
    const itens = dados.abas.find(a => a.nome === 'Itens');
    igual(itens.linhas[0].slice(11, 13), ['obs', 'falta'], 'cabeçalho da aba Itens ganhou obs e falta no fim');
    igual(itens.linhas[0].slice(0, 11), ['id', 'secao', 'nome', 'padrao', 'un', 'qtd', 'pego', 'por', 'quando', 'ordem', 'preco'], 'as 11 colunas antigas não mudaram');
  }
}

(async () => {
  let servidor;
  try {
    servidor = await sobeServidor();
    servidor.p.removeAllListeners('exit');
    await testes(servidor);
  } catch (err) {
    falhou++;
    console.error('\nERRO: ' + (err && err.stack || err));
  } finally {
    if (servidor) servidor.p.kill();
    try { fs.unlinkSync(DADOS); } catch (e) {}
  }
  console.log('\n' + passou + ' verificações passaram, ' + falhou + ' falharam.');
  process.exit(falhou ? 1 : 0);
})();
