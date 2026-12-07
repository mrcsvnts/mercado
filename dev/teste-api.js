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
let BASE = 'http://127.0.0.1:' + PORTA;      // (o teste de migração sobe um segundo servidor e troca estes dois)
let DADOS = path.join(os.tmpdir(), 'mercado-teste-' + process.pid + '.json');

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

// POST /dev (o servidor sobe com --teste): relógio, Properties, falhas simuladas e limpeza de cache.
const dev = corpo => fetch(BASE + '/dev', { method: 'POST', body: JSON.stringify(corpo || {}) }).then(x => x.json());
let conta = {};        // contadores da última chamada (cabeçalho X-Dev-Conta): travas, Properties, cache, planilha
let semTeto = true;    // os testes antigos importam mais cupons por hora do que uma casa pode: zera o teto a cada chamada
// chave: undefined = 'dev' (a casa do dono); null = pedido sem 'k' (ação pública).
async function api(corpo, chave) {
  if (semTeto && (corpo.acao === 'confirmarCupom' || corpo.acao === 'lerCupom')) await dev({ cacheApaga: ':(cup|ler):' });
  const r = await fetch(BASE + '/api', {
    method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, redirect: 'follow',
    body: JSON.stringify(chave === null ? corpo : Object.assign({ k: chave === undefined ? 'dev' : chave }, corpo)),
  });
  ok(r.status === 200 && /application\/json/.test(r.headers.get('content-type') || ''), 'resposta HTTP 200 em JSON (' + (corpo.acao || '?') + ')');
  try { conta = JSON.parse(r.headers.get('x-dev-conta') || '{}'); } catch (e) { conta = {}; }
  return r.json();
}
const mundo = () => JSON.parse(fs.readFileSync(DADOS, 'utf8'));
const cabDe = id => JSON.parse(mundo().props[(id === '0' ? '' : id + ':') + 'cab'] || 'null');
let v = 0;   // versão que "o celular" tem
async function sync(quem, ops, versao) {
  const r = await api({ acao: 'sync', quem: quem, v: versao === undefined ? v : versao, ops: ops || [] });
  if (r.ok && typeof r.v === 'number') v = r.v;
  return r;
}
const op = (t, campos) => Object.assign({ id: uuid(), t: t, em: Date.now() }, campos || {});
const acha = (estado, nome) => estado.itens.find(i => i.nome === nome);
const porId = (estado, id) => estado.itens.find(i => i.id === id);
// Os cinco campos de sempre da "última compra" (o app em cache só conhece estes).
const ult5 = u => (u ? { data: u.data, mercado: u.mercado, total: u.total, itens: u.itens, origem: u.origem } : u);
const semResumo = c => { const o = Object.assign({}, c); delete o.resumo; return o; };

function sobeServidor(porta, dados, limpar) {
  return new Promise((resolve, reject) => {
    const args = [path.join(__dirname, 'servidor.js'), '--porta=' + (porta || PORTA), '--dados=' + (dados || DADOS), '--teste'];
    if (limpar !== false) args.push('--limpar');
    const p = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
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
    // Abrir a URL do app da web no navegador (sem ?api): não existe mais página, nem com a chave.
    const pagina = q => fetch(BASE + '/api?pagina=1' + q).then(x => x.text());
    ok((await pagina('')) === 'Mercado', 'doGet sem chave devolve só o texto "Mercado"');
    ok((await pagina('&k=errada')) === 'Mercado', 'doGet com chave errada também');
    const comChave = await pagina('&k=dev');
    ok(comChave === 'Mercado' && !/<|google\.script\.run/.test(comChave), 'doGet com a chave certa também: o app antigo foi aposentado (nunca HTML)');
    const cfg = await fetch(BASE + '/config.js').then(x => x.text());
    ok(/export const API = "\/api";/.test(cfg), 'o servidor local entrega /config.js com o endereço da API');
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
  igual(ult5(e.ultima), { data: '2026-11-30', mercado: 'Mercado Teste', total: 21, itens: 3, origem: 'app' }, 'última compra: 3 itens, total somado (3×5,50 + 2×2,25)');
  igual(Object.keys(e.ultima).slice(0, 5), ['data', 'mercado', 'total', 'itens', 'origem'], 'os campos antigos da última compra continuam lá, na mesma ordem');
  igual([e.ultima.id, e.ultima.por, e.ultima.tipo, typeof e.ultima.em, Math.abs(e.ultima.em - Date.now()) < 60000], [compra, 'Ana', 'mes', 'number', true], 'a última compra traz também id, quem finalizou, tipo e a hora');
  igual([e.ultima.resumo.pegos, e.ultima.resumo.comPreco, e.ultima.resumo.faltou, e.ultima.resumo.nFaltou, e.ultima.resumo.quem], [3, 2, ['Tomate'], 1, { Ana: 2, Bia: 1 }], 'resumo da compra: 3 pegos (2 com preço), Tomate faltou, quem pegou quantos');
  ok(e.ultima.resumo.nSemPegar > 20 && e.ultima.resumo.semPegar.length === 20 && e.ultima.resumo.semPegar.indexOf('Tomate') < 0 && e.ultima.resumo.semPegar.indexOf('Arroz') < 0, 'resumo: o que ficou sem pegar vem contado inteiro e com no máximo 20 nomes');
  ok(e.aberta === false, 'lista fecha ao finalizar');
  ok(e.itens.every(i => !i.pego && !i.falta && i.obs === '' && i.por === '' && i.qtd === i.padrao), 'lista reiniciada: nada pego, sem falta, sem obs, qtd de costume');
  igual(porId(e, arroz).preco, 5.5, 'o preço do item fica guardado');
  igual(e.mercados, ['Mercado Teste'], 'mercado entra na lista de mercados');
  igual([e.atividade[0].t, e.atividade[0].n], ['finalizou', 'Mercado Teste'], 'atividade: finalizou');
  let h = await api({ acao: 'historico', quem: 'Ana' });
  ok(h.ok && typeof h.v === 'number' && h.compras.length === 1, 'histórico tem a compra');
  igual(semResumo(h.compras[0]), { id: compra, data: '2026-11-30', mercado: 'Mercado Teste', total: 21, itens: 3, por: 'Ana', origem: 'app' }, 'compra com o id gerado no celular');
  igual(h.compras[0].resumo, e.ultima.resumo, 'o histórico guarda o mesmo resumo da compra');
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
  const prop = k => { const c = cabDe('0'); return { listaModo: c.modo, comprasRapidas: c.rap }[k]; };   // campos do cabeçalho da casa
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
    igual(ult5(e.ultima), { data: '2026-12-01', mercado: 'Feira', total: 9, itens: 1, origem: 'app' }, 'finalizar a compra rápida: só o item pego, total somado');
    igual([e.ultima.tipo, e.ultima.resumo], ['rapida', { pegos: 1, comPreco: 1, faltou: [], nFaltou: 0, semPegar: ['Cebola'], nSemPegar: 1, quem: { Bia: 1 } }], 'resumo da compra rápida: só o que estava nela (Cebola ficou sem pegar)');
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
    ok(r.ok && r.feitos.length === 150, 'mais de 150 ops no total: o registro de ops vistas não estoura');
    const dados = JSON.parse(fs.readFileSync(DADOS, 'utf8'));
    igual(dados.props.opsVistas.split(',').length, 150, 'guarda só os últimos 150 ids');
    ok(dados.props.opsVistas.split(',').every(x => /^[0-9a-f]{8}$/.test(x)), 'cada id guardado tem 8 caracteres');
    igual(JSON.parse(dados.props.cab).esqApi, '3', 'migração das colunas marcada (no cabeçalho da casa)');
    const compras = dados.abas.find(a => a.nome === 'Compras');
    ok(compras.linhas.slice(1).every(l => typeof l[7] === 'string'), 'chave do cupom gravada como texto');
    const itens = dados.abas.find(a => a.nome === 'Itens');
    igual(itens.linhas[0].slice(11, 13), ['obs', 'falta'], 'cabeçalho da aba Itens ganhou obs e falta no fim');
    igual(itens.linhas[0].slice(0, 11), ['id', 'secao', 'nome', 'padrao', 'un', 'qtd', 'pego', 'por', 'quando', 'ordem', 'preco'], 'as 11 colunas antigas não mudaram');
    igual([compras.linhas[0].slice(0, 9).length, compras.linhas[0].slice(9)], [9, ['tipo', 'hist', 'resumo']], 'aba Compras: tipo, hist e resumo entram no fim, depois das 9 colunas antigas');
    const ci = dados.abas.find(a => a.nome === 'CompraItens');
    igual([ci.linhas[0].length, ci.linhas[0][9]], [10, 'orig'], 'aba CompraItens: orig (nome no cupom) entra no fim');
    ok(compras.linhas.slice(1).some(l => l[10] === true) && compras.linhas.slice(1).some(l => l[10] === '' || l[10] == null), 'só as notas antigas ficam marcadas como "só histórico"');
  }
}

// =====================================================================
// Casas (várias famílias), convites, chave e limites
// =====================================================================

const idemNovo = () => crypto.randomBytes(10).toString('hex');   // 20 letras e números, como o app gera
const pub = corpo => api(corpo, null);                            // ação pública (sem chave)
const em = (k, corpo) => api(corpo, k);                           // ação numa casa
const syncEm = (k, quem, ops, versao) => api({ acao: 'sync', quem: quem, v: versao === undefined ? 0 : versao, ops: ops || [] }, k);
const abasDe = id => mundo().abas.filter(a => a.nome.endsWith('_' + id));
const registro = () => JSON.parse(mundo().props.casas || '[]');
// Faz de conta que as casas foram criadas há dois dias (o teto é de 5 por 24 h).
const envelhece = () => dev({ props: { casas: JSON.stringify(registro().map(c => Object.assign(c, { em: c.em - 2 * 86400000 }))) } });
// Tudo o que é de uma casa: as Properties dela e as quatro abas.
function foto(id) {
  const m = mundo(); const pre = id === '0' ? '' : id + ':'; const suf = id === '0' ? '' : '_' + id;
  const props = {}; ['cab', 'atividade', 'opsVistas', 'pendentes', 'convite'].forEach(n => { if ((pre + n) in m.props) props[n] = m.props[pre + n]; });
  const abas = {}; ['Itens', 'Compras', 'CompraItens', 'Apelidos'].forEach(n => { abas[n] = m.abas.find(a => a.nome === n + suf); });
  return JSON.stringify({ props: props, abas: abas });
}
// Link de cupom com chave deste mês (não é "cupom de meses atrás").
const AAMM = (() => { const d = new Date(); return String(d.getFullYear()).slice(2) + String(d.getMonth() + 1).padStart(2, '0'); })();
const urlCupom = n => 'http://nfce.sefaz.pe.gov.br/nfce/consulta?p=26' + AAMM + String(n).padStart(38, '0') + '|2|1|1|ABCDEF';
const MSG_CONVITE = 'Esse convite não vale mais. Peça outro a quem convidou você.';
const naPlanilha = id => abasDe(id).reduce((l, a) => l.concat(a.linhas.reduce((x, r) => x.concat(r), [])), []);
const semFormula = id => naPlanilha(id).every(c => typeof c !== 'string' || !/^[=+\-@\t\r\n]/.test(c));

async function testesCasas() {
  let r; let e;
  const CODIGO = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Codigo.gs'), 'utf8');

  secao('Casa do dono: cabeçalho e campos novos');
  {
    const m = mundo(); const c = JSON.parse(m.props.cab);
    ok(c.k === 'dev' && c.v === v && Array.isArray(c.pes) && c.esq === '3' && typeof c.hv === 'number', 'a Property cab guarda chave, versão, versão do histórico, esquema e pessoas');
    igual(m.props.chaveApi, 'dev', 'a Property antiga chaveApi continua onde estava');
    ok(!['versao', 'histV', 'lista', 'listaModo', 'pessoas', 'secoesOrdem', 'comprasRapidas', 'esquema', 'esquemaApi'].some(n => n in m.props), 'nada mais é gravado nas Properties antigas');
    r = await api({ acao: 'ping', quem: 'Ana' });
    igual([r.ok, r.c, r.casa], [true, '0', { id: '0', nome: 'Nossa lista' }], 'ping diz de que casa é a resposta');
    r = await sync('Ana', [], 0);
    igual([r.c, r.estado.casa], ['0', { id: '0', nome: 'Nossa lista' }], 'sync leva "c" e o estado leva "casa"');
    r = await sync('Ana', []);
    igual([r.c, r.estado], ['0', undefined], 'o poll leve também leva "c"');
    r = await sync('Ana', [op('nomeLista', { nome: '  =Casa da Ana e do Zé, com um nome comprido demais ' })]);
    igual(r.estado.casa.nome, 'Casa da Ana e do Zé, com um no', 'op nomeLista: nome da lista aparado em 30 e sem "=" na frente');
    r = await sync('Ana', [op('nomeLista', { nome: '   ' })]);
    igual(r.estado.casa.nome, 'Casa da Ana e do Zé, com um no', 'nome vazio não apaga o nome da lista');
  }

  secao('Estáticos: o que o Codigo.gs expõe');
  {
    const semCom = CODIGO.split('\n').map(l => l.replace(/\/\/.*$/, '')).join('\n');
    const vezes = t => semCom.split(t).length - 1;
    ok(!/HtmlService|google\.script/.test(CODIGO), 'não há HtmlService nem google.script no Codigo.gs');
    ok(!fs.existsSync(path.join(__dirname, '..', 'apps-script', 'App.html')), 'o App.html saiu do repositório');
    const topo = [...CODIGO.matchAll(/^function ([A-Za-z0-9_]+)\s*\(([^)]*)\)/gm)];
    const publicas = topo.filter(m => !m[1].endsWith('_'));
    const EDITOR = ['abrirCriacao', 'apagarCasa', 'casasParadas', 'conferir', 'conviteDeSocorro', 'criarCasaPeloEditor', 'desfazerCab',
      'fecharCriacao', 'gerarChave', 'listarCasas', 'reconstruirCasas', 'trocarChave'];
    igual(publicas.map(m => m[1]).sort(), ['doGet', 'doPost'].concat(EDITOR).sort(), 'funções sem "_" no fim: só doGet, doPost e as de editor (lista fechada)');
    const corpo = nome => {
      const i = CODIGO.indexOf('\nfunction ' + nome + '(') + 1; const fimLinha = CODIGO.indexOf('\n', i);
      const linha = CODIGO.slice(i, fimLinha);
      return /\}\s*$/.test(linha) ? linha : CODIGO.slice(i, CODIGO.indexOf('\n}', i) + 2);
    };
    ok(publicas.filter(m => EDITOR.includes(m[1])).every(m => m[2].trim() === ''), 'as funções de editor não recebem argumento');
    igual(EDITOR.filter(n => /\breturn\s+[^;\s}]/.test(corpo(n))), [], 'as funções de editor não devolvem valor');
    igual([vezes('getSheetByName('), vezes('getScriptProperties()'), vezes('getScriptCache()')], [1, 1, 1], 'aba, Properties e cache só por um ajudante cada (aba_, loja_, cache_)');
    igual([vezes("'pres:'"), vezes("'retrato:'")], [1, 1], 'as chaves de cache de presença e de retrato só nascem nos ajudantes que põem a casa na frente');
    igual([vezes('getScriptLock()'), vezes('getUserLock()')], [2, 1], 'as travas só são pegas em comTravaCasa_ e comTravaPub_');
    igual([vezes('.getProperties()'), vezes('.getKeys()'), vezes('setProperties(')], [1, 1, 0], 'a loja inteira só é lida na criação de casa e em reconstruirCasas(); nunca setProperties');
  }

  secao('confirmarCupom em lote (casa do dono)');
  {
    const lote = (tag, n) => Array.from({ length: n }, (_, i) => ({ nomeCupom: 'LOTE ' + tag + ' ' + i, acao: i % 2 ? 'so' : 'novo', nome: 'Lote ' + tag + ' ' + i, secao: 'Outros', qtd: 1, un: 'un', unit: 1.5, total: 1.5 }));
    const antes = (await sync('Ana', [], 0)).estado.itens.length;
    r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: { mercado: 'Lote', total: 15.01 }, decisoes: lote('a', 10), opc: { soHistorico: true } });
    const c10 = conta.planilhaNaTrava;
    ok(r.ok && r.estado.itens.length === antes + 5, 'cupom com 10 decisões: 5 itens novos');
    r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: { mercado: 'Lote', total: 225.02 }, decisoes: lote('b', 150), opc: { soHistorico: true } });
    const c150 = conta.planilhaNaTrava;
    ok(r.ok && r.estado.itens.length === antes + 80, 'cupom com 150 decisões: 75 itens novos');
    ok(c10 > 0 && c10 === c150, 'as chamadas à planilha dentro da trava não crescem com o cupom (' + c10 + ' com 10 decisões, ' + c150 + ' com 150)');
    const h = await api({ acao: 'historico', quem: 'Ana' });
    const cb = h.compras.find(c => c.total === 225.02);
    igual([cb && cb.itens, h.itens.filter(i => cb && i.c === cb.id).length], [150, 150], 'os 150 produtos estão no histórico');
    v = r.v;
  }

  secao('Criar casa');
  const idemA = idemNovo(); const idemB = idemNovo();
  r = await pub({ acao: 'criarCasa', quem: 'Ana', idem: idemA });
  ok(r.ok === true && /^[a-z2-9]{6}\.[0-9a-f]{32}$/.test(r.k) && r.v === 1, 'criarCasa (sem chave) devolve k no formato id.segredo e v 1');
  const A = { id: r.casa.id, k: r.k };
  igual(r.casa, { id: A.id, nome: 'Lista de Ana' }, 'a lista se chama "Lista de <nome>"');
  ok(r.k.indexOf(A.id + '.') === 0 && !('estado' in r), 'o id da casa é o começo da chave; o estado vem pelo primeiro sync');
  igual([conta.travaCasa, conta.travaPub > 0], [0, true], 'criarCasa não pega a trava de casa (só a pública)');
  {
    const abas = abasDe(A.id); const tam = n => { const a = abas.find(x => x.nome === n + '_' + A.id); return a ? [a.maxL, a.maxC, a.linhas[0].length] : null; };
    igual(abas.map(a => a.nome).sort(), ['Apelidos', 'CompraItens', 'Compras', 'Itens'].map(n => n + '_' + A.id).sort(), 'as 4 abas da casa existem, com o sufixo _<id>');
    igual([tam('Itens'), tam('Compras'), tam('CompraItens'), tam('Apelidos')], [[100, 13, 13], [50, 12, 12], [50, 10, 10], [50, 2, 2]], 'as abas nascem cortadas (100 e 50 linhas, só as colunas do cabeçalho)');
    const c = cabDe(A.id);
    igual([c.v, c.hv, c.lista, c.modo, c.pes, c.nome, c.esqApi], [1, 0, 'aberta', 'rapida', ['Ana'], 'Lista de Ana', '3'], 'cabeçalho inicial da casa');
    igual(registro().filter(x => x.id === A.id).map(x => [x.ok, x.idem]), [[1, idemA]], 'a casa entra no registro como pronta, com o idem');
  }
  r = await syncEm(A.k, 'Ana', [], 0); e = r.estado;
  ok(r.ok && e.aberta === true && e.modo === 'rapida' && e.itens.length === 48, 'primeiro sync: lista aberta em modo rápido, com 48 itens de sugestão');
  ok(e.itens.every(i => i.qtd === 0 && i.padrao === 0 && !i.pego && /^[0-9a-f]{8}$/.test(i.id) && e.secoes.includes(i.secao)), 'todos com quantidade 0 e costume 0');
  igual([r.c, e.casa, e.v, Object.keys(e.presenca), e.atividade.length, e.ultima], [A.id, { id: A.id, nome: 'Lista de Ana' }, 1, ['Ana'], 0, null], 'estado da casa nova');
  ok(e.aberta === true && e.abertura && e.abertura.por === 'Ana' && /^[0-9a-f]{8}$/.test(e.abertura.id) && typeof e.abertura.em === 'number', 'a primeira lista da casa nova conta como aberta por quem criou a casa');
  ok(!e.itens.some(i => /Danone|Bob|Vanish|Maragogi/.test(i.nome)), 'o catálogo da casa nova não tem as marcas da casa do dono');
  {
    const antes = JSON.stringify([mundo().props.casas, mundo().abas.length]);
    for (const ruim of [undefined, '', 'curto', '!!!!!!!!!!!!!!!!!!!!', 'a'.repeat(41), { x: 1 }]) {
      r = await pub({ acao: 'criarCasa', quem: 'Ana', idem: ruim });
      ok(r.ok === false && r.codigo === 'erro' && /Atualize o app/.test(r.erro) && conta.propsLe === 0, 'criarCasa sem idem válido é recusado sem ler nada: ' + JSON.stringify(ruim));
    }
    r = await pub({ acao: 'criarCasa', quem: '   ', idem: idemNovo() });
    igual([r.ok, r.codigo, r.erro], [false, 'erro', 'Escreva seu nome primeiro.'], 'criarCasa sem nome');
    igual(JSON.stringify([mundo().props.casas, mundo().abas.length]), antes, 'nada foi criado');
    r = await pub({ acao: 'criarCasa', quem: 'Outro nome', idem: idemA });
    igual([r.ok, r.k, r.casa.id], [true, A.k, A.id], 'o mesmo idem depois de pronto devolve a mesma casa');
    igual(JSON.stringify([mundo().props.casas, mundo().abas.length]), antes, 'e não cria a segunda');
  }
  r = await pub({ acao: 'criarCasa', quem: 'Bia', nomeLista: ' =Casa da praia ', idem: idemB });
  const B = { id: r.casa && r.casa.id, k: r.k };
  igual([r.ok, r.casa && r.casa.nome, B.id !== A.id], [true, 'Casa da praia', true], 'segunda casa, com nome escolhido (sem "=" na frente)');

  secao('Criar casa: criação que cai no meio, reserva e limites');
  let F;
  {
    const idemX = idemNovo();
    await dev({ falhar: { ponto: 'insertSheet', n: 3, morre: true } });
    r = await pub({ acao: 'criarCasa', quem: 'Caio', idem: idemX });
    const morta = registro().find(c => c.idem === idemX);
    ok(r.ok === false && !!morta && morta.ok === 0 && abasDe(morta.id).length === 2 && !mundo().props[morta.id + ':cab'], 'execução que cai na 3ª aba: fica a reserva (ok:0), duas abas e nenhum cabeçalho');
    const nAbas = mundo().abas.length; const nReg = registro().length;
    r = await pub({ acao: 'criarCasa', quem: 'Caio', idem: idemX });
    igual([r.ok, r.codigo, /Ainda estou criando/.test(r.erro)], [false, 'pendente', true], 'o mesmo idem com a criação parada no meio → "pendente"');
    igual([mundo().abas.length, registro().length, conta.travaCasa], [nAbas, nReg, 0], 'e não cria a segunda');
    await dev({ avanca: 11 * 60000 });
    r = await pub({ acao: 'criarCasa', quem: 'Dora', idem: idemNovo() });
    ok(r.ok === true, '11 minutos depois, outra pessoa cria a casa dela');
    ok(!registro().some(c => c.id === morta.id) && abasDe(morta.id).length === 0 && !Object.keys(mundo().props).some(k => k.indexOf(morta.id + ':') === 0), 'a reserva morta some na criação seguinte, com abas e Properties');

    const idemY = idemNovo();
    await dev({ falhar: { ponto: 'setProperty:casas', n: 2, morre: true } });
    r = await pub({ acao: 'criarCasa', quem: 'Edu', idem: idemY });
    const y = registro().find(c => c.idem === idemY);
    ok(r.ok === false && !!y && y.ok === 0 && !!mundo().props[y.id + ':cab'] && abasDe(y.id).length === 4, 'execução que cai depois de gravar o cabeçalho: reserva ok:0, mas a casa existe');
    r = await pub({ acao: 'criarCasa', quem: 'Edu', idem: idemY });
    ok(r.ok === true && r.casa.id === y.id && r.k.indexOf(y.id + '.') === 0, 'o mesmo idem recebe essa casa');
    await dev({ avanca: 11 * 60000 });
    const idemF = idemNovo();
    r = await pub({ acao: 'criarCasa', quem: 'Fabi', idem: idemF });
    F = { id: r.casa && r.casa.id, k: r.k };
    ok(r.ok === true && registro().find(c => c.id === y.id).ok === 1 && abasDe(y.id).length === 4 && !!mundo().props[y.id + ':cab'], 'reserva ok:0 cuja casa já tem cabeçalho é corrigida para pronta, não apagada');

    // A, B, Dora, Edu e Fabi: cinco casas em menos de 24 h.
    const antes = JSON.stringify([registro().map(c => c.id), mundo().abas.length]);
    r = await pub({ acao: 'criarCasa', quem: 'Gabi', idem: idemNovo() });
    igual([r.ok, r.codigo, r.erro, conta.travaCasa], [false, 'limite', 'Muitas listas foram criadas hoje. Tente de novo amanhã.', 0], 'a 6ª criação em 24 h → "limite"');
    await envelhece();
    await dev({ props: { criacao: 'fechada' } });
    r = await pub({ acao: 'criarCasa', quem: 'Gabi', idem: idemNovo() });
    igual([r.ok, r.codigo, /Peça um convite/.test(r.erro)], [false, 'fechado', true], 'criacao = "fechada" → "fechado"');
    await dev({ props: { criacao: null }, ocupar: 'user' });
    r = await pub({ acao: 'criarCasa', quem: 'Gabi', idem: idemNovo() });
    igual([r.ok, r.codigo, /ocupado/.test(r.erro), conta.travaCasa], [false, 'erro', true, 0], 'trava pública ocupada: pede para tentar de novo, sem esperar e sem a trava de casa');
    const cheio = {}; for (let i = 0; i < 45; i++) cheio['enchimento' + i] = 'x'.repeat(9000);
    await dev({ props: cheio });
    r = await pub({ acao: 'criarCasa', quem: 'Gabi', idem: idemNovo() });
    igual([r.ok, r.codigo, /não há vaga/.test(r.erro), conta.propsLeTudo], [false, 'limite', true, 1], 'Properties acima de 400 KB → "limite"');
    Object.keys(cheio).forEach(k => { cheio[k] = null; });
    await dev({ props: cheio });
    // O teto conta BYTES: 135 mil letras de 3 bytes são 405 KB (contando letras, passariam).
    for (let i = 0; i < 45; i++) cheio['enchimento' + i] = '中'.repeat(3000);
    await dev({ props: cheio });
    r = await pub({ acao: 'criarCasa', quem: 'Gabi', idem: idemNovo() });
    igual([r.ok, r.codigo, /não há vaga/.test(r.erro)], [false, 'limite', true], 'Properties acima de 400 KB em bytes (texto com letras de 3 bytes) → "limite"');
    Object.keys(cheio).forEach(k => { cheio[k] = null; });
    await dev({ props: cheio });
    const guardado = mundo().props.casas;
    await dev({ props: { casas: JSON.stringify(Array.from({ length: 40 }, (_, i) => ({ id: 'aaaa' + 'bcdefghj'[i % 8] + 'bcdefghj'[Math.floor(i / 8)], em: 1, ok: 1 }))) } });
    r = await pub({ acao: 'criarCasa', quem: 'Gabi', idem: idemNovo() });
    igual([r.ok, r.codigo, /não há vaga/.test(r.erro), conta.propsLeTudo], [false, 'limite', true, 0], 'com 40 casas no registro, a 41ª → "limite" (antes de ler a loja inteira)');
    await dev({ props: { casas: guardado } });
    igual(JSON.stringify([registro().map(c => c.id), mundo().abas.length]), antes, 'nenhuma dessas recusas criou casa');
  }

  secao('Fórmulas: nada do aparelho vira fórmula na planilha');
  {
    r = await syncEm(F.k, 'Fabi', [], 0);
    const itF = r.estado.itens;
    const ruins = [
      { nomeCupom: '=CUPOM1', acao: 'novo', nome: '=HYPERLINK("http://x";"y")', secao: '=1+1', qtd: '=2', un: '=un', unit: '+3', total: '@4' },
      { nomeCupom: '+CUPOM2', acao: 'novo', nome: '@SUM(A1)', secao: 'Frutas', qtd: 2, un: 'kg', unit: 3.5, total: 7 },
      { nomeCupom: '-CUPOM3', acao: 'so', nome: '-10+20', secao: '+x', qtd: {}, un: 'un', unit: [], total: null },
      { nomeCupom: '@CUPOM4', acao: 'item', itemId: '=' + itF[0].id, qtd: '-1', un: 'un', unit: '=1', total: '+2' },
      { nomeCupom: '\t=CUPOM5', acao: '=novo', nome: '\r\n =cmd|x', secao: 'Outros', qtd: 1, un: 'un', unit: 1, total: 1 },
      null, 'texto', 7,
    ];
    r = await em(F.k, { acao: 'confirmarCupom', quem: 'Fabi', nota: { mercado: '=IMPORTXML("http://x";"//a")', total: '=99', chave: '=1+1', data: '=HOJE()', url: '=u' }, decisoes: ruins, opc: { substituirId: '=x', soHistorico: true, tipo: '=mes' } });
    ok(r.ok === true, 'confirmarCupom com campos começando por "=", "+", "-" e "@" é aceito…');
    ok(semFormula(F.id), '…e nenhuma célula gravada começa por esses caracteres');
    const m = mundo(); const ci = m.abas.find(a => a.nome === 'CompraItens_' + F.id).linhas.slice(1); const co = m.abas.find(a => a.nome === 'Compras_' + F.id).linhas.slice(1);
    igual(ci.length, 5, 'só as 5 decisões que são objetos entram');
    ok(ci.every(l => typeof l[5] === 'number' && typeof l[7] === 'number' && typeof l[8] === 'number') && typeof co[0][3] === 'number', 'quantidade, preço e total são números');
    igual([ci.map(l => l[3]).slice(0, 3), ci.map(l => l[4]), co[0][2], co[0][7]], [['HYPERLINK("http://x";"y")', 'SUM(A1)', '10+20'], ['Outros', 'Frutas', 'Outros', itF[0].secao, 'Outros'], 'IMPORTXML("http://x";"//a")', ''],
      'nomes sem o sinal na frente; seção fora da lista vira "Outros" (ou a adivinhada); chave que não tem 44 dígitos não é gravada');
    r = await syncEm(F.k, '=Zé', [op('abrirLista'), op('ajustar', { item: itF[1].id, qtd: 1 }), op('marcar', { item: itF[1].id, valor: true }), op('nomeLista', { nome: '@Casa da Fabi' })]);
    igual([porId(r.estado, itF[1].id).por, r.estado.casa.nome, Object.keys(r.presenca).includes('Zé')], ['Zé', 'Casa da Fabi', true], 'nome da pessoa e nome da lista também');
    r = await syncEm(F.k, '+Zé', [op('finalizar', { compra: hex8(), info: { data: ['2026-01-01'], mercado: '=SOMA(1)', total: '=5' } })]);
    igual([r.estado.ultima.mercado, r.estado.ultima.total, /^\d{4}-\d{2}-\d{2}$/.test(r.estado.ultima.data)], ['SOMA(1)', 0, true], 'finalizar: mercado limpo, total numérico e data conferida');
    ok(semFormula(F.id), 'depois de tudo isso a planilha da casa continua sem nenhuma célula que comece por "=", "+", "-" ou "@"');

    const muitas = Array.from({ length: 301 }, (_, i) => ({ nomeCupom: 'PROD ' + i, acao: 'so', nome: 'Prod ' + i, secao: 'Outros', qtd: 1, un: 'un', unit: 1, total: 1 }));
    r = await em(F.k, { acao: 'confirmarCupom', quem: 'Fabi', nota: { mercado: 'Grande', total: 301 }, decisoes: muitas, opc: { soHistorico: true } });
    const h = await em(F.k, { acao: 'historico', quem: 'Fabi' });
    const cg = h.compras.find(c => c.mercado === 'Grande');
    igual([r.ok, cg && cg.itens, h.itens.filter(i => cg && i.c === cg.id).length], [true, 300, 300], 'cupom com 301 decisões é cortado em 300 (o mesmo teto de produtos lidos de uma nota)');
    ok(abasDe(F.id).find(a => a.nome === 'CompraItens_' + F.id).maxL >= 156, 'a aba cortada (50 linhas) cresce sem erro quando a compra passa das linhas iniciais');
    const grande = await fetch(BASE + '/api', { method: 'POST', body: JSON.stringify({ k: 'dev', acao: 'ping', x: 'a'.repeat(200001) }) }).then(x => x.json());
    igual([grande.ok, grande.codigo, grande.erro], [false, 'erro', 'Pedido grande demais.'], 'corpo acima de 200.000 caracteres é recusado');
    const comprida = urlCupom(1).split('|')[0] + '&x=' + 'a'.repeat(400);
    r = await em(F.k, { acao: 'lerCupom', quem: 'Fabi', url: comprida });
    ok(r.ok === false && r.codigo === 'erro' && /não parece/.test(r.erro), 'link de cupom com mais de 400 caracteres é recusado');
    r = await syncEm(F.k, 'Fabi', [op('guardarCupom', { url: comprida })]);
    igual(r.estado.pendentes.length, 0, 'e não fica guardado como pendente');
  }

  secao('Limites por casa');
  {
    semTeto = false;
    await dev({ cacheApaga: ':(cup|ler):' });
    const um = i => ({ nota: { mercado: 'Teto', total: 1000 + i }, decisoes: [{ nomeCupom: 'TETO ' + i, acao: 'so', nome: 'Teto', secao: 'Outros', qtd: 1, un: 'un', unit: 1, total: 1 }], opc: { soHistorico: true } });
    let boas = 0;
    const comChave = Object.assign(um(0), { nota: { mercado: 'Teto', total: 1000, chave: '26' + AAMM + '9'.repeat(38) } });
    r = await em(F.k, Object.assign({ acao: 'confirmarCupom', quem: 'Fabi' }, comChave)); if (r.ok) boas++;
    for (let i = 0; i < 12; i++) {
      r = await em(F.k, Object.assign({ acao: 'confirmarCupom', quem: 'Fabi' }, comChave));
      if (i === 11) igual([r.ok, r.erro], [false, 'Esse cupom já foi importado.'], '12 tentativas com um cupom já importado são recusadas pelo motivo certo');
    }
    for (let i = 1; i < 10; i++) { r = await em(F.k, Object.assign({ acao: 'confirmarCupom', quem: 'Fabi' }, um(i))); if (r.ok) boas++; }
    igual(boas, 10, '10 cupons importados na mesma hora (as tentativas recusadas não gastam o teto)');
    r = await em(F.k, Object.assign({ acao: 'confirmarCupom', quem: 'Fabi' }, um(10)));
    igual([r.ok, r.codigo, r.erro], [false, 'erro', 'Muitos cupons importados agora. Tente daqui a uma hora.'], 'o 11º confirmarCupom na mesma hora é recusado');
    r = await em(A.k, Object.assign({ acao: 'confirmarCupom', quem: 'Ana' }, um(11)));
    ok(r.ok === true, 'o teto é por casa: outra casa importa normalmente');
    boas = 0;
    for (let i = 0; i < 12; i++) { r = await api(Object.assign({ acao: 'confirmarCupom', quem: 'Ana' }, um(20 + i))); if (r.ok) boas++; }
    igual(boas, 12, 'a casa do dono não tem teto por hora: 12 cupons antigos seguidos entram');
    v = r.v;
    boas = 0;
    for (let i = 0; i < 30; i++) { r = await em(F.k, { acao: 'lerCupom', quem: 'Fabi', url: urlCupom(700 + i) }); if (r.ok) boas++; }
    igual(boas, 30, '30 cupons lidos no dia');
    r = await em(F.k, { acao: 'lerCupom', quem: 'Fabi', url: urlCupom(731) });
    ok(r.ok === false && /Muitos cupons lidos hoje/.test(r.erro), 'o 31º lerCupom do dia é recusado');
    semTeto = true;

    r = await syncEm(F.k, 'Fabi', [], 0);
    let falta = 400 - r.estado.itens.length;
    while (falta > 0) {
      const n = Math.min(falta, 180); const ops = [];
      for (let i = 0; i < n; i++) ops.push(op('salvarItem', { item: hex8(), d: { nome: 'Item ' + falta + ' ' + i, secao: 'Outros', padrao: 0, un: 'un' } }));
      r = await syncEm(F.k, 'Fabi', ops); falta -= n;
    }
    igual([r.estado.itens.length, r.avisos.length], [400, 0], 'a lista chega a 400 itens');
    const demais = op('salvarItem', { item: hex8(), d: { nome: 'Demais', secao: 'Outros', padrao: 1, un: 'un' } });
    r = await syncEm(F.k, 'Fabi', [demais]);
    igual([r.estado.itens.length, r.avisos], [400, [{ op: demais.id, item: '', msg: 'A lista chegou ao limite de itens.' }]], 'o 401º item vira aviso');
    ok(abasDe(F.id).find(a => a.nome === 'Itens_' + F.id).maxL >= 401, 'a aba Itens (100 linhas) cresceu para caber os 400');
    const guarda = []; for (let i = 0; i < 9; i++) guarda.push(op('guardarCupom', { url: urlCupom(800 + i) }));
    r = await syncEm(F.k, 'Fabi', guarda);
    igual(r.estado.pendentes.length, 8, 'o 9º cupom pendente é ignorado');

    // Orçamento de Properties da casa: nada do que o aparelho manda faz a casa passar de 10 KB.
    const zh = '中';
    const bytesCasa = id => Object.keys(mundo().props).filter(k => k.indexOf(id + ':') === 0).reduce((t, k) => t + Buffer.byteLength(k + mundo().props[k], 'utf8'), 0);
    r = await syncEm(F.k, 'Fabi', guarda.map(g => op('descartarPendente', { url: g.url })));
    igual(r.estado.pendentes.length, 0, '(espera de cupons vazia)');
    const u0 = urlCupom(820);
    r = await syncEm(F.k, 'Fabi', [op('guardarCupom', { url: u0 + '&x=' + zh.repeat(50) }), op('guardarCupom', { url: u0 + '&x="a"' }), op('guardarCupom', { url: u0 + '&x=a\\b' }), op('guardarCupom', { url: u0 + '&x=é' })]);
    igual(r.estado.pendentes.length, 0, 'link com letra de fora (ideograma, acento, aspas, barra invertida) não fica guardado');
    r = await em(F.k, { acao: 'lerCupom', quem: 'Fabi', url: u0 + '&x=' + zh });
    ok(r.ok === false && /não parece/.test(r.erro), 'nem é lido');
    const longo = i => { const u = urlCupom(830 + i) + '&x='; return u + 'a'.repeat(390 - u.length); };
    r = await syncEm(F.k, 'Fabi', [0, 1, 2, 3, 4, 5, 6, 7].map(i => op('guardarCupom', { url: longo(i) })));
    igual(r.estado.pendentes.length, 5, 'links de 390 letras: a espera aceita 5 (2000 letras de link ao todo)');
    {
      const ops = [];
      r.estado.itens.slice(0, 30).forEach((it, i) => {
        ops.push(op('salvarItem', { item: it.id, d: { nome: zh.repeat(58) + String(i).padStart(2, '0'), secao: 'Outros', padrao: 1, un: 'un', qtd: 1 } }));
        ops.push(op('falta', { item: it.id, valor: true }));
      });
      ops.push(op('nomeLista', { nome: zh.repeat(40) }));
      r = await syncEm(F.k, zh.repeat(30), ops);
      const ativ = mundo().props[F.id + ':atividade'];
      igual([r.ok, r.feitos.length, Buffer.byteLength(ativ, 'utf8') <= 3000, r.estado.atividade.length >= 10, r.estado.atividade[0].q, r.estado.casa.nome],
        [true, 61, true, true, zh.repeat(20), zh.repeat(30)], 'atividade com nomes de 3 bytes por letra: a Property fica em 3000 bytes (guarda as ' + r.estado.atividade.length + ' mais recentes)');
      const cvF = await em(F.k, { acao: 'convidar', quem: zh.repeat(20) });
      for (let i = 0; i < 10; i++) await pub({ acao: 'entrar', quem: zh.repeat(19) + i, convite: cvF.convite, idem: 'A'.repeat(38) + String(i).padStart(2, '0') });
      igual([cabDe(F.id).pes.length, JSON.parse(mundo().props[F.id + ':convite']).ap.length], [8, 10], '(8 nomes e 10 aparelhos de 40 letras)');
      const total = bytesCasa(F.id);
      ok(total < 10240, 'casa cheia do pior texto possível: ' + total + ' bytes de Properties (orçamento de 10 KB por casa; 41 casas cabem nos 500 KB)');
      r = await syncEm(F.k, 'Fabi', [op('ajustar', { item: r.estado.itens[0].id, qtd: 2 })]);
      ok(r.ok && r.feitos.length === 1, 'e a casa continua gravando normalmente');
    }
  }

  secao('Teto do histórico nas casas criadas pelo app');
  {
    const linhasDe = (id, aba) => abasDe(id).find(a => a.nome === aba + '_' + id).linhas.slice(1).filter(l => l[0] !== '' && l[0] != null);
    await envelhece();
    r = await pub({ acao: 'criarCasa', quem: 'Hélio', idem: idemNovo() });
    const H = { id: r.casa.id, k: r.k };
    r = await syncEm(H.k, 'Hélio', [], 0);
    const it = r.estado.itens[0];
    r = await syncEm(H.k, 'Hélio', [op('salvarItem', { item: it.id, d: { nome: it.nome, secao: it.secao, padrao: 1, un: 'un', qtd: 1, preco: 2 } })]);
    const dia = i => new Date(Date.UTC(2023, 0, 1) + i * 86400000).toISOString().slice(0, 10);
    const ids = []; let pedidos = 0;
    for (let i = 0; i < 600; ) {
      const ops = [];
      for (let j = 0; j < 66 && i < 600; j++, i++) { const c = hex8() + hex8(); ids.push(c); ops.push(op('abrirLista'), op('marcar', { item: it.id, valor: true }), op('finalizar', { compra: c, info: { data: dia(i), mercado: 'M', total: 2 } })); }
      r = await syncEm(H.k, 'Hélio', ops); pedidos++;
    }
    igual([r.ok, linhasDe(H.id, 'Compras').length, linhasDe(H.id, 'CompraItens').length], [true, 600, 600], '600 compras finalizadas: todas no histórico (' + pedidos + ' pedidos)');
    const hvAntes = cabDe(H.id).hv;
    const c601 = hex8() + hex8();
    r = await syncEm(H.k, 'Hélio', [op('abrirLista'), op('marcar', { item: it.id, valor: true }), op('finalizar', { compra: c601, info: { data: dia(600), mercado: 'M', total: 2 } })]);
    let comp = linhasDe(H.id, 'Compras').map(l => String(l[0]));
    igual([r.ok, r.avisos.length, comp.length, linhasDe(H.id, 'CompraItens').length], [true, 0, 540, 540], 'a 601ª compra entra sem aviso e as mais antigas saem: ficam 540 (90% do teto), com os produtos delas');
    igual([comp.includes(c601), comp.includes(ids[599]), comp.includes(ids[61]), comp.includes(ids[60]), comp.includes(ids[0])], [true, true, true, false, false], 'saem as 61 mais antigas pela data; a que acabou de entrar fica');
    ok(cabDe(H.id).hv > hvAntes, 'a versão do histórico sobe (os celulares buscam de novo)');
    const h = await em(H.k, { acao: 'historico', quem: 'Hélio' });
    igual([h.ok, h.compras.length, h.itens.length, h.itens.every(x => comp.includes(x.c))], [true, 540, 540, true], 'o histórico que o app recebe está inteiro: nenhum produto de compra que saiu');

    // Produtos (CompraItens) e apelidos: cupons de 150 produtos, cada um com um nome de cupom novo.
    const cupom = i => ({ acao: 'confirmarCupom', quem: 'Hélio', nota: { mercado: 'Cheio', total: 5000 + i, data: '2026-01-' + String(1 + (i % 28)).padStart(2, '0') },
      decisoes: Array.from({ length: 150 }, (_, j) => ({ nomeCupom: 'PRODUTO ' + i + ' X ' + j, acao: 'item', itemId: it.id, qtd: 1, un: 'un', unit: 1, total: 1 })), opc: { soHistorico: true } });
    let maxCI = 0; let maxAp = 0; let todas = true;
    for (let i = 0; i < 40; i++) {
      r = await em(H.k, cupom(i)); if (!r.ok) todas = false;
      maxCI = Math.max(maxCI, linhasDe(H.id, 'CompraItens').length); maxAp = Math.max(maxAp, linhasDe(H.id, 'Apelidos').length);
    }
    comp = linhasDe(H.id, 'Compras');
    const ci = linhasDe(H.id, 'CompraItens');
    igual([todas, maxCI <= 6000, maxAp <= 2000, ci.length <= 6000, ci.every(l => comp.some(c => String(c[0]) === String(l[0])))], [true, true, true, true, true],
      '40 cupons de 150 produtos (6 mil linhas a mais): CompraItens nunca passa de 6000 linhas e Apelidos nunca passa de 2000 (máximos vistos: ' + maxCI + ' e ' + maxAp + ')');
    igual([comp.some(c => c[2] === 'M'), String(comp[comp.length - 1][3])], [false, '5039'], 'saíram as compras de 2023; o último cupom está lá');
    const abas = abasDe(H.id); const celulas = abas.reduce((t, a) => t + a.maxL * a.maxC, 0);
    ok(celulas < 100000, 'a casa inteira ocupa ' + celulas + ' células da planilha (40 casas assim ficam longe dos 10 milhões)');
    const ap = linhasDe(H.id, 'Apelidos');
    ok(ap.some(l => l[0] === 'PRODUTO 39 X 149') && !ap.some(l => l[0] === 'PRODUTO 0 X 0'), 'nos apelidos ficam os aprendidos por último');
    r = await em(H.k, { acao: 'lerCupom', quem: 'Hélio', url: urlCupom(990) });
    ok(r.ok === true, 'e a casa continua lendo cupom normalmente');
  }

  secao('Isolamento entre casas');
  let itA;
  {
    r = await syncEm(A.k, 'Ana', [], 0); itA = r.estado.itens;
    const fechaA = op('fecharLista');
    r = await syncEm(A.k, 'Ana', [op('ajustar', { item: itA[0].id, qtd: 2, preco: 5 }), op('marcar', { item: itA[0].id, valor: true }), fechaA]);
    ok(r.estado.aberta === false, '(preparo: a casa A fechou a lista com um item no carrinho; o servidor guardou o retrato)');
    const f0 = foto('0'); const fA = foto(A.id); const hv = id => cabDe(id).hv;
    const hv0 = hv('0'); const hvA = hv(A.id); const hvB = hv(B.id);

    r = await syncEm(B.k, 'Bia', [], 0); const itB = r.estado.itens;
    const novoB = hex8(); const compraB = hex8();
    r = await syncEm(B.k, 'Bia', [op('ajustar', { item: itB[0].id, qtd: 2, preco: 4, obs: 'x' }), op('marcar', { item: itB[0].id, valor: true }), op('falta', { item: itB[1].id, valor: true }),
      op('salvarItem', { item: novoB, d: { nome: 'Pilha', secao: 'Outros', padrao: 1, un: 'un', qtd: 1 } }), op('remover', { item: itB[2].id }), op('secoes', { ordem: ['Frutas'] }),
      op('nomeLista', { nome: 'Praia' }), op('guardarCupom', { url: urlCupom(901) }), op('descartarPendente', { url: urlCupom(901) }), op('guardarCupom', { url: urlCupom(902) })]);
    e = r.estado;
    igual([e.casa, e.itens.length, porId(e, itB[0].id).por, e.secoes[0], e.pendentes.length, r.c], [{ id: B.id, nome: 'Praia' }, 48, 'Bia', 'Frutas', 1, B.id], 'a casa B faz de tudo na lista dela');
    r = await syncEm(B.k, 'Bia', [op('finalizar', { compra: compraB, info: { mercado: 'Feira', total: 8 } })]);
    igual([hv(B.id), hv('0'), hv(A.id)], [hvB + 1, hv0, hvA], 'a compra finalizada em B sobe o hv de B; o da casa do dono e o de A não mudam');
    r = await em(B.k, { acao: 'historico', quem: 'Bia' });
    igual([r.compras.length, r.compras[0].id, r.c], [1, compraB, B.id], 'o histórico de B só tem a compra de B');
    r = await syncEm(B.k, 'Bia', [op('tipoCompra', { compra: compraB, tipo: 'mes' }), op('abrirLista'), op('limpar'), op('fecharLista'), op('abrirLista', { modo: 'rapida' }),
      op('ajustar', { item: itB[3].id, qtd: 1 }), op('abrirLista', { manter: true }), op('marcar', { item: itB[3].id, valor: true })]);
    const nota = (await em(B.k, { acao: 'lerCupom', quem: 'Bia', url: urlCupom(903) })).nota;
    ok(!!nota && nota.linhas.length === 7, 'B lê um cupom');
    const dec = nota.linhas.map((l, i) => Object.assign({ nomeCupom: l.nomeCupom, qtd: l.qtd, un: l.unApp, unit: l.unit, total: l.total, secao: l.secao },
      l.itemId ? { acao: 'item', itemId: l.itemId } : i % 2 ? { acao: 'novo', nome: l.nomeNovo } : { acao: 'so', nome: l.nomeNovo }));
    r = await em(B.k, { acao: 'confirmarCupom', quem: 'Bia', nota: nota, decisoes: dec, opc: { atualizarPadrao: true } });
    ok(r.ok && r.estado.ultima.origem === 'cupom' && r.estado.casa.id === B.id, 'e confirma');
    r = await em(B.k, { acao: 'verificarPendentes', quem: 'Bia' });
    r = await syncEm(B.k, 'Bia', [op('excluirCompra', { compra: compraB })]);
    r = await em(B.k, { acao: 'convidar', quem: 'Bia' });
    r = await em(B.k, { acao: 'cancelarConvite', quem: 'Bia' });
    r = await em(B.k, { acao: 'ping', quem: 'Bia' });
    igual(foto('0') === f0, true, 'depois de todas as ações e ops em B, as abas e Properties da casa do dono estão idênticas');
    igual(foto(A.id) === fA, true, 'e as da casa A também');

    // O "desfazer" de B aponta para o fechar de A: não aplica nem consome o retrato de A.
    r = await syncEm(B.k, 'Bia', [op('fecharLista'), op('restaurar', { de: fechaA.id, modo: 'rapida', itens: [] })]);
    ok(r.estado.aberta === true && r.estado.itens.every(i => !i.pego && i.qtd === 0), 'restaurar em B com o "de" de A vale só o que veio na op (o retrato de A não é de B)');
    r = await syncEm(A.k, 'Ana', [op('restaurar', { de: fechaA.id, modo: 'rapida', itens: [] })]);
    igual([r.estado.aberta, porId(r.estado, itA[0].id).pego, porId(r.estado, itA[0].id).qtd], [true, true, 2], 'e o retrato de A continua lá para o desfazer de A');

    r = await em(A.id + '.' + B.k.split('.')[1], { acao: 'ping' });
    igual([r.ok, r.codigo, r.erro], [false, 'chave', 'Este celular não está mais nesta lista. Peça um convite novo.'], 'id de A com o segredo de B → "chave"');
    r = await em('../x.aaaa', { acao: 'sync', v: 0, ops: [] });
    ok(r.ok === false && r.codigo === 'chave' && !r.estado, 'id malformado → "chave"');
    const fantasma = 'zzzzzz.' + 'a'.repeat(32);
    r = await em(fantasma, { acao: 'ping' });
    igual([r.codigo, conta.propsLe], ['chave', 1], 'casa que não existe → "chave" (uma leitura de Property)');
    r = await em(fantasma, { acao: 'ping' });
    igual([r.codigo, conta.propsLe, conta.travaCasa, conta.planilha], ['chave', 0, 0, 0], 'na segunda vez, nem lê Property (fica 60 s no cache)');
    r = await em(B.k.split('.')[1], { acao: 'ping' });
    igual(r.codigo, 'chave', 'o segredo de B sem o id não abre a casa do dono');
    for (const acao of ['ping', 'sync', 'historico', 'convidar', 'trocarChave', 'cancelarConvite', 'confirmarCupom', 'naoExiste']) {
      r = await pub({ acao: acao, quem: 'Ana', v: 0, ops: [] });
      ok(r.ok === false && r.codigo === 'chave' && !r.estado && !r.k, 'sem chave, "' + acao + '" → "chave"');
    }
    r = await syncEm(A.k, 'Zeca', [], 0);
    r = await syncEm(B.k, 'Bia', [], 0);
    ok(typeof r.presenca.Bia === 'number' && !('Zeca' in r.presenca) && !('Ana' in r.presenca), 'a presença de A não aparece em B');
    const igualNasDuas = op('secoes', { ordem: ['Limpeza'] });
    r = await syncEm(A.k, 'Ana', [igualNasDuas]); const sA = r.estado.secoes[0];
    r = await syncEm(B.k, 'Bia', [igualNasDuas]);
    igual([sA, r.estado.secoes[0], r.feitos], ['Limpeza', 'Limpeza', [igualNasDuas.id]], 'o mesmo id de op nas duas casas é aplicado nas duas');
    r = await sync('Ana', [], 0);
    ok(r.estado.secoes[0] !== 'Limpeza' && r.estado.itens.length > 100, 'e a casa do dono continua com a lista dela');
  }

  secao('Convites');
  let cvA;
  {
    cvA = await em(A.k, { acao: 'convidar', quem: 'Ana' });
    ok(cvA.ok && new RegExp('^' + A.id + '-[0-9a-f]{32}$').test(cvA.convite) && /^[A-HJKMNP-Z2-9]{6}$/.test(cvA.codigo), 'convidar devolve o token (<id>-<32 hex>) e o código de 6 caracteres');
    const agoraSrv = (await dev()).agora;
    ok(Math.abs(cvA.ate - (agoraSrv + 7 * 86400000)) < 60000 && cvA.casa.id === A.id, 'vale 7 dias');
    igual(mundo().props['cod:' + cvA.codigo], A.id, 'o código aponta para a casa (Property cod:<CÓDIGO>)');
    ok(cvA.convite.indexOf(A.k.split('.')[1]) < 0, 'o convite não carrega a chave');
    r = await em(A.k, { acao: 'convidar', quem: 'Zeca' });
    igual([r.convite, r.codigo, r.ate >= cvA.ate], [cvA.convite, cvA.codigo, true], 'convidar de novo devolve o mesmo token e o mesmo código, com o prazo renovado');

    const ap1 = idemNovo(); const vA = cabDe(A.id).v;
    r = await pub({ acao: 'entrar', quem: 'Bruno', convite: cvA.convite, idem: ap1 });
    igual([r.ok, r.k, r.casa, r.de], [true, A.k, { id: A.id, nome: 'Lista de Ana' }, 'Ana'], 'entrar pelo token devolve a chave da casa, o nome da lista e quem convidou');
    ok(cabDe(A.id).pes.includes('Bruno') && cabDe(A.id).v === vA + 1, 'entrar acrescenta o nome às pessoas e sobe a versão');
    r = await syncEm(A.k, 'Ana', [], vA);
    igual(r.estado && [r.estado.atividade[0].q, r.estado.atividade[0].t], ['Bruno', 'entrou'], 'o outro aparelho recebe o estado novo no poll seguinte, com "Bruno entrou"');
    for (let i = 0; i < 5; i++) {
      r = await pub({ acao: 'entrar', quem: 'Bruno', convite: cvA.convite, idem: ap1 });
      ok(r.ok && r.k === A.k && conta.travaCasa === 0 && conta.propsGrava === 0, 'o mesmo aparelho de novo: mesma chave, sem gravar nada');
    }
    r = await syncEm(A.k, 'Ana', [], 0);
    igual([r.estado.atividade.filter(a => a.t === 'entrou').length, JSON.parse(mundo().props[A.id + ':convite']).ap.length, r.estado.v], [1, 1, vA + 1], 'uma linha "entrou" na atividade e um aparelho contado');

    const c = cvA.codigo;
    r = await pub({ acao: 'entrar', quem: 'Carla', convite: ' ' + c.toLowerCase().slice(0, 3) + ' ' + c.toLowerCase().slice(3) + ' ', idem: idemNovo() });
    igual([r.ok, r.k, conta.travaPub], [true, A.k, 1], 'entrar pelo código em minúsculas e com espaço');
    r = await pub({ acao: 'entrar', quem: 'Davi', convite: c.slice(0, 3) + '-' + c.slice(3), idem: idemNovo() });
    igual([r.ok, r.k], [true, A.k], 'e com hífen');

    const antes = foto(A.id);
    r = await pub({ acao: 'entrar', quem: 'Bruno', convite: cvA.convite, idem: idemNovo() });
    igual([r.ok, r.codigo, r.erro, r.k], [false, 'nome', 'Já tem alguém com esse nome nesta lista.', undefined], 'nome que já está na lista → "nome"');
    igual([foto(A.id) === antes, conta.travaCasa], [true, 0], 'e nada é gravado');
    r = await pub({ acao: 'entrar', quem: 'Bruno', convite: cvA.convite, idem: idemNovo(), mesmo: true });
    ok(r.ok && r.k === A.k && cabDe(A.id).pes.filter(n => n === 'Bruno').length === 1, 'com mesmo:true entra (é a mesma pessoa em outro celular)');

    r = await pub({ acao: 'entrar', quem: 'Eva', convite: A.id + '-' + '0'.repeat(32), idem: idemNovo() });
    igual([r.ok, r.codigo, r.erro, conta.travaCasa, conta.travaPub], [false, 'convite', MSG_CONVITE, 0, 0], 'token no formato certo, mas errado → "convite", sem trava nenhuma');
    r = await pub({ acao: 'entrar', quem: 'Eva', convite: 'zzzzzz-' + 'a'.repeat(32), idem: idemNovo() });
    igual([r.codigo, r.erro, conta.travaCasa], ['convite', MSG_CONVITE, 0], 'casa que não existe: a mesma resposta');
    await dev({ cacheApaga: '^tent:' });
    r = await pub({ acao: 'entrar', quem: 'Eva', convite: 'ZZZZZ2', idem: idemNovo() });
    igual([r.codigo, r.erro, conta.travaCasa, conta.travaPub], ['convite', MSG_CONVITE, 0, 1], 'código errado: a mesma resposta, sem a trava de casa e com a trava pública uma vez');
    const tent = async () => { const ch = (await dev()).cache; return Object.keys(ch).filter(k => /^tent:/.test(k)).reduce((s, k) => s + Number(ch[k]), 0); };
    igual(await tent(), 1, 'a tentativa foi contada');
    for (const mal of ['ABCDE', 'ABCDEO', 'ABCD10', 'ABCDEFG', '', 'abc def gh', '0-123', A.id + '-xyz']) {
      r = await pub({ acao: 'entrar', quem: 'Eva', convite: mal, idem: idemNovo() });
      ok(r.codigo === 'convite' && r.erro === MSG_CONVITE && conta.travaPub === 0 && conta.propsLe === 0, 'convite malformado não conta nem lê nada: ' + JSON.stringify(mal));
    }
    igual(await tent(), 1, 'o contador não mexeu');
    r = await pub({ acao: 'entrar', quem: 'Eva', convite: cvA.convite, idem: 'curto' });
    igual([r.codigo, /Atualize o app/.test(r.erro)], ['erro', true], 'entrar sem idem válido');
    r = await pub({ acao: 'entrar', quem: ' ', convite: cvA.convite, idem: idemNovo() });
    igual([r.codigo, r.erro], ['erro', 'Escreva seu nome primeiro.'], 'entrar sem nome');

    // Já entraram 4 aparelhos (Bruno, Carla, Davi, Bruno de novo). O convite aceita 10.
    for (let i = 5; i <= 10; i++) r = await pub({ acao: 'entrar', quem: 'Pessoa ' + i, convite: cvA.convite, idem: idemNovo() });
    igual([r.ok, JSON.parse(mundo().props[A.id + ':convite']).ap.length], [true, 10], 'o 10º aparelho entra');
    r = await pub({ acao: 'entrar', quem: 'Pessoa 11', convite: cvA.convite, idem: idemNovo() });
    igual([r.ok, r.codigo, r.erro], [false, 'convite', MSG_CONVITE], 'o 11º aparelho distinto → "convite" (a mesma resposta de sempre)');
    r = await pub({ acao: 'entrar', quem: 'Bruno', convite: cvA.convite, idem: ap1 });
    ok(r.ok && r.k === A.k, 'quem já tinha entrado continua recebendo a chave');
    igual(cabDe(A.id).pes.length, 8, 'a casa guarda no máximo 8 nomes');

    r = await api({ acao: 'convidar', quem: 'Ana' });
    ok(r.ok && /^0-[0-9a-f]{32}$/.test(r.convite), 'a casa do dono também convida (token 0-<hex>)');
    r = await pub({ acao: 'entrar', quem: 'Vovó', convite: r.codigo, idem: idemNovo() });
    igual([r.ok, r.k, r.casa.id, r.de], [true, 'dev', '0', 'Ana'], 'o convite da casa do dono devolve a chave dela, sem ponto');
    const cv0 = await api({ acao: 'convidar', quem: 'Ana' }); const apV = idemNovo();
    await dev({ ocupar: 'script' });
    r = await pub({ acao: 'entrar', quem: 'Vovô', convite: cv0.convite, idem: apV });
    igual([r.ok, r.codigo, r.erro], [false, 'erro', 'O app está ocupado agora. Tente de novo.'], 'entrar com a trava de casa ocupada: pede para tentar de novo (não espera)');
    r = await pub({ acao: 'entrar', quem: 'Vovô', convite: cv0.convite, idem: apV });
    igual([r.ok, r.k], [true, 'dev'], 'e a nova tentativa entra');
  }

  secao('Código curto: força bruta');
  {
    const cvB = await em(B.k, { acao: 'convidar', quem: 'Bia' });
    const chute = i => 'ZZZZ' + 'ABCDEFGH'[i % 8] + '23456789'[Math.floor(i / 8) % 8];
    await dev({ cacheApaga: '^tent:' });
    let recusas = 0;
    for (let i = 0; i < 30; i++) { r = await pub({ acao: 'entrar', quem: 'Eva', convite: chute(i), idem: idemNovo() }); if (r.codigo === 'convite') recusas++; }
    igual(recusas, 30, '30 tentativas de código na mesma hora são atendidas (e recusadas)');
    r = await pub({ acao: 'entrar', quem: 'Eva', convite: cvB.codigo, idem: idemNovo() });
    igual([r.ok, r.codigo, /Muitas tentativas de código/.test(r.erro), conta.propsLe, conta.travaCasa], [false, 'limite', true, 0, 0], 'a 31ª, mesmo com o código certo, → "limite", sem ler Property');
    r = await pub({ acao: 'entrar', quem: 'Eva', convite: cvB.convite, idem: idemNovo() });
    igual([r.ok, r.k], [true, B.k], 'o token (o link) continua entrando');
    // Janela deslizante: 20 tentativas às xx:59 e 10 à hora cheia seguinte.
    const H = (Math.floor((await dev()).agora / 3600000) + 2) * 3600000;
    await dev({ cacheApaga: '^tent:', relogio: H - 60000 });
    for (let i = 0; i < 20; i++) r = await pub({ acao: 'entrar', quem: 'Eva', convite: chute(i), idem: idemNovo() });
    await dev({ relogio: H + 1000 });
    for (let i = 0; i < 10; i++) r = await pub({ acao: 'entrar', quem: 'Eva', convite: chute(i), idem: idemNovo() });
    igual(r.codigo, 'convite', '20 tentativas às xx:59 e 10 logo depois da virada da hora ainda são atendidas');
    r = await pub({ acao: 'entrar', quem: 'Eva', convite: cvB.codigo, idem: idemNovo() });
    igual(r.codigo, 'limite', 'a seguinte → "limite" (o teto não dobra na virada da hora)');
    await dev({ relogio: H + 3600000 + 1000 });
    r = await pub({ acao: 'entrar', quem: 'Rui', convite: cvB.codigo, idem: idemNovo() });
    igual([r.ok, r.k], [true, B.k], 'uma hora depois o código volta a valer');

    secao('Trocar a chave (tirar o acesso dos outros celulares)');
    r = await em(B.k, { acao: 'trocarChave', quem: 'Bia' });
    const nova = r.k;
    ok(r.ok && new RegExp('^' + B.id + '\\.[0-9a-f]{32}$').test(nova) && nova !== B.k, 'trocarChave devolve a chave nova da mesma casa');
    r = await em(B.k, { acao: 'ping' });
    igual(r.codigo, 'chave', 'a chave velha morre no pedido seguinte');
    r = await em(nova, { acao: 'sync', quem: 'Bia', v: 0, ops: [] });
    ok(r.ok && r.estado.casa.id === B.id, 'a nova funciona');
    igual(r.estado.pessoas, ['Bia'], 'em "Pessoas" fica só quem tirou o acesso dos outros');
    r = await pub({ acao: 'entrar', quem: 'Eva', convite: cvB.convite, idem: idemNovo() });
    igual([r.codigo, mundo().props['cod:' + cvB.codigo], mundo().props[B.id + ':convite']], ['convite', undefined, undefined], 'o convite antigo morre e o cod: some');
    r = await pub({ acao: 'criarCasa', quem: 'Bia', idem: idemB });
    ok(r.k !== nova && !(r.ok && r.casa.id === B.id), 'quem criou a casa não recebe a chave nova repetindo o criarCasa antigo');
    let k = nova;
    for (let i = 0; i < 2; i++) { r = await em(k, { acao: 'trocarChave', quem: 'Bia' }); k = r.k; }
    ok(r.ok === true, 'três trocas no dia');
    r = await em(k, { acao: 'trocarChave', quem: 'Bia' });
    igual([r.ok, r.codigo, r.erro], [false, 'limite', 'A chave já foi trocada 3 vezes hoje. Tente amanhã.'], 'a 4ª troca no dia é recusada');
    r = await em(k, { acao: 'ping' });
    ok(r.ok === true, 'e a chave continua a da 3ª troca');
    B.k = k;

    // Corrida: o poll leu o cabeçalho, outra execução trocou a chave, e o poll pôs o cabeçalho velho no cache.
    const cab0 = mundo().props.cab;
    await dev({ cacheApaga: '^H:0$', gatilho: { ponto: 'cachePut:H:0', props: { cab: JSON.stringify(Object.assign(JSON.parse(cab0), { k: 'outra' })) } } });
    r = await api({ acao: 'ping' });
    igual([r.ok, r.codigo], [false, 'chave'], 'corrida com a troca de chave: quem leu o cabeçalho antigo é recusado pela conferência');
    ok(!('H:0' in (await dev()).cache), 'e o cabeçalho antigo não fica no cache');
    r = await api({ acao: 'ping' }, 'outra');
    ok(r.ok === true, 'a chave nova vale');
    await dev({ props: { cab: cab0 }, cacheApaga: '^H:0$' });
    r = await api({ acao: 'ping' });
    ok(r.ok === true, '(casa do dono de volta à chave de teste)');
  }

  secao('Caminho rápido do poll');
  {
    const zero = () => [conta.planilha, conta.travaCasa, conta.travaPub, conta.propsLe, conta.propsLeTudo, conta.propsGrava];
    r = await sync('Ana', [], 0); r = await sync('Ana', []);
    r = await sync('Ana', []);
    igual([r.estado, zero(), conta.cache > 0], [undefined, [0, 0, 0, 0, 0, 0], true], 'poll de rotina na casa do dono: sem planilha, sem trava e sem Property (só cache)');
    r = await syncEm(A.k, 'Ana', [], 0); const va = r.v;
    r = await syncEm(A.k, 'Ana', [], va); r = await syncEm(A.k, 'Ana', [], va);
    igual([r.estado, r.c, zero()], [undefined, A.id, [0, 0, 0, 0, 0, 0]], 'e em casa nova também');
    r = await syncEm(A.k, 'Bruno', [op('ajustar', { item: itA[1].id, qtd: 3 })]);
    r = await syncEm(A.k, 'Ana', [], va);
    ok(!!r.estado && porId(r.estado, itA[1].id).qtd === 3 && conta.propsLe <= 4 && conta.travaCasa === 0 && conta.propsLeTudo === 0, 'poll depois de uma op de outro aparelho: recebe o estado novo com no máximo 4 leituras de Property (foram ' + conta.propsLe + ')');
    const va2 = r.v;
    // A casa A já tem 8 nomes (o limite); a B ainda tem lugar.
    const vb = (await syncEm(B.k, 'Bia', [], 0)).v;
    ok(cabDe(B.id).pes.length < 7, '(a casa B tem lugar para mais dois nomes)');
    r = await syncEm(B.k, 'Novata', [], vb);
    igual([conta.travaCasa, cabDe(B.id).pes.includes('Novata'), r.estado, r.v], [1, true, undefined, vb], 'nome novo que só faz poll entra nas pessoas uma vez, com a trava (sem subir a versão)');
    r = await syncEm(B.k, 'Novata', [], vb);
    igual(conta.travaCasa, 0, 'no poll seguinte já não pega trava');
    await dev({ ocupar: 'script' });
    r = await syncEm(B.k, 'Apressada', [], vb);
    ok(r.ok && typeof r.presenca.Apressada === 'number' && !cabDe(B.id).pes.includes('Apressada'), 'com a trava ocupada o poll responde assim mesmo, e o nome fica para a próxima');
    r = await syncEm(B.k, 'Apressada', [], vb);
    ok(cabDe(B.id).pes.includes('Apressada'), 'na próxima, entra');

    // Pessoas no limite: o nome novo não expulsa ninguém e o poll não grava nada (antes, 9 nomes em rodízio
    // gravavam o cabeçalho a cada consulta, com a trava de todas as casas).
    const pesA = cabDe(A.id).pes.slice(); const cabA = mundo().props[A.id + ':cab'];
    igual(pesA.length, 8, '(a casa A está com 8 nomes)');
    const custo = { trava: 0, grava: 0, le: 0, planilha: 0 };
    for (let volta = 0; volta < 3; volta++) {
      for (const nome of pesA.concat(['Nona', 'Décima'])) {
        r = await syncEm(A.k, nome, [], va2);
        custo.trava += conta.travaCasa; custo.grava += conta.propsGrava; custo.le += conta.propsLe; custo.planilha += conta.planilha;
      }
    }
    igual([custo, mundo().props[A.id + ':cab'] === cabA], [{ trava: 0, grava: 0, le: 0, planilha: 0 }, true], '10 nomes em rodízio numa casa com 8: 30 polls sem trava, sem gravar e sem ler Property; o cabeçalho não muda');
    ok(r.ok && typeof r.presenca['Décima'] === 'number' && !r.estado, 'e quem ficou de fora de "Pessoas" recebe a resposta normal do poll');
    r = await syncEm(A.k, 'Nona', [op('ajustar', { item: itA[1].id, qtd: 3 })]);
    igual([r.ok, r.feitos.length, cabDe(A.id).pes], [true, 1, pesA], 'quem ficou de fora usa a lista do mesmo jeito (a op é aplicada) e ninguém sai de "Pessoas"');
    await dev({ ocupar: 'script' });
    const presa = op('ajustar', { item: itA[1].id, qtd: 4 });
    r = await syncEm(A.k, 'Ana', [presa], va2);
    igual([r.ok, r.codigo, r.erro], [false, 'erro', 'O app está ocupado agora. Tente de novo.'], 'escrita com a trava ocupada: erro para tentar de novo');
    r = await syncEm(A.k, 'Ana', [presa], va2);
    igual([r.ok, r.feitos, porId(r.estado, itA[1].id).qtd], [true, [presa.id], 4], 'o reenvio da mesma op é aplicado');
  }

  secao('Convite: renovar, vencer e cancelar');
  {
    // O convite da casa A encheu (10 aparelhos) na seção "Convites".
    const cheio = cvA;
    r = await em(A.k, { acao: 'convidar', quem: 'Ana' });
    igual([r.ok, r.convite !== cheio.convite, r.codigo !== cheio.codigo, JSON.parse(mundo().props[A.id + ':convite']).ap.length, ('cod:' + cheio.codigo) in mundo().props],
      [true, true, true, 0, false], 'convite que encheu: "Convidar" entrega outro link e outro código (o antigo já não valia para ninguém)');
    cvA = r;
    for (const velho of [cheio.convite, cheio.codigo]) {
      r = await pub({ acao: 'entrar', quem: 'Penetra', convite: velho, idem: idemNovo() });
      igual([r.ok, r.codigo], [false, 'convite'], 'o link que encheu não volta a aceitar ninguém depois de abrirem "Convidar": ' + (velho.length > 6 ? 'token' : 'código'));
    }
    // 10 aparelhos por convite, do começo ao fim: renovar não devolve vagas.
    let entraram = 0;
    for (let i = 0; i < 14; i++) {
      if (i % 3 === 0 && i < 10) r = await em(A.k, { acao: 'convidar', quem: 'Ana' });   // alguém abre "Convidar" a cada 3 entradas
      r = await pub({ acao: 'entrar', quem: 'Visita ' + i, convite: cvA.convite, idem: idemNovo() });
      if (r.ok) entraram++;
    }
    igual([entraram, JSON.parse(mundo().props[A.id + ':convite']).ap.length], [10, 10], 'o mesmo link aceita 10 aparelhos ao todo, mesmo com alguém abrindo "Convidar" no meio');
    igual(cabDe(A.id).pes.length, 8, 'e os nomes de "Pessoas" continuam os mesmos 8');
    r = await em(A.k, { acao: 'convidar', quem: 'Ana' });
    ok(r.ok && r.convite !== cvA.convite, 'cheio de novo: o próximo "Convidar" entrega outro');
    cvA = r;
    for (let i = 0; i < 3; i++) await pub({ acao: 'entrar', quem: 'Tia ' + i, convite: cvA.convite, idem: idemNovo() });
    r = await em(A.k, { acao: 'convidar', quem: 'Ana' });
    igual([r.convite, r.codigo, JSON.parse(mundo().props[A.id + ':convite']).ap.length], [cvA.convite, cvA.codigo, 3], 'abrir "Convidar" com vagas sobrando: mesmo convite, e os 3 lugares usados continuam contados');
    await dev({ avanca: 6 * 86400000 });
    r = await em(A.k, { acao: 'convidar', quem: 'Ana' });
    const agoraSrv = (await dev()).agora;
    ok(r.convite === cvA.convite && r.codigo === cvA.codigo && Math.abs(r.ate - (agoraSrv + 7 * 86400000)) < 60000, '6 dias depois, convidar renova o mesmo convite por mais 7 dias');
    await dev({ avanca: 6 * 86400000 });
    r = await pub({ acao: 'entrar', quem: 'Gil', convite: cvA.convite, idem: idemNovo() });
    igual([r.ok, r.k], [true, A.k], '12 dias depois do primeiro envio, o token antigo continua entrando');
    r = await pub({ acao: 'entrar', quem: 'Hugo', convite: cvA.codigo, idem: idemNovo() });
    igual([r.ok, r.k], [true, A.k], 'e o código antigo também');
    await dev({ avanca: 8 * 86400000 });
    r = await pub({ acao: 'entrar', quem: 'Iara', convite: cvA.convite, idem: idemNovo() });
    igual([r.ok, r.codigo, r.erro], [false, 'convite', MSG_CONVITE], '8 dias sem ninguém abrir "Convidar": o convite venceu');
    r = await em(A.k, { acao: 'ping' });
    ok(r.ok === true, 'a chave de quem já estava na casa não vence');
    const novo = await em(A.k, { acao: 'convidar', quem: 'Ana' });
    ok(novo.ok && novo.convite !== cvA.convite && novo.codigo !== cvA.codigo && !(('cod:' + cvA.codigo) in mundo().props), 'convidar com o convite vencido cria outro, e o código antigo some');
    r = await pub({ acao: 'entrar', quem: 'Iara', convite: novo.codigo, idem: idemNovo() });
    ok(r.ok && r.k === A.k, 'o novo entra');
    r = await em(A.k, { acao: 'cancelarConvite', quem: 'Ana' });
    igual([r.ok, r.c, mundo().props[A.id + ':convite'], mundo().props['cod:' + novo.codigo]], [true, A.id, undefined, undefined], 'cancelarConvite apaga o convite e o código');
    r = await pub({ acao: 'entrar', quem: 'Jô', convite: novo.convite, idem: idemNovo() });
    igual([r.codigo, r.erro], ['convite', MSG_CONVITE], 'depois de cancelado → "convite"');
    const outro = await em(A.k, { acao: 'convidar', quem: 'Ana' });
    r = await pub({ acao: 'entrar', quem: 'Jô', convite: outro.convite, idem: idemNovo() });
    ok(r.ok && r.k === A.k, 'e um convite criado logo em seguida já vale');
  }

  secao('Pessoas: trocar de nome, sair e nomes parados');
  {
    const hoje = Math.floor((await dev()).agora / 86400000);
    const poeCab = async campos => { await dev({ props: { [B.id + ':cab']: JSON.stringify(Object.assign(cabDe(B.id), campos)) }, cacheApaga: '^(H:' + B.id + '$|' + B.id + ':pres:)' }); };
    const poll = (quem, versao, era) => em(B.k, Object.assign({ acao: 'sync', quem: quem, v: versao, ops: [] }, era ? { era: era } : {}));
    await poeCab({ pes: ['Bia', 'Zeca'], pd: [hoje, hoje] });
    let vb = (await poll('Bia', 0)).v;
    // Trocar o próprio nome: o aparelho manda o nome antigo em 'era' uma vez.
    r = await poll('Zeca Novo', vb, 'Zeca');
    igual([cabDe(B.id).pes, cabDe(B.id).pd, r.v, r.estado && r.estado.pessoas], [['Bia', 'Zeca Novo'], [hoje, hoje], vb + 1, ['Bia', 'Zeca Novo']], 'trocar de nome: o nome antigo dá lugar ao novo em "Pessoas", e a versão sobe para todos verem');
    vb = r.v;
    r = await poll('Zeca Novo', vb, 'Zeca');
    igual([r.estado, conta.travaCasa, conta.propsGrava], [undefined, 0, 0], 'mandar o nome antigo de novo não grava nem pega trava');
    r = await poll('Zeca Novo', vb, 'Zeca Novo');
    igual([cabDe(B.id).pes, conta.travaCasa], [['Bia', 'Zeca Novo'], 0], "'era' igual ao nome atual não faz nada");
    r = await poll('Bia', vb, 'Zeca Novo');
    igual([cabDe(B.id).pes, cabDe(B.id).pd, r.v], [['Bia'], [hoje], vb + 1], 'nome novo que já estava na lista (dois celulares da mesma pessoa): o antigo só sai');
    vb = r.v;
    r = await poll('Bia', vb, '  =' + 'x'.repeat(40));
    igual([r.ok, cabDe(B.id).pes, conta.travaCasa], [true, ['Bia'], 0], "'era' estranho é ignorado");
    await dev({ ocupar: 'script' });
    r = await poll('Bia Maria', vb, 'Bia');
    ok(r.ok === true && cabDe(B.id).pes.join() === 'Bia', 'troca de nome com a trava ocupada: o poll responde e a troca fica para a próxima');
    r = await poll('Bia Maria', vb, 'Bia');
    igual([cabDe(B.id).pes, r.v], [['Bia Maria'], vb + 1], 'na próxima, troca (e continua uma pessoa só na lista)');
    vb = r.v;
    r = await poll('Bia', vb, 'Bia Maria'); vb = r.v;

    // Sair da lista: o nome sai de "Pessoas"; a chave continua valendo.
    r = await poll('Visita', vb);
    ok(cabDe(B.id).pes.join() === 'Bia,Visita', '(a Visita entrou)');
    await dev({ ocupar: 'script' });
    r = await em(B.k, { acao: 'sair', quem: 'Visita' });
    igual([r.ok, r.codigo, cabDe(B.id).pes], [false, 'erro', ['Bia', 'Visita']], 'sair com a trava ocupada: erro (o app sai do mesmo jeito)');
    r = await em(B.k, { acao: 'sair', quem: 'Visita' });
    igual([r.ok, r.c, cabDe(B.id).pes, cabDe(B.id).pd, cabDe(B.id).v], [true, B.id, ['Bia'], [hoje], vb + 1], 'sair: o nome de quem saiu some de "Pessoas" e a versão sobe');
    vb = cabDe(B.id).v;
    r = await poll('Bia', vb - 1);
    igual([r.estado.pessoas, Object.keys(r.estado.presenca)], [['Bia'], ['Bia']], 'quem ficou vê só o próprio nome em Pessoas e na presença (é o que liga o aviso de "só você está nesta lista")');
    r = await em(B.k, { acao: 'sair', quem: 'Ninguém' });
    igual([r.ok, cabDe(B.id).v, conta.propsGrava], [true, vb, 0], 'sair de quem não está em "Pessoas" não grava nada');
    r = await poll('Visita', vb); r = await poll('Bia', vb);
    r = await em(B.k, { acao: 'sair', quem: 'Visita Nova', era: 'Visita' });
    igual(cabDe(B.id).pes, ['Bia'], 'sair logo depois de trocar de nome (com o nome antigo ainda no servidor) tira o nome antigo');
    r = await em(B.k, { acao: 'ping', quem: 'Visita' });
    ok(r.ok === true, 'sair não tira o acesso: a chave continua valendo');
    vb = cabDe(B.id).v;

    // Lista de pessoas cheia: nome parado há 30 dias ou mais dá a vez; nome em uso não sai.
    const oito = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'Bia'];
    await poeCab({ pes: oito, pd: [hoje - 31, hoje - 45, hoje - 29, hoje, hoje, hoje, hoje, hoje] });
    r = await poll('Nova1', vb);
    igual([cabDe(B.id).pes, cabDe(B.id).pd, conta.travaCasa, r.estado], [['P1', 'P3', 'P4', 'P5', 'P6', 'P7', 'Bia', 'Nova1'], [hoje - 31, hoje - 29, hoje, hoje, hoje, hoje, hoje, hoje], 1, undefined],
      'pessoas no limite: o nome novo entra no lugar do nome parado há mais tempo (45 dias)');
    r = await poll('P1', vb);
    igual(conta.travaCasa, 0, '(P1, parado há 31 dias, abre o app: consulta de rotina, sem trava)');
    r = await poll('Nova2', vb);
    igual([cabDe(B.id).pes.includes('P1'), cabDe(B.id).pes.includes('Nova2'), cabDe(B.id).pd[0], conta.travaCasa], [true, false, hoje, 1], 'nome parado que está com o app aberto agora não sai: ganha o dia de hoje');
    const cabB = mundo().props[B.id + ':cab']; const custo = { trava: 0, grava: 0 };
    for (let i = 0; i < 6; i++) { r = await poll(i % 2 ? 'Nova2' : 'Nova3', vb); custo.trava += conta.travaCasa; custo.grava += conta.propsGrava; }
    igual([custo, mundo().props[B.id + ':cab'] === cabB, typeof r.presenca.Nova2], [{ trava: 0, grava: 0 }, true, 'number'], 'sem nome parado, quem ficou de fora consulta sem trava e sem gravar (nada de rodízio)');
    // Cabeçalho antigo, sem os dias (casa do dono migrada com nomes velhos): todos contam como parados.
    const semDias = cabDe(B.id); delete semDias.pd; semDias.pes = oito.slice();
    await dev({ props: { [B.id + ':cab']: JSON.stringify(semDias) }, cacheApaga: '^(H:' + B.id + '$|' + B.id + ':pres:)' });
    r = await poll('Bia', vb);
    r = await poll('Nova4', vb);
    igual([cabDe(B.id).pes, cabDe(B.id).pd], [['P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'Bia', 'Nova4'], [0, 0, 0, 0, 0, 0, hoje, hoje]], 'cabeçalho sem os dias: o primeiro nome antigo dá a vez ao nome novo, e quem está com o app aberto fica');
    r = await syncEm(B.k, 'P7', [op('secoes', { ordem: ['Frutas'] })]);
    igual(cabDe(B.id).pd[5], hoje, 'quem grava na lista tem o dia anotado (sem gravação a mais: o cabeçalho já ia ser gravado)');
    await dev({ cacheApaga: '^' + B.id + ':pres:' });
    for (const n of ['Nova5', 'Nova6', 'Nova7', 'Nova8', 'Nova9', 'Nova10', 'Nova11']) r = await poll(n, r.v);
    igual(cabDe(B.id).pes, ['P7', 'Bia', 'Nova4', 'Nova5', 'Nova6', 'Nova7', 'Nova8', 'Nova9'], 'os nomes mortos saem um a um; quem está em dia fica e, sem mais ninguém parado, os que chegam depois ficam de fora');
    await poeCab({ pes: ['Bia'], pd: [hoje] });
  }

  secao('Teto de idas à SEFAZ por dia');
  {
    const pend = n => urlCupom(n).replace('ABCDEF', 'PENDENTE');
    const semSef = cabDe(B.id); delete semSef.sef;
    await dev({ props: { [B.id + ':cab']: JSON.stringify(semSef) }, cacheApaga: '^H:' + B.id + '$' });
    r = await syncEm(B.k, 'Bia', [], 0);
    if (r.estado.pendentes.length) r = await syncEm(B.k, 'Bia', r.estado.pendentes.map(p => op('descartarPendente', { url: p.url })));
    let idas = 0; const porVolta = [];
    for (let volta = 0; volta < 9; volta++) {
      const urls = Array.from({ length: 8 }, (_, i) => pend(5000 + volta * 10 + i));
      r = await syncEm(B.k, 'Bia', urls.map(u => op('guardarCupom', { url: u })));
      r = await em(B.k, { acao: 'verificarPendentes', quem: 'Bia' });
      idas += conta.busca; porVolta.push(conta.busca);
      if (volta === 7) igual([r.ok, r.estado.pendentes.length, r.estado.pendentes.filter(p => p.checado).length], [true, 8, 4], 'o que ficou sem vez continua guardado, sem marca de conferido');
      r = await syncEm(B.k, 'Bia', urls.map(u => op('descartarPendente', { url: u })));
    }
    igual([idas, porVolta], [60, [8, 8, 8, 8, 8, 8, 8, 4, 0]], 'guardar, conferir e descartar em laço: no máximo 60 conferências na SEFAZ por dia por casa');
    const diaRecife = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Recife' }).format(new Date((await dev()).agora));
    igual(cabDe(B.id).sef, { d: diaRecife, n: 0, p: 60 }, 'a conta do dia fica no cabeçalho da casa');
    await dev({ cacheApaga: '.' });
    r = await syncEm(B.k, 'Bia', [op('guardarCupom', { url: pend(5999) })]);
    r = await em(B.k, { acao: 'verificarPendentes', quem: 'Bia' });
    igual([r.ok, conta.busca], [true, 0], 'e não depende do cache: com o cache todo apagado (o que acontece depois de 6 horas), o teto continua valendo');
    semTeto = false;
    r = await em(B.k, { acao: 'lerCupom', quem: 'Bia', url: urlCupom(5998) });
    igual([r.ok, conta.busca, cabDe(B.id).sef.n], [true, 1, 1], 'a leitura pedida pela pessoa tem conta própria: continua funcionando');
    await dev({ props: { [B.id + ':cab']: JSON.stringify(Object.assign(cabDe(B.id), { sef: { d: diaRecife, n: 30, p: 60 } })) }, cacheApaga: '.' });
    r = await em(B.k, { acao: 'lerCupom', quem: 'Bia', url: urlCupom(5997) });
    igual([r.ok, /Muitos cupons lidos hoje/.test(r.erro), conta.busca], [false, true, 0], 'depois de 30 leituras no dia, a 31ª é recusada mesmo com o cache apagado (o teto vale o dia inteiro, não 6 horas)');
    r = await em(A.k, { acao: 'verificarPendentes', quem: 'Ana' });
    ok(r.ok === true, 'o teto é por casa');
    await dev({ props: { [B.id + ':cab']: JSON.stringify(Object.assign(cabDe(B.id), { sef: { d: '2020-01-01', n: 30, p: 60 } })) }, cacheApaga: '^H:' + B.id + '$' });
    r = await em(B.k, { acao: 'verificarPendentes', quem: 'Bia' });
    igual([conta.busca, cabDe(B.id).sef], [1, { d: diaRecife, n: 0, p: 1 }], 'no dia seguinte a conta recomeça');
    r = await syncEm(B.k, 'Bia', [op('descartarPendente', { url: pend(5999) })]);
    semTeto = true;
  }

  secao('Com 40 casas');
  {
    let n = 0;
    while (registro().length < 40) {
      if (n++ % 4 === 0) await envelhece();
      r = await pub({ acao: 'criarCasa', quem: 'Família ' + n, idem: idemNovo() });
      if (!r.ok) break;
    }
    igual([registro().length, registro().every(c => c.ok === 1), conta.travaCasa], [40, true, 0], '40 casas criadas');
    ok(mundo().abas.length >= 164 && mundo().abas.length < 200, 'a planilha fica com ' + mundo().abas.length + ' abas (teto de 200)');
    await envelhece();
    r = await pub({ acao: 'criarCasa', quem: 'Sobrou', idem: idemNovo() });
    igual([r.ok, r.codigo, /não há vaga/.test(r.erro)], [false, 'limite', true], 'a 41ª → "limite"');
    const tudo = [];
    const nota = (await em(A.k, { acao: 'lerCupom', quem: 'Ana', url: urlCupom(950) })).nota; tudo.push(conta.propsLeTudo);
    const passos = [
      () => em(A.k, { acao: 'ping' }), () => syncEm(A.k, 'Ana', [], 0), () => syncEm(A.k, 'Ana', [op('ajustar', { item: itA[2].id, qtd: 1 })]),
      () => em(A.k, { acao: 'historico', quem: 'Ana' }), () => em(A.k, { acao: 'verificarPendentes', quem: 'Ana' }),
      () => em(A.k, { acao: 'confirmarCupom', quem: 'Ana', nota: nota, decisoes: [{ nomeCupom: 'X', acao: 'so', qtd: 1, un: 'un', unit: 1, total: 1 }], opc: {} }),
      () => em(A.k, { acao: 'convidar', quem: 'Ana' }), () => pub({ acao: 'entrar', quem: 'Lia', convite: 'ZZZZZ3', idem: idemNovo() }),
      () => em(A.k, { acao: 'cancelarConvite' }), () => em(A.k, { acao: 'trocarChave', quem: 'Ana' }),
      () => api({ acao: 'ping' }), () => sync('Ana', [], 0), () => sync('Ana', [op('secoes', { ordem: ['Bebidas'] })]), () => api({ acao: 'historico', quem: 'Ana' }),
    ];
    for (const p of passos) { r = await p(); tudo.push(conta.propsLeTudo); }
    ok(tudo.every(x => x === 0), 'com 40 casas, nenhuma ação da API lê a loja inteira de Properties (só o criarCasa)');
    const fim = await sync('Ana', [], 0); const outra = await sync('Ana', []);
    igual([outra.estado, conta.propsLe, conta.planilha], [undefined, 0, 0], 'e o poll de rotina continua sem Property nem planilha');
    v = fim.v;
  }
}

// A casa do dono saindo das Properties antigas (o que está publicado hoje) para o cabeçalho, sem passo manual.
async function testeMigracao() {
  secao('Migração da casa do dono a partir das Properties antigas');
  const baseAntes = BASE; const dadosAntes = DADOS;
  const arq = path.join(os.tmpdir(), 'mercado-migra-' + process.pid + '.json');
  const antigas = {
    chaveApi: 'dev', versao: '41', histV: '7', esquema: '3', esquemaApi: '3', lista: 'fechada', comprasRapidas: 'aaaa1111',
    secoesOrdem: JSON.stringify(['Frutas', 'Limpeza']), pessoas: JSON.stringify(['Ana', 'Bia']),
    atividade: JSON.stringify([{ q: 'Ana', t: 'pegou', n: 'Arroz', em: 1 }]), opsVistas: 'abcd1234', pendentes: '[]',
  };
  fs.writeFileSync(arq, JSON.stringify({
    props: antigas,
    abas: [
      { nome: 'Itens', congeladas: 1, linhas: [['id', 'secao', 'nome', 'padrao', 'un', 'qtd', 'pego', 'por', 'quando', 'ordem', 'preco', 'obs', 'falta'],
        ['a1b2c3d4', 'Mercearia', 'Arroz', 3, 'un', 3, false, '', '', 1, 5.5, '', false], ['e5f6a7b8', 'Frutas', 'Banana', 1, 'kg', 1, false, '', '', 2, '', '', false]] },
      { nome: 'Compras', congeladas: 1, linhas: [['id', 'data', 'mercado', 'total', 'itens', 'por', 'origem', 'chave', 'criadoEm', 'tipo', 'hist'], ['aaaa1111', '2026-11-20', 'Feira', 10, 1, 'Ana', 'app', '', '', '', '']] },
      { nome: 'CompraItens', congeladas: 1, linhas: [['compraId', 'data', 'itemId', 'nome', 'secao', 'qtd', 'un', 'unit', 'total', 'orig'], ['aaaa1111', '2026-11-20', 'e5f6a7b8', 'Banana', 'Frutas', 1, 'kg', 10, 10, '']] },
      { nome: 'Apelidos', congeladas: 1, linhas: [['nomeCupom', 'itemId']] },
    ],
  }));
  let srv;
  try {
    srv = await sobeServidor(PORTA - 1, arq, false);
    srv.p.removeAllListeners('exit');
    BASE = 'http://127.0.0.1:' + (PORTA - 1); DADOS = arq;
    let r = await fetch(BASE + '/api?api=1').then(x => x.json());
    igual([r.ok, r.v], [true, 41], 'antes da migração, GET ?api=1 já responde com a versão antiga');
    r = await api({ acao: 'ping' }, 'errada');
    igual([r.codigo, 'cab' in mundo().props, conta.travaCasa], ['chave', false, 0], 'chave errada não migra nada (nem pega a trava)');
    // O aparelho que já estava conectado: mesma chave, mesma versão. Não percebe a mudança.
    r = await api({ acao: 'sync', quem: 'Ana', v: 41, ops: [] });
    igual([r.ok, r.v, r.estado, r.c], [true, 41, undefined, '0'], 'o aparelho já conectado (chave e versão antigas) recebe um poll leve: nada mudou para ele');
    const c = cabDe('0');
    igual([c.k, c.v, c.hv, c.esq, c.esqApi, c.lista, c.modo, c.rap, c.sec, c.pes], ['dev', 41, 7, '3', '3', 'fechada', undefined, 'aaaa1111', ['Frutas', 'Limpeza'], ['Ana', 'Bia']], 'a Property cab nasce com os valores das antigas');
    igual(Object.keys(antigas).filter(k => mundo().props[k] !== antigas[k]), [], 'e as Properties antigas continuam lá, iguais');
    r = await api({ acao: 'sync', quem: 'Bia', v: 0, ops: [] });
    const e = r.estado;
    igual([e.v, e.hv, e.aberta, e.modo, e.secoes.slice(0, 2), e.itens.map(i => [i.id, i.nome, i.padrao, i.preco]), e.atividade.length, e.ultima && e.ultima.mercado, e.casa],
      [41, 7, false, 'completa', ['Frutas', 'Limpeza'], [['a1b2c3d4', 'Arroz', 3, 5.5], ['e5f6a7b8', 'Banana', 1, null]], 1, 'Feira', { id: '0', nome: 'Nossa lista' }], 'o estado é o mesmo de antes: itens, ordem das seções, lista fechada, atividade e última compra');
    ok(mundo().abas.map(a => a.nome).join() === 'Itens,Compras,CompraItens,Apelidos', 'as abas são as mesmas (sem sufixo, nenhuma nova)');
    r = await api({ acao: 'historico', quem: 'Ana' });
    igual([r.hv, r.tipos, r.compras.length], [7, { aaaa1111: 'rapida' }, 1], 'histórico, versão do histórico e compras rápidas anotadas seguem valendo');
    r = await api({ acao: 'sync', quem: 'Ana', v: 41, ops: [op('abrirLista'), op('marcar', { item: 'a1b2c3d4', valor: true })] });
    igual([r.v, r.estado.aberta, cabDe('0').v, cabDe('0').lista, mundo().props.versao, mundo().props.lista], [42, true, 42, 'aberta', '41', 'fechada'], 'a escrita seguinte sobe a versão no cabeçalho; as Properties antigas ficam paradas, como cópia');
    r = await api({ acao: 'sync', quem: 'Bia', v: 41, ops: [] });
    ok(!!r.estado && r.estado.v === 42 && r.estado.itens[0].pego === true && r.estado.itens[0].por === 'Ana', 'e o outro aparelho recebe a mudança no poll seguinte');
  } finally {
    BASE = baseAntes; DADOS = dadosAntes;
    if (srv) srv.p.kill();
    try { fs.unlinkSync(arq); } catch (err) {}
  }
}

// =====================================================================
// Abertura da lista, resumo da compra, nota importada de arquivo e avisos da SEFAZ
// =====================================================================

// Chave de 44 dígitos deste mês, com o dígito verificador certo. emis: forma de emissão (9 = contingência).
function chaveBoa(n, emis) {
  const c43 = '26' + AAMM + '11222333000181' + '65' + '001' + String(n).padStart(9, '0') + String(emis || 1) + '12345678';
  let soma = 0; let peso = 2;
  for (let i = 42; i >= 0; i--) { soma += Number(c43[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
  const dv = 11 - (soma % 11);
  return c43 + (dv >= 10 ? 0 : dv);
}
const urlDe = (ch, extra) => 'http://nfce.sefaz.pe.gov.br/nfce/consulta?p=' + ch + '|2|1|1|ABCDEF' + (extra || '');
const hojeRecife = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Recife' }).format(new Date());

async function testesNovidades() {
  let r; let e; let h;
  semTeto = true;
  const { pathToFileURL } = require('node:url');
  const OPS = await import(pathToFileURL(path.join(__dirname, '..', 'app', 'js', 'ops.js')).href);
  // As leituras na SEFAZ da casa do dono recomeçam do zero (os testes de cima já gastaram parte das 30 do dia).
  await dev({ relogio: null, props: { cab: JSON.stringify(Object.assign(cabDe('0'), { sef: null })), pendentes: null }, cacheApaga: '^H:0$' });
  const c8 = id => id.replace(/[^0-9a-f]/gi, '').slice(0, 8).toLowerCase();

  secao('Abertura da lista: quem abriu e um id por lista');
  const ab1 = op('abrirLista');
  r = await sync('Ana', [ab1], 0); e = r.estado;
  igual([e.aberta, e.abertura && e.abertura.id, e.abertura && e.abertura.por], [true, c8(ab1.id), 'Ana'], 'abrirLista: o estado diz quem abriu e o id da lista (o começo do id da operação)');
  ok(typeof e.abertura.em === 'number' && Math.abs(e.abertura.em - Date.now()) < 60000, 'e a hora em que abriu');
  igual(cabDe('0').ab, { i: c8(ab1.id), q: 'Ana', em: e.abertura.em }, 'a abertura fica no cabeçalho da casa (campo ab)');
  igual(OPS.curto(ab1.id), e.abertura.id, 'o aparelho calcula o mesmo id (curto, em ops.js)');
  const arroz = acha(e, 'Arroz').id; const cafe = acha(e, 'Café').id; const tomate = acha(e, 'Tomate').id; const cebola = acha(e, 'Cebola').id;
  r = await sync('Bia', []); r = await sync('Bia', []);
  igual([r.estado, conta.planilha, conta.travaCasa], [undefined, 0, 0], 'a consulta de rotina continua leve: sem estado, sem planilha e sem trava');
  r = await sync('Bia', [], 0);
  igual(r.estado.abertura, e.abertura, 'o outro aparelho recebe a mesma abertura');
  r = await sync('Bia', [op('marcar', { item: arroz, valor: true })]);
  igual(r.estado.abertura, e.abertura, 'mexer na lista não muda a abertura');
  r = await sync('Ana', [ab1]);
  igual(r.estado === undefined || r.estado.abertura.id === c8(ab1.id), true, 'operação reenviada não abre outra lista');
  const ab2 = op('abrirLista', { modo: 'rapida' });
  r = await sync('Bia', [ab2]); e = r.estado;
  igual([e.abertura.id, e.abertura.por, e.modo], [c8(ab2.id), 'Bia', 'rapida'], 'lista nova (compra rápida, da Bia): id novo e outra pessoa');
  r = await sync('Ana', [op('ajustar', { item: tomate, qtd: 1 }), op('abrirLista', { manter: true })]);
  igual([r.estado.abertura.id, r.estado.abertura.por, r.estado.modo], [c8(ab2.id), 'Bia', 'completa'], 'trazer a lista do mês para a compra rápida é a mesma lista: a abertura não muda');
  // Quem abriu a lista corrige o próprio nome: a abertura acompanha (o aparelho manda o nome antigo em 'era').
  r = await api({ acao: 'sync', quem: 'Bia Maria', v: 0, ops: [], era: 'Bia' });
  igual([r.estado.abertura.id, r.estado.abertura.por, cabDe('0').ab.q, r.estado.pessoas.indexOf('Bia')], [c8(ab2.id), 'Bia Maria', 'Bia Maria', -1], 'quem abriu a lista troca de nome: a abertura passa para o nome novo (mesmo id, mesma lista)');
  r = await api({ acao: 'sync', quem: 'Ana Paula', v: 0, ops: [], era: 'Ana' });
  igual([r.estado.abertura.por, r.estado.pessoas.indexOf('Ana Paula') >= 0], ['Bia Maria', true], 'outra pessoa trocar de nome não mexe na abertura');
  r = await api({ acao: 'sync', quem: 'Ana', v: 0, ops: [], era: 'Ana Paula' });
  r = await api({ acao: 'sync', quem: 'Bia', v: 0, ops: [], era: 'Bia Maria' });
  igual([r.estado.abertura.id, r.estado.abertura.por], [c8(ab2.id), 'Bia'], '(e de volta ao nome de antes)');
  const f1 = op('fecharLista');
  r = await sync('Ana', [f1]);
  igual([r.estado.aberta, r.estado.abertura && r.estado.abertura.id], [false, c8(ab2.id)], 'fechar sem finalizar: lista fechada, e a abertura fica guardada para o Desfazer');
  r = await sync('Ana', [op('restaurar', { de: f1.id, modo: 'completa', itens: [] })]);
  igual([r.estado.aberta, r.estado.abertura.id, r.estado.abertura.por], [true, c8(ab2.id), 'Bia'], 'Desfazer reabre a MESMA lista (mesmo id, mesma pessoa): quem já estava nela continua');
  r = await sync('Ana', [op('marcar', { item: tomate, valor: true }), op('finalizar', { compra: hex8(), info: { data: hojeRecife(), mercado: 'Feira', total: 5 } })]);
  igual([r.estado.aberta, r.estado.abertura, 'ab' in cabDe('0')], [false, null, false], 'finalizar encerra a lista: a abertura some');
  const re1 = op('restaurar', { modo: 'rapida', itens: [{ id: cebola, qtd: 2 }] });
  r = await sync('Bia', [re1]);
  igual([r.estado.aberta, r.estado.abertura.id, r.estado.abertura.por], [true, c8(re1.id), 'Bia'], 'reabrir quando não havia abertura guardada: nasce uma, de quem reabriu');
  r = await sync('Bia', [op('fecharLista')]);

  secao('Resumo da compra: os dois aparelhos e o histórico');
  const compraA = hex8();
  r = await sync('Ana', [op('abrirLista', { modo: 'rapida' }), op('ajustar', { item: arroz, qtd: 2, preco: 6 }), op('ajustar', { item: cafe, qtd: 1, preco: null }), op('ajustar', { item: tomate, qtd: 1 }), op('ajustar', { item: cebola, qtd: 3 }),
    op('marcar', { item: arroz, valor: true })]);
  r = await sync('Bia', [op('marcar', { item: cafe, valor: true }), op('falta', { item: tomate, valor: true })]);
  r = await sync('Bia', [op('finalizar', { compra: compraA, info: { data: hojeRecife(), mercado: 'Mercado do Resumo', total: '' } })]); e = r.estado;
  const resumoA = { pegos: 2, comPreco: 1, faltou: ['Tomate'], nFaltou: 1, semPegar: ['Cebola'], nSemPegar: 1, quem: { Ana: 1, Bia: 1 } };
  igual([e.ultima.id, e.ultima.por, e.ultima.tipo, e.ultima.total, e.ultima.itens, e.ultima.resumo], [compraA, 'Bia', 'rapida', 12, 2, resumoA], 'finalizar grava o resumo: pegos, o que faltou, o que ficou sem pegar e quem pegou');
  r = await sync('Ana', [], 0);
  igual([r.estado.ultima.id, r.estado.ultima.resumo], [compraA, resumoA], 'o outro aparelho recebe o mesmo resumo no estado');
  h = await api({ acao: 'historico', quem: 'Ana' });
  igual(h.compras.find(c => c.id === compraA).resumo, resumoA, 'e o resumo fica no histórico, junto da compra');
  ok(h.compras.some(c => !('resumo' in c)), 'compra de antes do resumo (ou cupom) vem sem o campo');
  {
    const comp = mundo().abas.find(a => a.nome === 'Compras');
    const l = comp.linhas.find(x => x[0] === compraA);
    igual([comp.linhas[0][11], typeof l[11], JSON.parse(l[11])], ['resumo', 'string', resumoA], 'na planilha, o resumo é um texto JSON na coluna nova da aba Compras');
  }
  // O cupom que substitui a compra lançada pelo app leva o resumo junto (é a mesma ida ao mercado).
  const chS = chaveBoa(801);
  r = await api({ acao: 'lerCupom', quem: 'Ana', url: urlDe(chS) });
  igual(r.nota.substituir && r.nota.substituir.id, compraA, 'o cupom do mesmo dia oferece substituir a compra do app');
  let dec = r.nota.linhas.map(l => ({ nomeCupom: l.nomeCupom, qtd: l.qtd, un: l.unApp, unit: l.unit, total: l.total, secao: l.secao, acao: 'so', nome: l.nomeNovo }));
  r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: r.nota, decisoes: dec, opc: { substituirId: compraA } });
  igual([r.estado.ultima.origem, r.estado.ultima.id !== compraA, r.estado.ultima.resumo], ['cupom', true, resumoA], 'o cupom que substitui a compra mantém o resumo dela');
  // O cupom que encerra a compra aberta grava o resumo do que estava na lista.
  r = await sync('Ana', [op('abrirLista', { modo: 'rapida' }), op('ajustar', { item: arroz, qtd: 1 }), op('ajustar', { item: cafe, qtd: 1 }), op('marcar', { item: arroz, valor: true })]);
  const chE = chaveBoa(802);
  r = await api({ acao: 'lerCupom', quem: 'Ana', url: urlDe(chE) });
  dec = r.nota.linhas.map(l => ({ nomeCupom: l.nomeCupom, qtd: l.qtd, un: l.unApp, unit: l.unit, total: l.total, secao: l.secao, acao: l.itemId ? 'item' : 'so', itemId: l.itemId, nome: l.nomeNovo }));
  r = await api({ acao: 'confirmarCupom', quem: 'Bia', nota: r.nota, decisoes: dec, opc: {} });
  igual([r.estado.aberta, r.estado.abertura, r.estado.ultima.por, r.estado.ultima.resumo], [false, null, 'Bia', { pegos: 1, comPreco: 1, faltou: [], nFaltou: 0, semPegar: ['Café'], nSemPegar: 1, quem: { Ana: 1 } }], 'o cupom que encerra a compra aberta grava o resumo dela e tira a abertura');

  secao('Importar a nota de um arquivo (lerNota)');
  const xmlExemplo = fs.readFileSync(path.join(__dirname, 'nfce-exemplo.xml'), 'utf8');
  const xmlCom = (ch, dia) => xmlExemplo.replace(/Id="NFe\d{44}"/, 'Id="NFe' + ch + '"').replace(/<dhEmi>\d{4}-\d{2}-\d{2}/, '<dhEmi>' + (dia || hojeRecife()));
  const dAntiga = new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10);
  const semExtras = n => { const o = Object.assign({}, n); delete o.url; delete o.origem; return o; };
  const ch1 = chaveBoa(811);
  const pelaSefaz = (await api({ acao: 'lerCupom', quem: 'Ana', url: urlDe(ch1) })).nota;
  r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: xmlCom(ch1) });
  igual([r.ok, conta.busca, typeof r.v], [true, 0, 'number'], 'lerNota lê o XML sem ir à SEFAZ');
  igual(semExtras(r.nota), semExtras(pelaSefaz), 'a nota lida do arquivo XML é igual à que a consulta pelo QR devolve (mesmos campos, mesmos produtos casados)');
  igual([r.nota.url, r.nota.origem, r.nota.chave, r.nota.linhas.length, r.nota.total, r.nota.mercado], ['', 'arquivo', ch1, 7, 96.6, 'Mercado exemplo'], 'vem com url vazia, origem "arquivo" e a chave tirada do Id da nota');
  const notaArq = r.nota;
  const fino = OPS.enxugarNota(xmlCom(ch1));
  ok(fino.length < xmlCom(ch1).length * 0.8 && !/<imposto|<enderEmit|<pag>/.test(fino), 'enxugarNota (ops.js) tira do XML o que o servidor não lê (' + xmlCom(ch1).length + ' → ' + fino.length + ' letras)');
  r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: fino });
  igual(r.nota, notaArq, 'e o XML enxugado dá exatamente a mesma nota');
  // O cupom que estava guardado (a SEFAZ não devolvia) sai da espera quando a nota entra pelo arquivo.
  r = await sync('Ana', [op('guardarCupom', { url: urlDe(ch1, 'PENDENTE') })]);
  ok(r.estado.pendentes.some(p => p.chave === ch1), '(o cupom desta nota está guardado, esperando a SEFAZ)');
  dec = notaArq.linhas.map(l => ({ nomeCupom: l.nomeCupom, qtd: l.qtd, un: l.unApp, unit: l.unit, total: l.total, secao: l.secao, acao: l.itemId ? 'item' : 'so', itemId: l.itemId, nome: l.nomeNovo }));
  r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: notaArq, decisoes: dec, opc: {} });
  igual([r.ok, r.estado.ultima.origem, r.estado.ultima.total, r.estado.pendentes.some(p => p.chave === ch1)], [true, 'cupom', 96.6, false], 'confirmarCupom grava a nota do arquivo como qualquer cupom, e o cupom guardado com a mesma chave sai da espera');
  h = await api({ acao: 'historico', quem: 'Ana' });
  ok(mundo().abas.find(a => a.nome === 'Compras').linhas.some(l => l[7] === ch1), 'a chave da nota fica gravada na compra');
  r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: xmlCom(ch1) });
  igual(r.nota.jaImportado, true, 'ler o mesmo arquivo de novo avisa que a nota já foi importada');
  r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: r.nota, decisoes: dec, opc: {} });
  igual([r.ok, /já foi importado/.test(r.erro)], [false, true], 'e a duplicata é recusada pela chave');
  r = await api({ acao: 'lerCupom', quem: 'Ana', url: urlDe(ch1) });
  igual(r.nota.jaImportado, true, 'o QR do mesmo cupom também avisa: a chave é a mesma');
  // Nota antiga: segue a regra de sempre (só histórico).
  r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: xmlCom(chaveBoa(812), dAntiga) });
  igual([r.nota.data, r.nota.antiga], [dAntiga, true], 'nota antiga lida do arquivo: data da nota e "antiga" (entra só no histórico)');

  // Só o <NFe>, com prefixo nas tags, CDATA, entidades e a chave no protocolo.
  const ch2 = chaveBoa(813);
  const xmlNFe = '<?xml version="1.0" encoding="UTF-8"?>\n<?xml-stylesheet type="text/xsl" href="x.xsl"?>\n<!-- nota -->\n<nfe:NFe xmlns:nfe="http://www.portalfiscal.inf.br/nfe"><nfe:infNFe versao="4.00">'
    + '<nfe:ide><nfe:dhEmi>' + hojeRecife() + 'T10:00:00-03:00</nfe:dhEmi></nfe:ide>'
    + '<nfe:emit><nfe:xNome>PADARIA P&amp;B LTDA</nfe:xNome></nfe:emit>'
    + '<nfe:det nItem="1"><nfe:prod><nfe:xProd><![CDATA[PAO FRANCES <KG>]]></nfe:xProd><nfe:qCom>0,455</nfe:qCom><nfe:uCom>kg</nfe:uCom><nfe:vUnCom>19,90</nfe:vUnCom><nfe:vProd>9,05</nfe:vProd></nfe:prod><nfe:imposto><nfe:xProd>NAO E PRODUTO</nfe:xProd></nfe:imposto></nfe:det>'
    + '<nfe:det nItem="2"><nfe:prod><nfe:xProd>=SOMA(A1) CAF&#201; &xxe; TORRADO</nfe:xProd><nfe:qCom>2.0000</nfe:qCom><nfe:uCom>UN</nfe:uCom><nfe:vProd>1.234,50</nfe:vProd></nfe:prod></nfe:det>'
    + '<nfe:det nItem="3"><nfe:prod><nfe:xProd>  </nfe:xProd><nfe:qCom>1</nfe:qCom></nfe:prod></nfe:det>'
    + '<nfe:detPag><nfe:xProd>PAGAMENTO</nfe:xProd></nfe:detPag>'
    + '</nfe:infNFe></nfe:NFe><protNFe><infProt><chNFe>' + ch2 + '</chNFe></infProt></protNFe>';
  r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: '﻿' + xmlNFe });
  igual([r.ok, r.nota.chave, r.nota.mercado, r.nota.total, r.nota.linhas.map(l => [l.nomeCupom, l.qtd, l.un, l.unit, l.total, l.unApp])],
    [true, ch2, 'Padaria p&b ltda', 1243.55, [['PAO FRANCES <KG>', 0.455, 'KG', 19.9, 9.05, 'kg'], ['=SOMA(A1) CAFÉ &xxe; TORRADO', 2, 'UN', 617.25, 1234.5, 'un']]],
    'XML só com <NFe>, tags com prefixo, CDATA, vírgula nos números, sem total e sem valor unitário: lê, calcula o que falta e pega a chave do protocolo');
  ok(r.nota.linhas.every(l => !/NAO E PRODUTO|PAGAMENTO/.test(l.nomeCupom)), 'só entra o produto de <det>/<prod> (nada de <imposto> nem de <detPag>)');
  r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: r.nota, decisoes: r.nota.linhas.map(l => ({ nomeCupom: l.nomeCupom, qtd: l.qtd, un: l.unApp, unit: l.unit, total: l.total, secao: l.secao, acao: 'so', nome: l.nomeCupom })), opc: { soHistorico: true } });
  ok(r.ok && mundo().abas.filter(a => /^Compra/.test(a.nome)).every(a => a.linhas.every(l => l.every(c => typeof c !== 'string' || !/^[=+\-@]/.test(c)))), 'texto do arquivo que parece fórmula não chega à planilha como fórmula');

  // XML que não é confiável ou não é nota.
  r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: '<?xml version="1.0"?><!DOCTYPE x [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>' + xmlCom(chaveBoa(814)).replace(/^<\?xml[^>]*\?>/, '') });
  igual([r.ok, r.codigo, !!r.erro, typeof r.v], [false, 'nota', true, 'number'], 'XML com DOCTYPE/ENTITY é recusado (codigo "nota"): nenhuma entidade externa é resolvida');
  for (const [ruim, nome] of [['', 'vazio'], ['   \n ', 'só espaços'], [null, 'sem conteúdo'], ['isto não é uma nota', 'texto qualquer'], ['<html><body><p>Marque "Não sou um robô"</p></body></html>', 'página do robô'],
    ['<nfeProc><NFe><infNFe Id="NFe' + ch2 + '"><emit><xNome>X</xNome></emit></infNFe></NFe></nfeProc>', 'XML sem produtos'], ['<infNFe><det><prod><xProd>ABERTO', 'XML cortado'], [{ a: 1 }, 'objeto no lugar do texto']]) {
    r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: ruim });
    igual([r.ok, r.codigo, !!r.erro], [false, 'nota', true], 'lerNota recusa com codigo "nota": ' + nome);
  }
  r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: 'x'.repeat(190001) });
  igual([r.ok, r.codigo, /grande demais/.test(r.erro)], [false, 'nota', true], 'conteúdo com mais de 190.000 letras: recusado com explicação');
  r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: 'x'.repeat(200001) });
  igual([r.ok, r.codigo, r.erro], [false, 'erro', 'Pedido grande demais.'], 'e o pedido com mais de 200.000 continua barrado na porta');
  {
    const dets = Array.from({ length: 350 }, (x, i) => '<det nItem="' + (i + 1) + '"><prod><xProd>PRODUTO NUMERO ' + 'ABCDEFGHIJ'[i % 10] + 'ABCDEFGHIJ'[Math.floor(i / 10) % 10] + 'ABCDEFGHIJ'[Math.floor(i / 100)] + '</xProd><qCom>1</qCom><uCom>UN</uCom><vUnCom>1.00</vUnCom><vProd>1.00</vProd></prod></det>').join('');
    r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: '<NFe><infNFe Id="NFe' + chaveBoa(816) + '"><emit><xNome>' + 'M'.repeat(500) + '</xNome></emit>' + dets + '</infNFe></NFe>' });
    igual([r.ok, r.nota.linhas.length, r.nota.mercado.length <= 60, r.nota.linhas.every(l => l.nomeCupom.length <= 120)], [true, 300, true, true], 'tamanhos máximos: 300 produtos por nota, nomes cortados');
    igual([r.nota.cortados, 'cortados' in notaArq], [50, false], 'nota com 350 produtos: lê 300 e DIZ que 50 ficaram de fora (campo "cortados"); nota normal vem sem o campo');
    // O que a nota lê, confirmarCupom grava: nada some sem aviso entre a conferência e o histórico.
    const n300 = r.nota;
    r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: n300, decisoes: n300.linhas.map(l => ({ nomeCupom: l.nomeCupom, qtd: l.qtd, un: l.unApp, unit: l.unit, total: l.total, secao: l.secao, acao: 'so', nome: l.nomeNovo })), opc: { soHistorico: true } });
    const h300 = await api({ acao: 'historico', quem: 'Ana' });
    const c300 = h300.compras.find(c => Math.abs(c.total - n300.total) < 0.005 && c.itens === 300);
    igual([r.ok, !!c300, c300 && h300.itens.filter(i => i.c === c300.id).length], [true, true, 300], 'nota grande (300 produtos): todos os produtos lidos entram no histórico ao confirmar');
  }

  // Página da consulta salva em HTML (cada produto com os rótulos Qtde., UN, Vl. Unit., Vl. Total).
  const ch3 = chaveBoa(817);
  const d = hojeRecife(); const dBr = d.slice(8) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4);
  const pagina = '<!DOCTYPE html><html><head><title>NFC-e</title><style>.x{color:red}</style><script>var Qtde = "Qtde.: 9 UN: UN Vl. Unit.: 9,99";</script></head><body>'
    + '<div class="txtCenter"><div id="u20" class="txtTopo">ATACAD&Atilde;O DO Z&Eacute; LTDA</div><div class="text">CNPJ: 11.222.333/0001-81</div><div class="text">Av. de Exemplo, 100, Centro, Recife, PE</div></div>'
    + '<table border="0" id="tabResult"><tbody>'
    + '<tr id="Item + 1"><td valign="top"><span class="txtTit">ARROZ BRANCO TIPO 1 5KG</span><span class="RCod">\n(C&oacute;digo: 1001 )\n</span><br><span class="Rqtd"><strong>Qtde.:</strong>2</span><span class="RUN"><strong>UN: </strong>UN</span><span class="RvlUnit"><strong>Vl. Unit.:</strong>&nbsp; 27,9</span></td><td align="right" valign="top" class="txtTit noWrap">Vl. Total<br><span class="valor">55,80</span></td></tr>'
    + '<tr id="Item + 2"><td valign="top"><span class="txtTit">TOMATE KG</span><span class="RCod">(C&oacute;digo: 2002)</span><br><span class="Rqtd"><strong>Qtde.:</strong>0,845</span><span class="RUN"><strong>UN: </strong>KG</span><span class="RvlUnit"><strong>Vl. Unit.:</strong>&nbsp; 6,99</span></td><td class="txtTit noWrap">Vl. Total<br><span class="valor">5,91</span></td></tr>'
    + '<tr id="Item + 3"><td valign="top"><span class="txtTit">PICANHA BOV &amp; CIA</span><span class="RCod">(C&oacute;digo: 3003)</span><br><span class="Rqtd"><strong>Qtde.:</strong>1</span><span class="RUN"><strong>UN: </strong>PC</span><span class="RvlUnit"><strong>Vl. Unit.:</strong>&nbsp; 1.234,56</span></td><td class="txtTit noWrap">Vl. Total<br><span class="valor">1.234,56</span></td></tr>'
    + '</tbody></table>'
    + '<div id="totalNota" class="txtRight"><div id="linhaTotal"><label>Qtd. total de itens:</label><span class="totalNumb">3</span></div><div id="linhaTotal"><label>Valor total R$:</label><span class="totalNumb">1.296,27</span></div><div id="linhaTotal"><label>Descontos R$:</label><span class="totalNumb">1,27</span></div><div id="linhaTotal" class="linhaShade"><label>Valor a pagar R$:</label><span class="totalNumb txtMax">1.295,00</span></div></div>'
    + '<div id="infos"><ul><li><strong>N&uacute;mero: </strong>817<strong> S&eacute;rie: </strong>1<strong> Emiss&atilde;o: </strong>' + dBr + ' 18:42:10 - Via Consumidor</li></ul>'
    + '<strong>Chave de acesso:</strong><br><span class="chave">' + ch3.replace(/(\d{4})/g, '$1 ').trim() + '</span></div></body></html>';
  r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: pagina });
  igual([r.ok, r.nota.chave, r.nota.mercado, r.nota.data, r.nota.total, r.nota.origem, r.nota.linhas.map(l => [l.nomeCupom, l.qtd, l.un, l.unit, l.total])],
    [true, ch3, 'Atacadão do zé ltda', d, 1295, 'arquivo', [['ARROZ BRANCO TIPO 1 5KG', 2, 'UN', 27.9, 55.8], ['TOMATE KG', 0.845, 'KG', 6.99, 5.91], ['PICANHA BOV & CIA', 1, 'PC', 1234.56, 1234.56]]],
    'página da consulta salva em HTML: mercado, data, valor a pagar, chave (em grupos de 4) e produtos; o que está em <script> não entra');
  igual([r.nota.linhas[0].itemId, r.nota.linhas[1].itemId, r.nota.linhas[1].unApp, r.nota.linhas[1].secao], [arroz, tomate, 'kg', 'Verduras e legumes'], 'os produtos da página casam com a lista do mesmo jeito');
  const notaPag = r.nota;
  // O desenho comum da página: o "(Código: …)" quebrado em linhas dentro do <span>, e dois produtos de mesmo preço.
  {
    const prod = (nome, cod, q, un, vu, vt) => '<tr><td valign="top"><span class="txtTit">' + nome + '</span><span class="RCod">\n(C&oacute;digo:\n' + cod + '\n)\n</span><br>\n<span class="Rqtd">\n<strong>Qtde.:</strong>' + q + '</span><span class="RUN">\n<strong>UN: </strong>' + un + '</span><span class="RvlUnit">\n<strong>Vl. Unit.:</strong>\n&nbsp;\n' + vu + '</span></td>\n<td align="right" valign="top" class="txtTit noWrap">Vl. Total<br>\n<span class="valor">' + vt + '</span></td></tr>\n';
    const pag2 = '<html><body><div class="txtTopo">MERCADO DA PRA&Ccedil;A</div><div class="text">CNPJ: 11.222.333/0001-81</div><table id="tabResult"><tbody>\n'
      + prod('COCA COLA 2L', '7894900011517', '2', 'UN', '8,99', '17,98') + prod('GUARANA 2L', '7891991000833', '2', 'UN', '8,99', '17,98') + prod('TOMATE KG', '2002', '0,845', 'KG', '6,99', '5,91') + prod('SABAO (PO) 1KG', '55', '1', 'UN', '12,00', '12,00')
      + '</tbody></table><div id="linhaTotal"><label>Valor a pagar R$:</label><span class="totalNumb txtMax">53,87</span></div><ul><li><strong>Emiss&atilde;o: </strong>' + dBr + ' 10:00:00</li></ul></body></html>';
    for (const [c, como] of [[pag2, 'como foi salva'], [OPS.enxugarNota(pag2), 'enxugada pelo app'], [pag2.replace(/\n/g, '\r\n'), 'com quebras de linha do Windows']]) {
      r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: c });
      igual([r.ok, r.nota.total, r.nota.linhas.map(l => [l.nomeCupom, l.qtd, l.un, l.unit, l.total])],
        [true, 53.87, [['COCA COLA 2L', 2, 'UN', 8.99, 17.98], ['GUARANA 2L', 2, 'UN', 8.99, 17.98], ['TOMATE KG', 0.845, 'KG', 6.99, 5.91], ['SABAO (PO) 1KG', 1, 'UN', 12, 12]]],
        'página com o "(Código: …)" quebrado em linhas (' + como + '): o nome é o do produto, nunca ")", e produtos diferentes de mesmo preço não são somados');
      ok(r.nota.linhas.every(l => /[A-Za-z]{2}/.test(l.nomeNovo || l.nomeCupom)), 'e o nome sugerido para item novo também é o do produto');
    }
  }
  const pagFina = OPS.enxugarNota(pagina);
  r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: pagFina });
  igual([pagFina.length < pagina.length, /<script|<style|valign|id=/.test(pagFina), r.nota], [true, false, notaPag], 'a página enxugada (sem scripts, estilos e atributos) dá a mesma nota');

  // Texto copiado da página e colado: os mesmos rótulos, e a tabela de uma linha por produto.
  const colado = 'ATACADÃO DO ZÉ LTDA\nCNPJ: 11.222.333/0001-81\nAv. de Exemplo, 100\n\nARROZ BRANCO TIPO 1 5KG (Código: 1001 )\nQtde.:2 UN: UN Vl. Unit.: 27,9 \tVl. Total\n55,80\nTOMATE KG (Código: 2002)\nQtde.:0,845 UN: KG Vl. Unit.: 6,99 \tVl. Total\n5,91\n'
    + 'Qtd. total de itens:\t2\nValor a pagar R$:\t61,71\nEmissão: ' + dBr + ' 18:42:10\nChave de acesso:\n' + ch3.replace(/(\d{4})/g, '$1 ').trim() + '\n';
  r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: colado });
  igual([r.ok, r.nota.chave, r.nota.mercado, r.nota.data, r.nota.total, r.nota.linhas.map(l => [l.nomeCupom, l.qtd, l.un, l.unit, l.total])],
    [true, ch3, 'Atacadão do zé ltda', d, 61.71, [['ARROZ BRANCO TIPO 1 5KG', 2, 'UN', 27.9, 55.8], ['TOMATE KG', 0.845, 'KG', 6.99, 5.91]]], 'texto da página colado (rótulos Qtde./UN/Vl. Unit.): lê igual');
  const tabela = 'DOCUMENTO AUXILIAR DA NOTA FISCAL DE CONSUMIDOR ELETRÔNICA\r\nMERCADINHO DA ESQUINA\r\nCNPJ 11.222.333/0001-81 IE 000000\r\nCódigo\tDescrição\tQtde\tUn\tVl Unit\tVl Total\r\n'
    + '1001\tARROZ BRANCO TIPO 1 5KG\t1,0000\tUN\t27,9000\t27,90\r\n2002\tCOCA COLA 2 L\t2\tUN\t9,99\t19,98\r\n3003\tTOMATE KG\t0,845\tKG\t6,99\t5,91\r\n4004\tLINHA QUE NAO FECHA\t2\tUN\t3,00\t99,00\r\n'
    + 'Qtde. total de itens 3\r\nValor total R$ 53,79\r\nNúmero 123 Série 1 ' + dBr + ' 10:00:00\r\n';
  r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: tabela });
  igual([r.ok, r.nota.chave, r.nota.mercado, r.nota.data, r.nota.total, r.nota.linhas.map(l => [l.nomeCupom, l.qtd, l.un, l.unit, l.total])],
    [true, '', 'Mercadinho da esquina', d, 53.79, [['ARROZ BRANCO TIPO 1 5KG', 1, 'UN', 27.9, 27.9], ['COCA COLA 2 L', 2, 'UN', 9.99, 19.98], ['TOMATE KG', 0.845, 'KG', 6.99, 5.91]]],
    'texto colado em tabela (código, descrição, qtde, un, unitário, total): lê as linhas em que a conta fecha; sem chave na página, a nota vem sem chave');
  r = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: r.nota, decisoes: r.nota.linhas.map(l => ({ nomeCupom: l.nomeCupom, qtd: l.qtd, un: l.unApp, unit: l.unit, total: l.total, secao: l.secao, acao: 'so', nome: l.nomeNovo })), opc: { soHistorico: true } });
  const r2 = await api({ acao: 'confirmarCupom', quem: 'Ana', nota: (await api({ acao: 'lerNota', quem: 'Ana', conteudo: tabela })).nota, decisoes: [], opc: { soHistorico: true } });
  igual([r.ok, r2.ok, /já foi importado/.test(r2.erro)], [true, false, true], 'nota sem chave: a duplicata é recusada pelo dia, mercado e valor (regra de sempre)');
  r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: colado.replace(ch3.replace(/(\d{4})/g, '$1 ').trim(), ch3.slice(0, 43) + ((Number(ch3[43]) + 1) % 10)) });
  igual([r.ok, r.nota.chave], [true, ''], '44 dígitos que não fecham o dígito verificador não viram chave');
  await dev({ cacheApaga: ':nota:' });
  {
    // Nota com mais de 300 produtos colada ou salva da página: o corte também é contado, nos dois desenhos.
    const nome3 = i => 'ABCDEFGHIJ'[i % 10] + 'ABCDEFGHIJ'[Math.floor(i / 10) % 10] + 'ABCDEFGHIJ'[Math.floor(i / 100)];
    const pagA = 'MERCADO GRANDE LTDA\nCNPJ: 11.222.333/0001-81\n' + Array.from({ length: 307 }, (x, i) => 'PRODUTO ' + nome3(i) + ' (Código: ' + (1000 + i) + ')\nQtde.:1 UN: UN Vl. Unit.: 2,00 \tVl. Total\n2,00\n').join('') + 'Valor a pagar R$:\t614,00\nEmissão: ' + dBr + ' 18:42:10\n';
    r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: pagA });
    igual([r.ok, r.nota.linhas.length, r.nota.cortados, r.nota.total], [true, 300, 7, 614], 'página com 307 produtos (rótulos Qtde./UN): 300 lidos, 7 contados como de fora, total da nota inteira');
    const tabB = 'MERCADO GRANDE\r\nCNPJ 11.222.333/0001-81\r\n' + Array.from({ length: 304 }, (x, i) => (1000 + i) + '\tPRODUTO ' + nome3(i) + '\t1\tUN\t2,00\t2,00\r\n').join('') + '9999\tLINHA QUE NAO FECHA\t2\tUN\t3,00\t99,00\r\nValor total R$ 608,00\r\n';
    r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: tabB });
    igual([r.ok, r.nota.linhas.length, r.nota.cortados, r.nota.total], [true, 300, 4, 608], 'tabela com 304 produtos: 300 lidos, 4 de fora (a linha em que a conta não fecha não é contada)');
    const pag300 = pagA.split('PRODUTO ' + nome3(300))[0] + 'Valor a pagar R$:\t600,00\n';
    r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: pag300 });
    igual([r.ok, r.nota.linhas.length, 'cortados' in r.nota], [true, 300, false], 'com 300 produtos exatos nada é cortado e o campo não vem');
  }
  await dev({ cacheApaga: ':nota:' });
  for (let i = 0; i < 60; i++) r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: tabela });
  const r61 = await api({ acao: 'lerNota', quem: 'Ana', conteudo: tabela });
  igual([r.ok, r61.ok, r61.codigo, /daqui a uma hora/.test(r61.erro)], [true, false, 'nota', true], 'no máximo 60 leituras de arquivo por hora por casa');
  await dev({ cacheApaga: ':nota:' });
  // Arquivo montado para dar trabalho ao leitor: custa o mesmo que uma nota de verdade.
  {
    const enche = (p, antes, depois) => (antes || '') + p.repeat(Math.floor(150000 / p.length)) + (depois || '');
    const ruins = [enche('<!--'), enche('<script>', '</script>'), enche('<'), enche('<det>', '<infNFe>', '</infNFe>'), enche('<det></det>', '<infNFe>', '</infNFe>'), enche('<![CDATA[', '<infNFe>'),
      enche('<infNFe a'), enche('Qtde.: '), enche('1 '), enche('class= '), enche('PRODUTO 1 UN 1,00 '), '<infNFe><det><prod><xProd>' + enche('<') + '</xProd></prod></det></infNFe>'];
    const t0 = Date.now(); let certo = true;
    for (const c of ruins) { r = await api({ acao: 'lerNota', quem: 'Ana', conteudo: c }); if (typeof r.ok !== 'boolean' || (!r.ok && r.codigo !== 'nota')) certo = false; }
    ok(certo && Date.now() - t0 < 5000, 'doze arquivos de 150.000 letras feitos para travar o leitor são lidos (e recusados) sem demora: ' + (Date.now() - t0) + ' ms ao todo');
    await dev({ cacheApaga: ':nota:' });
  }

  // O app enxuga o arquivo antes de mandar: arquivo estragado (que abre e não fecha) não pode travar a tela.
  {
    const N = 2000000;
    const enche = (p, antes, depois) => (antes || '') + p.repeat(Math.floor(N / p.length)) + (depois || '');
    const ruins = [enche('<a ', '<b>'), enche('<!--', '<b>'), enche('<script ', '<b>'), enche('<imposto>', '<infNFe>'), enche('<dest x', '<infNFe>'), enche('<', '<b>'), enche('<style>', '<b>'), enche('<a class', '<b>'),
      enche('<imposto></imposto>', '<infNFe>', '</infNFe>'), enche('<Script>x</sCRIPT >', '<b>'), enche('> ', '<infNFe>'), enche('<pag><imposto>', '<infNFe>')];
    const t0 = Date.now(); let certo = true;
    for (const c of ruins) { const s = OPS.enxugarNota(c); if (typeof s !== 'string' || s.length > c.length) certo = false; }
    ok(certo && Date.now() - t0 < 4000, 'enxugarNota (ops.js): doze arquivos estragados de 2.000.000 de letras são enxugados sem demora: ' + (Date.now() - t0) + ' ms ao todo');
    igual([OPS.enxugarNota('<infNFe><det><prod><xProd>A</xProd></prod><imposto><ICMS>1</ICMS></imposto></det><dest/><nfe:pag a="1"><x/></nfe:pag>\n <total><ICMSTot><vNF>1.00</vNF></ICMSTot></total><Signature>zz</Signature></infNFe>'),
      OPS.enxugarNota('<html><HEAD><title>x</title></HEAD><body><!-- c --><header id="h">Topo</header><Script type="a">var a = "<p>";</SCRIPT ><p id="x" class="txtTit" style="a">COCA</p><svg><path d="M0"/></svg></body></html>')],
      ['<infNFe><det><prod><xProd>A</xProd></prod></det><dest/><total><ICMSTot><vNF>1.00</vNF></ICMSTot></total></infNFe>', '<html><body><header>Topo</header><p class="txtTit">COCA</p></body></html>'],
      'e continua tirando só o que o servidor não lê (impostos, assinatura, pagamento; scripts, cabeçalho, atributos), sem engolir <dest/> nem <header>');
  }

  secao('Consulta automática que falha: motivo e oferta de importar o arquivo');
  r = await api({ acao: 'lerCupom', quem: 'Ana', url: urlDe(chaveBoa(821), '&sefaz=bloqueio') });
  igual([r.ok, r.codigo, r.motivo, r.importar, /bloqueou/.test(r.erro), /Importar arquivo da nota/.test(r.erro), typeof r.v], [false, 'erro', 'bloqueio', true, true, true, 'number'], 'a SEFAZ pediu "não sou um robô": erro explicado, motivo "bloqueio" e importar:true');
  r = await api({ acao: 'lerCupom', quem: 'Ana', url: urlDe(chaveBoa(822), '&sefaz=fora') });
  igual([r.ok, r.codigo, r.motivo, r.importar, /Importar arquivo da nota/.test(r.erro)], [false, 'erro', 'fora', true, true], 'a SEFAZ não respondeu: motivo "fora" e importar:true');
  const chC = chaveBoa(823, 9);
  r = await api({ acao: 'lerCupom', quem: 'Ana', url: urlDe(chC, 'PENDENTE') });
  igual([r.ok, r.codigo, r.motivo, r.importar, /contingência/.test(r.erro), /236/.test(r.erro)], [false, 'pendente', 'contingencia', true, true, true], 'nota em contingência que a SEFAZ ainda não tem: continua "pendente" (o app em cache não muda), com motivo "contingencia"');
  r = await sync('Ana', [], 0);
  ok(r.estado.pendentes.some(p => p.chave === chC), 'e o cupom fica guardado para tentar depois, como sempre');
  r = await sync('Ana', [op('descartarPendente', { url: urlDe(chC, 'PENDENTE') })]);
  r = await api({ acao: 'lerCupom', quem: 'Ana', url: urlDe(chaveBoa(824), 'PENDENTE') });
  igual([r.codigo, r.motivo, r.importar, /ainda não tem/.test(r.erro)], ['pendente', 'ausente', true, true], 'nota comum que a SEFAZ ainda não tem: motivo "ausente"');
  r = await sync('Ana', [op('descartarPendente', { url: urlDe(chaveBoa(824), 'PENDENTE') })]);
  {
    const dt = new Date(); dt.setMonth(dt.getMonth() - 4);
    const velha = '26' + String(dt.getFullYear()).slice(2) + String(dt.getMonth() + 1).padStart(2, '0') + '0'.repeat(38);
    r = await api({ acao: 'lerCupom', quem: 'Ana', url: urlDe(velha, '&sefaz=bloqueio') });
    igual([r.ok, r.codigo, r.motivo, r.importar, /meses atrás/.test(r.erro), /Importar arquivo da nota/.test(r.erro)], [false, 'velho', 'bloqueio', true, true, true], 'cupom de meses atrás bloqueado: continua "velho", com o motivo e a oferta de importar');
  }
  r = await api({ acao: 'lerCupom', quem: 'Ana', url: 'https://exemplo.com/cupom' });
  igual([r.codigo, 'motivo' in r, 'importar' in r], ['erro', false, false], 'link que não é da SEFAZ: erro do link, sem motivo nem oferta de importar');
  r = await api({ acao: 'verificarPendentes', quem: 'Ana' });
  ok(r.ok === true, 'verificarPendentes segue funcionando');
}

(async () => {
  let servidor;
  try {
    servidor = await sobeServidor();
    servidor.p.removeAllListeners('exit');
    await testes(servidor);
    await testesCasas();
    await testesNovidades();
    await testeMigracao();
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
