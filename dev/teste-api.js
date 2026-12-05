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
  igual(e.modo, 'completa', 'estado.modo começa "completa"');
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

  secao('Compra rápida');
  const cebola = acha(e, 'Cebola').id;
  const prop = k => JSON.parse(fs.readFileSync(DADOS, 'utf8')).props[k];
  r = await sync('Ana', [op('abrirLista'), op('marcar', { item: arroz, valor: true }), op('fecharLista')]);
  igual([r.estado.aberta, r.estado.modo], [false, 'completa'], 'lista fechada, modo normal');
  r = await sync('Ana', [op('abrirLista', { modo: 'rapida' })]);
  e = r.estado;
  igual([e.aberta, e.modo], [true, 'rapida'], 'abrirLista com modo "rapida" abre a compra rápida');
  ok(e.itens.every(i => i.qtd === 0 && !i.pego && !i.falta && i.obs === ''), 'tudo com quantidade 0 (ninguém precisa desta vez)');
  ok(e.itens.some(i => i.padrao > 0) && porId(e, arroz).padrao === 1, 'a quantidade de costume não muda');
  igual([e.atividade[0].q, e.atividade[0].t, e.atividade[0].n], ['Ana', 'abriu', 'compra rápida'], 'atividade: abriu uma compra rápida');
  igual(prop('listaModo'), 'rapida', 'o modo fica na Property listaModo (sem coluna nova)');
  r = await sync('Bia', [], 0);
  igual(r.estado.modo, 'rapida', 'o outro celular recebe o modo');
  r = await sync('Ana', [op('ajustar', { item: tomate, qtd: 2 }), op('ajustar', { item: cebola, qtd: 1 }), op('marcar', { item: tomate, valor: true })]);
  r = await sync('Bia', [op('marcar', { item: cebola, valor: true }), op('ajustar', { item: cafe, qtd: 1, obs: 'moído' }), op('ajustar', { item: fuba, qtd: 2 }), op('falta', { item: fuba, valor: true })]);
  const pilha = hex8();
  r = await sync('Bia', [op('salvarItem', { item: pilha, d: { nome: 'Pilha', secao: 'Outros', padrao: 0, un: 'un', qtd: 4, preco: null, obs: '' } })]);
  e = r.estado;
  igual([porId(e, pilha).padrao, porId(e, pilha).qtd], [0, 4], 'item novo na compra rápida: de costume 0, nesta compra 4');
  igual(e.itens.filter(i => i.qtd > 0).map(i => i.nome).sort(), ['Café', 'Cebola', 'Fubá', 'Pilha', 'Tomate'], 'só o que foi posto está na compra');

  secao('Fechar e desfazer (restaurar)');
  {
    const canon = est => est.itens.map(i => [i.id, i.qtd, i.pego, i.por, !!i.quando, i.obs, i.falta]);
    const antes = canon(e);
    const retrato = { modo: 'rapida', itens: e.itens.filter(i => i.qtd > 0 || i.pego || i.obs || i.falta).map(i => ({ id: i.id, qtd: i.qtd, pego: i.pego, por: i.por, quando: i.quando, obs: i.obs, falta: i.falta })) };
    const hTom = porId(e, tomate).quando;
    r = await sync('Ana', [op('fecharLista')]);
    e = r.estado;
    ok(e.aberta === false && e.modo === 'completa' && e.itens.every(i => !i.pego && i.qtd === i.padrao), 'fechar desmarca tudo e volta ao modo normal');
    igual(prop('listaModo'), undefined, 'fechar apaga a Property listaModo');
    const desfaz = op('restaurar', retrato);
    r = await sync('Ana', [desfaz]);
    e = r.estado;
    igual(r.feitos, [desfaz.id], 'restaurar entra em feitos');
    igual([e.aberta, e.modo], [true, 'rapida'], 'restaurar reabre a lista no modo em que estava');
    igual(canon(e), antes, 'restaurar devolve quantidades, quem pegou, observações e faltas');
    igual([porId(e, tomate).por, porId(e, cebola).por, porId(e, cafe).obs, porId(e, fuba).falta, porId(e, pilha).qtd], ['Ana', 'Bia', 'moído', true, 4], 'itens pegos por duas pessoas voltam com o dono certo');
    igual(porId(e, tomate).quando, hTom, 'a hora em que foi pego também volta');
    igual([e.atividade[0].q, e.atividade[0].t], ['Ana', 'reabriu'], 'atividade: reabriu');
    const vR = v;
    r = await sync('Ana', [desfaz]);
    ok(r.v === vR && r.estado === undefined, 'restaurar reenviada (mesmo id) não muda nada');
    r = await sync('Bia', [op('marcar', { item: cafe, valor: true })]);
    const outra = op('restaurar', retrato);
    r = await sync('Ana', [outra]);
    igual(r.feitos, [outra.id], 'outra restaurar (id novo) com a lista aberta entra em feitos…');
    ok(porId(r.estado, cafe).pego === true && porId(r.estado, cafe).por === 'Bia' && r.estado.atividade[0].t !== 'reabriu', '…mas não desfaz o que foi feito depois (só vale com a lista fechada)');
    r = await sync('Bia', [op('marcar', { item: cafe, valor: false })]);
    r = await sync('Ana', [op('fecharLista'), op('abrirLista'), op('marcar', { item: arroz, valor: true }), op('restaurar', retrato)]);
    ok(r.estado.modo === 'completa' && porId(r.estado, arroz).pego && !porId(r.estado, tomate).pego, 'se alguém já abriu outra lista, o desfazer atrasado não passa por cima');
    r = await sync('Ana', [op('fecharLista'), op('restaurar', { modo: 'rapida', itens: [{ id: 'naoexiste', qtd: 2, pego: true, por: 'Ana' }, null, { id: tomate, qtd: -1, pego: true, por: 'Ana' }, { id: cebola, qtd: 3, pego: true, por: '  Zé   do   Mercado  ', obs: ' =x ' }] })]);
    e = r.estado;
    igual([porId(e, tomate).qtd, porId(e, tomate).pego, porId(e, cebola).qtd, porId(e, cebola).por, porId(e, cebola).obs], [0, false, 3, 'Zé do Mercado', 'x'], 'restaurar ignora item que sumiu e limpa os campos');
    igual(e.itens.filter(i => i.qtd > 0).length, 1, 'e o resto fica no ponto de partida da compra rápida (0)');
  }

  secao('Limpar, trazer a lista do mês e finalizar na compra rápida');
  r = await sync('Ana', [op('ajustar', { item: tomate, qtd: 2 }), op('limpar')]);
  e = r.estado;
  ok(e.aberta === true && e.modo === 'rapida' && e.itens.every(i => i.qtd === 0 && !i.pego && i.obs === ''), 'limpar na compra rápida esvazia a compra e continua rápida (não traz a lista do mês)');
  r = await sync('Ana', [op('ajustar', { item: tomate, qtd: 2, obs: 'maduro' }), op('marcar', { item: tomate, valor: true }), op('abrirLista', { manter: true })]);
  e = r.estado;
  igual([e.modo, porId(e, tomate).pego, porId(e, tomate).por, porId(e, tomate).qtd, porId(e, tomate).obs], ['completa', true, 'Ana', 2, 'maduro'], 'abrirLista com manter traz a lista do mês e preserva o que já foi pego');
  ok(e.itens.filter(i => i.id !== tomate).every(i => i.qtd === i.padrao && !i.pego), 'o resto entra com a quantidade de costume');
  igual([e.atividade[0].t, e.atividade[0].n], ['abriu', 'lista do mês'], 'atividade: trouxe a lista do mês');
  igual(prop('listaModo'), undefined, 'trazer a lista do mês apaga a Property listaModo');
  {
    const compraR = hex8();
    r = await sync('Bia', [op('abrirLista', { modo: 'rapida' }), op('ajustar', { item: tomate, qtd: 2, preco: 4.5 }), op('ajustar', { item: cebola, qtd: 1 }),
      op('marcar', { item: tomate, valor: true }), op('finalizar', { compra: compraR, info: { data: '2026-12-01', mercado: 'Feira', total: '' } })]);
    e = r.estado;
    igual(e.ultima, { data: '2026-12-01', mercado: 'Feira', total: 9, itens: 1, origem: 'app' }, 'finalizar a compra rápida: só o item pego, total somado');
    ok(e.aberta === false && e.modo === 'completa' && e.itens.every(i => i.qtd === i.padrao && !i.pego), 'depois de finalizar: lista fechada, modo normal, quantidades de costume');
    h = await api({ acao: 'historico', quem: 'Ana' });
    igual(h.itens.filter(i => i.c === compraR).map(i => [i.n, i.q, i.t]), [['Tomate', 2, 9]], 'histórico da compra rápida tem só o que foi pego');
    r = await sync('Ana', [op('excluirCompra', { compra: compraR })]);
  }
  r = await sync('Ana', [op('abrirLista', { modo: 'rapida' }), op('ajustar', { item: tomate, qtd: 1 })]);
  r = await sync('Antigo', [op('abrirLista')]);
  e = r.estado;
  ok(e.aberta === true && e.modo === 'completa' && e.itens.every(i => i.qtd === i.padrao && !i.pego), 'cliente antigo (abrirLista sem modo) abre a lista do mês inteira');
  r = await sync('Antigo', [op('abrirLista', { modo: 'outra coisa' })]);
  igual(r.estado.modo, 'completa', 'modo desconhecido vale como lista do mês');
  r = await sync('Ana', [op('remover', { item: pilha }), op('fecharLista')]);

  secao('Fechar + desfazer com o outro celular no meio (retrato do servidor)');
  {
    const nComp = async () => (await api({ acao: 'historico', quem: 'Ana' })).compras.length;
    r = await sync('Ana', [op('abrirLista'), op('marcar', { item: arroz, valor: true })]);
    // O retrato que o celular da Ana (sem internet) tem: só o Arroz dela.
    const velho = { modo: 'completa', itens: [{ id: arroz, qtd: porId(r.estado, arroz).qtd, pego: true, por: 'Ana', quando: porId(r.estado, arroz).quando, obs: '', falta: false }] };
    r = await sync('Bia', [op('marcar', { item: cafe, valor: true }), op('ajustar', { item: tomate, qtd: 6, obs: 'maduro' }), op('falta', { item: fuba, valor: true })]);
    const f = op('fecharLista');
    r = await sync('Ana', [f, op('restaurar', Object.assign({ de: f.id }, velho))]);
    e = r.estado;
    igual([e.aberta, e.modo], [true, 'completa'], 'fechar + desfazer que chegam atrasados reabrem a lista');
    igual([porId(e, arroz).por, porId(e, cafe).pego, porId(e, cafe).por, porId(e, tomate).qtd, porId(e, tomate).obs, porId(e, fuba).falta], ['Ana', true, 'Bia', 6, 'maduro', true],
      'com "de", vale o retrato do servidor: o que a Bia fez no meio-tempo não se perde');
    // Em lotes separados (o fechar já tinha subido; o desfazer vem depois).
    const f2 = op('fecharLista');
    r = await sync('Ana', [f2]);
    ok(r.estado.aberta === false, 'fechou');
    r = await sync('Ana', [op('restaurar', Object.assign({ de: f2.id }, velho))]);
    e = r.estado;
    igual([e.aberta, porId(e, cafe).por, porId(e, tomate).qtd, porId(e, fuba).falta], [true, 'Bia', 6, true], 'em lotes separados o retrato do servidor também vale');
    // 'de' que o servidor não conhece (retrato vencido): cai no retrato da op.
    r = await sync('Ana', [op('fecharLista')]);
    r = await sync('Ana', [op('restaurar', Object.assign({ de: uuid() }, velho))]);
    e = r.estado;
    igual([e.aberta, porId(e, arroz).por, porId(e, cafe).pego, porId(e, tomate).qtd], [true, 'Ana', false, porId(e, tomate).padrao], 'sem retrato no servidor, vale o que veio na op');
    // O outro finalizou enquanto este estava sem internet: fechar + desfazer atrasados não reabrem a compra finalizada.
    const antes = await nComp();
    r = await sync('Bia', [op('marcar', { item: cafe, valor: true }), op('finalizar', { compra: hex8(), info: { data: '2026-11-02', mercado: 'Feira', total: 5 } })]);
    ok(r.estado.aberta === false, 'Bia finalizou a compra');
    const f3 = op('fecharLista');
    r = await sync('Ana', [f3, op('restaurar', Object.assign({ de: f3.id }, velho))]);
    e = r.estado;
    ok(e.aberta === false && e.itens.every(i => !i.pego), 'o fechar que já achou a lista fechada não é desfeito: a lista continua fechada');
    igual(await nComp(), antes + 1, 'e a compra da Bia continua no histórico, uma vez só');
  }

  secao('Ops atrasadas: trazer a lista do mês e marcar item fora da compra');
  {
    r = await sync('Ana', [op('abrirLista', { modo: 'rapida' }), op('ajustar', { item: tomate, qtd: 1 })]);
    // A tela da Bia ainda mostrava a lista do mês: ela marca o Arroz, que não está na compra rápida.
    const m = op('marcar', { item: arroz, valor: true });
    r = await sync('Bia', [m]);
    e = r.estado;
    ok(!porId(e, arroz).pego && porId(e, arroz).qtd === 0, 'marcar item com quantidade 0 não marca');
    ok(r.avisos.length === 1 && r.avisos[0].op === m.id && /não está nesta compra/.test(r.avisos[0].msg), 'e o servidor avisa quem marcou');
    r = await sync('Bia', [op('marcar', { item: tomate, valor: true }), op('finalizar', { compra: hex8(), info: { data: '2026-11-03', mercado: 'Feira', total: 3 } })]);
    ok(r.estado.aberta === false && r.estado.ultima.itens === 1, 'Bia finaliza a compra rápida (1 item)');
    r = await sync('Ana', [op('abrirLista', { manter: true })]);
    igual([r.estado.aberta, r.estado.modo], [false, 'completa'], '"trazer a lista do mês" que chega depois de finalizar não abre a lista do mês');
    ok(r.estado.atividade[0].t === 'finalizou', 'nem entra na atividade');
    r = await sync('Ana', [op('abrirLista'), op('ajustar', { item: cafe, qtd: 0 }), op('abrirLista', { manter: true })]);
    ok(r.estado.aberta === true && porId(r.estado, cafe).qtd === 0, 'com a lista do mês aberta também não faz nada (o que está fora desta vez continua fora)');
    r = await sync('Ana', [op('fecharLista'), op('abrirLista', { manter: true })]);
    ok(r.estado.aberta === false, 'e com a lista fechada sem salvar, idem');
  }

  secao('Cupom e compra rápida');
  {
    const urlN = n => 'http://nfce.sefaz.pe.gov.br/nfce/consulta?p=' + String(n).repeat(44) + '|2|1|1|ABCDEF';
    const ler = async n => (await api({ acao: 'lerCupom', quem: 'Ana', url: urlN(n) })).nota;
    const decide = nt => nt.linhas.map(l => {
      const base = { nomeCupom: l.nomeCupom, qtd: l.qtd, un: l.unApp, unit: l.unit, total: l.total, secao: l.secao };
      return l.itemId ? Object.assign(base, { acao: 'item', itemId: l.itemId }) : Object.assign(base, { acao: 'so', nome: l.nomeNovo });
    });
    const hist = async () => (await api({ acao: 'historico', quem: 'Ana' })).compras;
    r = await sync('Ana', [op('salvarItem', { item: arroz, d: { nome: 'Arroz', secao: 'Mercearia', padrao: 5, un: 'un' } })]);
    // 1) Compra do mês finalizada pelo app; depois uma compra rápida aberta; aí chega o cupom da compra do mês.
    const c1 = hex8();
    r = await sync('Ana', [op('abrirLista'), op('marcar', { item: arroz, valor: true }), op('finalizar', { compra: c1, info: { data: nota.data, mercado: 'Mercado', total: 90 } })]);
    r = await sync('Ana', [op('abrirLista', { modo: 'rapida' }), op('ajustar', { item: tomate, qtd: 1 }), op('ajustar', { item: cebola, qtd: 2 }), op('marcar', { item: cebola, valor: true })]);
    let n2 = await ler(1);
    igual(n2.substituir && [n2.substituir.id, n2.substituir.rapida], [c1, undefined], 'o cupom do dia oferece substituir a compra do mês lançada pelo app');
    r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: n2, decisoes: decide(n2), opc: { substituirId: c1, atualizarPadrao: true } });
    e = r.estado;
    igual([e.aberta, e.modo], [true, 'rapida'], 'substituir uma compra já lançada não fecha a compra rápida que está aberta');
    igual([porId(e, tomate).qtd, porId(e, cebola).qtd, porId(e, cebola).pego, porId(e, cebola).por], [1, 2, true, 'Ana'], 'e não mexe no que está nela');
    igual([porId(e, arroz).padrao, porId(e, arroz).qtd, porId(e, arroz).preco], [1, 0, 27.9], 'o cupom da compra do mês atualiza o costume e o preço, sem pôr o item na compra rápida');
    let hc = await hist();
    ok(!hc.some(c => c.id === c1) && hc.some(c => c.origem === 'cupom' && c.total === 96.6 && c.data === nota.data), 'a compra do app foi trocada pela do cupom no histórico');
    // 2) Cupom de outra compra, sem substituir, com item pego na compra rápida que não está no cupom: não encerra.
    r = await sync('Ana', [op('salvarItem', { item: arroz, d: { nome: 'Arroz', secao: 'Mercearia', padrao: 5, un: 'un' } })]);
    n2 = await ler(2);
    ok(decide(n2).every(d => d.itemId !== cebola), '(a Cebola não está no cupom de teste)');
    r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: n2, decisoes: decide(n2), opc: { atualizarPadrao: true } });
    e = r.estado;
    igual([e.aberta, e.modo, porId(e, cebola).pego], [true, 'rapida', true], 'cupom sem nenhum item pego da compra rápida não a encerra');
    igual(porId(e, arroz).padrao, 5, 'com compra rápida aberta e sem substituir, o cupom não mexe na quantidade de costume');
    // 3) Compra rápida finalizada pelo app; o cupom dela substitui e NÃO reescreve a lista do mês.
    const c2 = hex8(); const pilha2 = hex8();
    r = await sync('Ana', [op('salvarItem', { item: pilha2, d: { nome: 'Pilha AA', secao: 'Outros', padrao: 0, un: 'un', qtd: 1 } }), op('ajustar', { item: arroz, qtd: 1 }),
      op('marcar', { item: arroz, valor: true }), op('marcar', { item: pilha2, valor: true }), op('finalizar', { compra: c2, info: { data: nota.data, mercado: 'Feira', total: 30 } })]);
    ok(r.estado.aberta === false && String(prop('comprasRapidas')).split(',').indexOf(c2) >= 0, 'a compra rápida finalizada fica anotada (Property comprasRapidas)');
    const padTomate = porId(r.estado, tomate).padrao;
    n2 = await ler(3);
    igual(n2.substituir && [n2.substituir.id, n2.substituir.rapida], [c2, true], 'lerCupom avisa que a compra a substituir foi uma compra rápida');
    const dec3 = decide(n2); dec3[dec3.length - 1] = Object.assign({}, dec3[dec3.length - 1], { acao: 'novo', itemId: '', nome: 'Coisa do cupom' });
    r = await api({ acao: 'confirmarCupom', quem: 'Antigo', nota: n2, decisoes: dec3, opc: { substituirId: c2, atualizarPadrao: true } });
    e = r.estado;
    igual([porId(e, arroz).padrao, porId(e, tomate).padrao, porId(e, pilha2).padrao], [5, padTomate, 0], 'cupom de compra rápida não reescreve a quantidade de costume (mesmo com atualizarPadrao do app antigo)');
    igual(porId(e, arroz).preco, 27.9, 'os preços continuam sendo atualizados');
    igual(acha(e, 'Coisa do cupom') && acha(e, 'Coisa do cupom').padrao, 0, 'item novo do cupom de uma compra rápida nasce com costume 0 (não entra na lista do mês)');
    ok(e.aberta === false, 'a lista continua fechada');
    // 4) Compra rápida aberta, item pego que está no cupom, sem finalizar: o cupom encerra a compra (como na lista do mês).
    r = await sync('Ana', [op('abrirLista', { modo: 'rapida' }), op('ajustar', { item: arroz, qtd: 2 }), op('marcar', { item: arroz, valor: true })]);
    n2 = await ler(4);
    r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: n2, decisoes: decide(n2), opc: { atualizarPadrao: true } });
    e = r.estado;
    igual([e.aberta, e.modo, porId(e, arroz).pego, porId(e, arroz).padrao, porId(e, arroz).qtd], [false, 'completa', false, 5, 5], 'cupom da própria compra rápida (item pego está nele) encerra a compra sem mexer no costume');
    r = await sync('Ana', [op('remover', { item: pilha2 }), op('remover', { item: acha(e, 'Coisa do cupom').id })]);
  }

  secao('Cupom antigo: só histórico');
  {
    const diaHa = n => new Date(Date.now() - n * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Recife' });
    const urlA = (n, dia) => 'http://nfce.sefaz.pe.gov.br/nfce/consulta?p=' + String(n).repeat(44) + '|2|1|1|ABCDEF' + (dia ? '&dia=' + dia : '');
    const ler = async u => (await api({ acao: 'lerCupom', quem: 'Ana', url: u })).nota;
    const base = l => ({ nomeCupom: l.nomeCupom, qtd: l.qtd, un: l.unApp, unit: l.unit, total: l.total, secao: l.secao });
    const decide = (nt, especial) => nt.linhas.map(l => {
      const esp = especial && especial(l);
      if (esp) return Object.assign(base(l), esp);
      return l.itemId ? Object.assign(base(l), { acao: 'item', itemId: l.itemId }) : Object.assign(base(l), { acao: 'so', nome: l.nomeNovo });
    });
    const hist = () => api({ acao: 'historico', quem: 'Ana' });
    const agora = async () => (await sync('Ana', [], -1)).estado;

    // A lista do mês aberta, com o Arroz já no carrinho; o Tomate sem preço guardado.
    r = await sync('Ana', [op('abrirLista'), op('ajustar', { item: arroz, qtd: 4, preco: 30 }), op('marcar', { item: arroz, valor: true }), op('ajustar', { item: tomate, preco: '' })]);
    const e0 = await agora();
    const det0 = acha(e0, 'Detergente');
    ok(e0.aberta === true && porId(e0, arroz).pego && porId(e0, tomate).preco == null && !!det0 && typeof e0.hv === 'number', '(preparo: lista aberta, Arroz pego, Tomate sem preço, estado com hv)');
    const h0 = await hist();

    // 1) Nota de 60 dias atrás, confirmada por um app em cache (não manda soHistorico; manda atualizarPadrao).
    const d60 = diaHa(60);
    let na = await ler(urlA(5, d60));
    igual([na.data, na.antiga, na.tipo, na.jaImportado, na.substituir], [d60, true, 'rapida', false, null], 'lerCupom de nota antiga: data da nota, "antiga" e palpite do tipo');
    const dec1 = decide(na, l => (/DETERG/.test(l.nomeCupom) ? { acao: 'so', nome: l.nomeNovo } : /FEIJAO/.test(l.nomeCupom) ? { acao: 'novo', nome: 'Feijão antigo' } : null));
    r = await api({ acao: 'confirmarCupom', quem: 'Bia', nota: na, decisoes: dec1, opc: { atualizarPadrao: true } });
    e = r.estado;
    ok(r.ok && !!e, 'nota antiga confirmada');
    igual([e.aberta, e.modo, porId(e, arroz).pego, porId(e, arroz).por, porId(e, arroz).qtd], [true, 'completa', true, 'Ana', 4], 'a lista aberta continua aberta, com o que já estava no carrinho');
    igual([porId(e, arroz).padrao, porId(e, arroz).preco], [porId(e0, arroz).padrao, 30], 'quantidade de costume e preço de agora não mudam (mesmo com atualizarPadrao do app antigo)');
    igual([porId(e, tomate).preco, porId(e, tomate).padrao, porId(e, tomate).qtd], [6.99, porId(e0, tomate).padrao, porId(e0, tomate).qtd], 'preço que estava vazio é preenchido; quantidades não');
    const fa = acha(e, 'Feijão antigo');
    igual(fa && [fa.padrao, fa.qtd, fa.preco, fa.pego], [0, 0, 7.49, false], 'item novo de nota antiga nasce fora da lista do mês (costume 0, quantidade 0)');
    igual(e.ultima, e0.ultima, 'a "última compra" continua a mesma');
    igual(e.atividade[0] && [e.atividade[0].q, e.atividade[0].t], ['Bia', 'importou'], 'atividade: Bia importou (não "finalizou")');
    igual(e.hv, e0.hv + 1, 'a versão do histórico sobe');
    igual(e.itens.filter(i => i.id !== (fa && fa.id)).map(i => [i.id, i.qtd, i.padrao, i.pego]), e0.itens.map(i => [i.id, i.qtd, i.padrao, i.pego]), 'nenhum outro item da lista mudou de quantidade');
    h = await hist();
    const cA = h.compras.find(c => c.data === d60 && c.origem === 'cupom');
    ok(h.compras.length === h0.compras.length + 1 && !!cA && cA.total === 96.6 && cA.itens === 7, 'a compra entra no histórico com a data da nota');
    igual([h.hv, h.tipos[cA.id]], [e.hv, 'rapida'], 'histórico: mesma versão do estado; tipo pelo tamanho da nota');
    const orfao = () => h.itens.find(x => x.c === cA.id && /DETERG/.test(x.o || ''));
    igual(orfao() && [orfao().i, orfao().o, orfao().d], ['', 'DETERG LIQ NEUTRO 500ML', d60], 'linha "só no histórico" guarda o nome do cupom');
    ok(h.itens.filter(x => x.c === cA.id).length === 7 && h.itens.some(x => x.c === cA.id && x.i === arroz && x.q === 1), 'os itens da nota entram ligados aos itens da lista');

    // 2) A mesma nota de novo.
    r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: na, decisoes: dec1, opc: { soHistorico: true } });
    ok(r.ok === false && /já foi importado/.test(r.erro), 'nota antiga repetida → erro, nada duplica');
    na = await ler(urlA(5, d60));
    ok(na.jaImportado === true, 'ler de novo avisa que já foi importado');
    h = await hist();
    igual([h.compras.length, h.hv], [h0.compras.length + 1, e.hv], 'histórico e versão iguais depois da tentativa repetida');
    na = await ler(urlA(6, d60));
    igual([na.jaImportado, na.parecida], [false, true], 'outra nota do mesmo dia e mesmo valor: aviso de "parecida"');

    // 3) Nota ainda mais antiga (90 dias), subindo depois: fora de ordem. O app novo diz soHistorico e o tipo.
    const d90 = diaHa(90);
    na = await ler(urlA(6, d90));
    igual([na.data, na.antiga, na.parecida], [d90, true, false], 'nota de 90 dias atrás lida depois da de 60');
    const dec2 = decide(na, l => (/DETERG/.test(l.nomeCupom) ? { acao: 'item', itemId: det0.id } : null));
    r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: na, decisoes: dec2, opc: { soHistorico: true, tipo: 'mes', atualizarPadrao: true } });
    e = r.estado;
    ok(r.ok && e.aberta === true && porId(e, arroz).pego && porId(e, arroz).preco === 30, 'segunda nota antiga também não mexe na lista');
    igual([e.ultima, e.hv], [e0.ultima, e0.hv + 2], 'última compra igual; versão do histórico +1');
    h = await hist();
    const cB = h.compras.find(c => c.data === d90 && c.origem === 'cupom');
    ok(!!cB && h.tipos[cB.id] === 'mes', 'o tipo escolhido no app (compra do mês) fica gravado');
    ok(h.compras.findIndex(c => c.id === cB.id) > h.compras.findIndex(c => c.id === cA.id), 'o histórico vem por data: a de 90 dias depois da de 60, mesmo tendo subido por último');
    igual(orfao() && orfao().i, det0.id, 'o app aprendeu o produto: a linha que estava "só no histórico" passa a contar para o item');
    na = await ler(urlA(7, d90));
    ok(na.linhas.find(l => /DETERG/.test(l.nomeCupom)).itemId === det0.id, 'e a próxima nota já casa o produto sozinha (Apelidos)');

    // 4) Cupom sem chave: igual = mesmo dia, mesmo mercado, mesmo valor.
    const d120 = diaHa(120);
    na = await ler(urlA(7, d120));
    const semChave = Object.assign({}, na, { chave: '' });
    r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: semChave, decisoes: decide(na), opc: {} });
    ok(r.ok && r.estado.aberta === true, 'nota antiga sem chave entra (só histórico, pela data)');
    r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: semChave, decisoes: decide(na), opc: {} });
    ok(r.ok === false && /já foi importado/.test(r.erro), 'a mesma nota sem chave de novo → erro');
    h = await hist();
    igual(h.compras.filter(c => c.data === d120).length, 1, 'uma compra só nesse dia');

    // 5) Corrigir o tipo depois, no histórico.
    r = await sync('Ana', [op('tipoCompra', { compra: cA.id, tipo: 'mes' })]);
    h = await hist();
    igual([h.tipos[cA.id], h.hv], ['mes', e0.hv + 4], 'tipoCompra muda o tipo e sobe a versão do histórico');
    r = await sync('Ana', [op('tipoCompra', { compra: cA.id, tipo: 'qualquer' }), op('ajustar', { item: cafe, qtd: 1 })]);
    h = await hist();
    igual([h.tipos[cA.id], h.hv], ['mes', e0.hv + 4], 'tipo inválido é ignorado; mexer na lista não sobe a versão do histórico');

    // 6) O app manda: nota de hoje só para o histórico; e nota antiga como "a compra de agora".
    na = await ler(urlA(8));
    igual([na.antiga, na.jaImportado], [false, false], 'nota de hoje não é antiga');
    r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: na, decisoes: decide(na), opc: { soHistorico: true, atualizarPadrao: true } });
    e = r.estado;
    ok(r.ok && e.aberta === true && porId(e, arroz).pego && porId(e, arroz).preco === 30, 'nota de hoje com soHistorico: a lista fica como está');
    igual(e.ultima, e0.ultima, 'e não vira a última compra');
    const d30 = diaHa(30);
    na = await ler(urlA(9, d30));
    r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: na, decisoes: decide(na), opc: { soHistorico: false } });
    e = r.estado;
    igual([e.aberta, porId(e, arroz).pego, porId(e, arroz).preco], [false, false, 27.9], 'nota antiga com soHistorico:false vale como a compra de agora: encerra a lista e atualiza o preço');
    igual(e.ultima && [e.ultima.data, e.ultima.origem], [d30, 'cupom'], 'e vira a última compra');
    igual(e.atividade[0] && e.atividade[0].t, 'finalizou', 'atividade: finalizou');
    h = await hist();
    igual(h.tipos[h.compras.find(c => c.data === d30).id], 'mes', 'encerrou a lista do mês: compra do mês');
    const ultimaAgora = e.ultima;
    na = await ler(urlA(4, diaHa(150)).replace(/4{44}/, '4'.repeat(43) + '2'));
    r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: na, decisoes: decide(na), opc: {} });
    igual(r.estado.ultima, ultimaAgora, 'outra nota antiga depois disso continua sem trocar a última compra');

    // 7) Cupom de meses atrás que a SEFAZ não devolve: erro explicado, e não fica guardado "para tentar depois".
    const ha6 = new Date(Date.now() - 180 * 86400000);
    const chaveVelha = ('26' + String(ha6.getFullYear()).slice(2) + String(ha6.getMonth() + 1).padStart(2, '0') + '1'.repeat(44)).slice(0, 44);
    const nPend = (await agora()).pendentes.length;
    r = await api({ acao: 'lerCupom', quem: 'Ana', url: 'http://nfce.sefaz.pe.gov.br/nfce/consulta?p=' + chaveVelha + '|2|1|1|PENDENTE' });
    ok(r.ok === false && r.codigo !== 'pendente' && /meses atrás/.test(r.erro), 'cupom velho que a SEFAZ não devolve → erro explicado');
    igual((await agora()).pendentes.length, nPend, 'e não entra na fila de pendentes');

    // 8) O tipo passa da compra do app para o cupom que a substitui.
    const c9 = hex8();
    r = await sync('Ana', [op('abrirLista', { modo: 'rapida' }), op('ajustar', { item: arroz, qtd: 1 }), op('marcar', { item: arroz, valor: true }),
      op('finalizar', { compra: c9, info: { data: nota.data, mercado: 'Feira', total: 20 } })]);
    h = await hist();
    igual(h.tipos[c9], 'rapida', 'compra rápida finalizada pelo app: tipo "rapida" no histórico');
    na = await ler(urlA(4, nota.data).replace(/4{44}/, '4'.repeat(43) + '1'));
    igual(na.substituir && na.substituir.id, c9, '(o cupom de hoje oferece substituir essa compra)');
    r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: na, decisoes: decide(na), opc: { substituirId: c9, soHistorico: true } });
    h = await hist();
    const cS = h.compras.find(c => c.data === nota.data && c.origem === 'cupom' && h.tipos[c.id] === 'rapida');
    ok(r.ok && !h.compras.some(c => c.id === c9) && !!cS, 'o cupom que substitui herda o tipo (compra rápida)');
    igual(r.estado.ultima && r.estado.ultima.data, nota.data, 'substituir vale mais que soHistorico: a compra de hoje é a última');

    r = await sync('Ana', [op('remover', { item: fa.id })]);
  }

  secao('Cupom: nota antiga que substitui, data vizinha, compra ainda aberta e cupom de meses atrás');
  {
    const diaHa = n => new Date(Date.now() - n * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Recife' });
    const urlK = (k, dia) => 'http://nfce.sefaz.pe.gov.br/nfce/consulta?p=' + '8'.repeat(42) + k + '|2|1|1|ABCDEF' + (dia ? '&dia=' + dia : '');
    const ler = async u => (await api({ acao: 'lerCupom', quem: 'Ana', url: u })).nota;
    const base = l => ({ nomeCupom: l.nomeCupom, qtd: l.qtd, un: l.unApp, unit: l.unit, total: l.total, secao: l.secao });
    const decide = nt => nt.linhas.map(l => (l.itemId ? Object.assign(base(l), { acao: 'item', itemId: l.itemId }) : Object.assign(base(l), { acao: 'so', nome: l.nomeNovo })));
    const hist = () => api({ acao: 'historico', quem: 'Ana' });
    const agora = async () => (await sync('Ana', [], -1)).estado;
    const resumo = est => est.itens.map(i => [i.id, i.qtd, i.padrao, i.pego, i.preco]);

    // 1) Compra finalizada pelo app há 20 dias; hoje a lista do mês está aberta com o Arroz no carrinho.
    //    O cupom daquele dia SUBSTITUI a compra no histórico e não reescreve a lista de agora.
    const d20 = diaHa(20); const cV = hex8();
    r = await sync('Ana', [op('abrirLista'), op('ajustar', { item: arroz, qtd: 2 }), op('marcar', { item: arroz, valor: true }),
      op('finalizar', { compra: cV, info: { data: d20, mercado: 'Mercado exemplo', total: 50 } })]);
    r = await sync('Ana', [op('abrirLista'), op('ajustar', { item: arroz, qtd: 5, preco: 30 }), op('marcar', { item: arroz, valor: true })]);
    const e1 = await agora(); const h1 = await hist();
    ok(e1.aberta && porId(e1, arroz).pego && e1.itens.every(i => i.preco != null || i.id !== arroz) && h1.compras.some(c => c.id === cV), '(preparo: compra de 20 dias atrás no histórico; lista aberta com Arroz pego, quantidade 5, preço 30)');
    let nb = await ler(urlK('01', d20));
    igual([nb.antiga, nb.substituir && nb.substituir.id, nb.substituir && nb.substituir.data], [true, cV, d20], 'lerCupom: nota antiga E oferta de substituir a compra do app daquele dia');
    // App em cache: manda substituirId e atualizarPadrao, sem soHistorico.
    r = await api({ acao: 'confirmarCupom', quem: 'Bia', nota: nb, decisoes: decide(nb), opc: { substituirId: cV, atualizarPadrao: true } });
    e = r.estado;
    ok(r.ok && e.aberta === true, 'nota antiga que substitui: confirmada, lista continua aberta');
    const semPreco = {}; e1.itens.forEach(i => { if (i.preco == null) semPreco[i.id] = true; });
    igual(resumo(e).filter(x => !semPreco[x[0]]), resumo(e1).filter(x => !semPreco[x[0]]), 'nenhum item muda de quantidade, de costume, de "pego" nem de preço (app em cache com atualizarPadrao)');
    igual(resumo(e).filter(x => semPreco[x[0]]).map(x => x.slice(0, 4)), resumo(e1).filter(x => semPreco[x[0]]).map(x => x.slice(0, 4)), 'os itens que estavam sem preço também não mudam de quantidade');
    igual([porId(e, arroz).qtd, porId(e, arroz).preco, porId(e, arroz).pego], [5, 30, true], 'Arroz continua no carrinho com 5 e R$ 30');
    h = await hist();
    const cN1 = h.compras.find(c => c.data === d20 && c.origem === 'cupom');
    ok(!h.compras.some(c => c.id === cV) && !!cN1 && cN1.total === 96.6 && h.compras.length === h1.compras.length, 'no histórico a compra do app foi trocada pela do cupom');
    igual([h.tipos[cN1.id], h.hv, e.hv], ['mes', h1.hv + 1, h1.hv + 1], 'herda o tipo (compra do mês); a versão do histórico sobe uma vez, igual no estado e no histórico');
    igual(e.ultima && [e.ultima.data, e.ultima.origem, e.ultima.total], [d20, 'cupom', 96.6], 'ela era a última compra: continua sendo, agora com os valores do cupom');
    igual(e.atividade[0] && e.atividade[0].t, 'importou', 'atividade: importou (não "finalizou")');

    // 2) Compra do app com data vizinha à do cupom e o mesmo valor: é a mesma ida ao mercado.
    const d9 = diaHa(9); const d8 = diaHa(8); const cN = hex8();
    r = await sync('Ana', [op('finalizar', { compra: cN, info: { data: d9, mercado: 'Mercado exemplo', total: 96.6 } })]);
    nb = await ler(urlK('02', d8));
    igual([nb.substituir && nb.substituir.id, nb.substituir && nb.substituir.data, nb.jaImportado], [cN, d9, false], 'cupom com data de um dia depois e mesmo valor: oferece substituir a compra do app');
    const cM = hex8(); const d15 = diaHa(15);
    r = await sync('Ana', [op('abrirLista'), op('marcar', { item: arroz, valor: true }), op('finalizar', { compra: cM, info: { data: d15, mercado: 'Feira', total: 50 } })]);
    igual((await ler(urlK('03', diaHa(14)))).substituir, null, 'dia vizinho com valor bem diferente: não oferece (é outra compra)');
    igual((await ler(urlK('03', d15))).substituir.id, cM, 'no mesmo dia continua oferecendo, qualquer que seja o valor');
    const hA = await hist();
    r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: nb, decisoes: decide(nb), opc: { substituirId: cN, soHistorico: true, tipo: 'mes', atualizarPadrao: false } });
    h = await hist();
    ok(r.ok && !h.compras.some(c => c.id === cN) && h.compras.filter(c => c.data === d8 || c.data === d9).length === 1 && h.compras.length === hA.compras.length, 'substituindo, fica uma compra só naqueles dias (o consumo não conta em dobro)');

    // 3) Cupom de 5 dias atrás, mas da compra que AINDA está aberta (itens pegos naquele dia): é a compra de agora.
    const d5 = diaHa(5); const ms5 = Date.now() - 5 * 86400000;
    r = await sync('Ana', [op('fecharLista'), op('restaurar', { modo: 'completa', itens: [{ id: arroz, qtd: 2, pego: true, por: 'Ana', quando: ms5 }] })]);
    e = await agora();
    ok(e.aberta === true && porId(e, arroz).pego === true, '(preparo: lista aberta com o Arroz pego há 5 dias)');
    igual((await ler(urlK('05', diaHa(60)))).antiga, true, 'nota de 60 dias atrás com essa lista aberta: antiga (não é dessa compra)');
    nb = await ler(urlK('04', d5));
    igual([nb.antiga, nb.substituir], [false, null], 'nota do dia em que os itens foram pegos: não é "antiga"');
    r = await api({ acao: 'confirmarCupom', quem: 'Bia', nota: nb, decisoes: decide(nb), opc: { atualizarPadrao: false } });
    e = r.estado;
    igual([e.aberta, porId(e, arroz).pego, e.ultima && e.ultima.data, e.atividade[0] && e.atividade[0].t], [false, false, d5, 'finalizou'], 'app em cache confirmando esse cupom: encerra a compra aberta (não vira "só histórico" em silêncio)');
    h = await hist();
    igual(h.tipos[h.compras.find(c => c.data === d5 && c.origem === 'cupom').id], 'mes', 'e entra como compra do mês');

    // 4) Cupom de meses atrás: erro próprio ('velho') e a op de guardar não o põe na espera.
    const ha6 = new Date(Date.now() - 180 * 86400000);
    const chaveVelha = ('26' + String(ha6.getFullYear()).slice(2) + String(ha6.getMonth() + 1).padStart(2, '0') + '3'.repeat(44)).slice(0, 44);
    const urlVelha = 'http://nfce.sefaz.pe.gov.br/nfce/consulta?p=' + chaveVelha + '|2|1|1|PENDENTE';
    const nPend = (await agora()).pendentes.length;
    r = await api({ acao: 'lerCupom', quem: 'Ana', url: urlVelha });
    igual([r.ok, r.codigo, /meses atrás/.test(r.erro)], [false, 'velho', true], 'lerCupom de cupom velho que a SEFAZ não devolve → codigo "velho"');
    r = await sync('Ana', [op('guardarCupom', { url: urlVelha })]);
    igual([r.feitos.length, r.estado.pendentes.length], [1, nPend], 'guardarCupom de cupom velho: a op é aceita, mas nada entra na fila de pendentes');
    r = await api({ acao: 'lerCupom', quem: 'Ana', url: 'https://exemplo.com/?p=' + chaveVelha });
    igual([r.codigo, /Pernambuco/.test(r.erro)], ['erro', true], 'link de fora da SEFAZ-PE continua com o erro do link');
  }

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
    igual(dados.props.esquemaApi, '3', 'migração das colunas marcada');
    const compras = dados.abas.find(a => a.nome === 'Compras');
    ok(compras.linhas.slice(1).every(l => typeof l[7] === 'string'), 'chave do cupom gravada como texto');
    const itens = dados.abas.find(a => a.nome === 'Itens');
    igual(itens.linhas[0].slice(11, 13), ['obs', 'falta'], 'cabeçalho da aba Itens ganhou obs e falta no fim');
    igual(itens.linhas[0].slice(0, 11), ['id', 'secao', 'nome', 'padrao', 'un', 'qtd', 'pego', 'por', 'quando', 'ordem', 'preco'], 'as 11 colunas antigas não mudaram');
    igual([compras.linhas[0].slice(0, 9).length, compras.linhas[0].slice(9)], [9, ['tipo', 'hist']], 'aba Compras: tipo e hist entram no fim, depois das 9 colunas antigas');
    const ci = dados.abas.find(a => a.nome === 'CompraItens');
    igual([ci.linhas[0].length, ci.linhas[0][9]], [10, 'orig'], 'aba CompraItens: orig (nome no cupom) entra no fim');
    ok(compras.linhas.slice(1).some(l => l[10] === true) && compras.linhas.slice(1).some(l => l[10] === '' || l[10] == null), 'só as notas antigas ficam marcadas como "só histórico"');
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
