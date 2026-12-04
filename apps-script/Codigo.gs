// Lista do Mercado (versão 7)
// A planilha vinculada guarda tudo.
//   Itens       → a lista fixa da casa (o que costumamos comprar) + o estado da compra em andamento
//   Compras     → cada compra finalizada (pelo app ou pelo cupom fiscal)
//   CompraItens → os produtos de cada compra, com quantidade e preço
//   Apelidos    → nome do produto no cupom → item da lista (o app aprende a cada cupom)
//
// Dois caminhos convivem neste arquivo:
//   1) O app antigo (App.html, servido pelo doGet só para quem abre <url>/exec?k=<chave>) chama as funções por google.script.run.
//   2) O app novo (PWA) fala por doPost com JSON — veja "API JSON" no fim do arquivo.
// Para ligar o app novo: rode gerarChave() pelo editor e cole no app o código que aparece no registro.

const ABA = 'Itens';
const CAB = ['id', 'secao', 'nome', 'padrao', 'un', 'qtd', 'pego', 'por', 'quando', 'ordem', 'preco'];
const C = {}; CAB.forEach((k, i) => C[k] = i + 1);           // número da coluna de cada campo
// O app novo usa duas colunas a mais, no fim. O app antigo continua lendo só as 11 primeiras.
const CAB_API = CAB.concat(['obs', 'falta']);
const NCOL = CAB_API.length;
const I = {}; CAB_API.forEach((k, i) => I[k] = i);           // índice (base 0) de cada campo na linha lida
let QUEM_API = '';                                           // nome de quem chamou pela API (vazio no app antigo)
const ABA_COMPRAS = 'Compras';
const CAB_COMPRAS = ['id', 'data', 'mercado', 'total', 'itens', 'por', 'origem', 'chave', 'criadoEm'];
const ABA_CI = 'CompraItens';
const CAB_CI = ['compraId', 'data', 'itemId', 'nome', 'secao', 'qtd', 'un', 'unit', 'total'];
const ABA_APELIDOS = 'Apelidos';
const CAB_APELIDOS = ['nomeCupom', 'itemId'];
const UNIDADES = ['un', 'kg', 'g', 'L', 'ml', 'pct', 'cx', 'dz'];

const SECOES = ['Mercearia', 'Molhos e enlatados', 'Doces e sobremesas', 'Padaria e biscoitos',
  'Laticínios e frios', 'Carnes, aves e peixes', 'Verduras e legumes', 'Frutas', 'Congelados',
  'Higiene pessoal', 'Limpeza', 'Bebidas', 'Outros'];

const INICIAL = [
  ['Mercearia', [['Arroz', 3], ['Feijão preto'], ['Feijão carioca'], ['Macarrão espaguete', 7], ['Macarrão penne'], ['Macarrão ninho'], ['Fubá', 4], ['Trigo'], ['Café']]],
  ['Molhos e enlatados', [['Molho de tomate', 6], ['Atum'], ['Sardinha']]],
  ['Doces e sobremesas', [['Leite condensado'], ['Chocolate em pó'], ['Gelatina']]],
  ['Padaria e biscoitos', [['Pão francês'], ['Pão de forma'], ['Pão de hambúrguer', 1], ['Biscoito dos meninos'], ['Bolacha Maragogi']]],
  ['Laticínios e frios', [['Danone'], ['Bob'], ['Muçarela'], ['Cream cheese'], ['Mortadela'], ['Calabresa'], ['Salsicha'], ['Bacon']]],
  ['Carnes, aves e peixes', [['Patinho'], ['Paleta'], ['Carne moída'], ['Charque'], ['Peito de frango'], ['Sobrecoxa'], ['Kani']]],
  ['Verduras e legumes', [['Cebola'], ['Tomate'], ['Pimentão'], ['Cenoura'], ['Brócolis'], ['Pepino japonês'], ['Couve'], ['Coentro'], ['Cebolinha']]],
  ['Frutas', [['Laranja'], ['Morango'], ['Manga'], ['Maçã']]],
  ['Congelados', [['Batata frita']]],
  ['Higiene pessoal', [['Papel higiênico'], ['Absorvente'], ['Algodão'], ['Creme de hidratação']]],
  ['Limpeza', [['Sabão líquido'], ['Vanish'], ['Cif'], ['Bombril'], ['Pastilha para privada'], ['Papel toalha']]],
  ['Bebidas', [['Refrigerante']]],
];

// Palavras do cupom que apontam a seção de um item novo.
const PISTAS = [
  ['Carnes, aves e peixes', 'CARNE BOV FRANGO FGO COXA SOBRECOXA PATINHO ACEM ALCATRA MAMINHA PICANHA FRALDINHA COSTELA PALETA MOIDA CHARQUE LINGUICA PEIXE TILAPIA FILE KANI CAMARAO SUINO PERNIL BISTECA'],
  ['Laticínios e frios', 'LEITE IOGURTE IOG DANONE QUEIJO QJO MUSSARELA MUCARELA MUSS PRESUNTO PRES MORTADELA SALAME MANTEIGA MARGARINA REQUEIJAO CREAM BACON SALSICHA CALABRESA PERU BOB'],
  // Molhos antes de Verduras: "MOLHO TOMATE" é molho, não tomate.
  ['Molhos e enlatados', 'MOLHO EXTRATO ATUM SARDINHA MILHO ERVILHA SELETA MAIONESE KETCHUP MOSTARDA AZEITONA CATCHUP'],
  ['Verduras e legumes', 'CEBOLA TOMATE PIMENTAO CENOURA BATATA ALFACE COUVE COENTRO CEBOLINHA BROCOLIS PEPINO ABOBORA ABOBRINHA CHUCHU INHAME MACAXEIRA ALHO REPOLHO BETERRABA QUIABO'],
  ['Frutas', 'BANANA MACA LARANJA LIMAO MAMAO MANGA MORANGO UVA ABACAXI MELANCIA MELAO PERA GOIABA MARACUJA ABACATE'],
  ['Padaria e biscoitos', 'PAO BISC BISCOITO BOLACHA TORRADA BOLO WAFER ROSCA'],
  ['Doces e sobremesas', 'CHOCOLATE ACHOCOLATADO NESCAU GELATINA CONDENSADO DOCE PUDIM SORVETE BOMBOM'],
  ['Congelados', 'CONGELADO CONG LASANHA PIZZA NUGGETS HAMBURGUER POLPA'],
  ['Bebidas', 'REFRIGERANTE REFRIG COCA GUARANA SUCO AGUA CERVEJA CERV VINHO ENERGETICO'],
  ['Higiene pessoal', 'SABONETE SHAMPOO CONDICIONADOR DENTAL ESCOVA DESODORANTE ABSORVENTE ALGODAO FRALDA HIDRATANTE HIGIENICO COTONETE'],
  ['Limpeza', 'DETERGENTE DETERG SABAO LAVA AMACIANTE DESINFETANTE SANITARIA ALVEJANTE VANISH CIF BOMBRIL ESPONJA TOALHA SACO LIXO VEJA LIMPADOR PASTILHA'],
  ['Mercearia', 'ARROZ FEIJAO MACARRAO MAC ESPAGUETE PENNE FUBA FARINHA TRIGO CAFE ACUCAR SAL OLEO AZEITE FLOCAO CUSCUZ AVEIA TAPIOCA GOMA VINAGRE TEMPERO'],
];

function doGet(e) {
  if (e && e.parameter && e.parameter.api) return json_({ ok: true, app: 'mercado', v: versao() });
  // O app antigo chama as funções deste arquivo por google.script.run, sem passar pela chave da API.
  // Por isso a página só é entregue a quem abre <url>/exec?k=<chave>. Sem a chave certa: nada.
  const k = PropertiesService.getScriptProperties().getProperty('chaveApi') || '';
  if (!k || !e || !e.parameter || String(e.parameter.k || '') !== k) return ContentService.createTextOutput('Mercado');
  return HtmlService.createHtmlOutputFromFile('App')
    .setTitle('Mercado')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

// ---------- Estrutura da planilha ----------

function ss_() { return SpreadsheetApp.getActive(); }
function aba_(nome) { return ss_().getSheetByName(nome); }

function criaAba_(nome, cab) {
  const s = ss_().insertSheet(nome);
  s.getRange(1, 1, 1, cab.length).setValues([cab]);
  s.setFrozenRows(1);
  return s;
}

// Lê "3", "1,2 kg", "300 g" (formato da versão 2) como número + unidade.
function parseQtd_(t) {
  const m = String(t || '').trim().replace(',', '.').match(/^(\d+(?:\.\d+)?)\s*([a-zA-Z]*)$/);
  if (!m) return { n: 1, un: 'un' };
  let un = (m[2] || 'un').toLowerCase(); if (un === 'l') un = 'L';
  return { n: Number(m[1]) || 1, un: UNIDADES.indexOf(un) >= 0 ? un : 'un' };
}

// Cria o que falta e converte a planilha das versões anteriores, sem perder itens.
function prepara_() {
  const p = PropertiesService.getScriptProperties();
  if (p.getProperty('esquema') === '3' && aba_(ABA)) return;
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    if (p.getProperty('esquema') === '3' && aba_(ABA)) return;
    let sh = aba_(ABA);
    if (!sh) {
      sh = criaAba_(ABA, CAB);
      const linhas = []; let n = 0;
      INICIAL.forEach(([sec, itens]) => itens.forEach(([nome, q]) => {
        linhas.push([novoId_(), sec, nome, q || 1, 'un', q || 1, false, '', '', ++n, '']);
      }));
      sh.getRange(2, 1, linhas.length, CAB.length).setValues(linhas);
    } else if (sh.getRange(1, 4).getValue() === 'qtd') {
      // versão 2: id, secao, nome, qtd(texto), marcado, por, quando, ordem, preco
      const n = sh.getLastRow() - 1;
      const velho = n > 0 ? sh.getRange(2, 1, n, 9).getValues() : [];
      const novo = velho.filter(r => r[0]).map(r => {
        const q = parseQtd_(r[3]);
        return [r[0], r[1], r[2], q.n, q.un, q.n, r[4] === true, r[5], r[6], r[7], r[8]];
      });
      sh.clear();
      sh.getRange(1, 1, 1, CAB.length).setValues([CAB]);
      if (novo.length) sh.getRange(2, 1, novo.length, CAB.length).setValues(novo);
      sh.setFrozenRows(1);
    }
    const comp = aba_(ABA_COMPRAS);
    if (comp && comp.getRange(1, 1).getValue() !== 'id') {
      if (comp.getLastRow() > 1) comp.setName('Compras (versão 2)'); else ss_().deleteSheet(comp);
    }
    if (!aba_(ABA_COMPRAS)) criaAba_(ABA_COMPRAS, CAB_COMPRAS);
    if (!aba_(ABA_CI)) criaAba_(ABA_CI, CAB_CI);
    if (!aba_(ABA_APELIDOS)) criaAba_(ABA_APELIDOS, CAB_APELIDOS);
    const sobra = aba_('Página1') || aba_('Sheet1');
    if (sobra && ss_().getSheets().length > 1) ss_().deleteSheet(sobra);
    p.setProperty('esquema', '3');
    SpreadsheetApp.flush();
    bump_();
  } finally { lock.releaseLock(); }
}

function novoId_() { return Utilities.getUuid().slice(0, 8); }

function bump_() {
  const p = PropertiesService.getScriptProperties();
  const v = Number(p.getProperty('versao') || 0) + 1;
  p.setProperty('versao', String(v));
  return v;
}

function versao() { return Number(PropertiesService.getScriptProperties().getProperty('versao') || 0); }

// Quem está usando. Na API o nome vem do app. No app antigo sai do e-mail da conta:
// se existir a Property 'nomes' (JSON {"email":"Nome"}), usa ela; senão, o começo do e-mail.
function quem_() {
  if (QUEM_API) return QUEM_API;
  let e = '';
  try { e = (Session.getActiveUser().getEmail() || '').toLowerCase(); } catch (err) {}
  if (!e) return '';
  try {
    const m = JSON.parse(PropertiesService.getScriptProperties().getProperty('nomes') || '{}');
    if (m[e]) return String(m[e]);
  } catch (err) {}
  const n = (e.split('@')[0].match(/^[a-z]+/) || [''])[0];
  return n ? n.charAt(0).toUpperCase() + n.slice(1) : 'Alguém';
}

function num_(v) { const n = Number(v); return isNaN(n) ? 0 : n; }
function hoje_() { return Utilities.formatDate(new Date(), 'America/Recife', 'yyyy-MM-dd'); }
function dataTxt_(v) { return v instanceof Date ? Utilities.formatDate(v, 'America/Recife', 'yyyy-MM-dd') : String(v || '').slice(0, 10); }

function linhas_(nome, ncol) {
  const s = aba_(nome);
  return s && s.getLastRow() > 1 ? s.getRange(2, 1, s.getLastRow() - 1, ncol).getValues() : [];
}

function linhaDe_(sh, id) {
  const ids = sh.getRange(2, 1, Math.max(sh.getLastRow() - 1, 1), 1).getValues();
  for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 2;
  return 0;
}

function comTrava_(fn) {
  prepara_();
  const lock = LockService.getScriptLock(); lock.waitLock(15000);
  let r;
  // flush antes de subir a versão e de soltar a trava: quem entrar depois já lê a planilha gravada.
  try { r = fn(); SpreadsheetApp.flush(); bump_(); } finally { lock.releaseLock(); }
  return r === undefined ? estado() : r;
}

// ---------- Estado da lista ----------

function estado() {
  prepara_();
  const itens = linhas_(ABA, CAB.length).filter(r => r[0]).map(r => ({
    id: String(r[0]), secao: r[1], nome: String(r[2]), padrao: num_(r[3]), un: r[4] || 'un',
    qtd: r[5] === '' ? num_(r[3]) : num_(r[5]), pego: r[6] === true || r[6] === 'TRUE',
    por: r[7] || '', ordem: num_(r[9]), preco: r[10] === '' ? null : num_(r[10]),
  }));
  itens.sort((a, b) => a.ordem - b.ordem);
  const comp = linhas_(ABA_COMPRAS, CAB_COMPRAS.length);
  const u = comp.length ? comp[comp.length - 1] : null;
  return {
    itens: itens, versao: versao(), secoes: SECOES, unidades: UNIDADES, eu: quem_(),
    ultima: u ? { data: dataTxt_(u[1]), mercado: String(u[2]), total: num_(u[3]), itens: num_(u[4]), origem: u[6] } : null,
    mercados: mercados_(comp), pendentes: pendentes_(), pistas: PISTAS,
    aberta: listaAberta_(comp, itens),
  };
}

function listaAberta_(comp, itens) {
  const v = PropertiesService.getScriptProperties().getProperty('lista');
  if (v) return v !== 'fechada';
  return !comp.length || itens.some(i => i.pego);   // antes da versão 4: fechada se já houve compra e nada está marcado
}

// Lista fechada depois de finalizar; abre de novo com o que vocês costumam comprar.
// Fechar também encerra a "compra rápida" (Property 'listaModo'): a próxima lista nasce normal.
function fecharLista_() { const p = PropertiesService.getScriptProperties(); p.setProperty('lista', 'fechada'); p.deleteProperty('listaModo'); }
function abrirLista() {
  return comTrava_(() => { reiniciar_(); const p = PropertiesService.getScriptProperties(); p.setProperty('lista', 'aberta'); p.deleteProperty('listaModo'); });
}
// Compra rápida em andamento? (a lista começa vazia e só entra o que a pessoa põe; ver 'abrirLista' em aplicaOp_)
function modoRapida_() { return PropertiesService.getScriptProperties().getProperty('listaModo') === 'rapida'; }
// Ids das últimas compras finalizadas como compra rápida (Property 'comprasRapidas', no máximo 12).
// O cupom que substitui uma delas atualiza preços, mas não a quantidade de costume da lista do mês.
function comprasRapidas_() { return String(PropertiesService.getScriptProperties().getProperty('comprasRapidas') || '').split(',').filter(String); }
function anotaCompraRapida_(id) {
  PropertiesService.getScriptProperties().setProperty('comprasRapidas', comprasRapidas_().concat([String(id)]).slice(-12).join(','));
}
// Volta a lista para fechada (aberta sem querer). Só desmarca; não mexe no histórico.
function fecharLista() {
  return comTrava_(() => { reiniciar_(); fecharLista_(); });
}

function mercados_(comp) {
  const m = {}; comp.forEach(r => { if (r[2]) m[r[2]] = (m[r[2]] || 0) + 1; });
  return Object.keys(m).sort((a, b) => m[b] - m[a]);
}

// Mantido para quem abrir a versão antiga em cache.
function listar() { return estado(); }

function marcar(id, valor) {
  return comTrava_(() => {
    const sh = aba_(ABA); const l = linhaDe_(sh, id); if (!l) return;
    sh.getRange(l, C.pego, 1, 3).setValues([[!!valor, valor ? quem_() : '', valor ? new Date() : '']]);
    // Como no app novo: pegar o item desfaz o "não tinha" (coluna que o app antigo não conhece).
    if (valor && temApi_() && sh.getMaxColumns() >= NCOL) sh.getRange(l, I.falta + 1).setValue(false);
  });
}

// Ajuste só desta compra (quantidade e/ou preço).
function ajustar(id, qtd, preco) {
  return comTrava_(() => {
    const sh = aba_(ABA); const l = linhaDe_(sh, id); if (!l) return;
    if (qtd != null) sh.getRange(l, C.qtd).setValue(Math.max(0, num_(qtd)));
    if (preco !== undefined) sh.getRange(l, C.preco).setValue(preco === null || preco === '' ? '' : num_(preco));
  });
}

// Cria ou altera um item da lista fixa. d = {nome, secao, padrao, un, qtd, preco}
function salvarItem(id, d) {
  const nome = String(d.nome || '').trim();
  if (!nome) throw new Error('Escreva o nome do item.');
  const secao = SECOES.indexOf(d.secao) >= 0 ? d.secao : 'Outros';
  const un = UNIDADES.indexOf(d.un) >= 0 ? d.un : 'un';
  const padrao = Math.max(0, num_(d.padrao));
  const qtd = d.qtd == null ? padrao : Math.max(0, num_(d.qtd));
  const preco = d.preco === '' || d.preco == null ? '' : num_(d.preco);
  return comTrava_(() => {
    const sh = aba_(ABA);
    const l = id ? linhaDe_(sh, id) : 0;
    if (l) {
      sh.getRange(l, C.secao, 1, 3).setValues([[secao, nome, padrao]]);
      sh.getRange(l, C.un, 1, 2).setValues([[un, qtd]]);
      sh.getRange(l, C.preco).setValue(preco);
    } else {
      const ordens = linhas_(ABA, CAB.length).map(r => num_(r[9]));
      sh.appendRow([novoId_(), secao, nome, padrao, un, qtd, false, '', '', (ordens.length ? Math.max.apply(null, ordens) : 0) + 1, preco]);
    }
  });
}

function remover(id) {
  return comTrava_(() => { const sh = aba_(ABA); const l = linhaDe_(sh, id); if (l) sh.deleteRow(l); });
}

// Volta a lista ao normal: nada pego, cada item com a quantidade de costume.
function reiniciar_() {
  const sh = aba_(ABA); const n = sh.getLastRow() - 1; if (n < 1) return;
  const pad = sh.getRange(2, C.padrao, n, 1).getValues();
  sh.getRange(2, C.qtd, n, 1).setValues(pad);
  const v = []; for (let i = 0; i < n; i++) v.push([false, '', '']);
  sh.getRange(2, C.pego, n, 3).setValues(v);
  // Colunas do app novo (observação e "não tinha"), se já existirem.
  if (temApi_()) {
    const z = []; for (let i = 0; i < n; i++) z.push(['', false]);
    sh.getRange(2, CAB.length + 1, n, 2).setValues(z);
  }
}

// Numa compra rápida, limpar esvazia a compra (quantidade 0 em tudo) em vez de trazer a lista do mês.
function limparMarcacoes() {
  return comTrava_(() => {
    reiniciar_();
    if (!modoRapida_()) return;
    const sh = aba_(ABA); const n = sh.getLastRow() - 1; if (n < 1) return;
    const z = []; for (let i = 0; i < n; i++) z.push([0]);
    sh.getRange(2, C.qtd, n, 1).setValues(z);
  });
}

// ---------- Finalizar compra (pelo app) ----------

// info = {data:'yyyy-mm-dd', mercado, total}
function finalizar(info) {
  return comTrava_(() => {
    // Só o que está na compra: item pego com quantidade 0 (marcado por um celular com a tela atrasada) não entra.
    const itens = linhas_(ABA, CAB.length).filter(r => r[0] && (r[6] === true || r[6] === 'TRUE') && (r[5] === '' ? num_(r[3]) : num_(r[5])) > 0);
    if (!itens.length) throw new Error('Nenhum item foi marcado como pego.');
    const id = novoId_();
    const data = /^\d{4}-\d{2}-\d{2}$/.test(info.data) ? info.data : hoje_();
    const ci = itens.map(r => {
      const q = r[5] === '' ? num_(r[3]) : num_(r[5]); const unit = r[10] === '' ? '' : num_(r[10]);
      return [id, data, r[0], r[2], r[1], q, r[4] || 'un', unit, unit === '' ? '' : Math.round(q * unit * 100) / 100];
    });
    const soma = ci.reduce((s, r) => s + (r[8] === '' ? 0 : r[8]), 0);
    const total = info.total === '' || info.total == null ? soma : num_(info.total);
    aba_(ABA_CI).getRange(aba_(ABA_CI).getLastRow() + 1, 1, ci.length, CAB_CI.length).setValues(ci);
    anexaCompra_([id, data, String(info.mercado || '').trim(), Math.round(total * 100) / 100, ci.length, quem_(), 'app', '', new Date()]);
    if (modoRapida_()) anotaCompraRapida_(id);
    reiniciar_();
    fecharLista_();
  });
}

// ---------- Histórico ----------

function historico() {
  prepara_();
  const compras = linhas_(ABA_COMPRAS, CAB_COMPRAS.length).filter(r => r[0]).map(r => ({
    id: String(r[0]), data: dataTxt_(r[1]), mercado: String(r[2] || ''), total: num_(r[3]),
    itens: num_(r[4]), por: r[5] || '', origem: r[6] || 'app',
  }));
  const itens = linhas_(ABA_CI, CAB_CI.length).filter(r => r[0]).map(r => ({
    c: String(r[0]), d: dataTxt_(r[1]), i: String(r[2] || ''), n: String(r[3]), s: r[4] || 'Outros',
    q: num_(r[5]), u: r[6] || 'un', p: r[7] === '' ? null : num_(r[7]), t: r[8] === '' ? null : num_(r[8]),
  }));
  compras.sort((a, b) => a.data < b.data ? 1 : a.data > b.data ? -1 : 0);
  return { compras: compras, itens: itens };
}

function excluirCompra_(id) {
  const comp = aba_(ABA_COMPRAS); const l = linhaDe_(comp, id); if (l) comp.deleteRow(l);
  const ci = aba_(ABA_CI); const n = ci.getLastRow() - 1; if (n < 1) return;
  const ids = ci.getRange(2, 1, n, 1).getValues();
  for (let i = n - 1; i >= 0; i--) if (String(ids[i][0]) === String(id)) ci.deleteRow(i + 2);
}

function excluirCompra(id) { comTrava_(() => { excluirCompra_(id); }); return historico(); }

// ---------- Cupom fiscal (NFC-e da SEFAZ-PE) ----------

function normaliza_(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function chaveDaUrl_(url) {
  const m = String(url).match(/[?&]p=(\d{44})/) || String(url).match(/(\d{44})/);
  return m ? m[1] : '';
}

// O link do QR traz "|" — o Google recusa a URL se não for codificado.
function urlSegura_(url) {
  return String(url || '').trim().replace(/\|/g, '%7C').replace(/ /g, '%20');
}

// Confere o HOST do link (não a string inteira): só a SEFAZ-PE. Devolve '' se serve, ou o motivo. Igual em app/js/ops.js.
function erroDoLink_(url) {
  const m = String(url || '').trim().match(/^https?:\/\/([^\/?#:@\s\\]+)(?::\d+)?(?:[\/?#]|$)/i);
  if (!m) return 'Isso não parece o link do QR do cupom.';
  if (!/(^|\.)sefaz\.pe\.gov\.br$/i.test(m[1])) return 'Por enquanto o app só lê cupom de Pernambuco (SEFAZ-PE).';
  return '';
}

function baixarNota_(url) {
  url = String(url || '').trim();
  const ruim = erroDoLink_(url);
  if (ruim) throw new Error(ruim);
  let txt;
  try {
    txt = UrlFetchApp.fetch(urlSegura_(url), { muteHttpExceptions: true, followRedirects: true }).getContentText('UTF-8');
  } catch (e) { throw new Error('Não consegui falar com a SEFAZ agora. Guarde o cupom e tente mais tarde.'); }
  if (txt.indexOf('<nfeProc') < 0) throw new Error('A SEFAZ não devolveu o cupom. Guarde e tente mais tarde.');
  const doc = XmlService.parse(txt);
  const ns = XmlService.getNamespace('http://www.portalfiscal.inf.br/nfe');
  const raiz = doc.getRootElement();
  const nfe = raiz.getChild('NFe', ns);
  if (!nfe) {
    const err = raiz.getChildText('erro', ns);
    const e = new Error('A SEFAZ ainda não tem esse cupom' + (err ? ' (código ' + err + ')' : '') + '. Costuma aparecer em algumas horas, às vezes no dia seguinte. Guarde o cupom que o app tenta de novo.');
    e.pendente = true; throw e;
  }
  const inf = nfe.getChild('infNFe', ns);
  const emit = inf.getChild('emit', ns);
  const ide = inf.getChild('ide', ns);
  const tot = inf.getChild('total', ns).getChild('ICMSTot', ns);
  const linhas = inf.getChildren('det', ns).map(d => {
    const p = d.getChild('prod', ns);
    return {
      nomeCupom: p.getChildText('xProd', ns), qtd: num_(p.getChildText('qCom', ns)) || 1,
      un: String(p.getChildText('uCom', ns) || '').toUpperCase(),
      unit: num_(p.getChildText('vUnCom', ns)), total: num_(p.getChildText('vProd', ns)),
    };
  });
  const id = inf.getAttribute('Id');
  return {
    chave: (id ? id.getValue().replace(/^NFe/, '') : '') || chaveDaUrl_(url),
    mercado: nomeBonito_(emit.getChildText('xFant', ns) || emit.getChildText('xNome', ns)),
    data: String(ide.getChildText('dhEmi', ns) || '').slice(0, 10),
    total: num_(tot.getChildText('vNF', ns)),
    linhas: juntaRepetidos_(linhas),
  };
}

function juntaRepetidos_(linhas) {
  const m = {}; const out = [];
  linhas.forEach(l => {
    const k = normaliza_(l.nomeCupom) + '|' + l.un + '|' + l.unit;
    if (m[k]) { m[k].qtd += l.qtd; m[k].total += l.total; } else { m[k] = Object.assign({}, l); out.push(m[k]); }
  });
  return out;
}

function tokens_(s) { return normaliza_(s).split(' ').filter(t => t.length >= 2 && !/^\d/.test(t)); }

function pontua_(nomeLista, nomeCupom) {
  const tl = tokens_(nomeLista).filter(t => ['DE', 'DO', 'DA', 'EM', 'COM'].indexOf(t) < 0);
  const tc = tokens_(nomeCupom);
  if (!tl.length) return 0;
  let ok = 0;
  tl.forEach(t => {
    if (tc.some(c => c === t || (c.length >= 3 && t.indexOf(c) === 0) || (t.length >= 4 && c.indexOf(t.slice(0, 4)) === 0))) ok++;
  });
  const base = ok / tl.length;
  return base === 1 ? 1 + tl.length / 10 : base;
}

function adivinhaSecao_(nomeCupom) {
  const tc = tokens_(nomeCupom);
  for (let i = 0; i < PISTAS.length; i++) {
    const ps = PISTAS[i][1].split(' ');
    if (tc.some(c => ps.some(p => c === p || (p.length >= 4 && c.indexOf(p) === 0)))) return PISTAS[i][0];
  }
  return 'Outros';
}

function nomeBonito_(nome) {
  const s = String(nome || '').replace(/\b\d+[.,]?\d*\s?(KG|G|GR|ML|L|LT|UN|UND|CX|PCT)\b/gi, '')
    .replace(/\s+/g, ' ').trim().toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function unidadeCupom_(un) {
  un = String(un || '').toUpperCase();
  if (un === 'KG') return 'kg'; if (un === 'G' || un === 'GR') return 'g';
  if (un === 'L' || un === 'LT') return 'L'; if (un === 'ML') return 'ml';
  if (un === 'PCT' || un === 'PC') return 'pct'; if (un === 'CX') return 'cx'; if (un === 'DZ') return 'dz';
  return 'un';
}

function apelidos_() {
  const m = {};
  linhas_(ABA_APELIDOS, 2).forEach(r => { if (r[0]) m[r[0]] = String(r[1]); });
  return m;
}

// Passo 1: lê o cupom e sugere o cruzamento, sem gravar nada.
function lerCupom(url) {
  prepara_();
  let nota;
  try { nota = baixarNota_(url); }
  catch (e) { if (e.pendente) guardarCupom(url); throw e; }
  const compras = linhas_(ABA_COMPRAS, CAB_COMPRAS.length);
  nota.jaImportado = compras.some(r => r[7] && String(r[7]) === nota.chave);
  // Compra lançada pelo app no mesmo dia: o cupom pode substituir (valores exatos).
  const mesmoDia = compras.filter(r => r[6] === 'app' && dataTxt_(r[1]) === nota.data);
  nota.substituir = mesmoDia.length ? { id: String(mesmoDia[mesmoDia.length - 1][0]), total: num_(mesmoDia[mesmoDia.length - 1][3]), mercado: String(mesmoDia[mesmoDia.length - 1][2]) } : null;
  // Campo opcional (o app em cache ignora): a compra a substituir foi uma compra rápida.
  if (nota.substituir && comprasRapidas_().indexOf(nota.substituir.id) >= 0) nota.substituir.rapida = true;
  const itens = estado().itens;
  const ids = {}; itens.forEach(i => ids[i.id] = true);
  const ap = apelidos_();
  nota.linhas.forEach(l => {
    const k = normaliza_(l.nomeCupom);
    let alvo = ap[k] && ids[ap[k]] ? ap[k] : '';
    if (!alvo) {
      let melhor = 0;
      itens.forEach(i => { const p = pontua_(i.nome, l.nomeCupom); if (p >= 1 && p > melhor) { melhor = p; alvo = i.id; } });
    }
    l.itemId = alvo;
    l.secao = adivinhaSecao_(l.nomeCupom);
    l.nomeNovo = nomeBonito_(l.nomeCupom);
    l.unApp = unidadeCupom_(l.un);
  });
  nota.url = url;
  return nota;
}

// Passo 2: grava a compra do cupom no histórico.
// decisoes: [{nomeCupom, acao:'item'|'novo'|'so', itemId, nome, secao, qtd, un, unit, total}]
// opc: {substituirId, atualizarPadrao}
// Compra rápida: o cupom de uma compra rápida (a que ele substitui, ou a que está aberta quando não substitui nenhuma)
// atualiza só os preços. A quantidade de costume da lista do mês não muda, e item novo nasce com costume 0.
// A lista: o cupom que substitui uma compra já lançada não mexe na lista (ela é de outra compra); sem substituir,
// ele encerra a compra aberta com itens pegos. Numa compra rápida, só se algum item pego está no cupom.
function confirmarCupom(nota, decisoes, opc) {
  opc = opc || {};
  return comTrava_(() => {
    const compras = linhas_(ABA_COMPRAS, CAB_COMPRAS.length);
    if (nota.chave && compras.some(r => String(r[7]) === nota.chave)) throw new Error('Esse cupom já foi importado.');
    if (opc.substituirId) excluirCompra_(opc.substituirId);
    const sh = aba_(ABA); const ap = aba_(ABA_APELIDOS); const apMap = apelidos_();
    const cid = novoId_(); const data = nota.data || hoje_();
    const ordens = linhas_(ABA, CAB.length).map(r => num_(r[9])); let ord = ordens.length ? Math.max.apply(null, ordens) : 0;
    const rap = modoRapida_();   // compra rápida aberta: o que o cupom cria ou atualiza não entra nela
    const semPadrao = opc.substituirId ? comprasRapidas_().indexOf(String(opc.substituirId)) >= 0 : rap;
    const ci = [];
    decisoes.forEach(d => {
      let id = d.itemId || ''; let nome = d.nome || nomeBonito_(d.nomeCupom); let secao = d.secao;
      const un = UNIDADES.indexOf(d.un) >= 0 ? d.un : 'un';
      if (d.acao === 'novo') {
        id = novoId_();
        const pad = semPadrao ? 0 : (un === 'un' ? Math.max(1, Math.round(d.qtd)) : 1);
        sh.appendRow([id, SECOES.indexOf(secao) >= 0 ? secao : 'Outros', nome, pad, un, rap ? 0 : pad, false, '', '', ++ord, d.unit]);
      } else if (d.acao === 'item') {
        const l = linhaDe_(sh, id);
        if (l) {
          const r = sh.getRange(l, 1, 1, CAB.length).getValues()[0];
          nome = r[2]; secao = r[1];
          sh.getRange(l, C.preco).setValue(d.unit);
          if (opc.atualizarPadrao && !semPadrao) sh.getRange(l, C.padrao, 1, 3).setValues([[d.qtd, un, rap ? (r[5] === '' ? 0 : r[5]) : d.qtd]]);
        }
      } else { id = ''; secao = d.secao || adivinhaSecao_(d.nomeCupom); }
      if (id) { const k = normaliza_(d.nomeCupom); if (apMap[k] !== id) { ap.appendRow([k, id]); apMap[k] = id; } }
      ci.push([cid, data, id, nome, secao || 'Outros', d.qtd, un, d.unit, d.total]);
    });
    if (ci.length) aba_(ABA_CI).getRange(aba_(ABA_CI).getLastRow() + 1, 1, ci.length, CAB_CI.length).setValues(ci);
    anexaCompra_([cid, data, nota.mercado || '', nota.total, ci.length, quem_(), 'cupom', String(nota.chave || ''), new Date()]);
    removerPendente_(nota.url);
    // Se a compra ainda estava aberta na lista, o cupom a encerra (ver as regras acima da função).
    const pegos = linhas_(ABA, CAB.length).filter(r => r[0] && (r[6] === true || r[6] === 'TRUE'));
    let encerra = pegos.length > 0 && !opc.substituirId;
    if (encerra && rap) {
      const noCupom = {}; decisoes.forEach(d => { if (d.acao === 'item' && d.itemId) noCupom[String(d.itemId)] = true; });
      encerra = pegos.some(r => noCupom[String(r[0])]);
    }
    if (encerra) { reiniciar_(); fecharLista_(); }
  });
}

// Confere, no máximo a cada 20 minutos, se a SEFAZ já liberou os cupons guardados.
function verificarPendentes() {
  const l = pendentes_(); const agora = Date.now(); let mudou = false;
  l.forEach(p => {
    if (p.pronto || (p.checado && agora - p.checado < 20 * 60 * 1000)) return;
    p.checado = agora; mudou = true;
    try { baixarNota_(p.url); p.pronto = true; } catch (e) {}
  });
  if (mudou) { PropertiesService.getScriptProperties().setProperty('pendentes', JSON.stringify(l)); bump_(); }
  return estado();
}

// Cupons que a SEFAZ ainda não liberou ficam guardados para tentar depois.
function pendentes_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('pendentes') || '[]'); } catch (e) { return []; }
}
function guardarCupom(url) {
  url = String(url || '').trim();
  const ruim = erroDoLink_(url);
  if (ruim) throw new Error(ruim);
  const l = pendentes_(); const ch = chaveDaUrl_(url);
  if (!l.some(p => p.url === url || (ch && p.chave === ch))) l.push({ url: url, chave: ch, em: hoje_() });
  PropertiesService.getScriptProperties().setProperty('pendentes', JSON.stringify(l)); bump_();
  return estado();
}
function removerPendente_(url) {
  if (!url) return;
  const ch = chaveDaUrl_(url);
  const l = pendentes_().filter(p => p.url !== url && !(ch && p.chave === ch));
  PropertiesService.getScriptProperties().setProperty('pendentes', JSON.stringify(l));
}
function descartarPendente(url) { removerPendente_(url); bump_(); return estado(); }

// Conferência rápida (pode rodar pelo editor).
function conferir() {
  const e = estado();
  Logger.log(ss_().getSheets().map(s => s.getName() + ':' + s.getLastRow()).join(' | '));
  Logger.log(aba_(ABA).getRange(1, 1, 1, CAB.length).getValues()[0].join(','));
  Logger.log(e.itens.length + ' itens; ex.: ' + JSON.stringify(e.itens.slice(0, 3)));
}

// =====================================================================
// API JSON (app novo)
// =====================================================================
// O app manda POST com um JSON em texto:
//   { k:'<chave>', quem:'<nome>', acao:'sync'|'ping'|'historico'|'lerCupom'|'confirmarCupom'|'verificarPendentes',
//     v:<versão que o app tem>, ops:[...] }
// e recebe sempre JSON: { ok:true, v, ... } ou { ok:false, codigo:'chave'|'erro'|'pendente', erro:'...' }.

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  let r;
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    r = api_(req && typeof req === 'object' ? req : {});
  } catch (err) {
    r = { ok: false, codigo: 'erro', erro: msgErro_(err) };
  }
  return json_(r);
}

function msgErro_(err) {
  const m = String((err && err.message) || err || '');
  if (/lock|trava/i.test(m)) return 'O app está ocupado agora. Tente de novo.';
  if (/JSON|Unexpected/i.test(m)) return 'Pedido inválido.';
  return m || 'Algo deu errado. Tente de novo.';
}

function nomeApi_(q) {
  return String(q == null ? '' : q).replace(/\s+/g, ' ').trim().slice(0, 20).trim() || 'Alguém';
}

function verdade_(v) { return v === true || v === 'TRUE'; }

// Texto livre (nome, observação): aparado, sem "=" ou "+" na frente (a planilha leria como fórmula). Igual em app/js/ops.js.
function texto_(v, max) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().replace(/^[=+]+\s*/, '').slice(0, max).trim(); }

// As colunas do app novo já existem na aba Itens?
function temApi_() {
  const v = PropertiesService.getScriptProperties().getProperty('esquemaApi');
  return v === '1' || v === ESQ_API;
}

function garanteLinhas_(sh, ate) {
  const falta = ate - sh.getMaxRows();
  if (falta > 0) sh.insertRowsAfter(sh.getMaxRows(), falta);
}

// Nova linha na aba Compras. id, mercado, quem e a chave do cupom vão como TEXTO: sem isso a planilha
// transforma a chave de 44 dígitos em número (perde os dígitos) e "já foi importado" nunca funciona.
function anexaCompra_(linha) {
  const sc = aba_(ABA_COMPRAS); const l = sc.getLastRow() + 1;
  garanteLinhas_(sc, l);
  [1, 3, 6, 8].forEach(c => sc.getRange(l, c).setNumberFormat('@'));
  sc.getRange(l, 1, 1, CAB_COMPRAS.length).setValues([linha]);
}

function api_(req) {
  const props = PropertiesService.getScriptProperties().getProperties();
  const chave = props.chaveApi || '';
  if (!chave) return { ok: false, codigo: 'chave', erro: 'Rode gerarChave() no editor.' };
  if (String(req.k || '') !== chave) return { ok: false, codigo: 'chave', erro: 'Código de conexão inválido. Peça um código novo.' };
  QUEM_API = nomeApi_(req.quem);
  const acao = String(req.acao || '');

  if (acao === 'ping') return { ok: true, v: Number(props.versao || 0) };
  if (acao === 'sync') return apiSync_(req, props);

  if (acao === 'historico') {
    preparaApi_();
    const h = historico();
    return { ok: true, v: versao(), compras: h.compras, itens: h.itens };
  }
  if (acao === 'lerCupom') {
    preparaApi_();
    try { return { ok: true, v: versao(), nota: lerCupom(String(req.url || '')) }; }
    catch (err) {
      if (err && err.pendente) return { ok: false, codigo: 'pendente', erro: err.message, v: versao() };
      throw err;
    }
  }
  if (acao === 'confirmarCupom') {
    preparaApi_();
    const nota = req.nota || {};
    confirmarCupom(nota, Array.isArray(req.decisoes) ? req.decisoes : [], req.opc || {});
    atividade_([{ q: QUEM_API, t: 'finalizou', n: String(nota.mercado || '').slice(0, 40), em: Date.now() }]);
    const est = estadoApi_();
    return { ok: true, v: est.v, estado: est };
  }
  if (acao === 'verificarPendentes') {
    preparaApi_();
    verificarPendentes();
    const est = estadoApi_();
    return { ok: true, v: est.v, estado: est };
  }
  return { ok: false, codigo: 'erro', erro: 'Atualize o app: ele pediu algo que o servidor não conhece.' };
}

// ---------- Estrutura (colunas novas) ----------

// Acrescenta 'obs' e 'falta' no fim da aba Itens e põe as colunas de texto livre em formato texto.
// Roda uma vez só por versão do esquema ('1' = só as colunas; '2' = também os formatos de texto).
const ESQ_API = '2';
function preparaApi_() {
  prepara_();
  const p = PropertiesService.getScriptProperties();
  if (p.getProperty('esquemaApi') === ESQ_API) return;
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    if (p.getProperty('esquemaApi') === ESQ_API) return;
    const sh = aba_(ABA);
    const falta = NCOL - sh.getMaxColumns();
    if (falta > 0) sh.insertColumnsAfter(sh.getMaxColumns(), falta);
    const cab = sh.getRange(1, 1, 1, NCOL).getValues()[0];
    if (cab[I.obs] !== 'obs' || cab[I.falta] !== 'falta') sh.getRange(1, CAB.length + 1, 1, 2).setValues([['obs', 'falta']]);
    // Os ids agora também nascem no celular: guardados como texto, para a planilha
    // não transformar "00123456" ou "12e45678" em número. O mesmo vale para o texto livre
    // (nome, quem pegou, observação, mercado, chave do cupom): "1/2" viraria data, "5,50" número, "=x" fórmula.
    textoPuro_(ABA, COLS_TEXTO.map(c => c + 1)); textoPuro_(ABA_COMPRAS, [1, 3, 6, 8]); textoPuro_(ABA_CI, [1, 3, 4]); textoPuro_(ABA_APELIDOS, [2]);
    p.setProperty('esquemaApi', ESQ_API);
    SpreadsheetApp.flush();
    bump_();
  } finally { lock.releaseLock(); }
}

// Colunas da aba Itens (base 0) que guardam texto: id, nome, quem pegou e observação.
const COLS_TEXTO = [I.id, I.nome, I.por, I.obs];

function textoPuro_(nome, cols) {
  try {
    const s = aba_(nome); if (!s) return;
    cols.forEach(c => s.getRange(1, c, s.getMaxRows(), 1).setNumberFormat('@'));
  } catch (e) {}
}

// ---------- Estado para o app novo ----------

function itemApi_(r) {
  const q = r[I.quando];
  return {
    id: String(r[I.id]), secao: SECOES.indexOf(r[I.secao]) >= 0 ? r[I.secao] : 'Outros', nome: String(r[I.nome]),
    padrao: num_(r[I.padrao]), un: r[I.un] || 'un',
    qtd: r[I.qtd] === '' ? num_(r[I.padrao]) : num_(r[I.qtd]),
    pego: verdade_(r[I.pego]), por: String(r[I.por] || ''),
    quando: q instanceof Date ? q.getTime() : (q ? (Number(q) || null) : null),
    ordem: num_(r[I.ordem]), preco: r[I.preco] === '' || r[I.preco] == null ? null : num_(r[I.preco]),
    obs: String(r[I.obs] == null ? '' : r[I.obs]), falta: verdade_(r[I.falta]),
  };
}

function temId_(r) { return r[0] !== '' && r[0] != null; }

function lista_(txt) {
  try { const l = JSON.parse(txt || '[]'); return Array.isArray(l) ? l : []; } catch (e) { return []; }
}

// A ordem das seções é a dos corredores do mercado, escolhida pelo casal.
function secoesOrdem_(txt) {
  const out = [];
  lista_(txt).forEach(s => { if (SECOES.indexOf(s) >= 0 && out.indexOf(s) < 0) out.push(s); });
  SECOES.forEach(s => { if (out.indexOf(s) < 0) out.push(s); });
  return out;
}

// linhas: a aba Itens já lida (opcional). pres: presença já calculada (opcional).
// vFixo: a versão a que 'linhas' corresponde (lidas dentro da trava). Sem ele, a versão das Properties.
function estadoApi_(linhas, pres, vFixo) {
  preparaApi_();
  const p = PropertiesService.getScriptProperties().getProperties();
  const itens = (linhas || linhas_(ABA, NCOL)).filter(temId_).map(itemApi_);
  itens.sort((a, b) => a.ordem - b.ordem);
  const comp = linhas_(ABA_COMPRAS, CAB_COMPRAS.length).filter(temId_);
  const u = comp.length ? comp[comp.length - 1] : null;
  return {
    v: vFixo || Number(p.versao || 0), itens: itens, secoes: secoesOrdem_(p.secoesOrdem), unidades: UNIDADES, pistas: PISTAS,
    aberta: p.lista ? p.lista !== 'fechada' : (!comp.length || itens.some(i => i.pego)),
    // 'rapida' = compra rápida (só o que foi posto nela; o resto fica com qtd 0). App antigo em cache ignora o campo.
    modo: p.listaModo === 'rapida' ? 'rapida' : 'completa',
    ultima: u ? { data: dataTxt_(u[1]), mercado: String(u[2]), total: num_(u[3]), itens: num_(u[4]), origem: u[6] || 'app' } : null,
    mercados: mercados_(comp), pendentes: lista_(p.pendentes),
    atividade: lista_(p.atividade), presenca: pres || presenca_('', p.pessoas),
  };
}

// ---------- Presença e atividade ----------

// Marca que 'quem' está com o app aberto e devolve quem apareceu nos últimos 10 minutos.
// Só usa o cache (rápido): é chamado a cada poucos segundos.
function presenca_(quem, pessoasTxt) {
  const cache = CacheService.getScriptCache(); const agora = Date.now();
  let nomes = lista_(pessoasTxt).map(String);
  if (quem && nomes.indexOf(quem) < 0) {
    nomes.push(quem); nomes = nomes.slice(-8);
    PropertiesService.getScriptProperties().setProperty('pessoas', JSON.stringify(nomes));
  }
  const r = {};
  try {
    if (quem) cache.put('pres:' + quem, String(agora), 600);
    const outros = nomes.filter(n => n !== quem);
    if (outros.length) {
      const g = cache.getAll(outros.map(n => 'pres:' + n)) || {};
      outros.forEach(n => { const t = Number(g['pres:' + n]); if (t && agora - t < 600000) r[n] = t; });
    }
  } catch (e) {}
  if (quem) r[quem] = agora;
  return r;
}

// novos: do mais antigo para o mais recente. Guardado do mais recente para o mais antigo, no máximo 30.
function atividade_(novos) {
  if (!novos || !novos.length) return;
  const p = PropertiesService.getScriptProperties();
  const l = novos.slice().reverse().concat(lista_(p.getProperty('atividade'))).slice(0, 30);
  p.setProperty('atividade', JSON.stringify(l));
}

// ---------- Sincronia ----------

function curto_(id) {
  const s = String(id || '');
  return (s.replace(/[^0-9a-f]/gi, '').slice(0, 8) || s.replace(/[^0-9a-z]/gi, '').slice(0, 8)).toLowerCase();
}

function apiSync_(req, props) {
  const quem = QUEM_API;
  const pres = presenca_(quem, props.pessoas);
  const ops = (Array.isArray(req.ops) ? req.ops : []).filter(o => o && typeof o === 'object').slice(0, 200);
  const vCli = Number(req.v);

  // Consulta de rotina: nada a enviar e nada novo. Não abre a planilha.
  if (!ops.length && props.esquemaApi === ESQ_API && vCli === Number(props.versao || 0)) {
    return { ok: true, v: vCli, presenca: pres };
  }
  if (!ops.length) {
    const est = estadoApi_(null, pres);
    return { ok: true, v: est.v, estado: est, feitos: [], avisos: [], presenca: pres };
  }

  preparaApi_();
  const feitos = []; const avisos = []; let aplicou = 0; let vNovo = 0; let t;
  const lock = LockService.getScriptLock(); lock.waitLock(15000);
  try {
    const p = PropertiesService.getScriptProperties();
    const vistos = String(p.getProperty('opsVistas') || '').split(',').filter(String);
    const mapa = {}; vistos.forEach(x => { mapa[x] = true; });
    t = tabela_();
    const x = { t: t, quem: quem, avisos: avisos, ativ: [], agora: new Date() };
    ops.forEach(op => {
      const id = String(op.id || ''); const c = curto_(id);
      if (c && mapa[c]) { feitos.push(id); return; }            // já aplicada antes (reenvio)
      try { aplicaOp_(op, x); } catch (err) {}                  // op que falha não derruba o lote
      aplicou++; feitos.push(id);
      if (c) { vistos.push(c); mapa[c] = true; }
    });
    if (aplicou) {
      gravaTabela_(t);
      // Efetiva a escrita ANTES de subir a versão e de soltar a trava: sem isso a próxima execução
      // (o outro celular) pode ler a aba antiga e regravar por cima.
      SpreadsheetApp.flush();
      p.setProperty('opsVistas', vistos.slice(-300).join(','));
      atividade_(x.ativ);
      vNovo = bump_();
    }
  } finally { lock.releaseLock(); }

  // Com ops aplicadas, o estado sai das linhas lidas dentro da trava e leva a versão DAQUELE momento.
  // Se o outro celular já gravou depois, este fica com a versão antiga e o próximo poll busca o resto.
  const v = aplicou ? vNovo : versao();
  const r = { ok: true, v: v, feitos: feitos, avisos: avisos, presenca: pres };
  if (aplicou || vCli !== v) {
    r.estado = estadoApi_(aplicou ? t.linhas : null, pres, aplicou ? vNovo : 0);
    r.v = r.estado.v;
  }
  return r;
}

// A aba Itens inteira na memória: lê uma vez, mexe, grava uma vez.
function tabela_() {
  const sh = aba_(ABA); const n = Math.max(sh.getLastRow() - 1, 0);
  return { sh: sh, linhas: n ? sh.getRange(2, 1, n, NCOL).getValues() : [], n0: n, de: -1, ate: -1, encolheu: false };
}
function suja_(t, i) { if (t.de < 0 || i < t.de) t.de = i; if (i > t.ate) t.ate = i; }
function sujaTudo_(t) { if (t.linhas.length) { t.de = 0; t.ate = t.linhas.length - 1; } }
function idx_(t, id) {
  id = String(id == null ? '' : id); if (!id) return -1;
  for (let i = 0; i < t.linhas.length; i++) if (String(t.linhas[i][0]) === id) return i;
  return -1;
}
function gravaTabela_(t) {
  if (t.encolheu) sujaTudo_(t);
  if (t.de >= 0) {
    const n = t.ate - t.de + 1;
    garanteLinhas_(t.sh, 1 + t.de + n);
    // Texto livre fica como texto (linhas novas não herdam o formato da coluna).
    COLS_TEXTO.forEach(c => t.sh.getRange(2 + t.de, c + 1, n, 1).setNumberFormat('@'));
    t.sh.getRange(2 + t.de, 1, n, NCOL).setValues(t.linhas.slice(t.de, t.ate + 1));
  }
  if (t.n0 > t.linhas.length) t.sh.getRange(2 + t.linhas.length, 1, t.n0 - t.linhas.length, NCOL).clearContent();
}

// Nada pego, quantidade de costume, sem observação e sem "não tinha".
function reiniciaMem_(t) {
  t.linhas.forEach(r => {
    if (!temId_(r)) return;
    r[I.qtd] = r[I.padrao]; r[I.pego] = false; r[I.por] = ''; r[I.quando] = ''; r[I.obs] = ''; r[I.falta] = false;
  });
  sujaTudo_(t);
}

// Compra rápida: ninguém "precisa desta vez" até a pessoa pôr o item na compra.
function zeraQtdMem_(t) { t.linhas.forEach(r => { if (temId_(r)) r[I.qtd] = 0; }); sujaTudo_(t); }

// Retrato da compra em andamento (igual a retratoDaCompra em app/js/ops.js): só os itens fora do ponto de partida do modo.
function retratoMem_(t, rap) {
  const itens = [];
  t.linhas.forEach(r => {
    if (!temId_(r)) return;
    const pad = num_(r[I.padrao]); const q = r[I.qtd] === '' ? pad : num_(r[I.qtd]);
    const pego = verdade_(r[I.pego]); const falta = verdade_(r[I.falta]); const obs = String(r[I.obs] == null ? '' : r[I.obs]);
    if (q === (rap ? 0 : pad) && !pego && !obs && !falta) return;
    const qd = r[I.quando];
    itens.push({ id: String(r[I.id]), qtd: q, pego: pego, por: String(r[I.por] || ''), quando: qd instanceof Date ? qd.getTime() : (Number(qd) || null), obs: obs, falta: falta });
  });
  return { modo: rap ? 'rapida' : 'completa', itens: itens };
}
// O retrato tirado pelo servidor na hora de cada 'fecharLista' fica 1 h no cache, com o id da op como chave.
function guardaRetrato_(c, o) { try { CacheService.getScriptCache().put('retrato:' + c, JSON.stringify(o), 3600); } catch (e) {} }
function pegaRetrato_(c) {
  try { const v = CacheService.getScriptCache().get('retrato:' + c); const o = v ? JSON.parse(v) : null; return o && typeof o === 'object' ? o : null; } catch (e) { return null; }
}

// A lista está aberta? Mesma conta de estadoApi_, com as linhas já lidas.
function abertaMem_(t) {
  const v = PropertiesService.getScriptProperties().getProperty('lista');
  if (v) return v !== 'fechada';
  return !linhas_(ABA_COMPRAS, 1).filter(temId_).length || t.linhas.some(r => temId_(r) && verdade_(r[I.pego]));
}

function idLimpo_(s) { return String(s == null ? '' : s).replace(/[^0-9a-zA-Z]/g, '').slice(0, 16); }

function aplicaOp_(op, x) {
  const t = x.t; const tipo = String(op.t || ''); const P = PropertiesService.getScriptProperties();
  const i = idx_(t, op.item); const r = i >= 0 ? t.linhas[i] : null;
  const exige = () => { if (!r) throw new Error('Esse item não existe mais.'); };
  const ativ = (acao, nome) => x.ativ.push({ q: x.quem, t: acao, n: String(nome || '').slice(0, 40), em: Date.now() });

  switch (tipo) {
    case 'marcar': {
      exige();
      const pego = verdade_(r[I.pego]);
      if (op.valor) {
        // Pego por outra pessoa, ou pego sem dono (marcado pelo app antigo): não troca o dono, avisa.
        if (pego && r[I.por] !== x.quem) {
          x.avisos.push({ op: String(op.id || ''), item: String(r[I.id]), msg: (r[I.por] || 'Alguém') + ' já tinha pegado ' + r[I.nome] + '.' });
          return;
        }
        if (pego) return;
        // Fora da compra (quantidade 0: outra lista foi aberta e a tela de quem marcou estava atrasada): não marca, avisa.
        if ((r[I.qtd] === '' ? num_(r[I.padrao]) : num_(r[I.qtd])) <= 0) {
          x.avisos.push({ op: String(op.id || ''), item: String(r[I.id]), msg: r[I.nome] + ' não está nesta compra.' });
          return;
        }
        r[I.pego] = true; r[I.por] = x.quem; r[I.quando] = x.agora; r[I.falta] = false;
        ativ('pegou', r[I.nome]);
      } else {
        if (!pego) return;
        r[I.pego] = false; r[I.por] = ''; r[I.quando] = x.agora;
        ativ('soltou', r[I.nome]);
      }
      suja_(t, i); return;
    }
    case 'falta': {
      exige();
      if (op.valor) {
        r[I.falta] = true; r[I.pego] = false; r[I.por] = ''; r[I.quando] = x.agora;
        ativ('faltou', r[I.nome]);
      } else r[I.falta] = false;
      suja_(t, i); return;
    }
    case 'ajustar': {
      exige();
      if (op.qtd != null && op.qtd !== '') {
        const q = Math.max(0, num_(op.qtd)); r[I.qtd] = q;
        if (q <= 0) { r[I.pego] = false; r[I.por] = ''; }
      }
      if ('preco' in op) r[I.preco] = op.preco === null || op.preco === '' ? '' : num_(op.preco);
      if (op.obs != null) r[I.obs] = texto_(op.obs, 80);
      suja_(t, i); return;
    }
    case 'salvarItem': {
      const d = op.d || {};
      const nome = texto_(d.nome, 60);
      if (!nome) throw new Error('Escreva o nome do item.');
      const secao = SECOES.indexOf(d.secao) >= 0 ? d.secao : 'Outros';
      const un = UNIDADES.indexOf(d.un) >= 0 ? d.un : 'un';
      const padrao = Math.max(0, num_(d.padrao));
      if (r) {
        r[I.secao] = secao; r[I.nome] = nome; r[I.padrao] = padrao; r[I.un] = un;
        if (d.qtd != null && d.qtd !== '') { r[I.qtd] = Math.max(0, num_(d.qtd)); if (r[I.qtd] <= 0) { r[I.pego] = false; r[I.por] = ''; } }
        if ('preco' in d) r[I.preco] = d.preco === '' || d.preco == null ? '' : num_(d.preco);
        if (d.obs != null) r[I.obs] = texto_(d.obs, 80);
        suja_(t, i);
      } else {
        let ord = 0; t.linhas.forEach(l => { ord = Math.max(ord, num_(l[I.ordem])); });
        const qtd = d.qtd == null || d.qtd === '' ? padrao : Math.max(0, num_(d.qtd));
        t.linhas.push([idLimpo_(op.item) || novoId_(), secao, nome, padrao, un, qtd, false, '', '', ord + 1,
          d.preco === '' || d.preco == null ? '' : num_(d.preco), texto_(d.obs, 80), false]);
        suja_(t, t.linhas.length - 1);
        ativ('adicionou', nome);
      }
      return;
    }
    case 'remover': {
      exige();
      ativ('removeu', r[I.nome]);
      t.linhas.splice(i, 1); t.encolheu = true;
      return;
    }
    // abrirLista — campos opcionais (app antigo não manda nenhum e abre a lista do mês, zerada):
    //   modo:'rapida'  → compra rápida: tudo reiniciado e com quantidade 0; só entra o que a pessoa puser.
    //   manter:true    → "trazer a lista do mês" para a compra rápida aberta: o que está na compra (qtd > 0) fica como
    //                    está, pego ou não; o resto volta à quantidade de costume. Só vale com uma compra rápida aberta:
    //                    se a op chega depois de a compra ter sido finalizada, fechada ou trocada, não faz nada.
    case 'abrirLista': {
      const rap = op.modo === 'rapida';
      if (!rap && op.manter) {
        if (!abertaMem_(t) || !modoRapida_()) return;
        t.linhas.forEach(l => {
          if (!temId_(l)) return;
          const q = l[I.qtd] === '' ? num_(l[I.padrao]) : num_(l[I.qtd]);
          if (q > 0) return;
          l[I.qtd] = l[I.padrao]; l[I.pego] = false; l[I.por] = ''; l[I.quando] = ''; l[I.obs] = ''; l[I.falta] = false;
        });
        sujaTudo_(t);
        ativ('abriu', 'lista do mês');
        P.deleteProperty('listaModo');
        return;
      } else {
        reiniciaMem_(t);
        if (rap) zeraQtdMem_(t);
        ativ('abriu', rap ? 'compra rápida' : '');
      }
      P.setProperty('lista', 'aberta');
      if (rap) P.setProperty('listaModo', 'rapida'); else P.deleteProperty('listaModo');
      return;
    }
    // fecharLista guarda o retrato do que estava na planilha (ou que a lista já estava fechada), para o 'restaurar'.
    case 'fecharLista': {
      const c = curto_(op.id);
      if (c) guardaRetrato_(c, abertaMem_(t) ? retratoMem_(t, modoRapida_()) : { fechada: true });
      reiniciaMem_(t); fecharLista_(); ativ('fechou', ''); return;
    }
    // Numa compra rápida, limpar esvazia a compra; não traz a lista do mês.
    case 'limpar': reiniciaMem_(t); if (modoRapida_()) zeraQtdMem_(t); return;
    // restaurar — o "Desfazer" de fechar a lista: reabre e devolve a compra como estava.
    //   {t:'restaurar', de:'<id da op fecharLista>', modo:'completa'|'rapida', itens:[{id, qtd, pego, por, quando, obs, falta}]}
    // Com 'de' (opcional), vale o retrato que o SERVIDOR tirou naquele fecharLista, e não o do aparelho: assim o que o
    // outro celular fez enquanto este estava sem internet (ou com a tela atrasada) não se perde. Se aquele fecharLista
    // já encontrou a lista fechada (o outro finalizou ou fechou antes), o restaurar não faz nada. Sem 'de', ou com o
    // retrato do servidor vencido, valem 'modo' e 'itens' da op.
    // 'itens' traz só o que estava diferente do ponto de partida do modo (quantidade de costume, ou 0 na compra rápida).
    // Só vale com a lista FECHADA: se alguém já abriu outra no meio-tempo (ou a op chega repetida), não mexe em nada.
    case 'restaurar': {
      if (abertaMem_(t)) return;
      let foto = op; const de = curto_(op.de);
      if (de) {
        const g = pegaRetrato_(de);
        if (g && g.fechada) return;
        if (g) { foto = g; try { CacheService.getScriptCache().remove('retrato:' + de); } catch (err) {} }
      }
      const rap = foto.modo === 'rapida';
      reiniciaMem_(t);
      if (rap) zeraQtdMem_(t);
      (Array.isArray(foto.itens) ? foto.itens : []).slice(0, 500).forEach(d => {
        if (!d || typeof d !== 'object') return;
        const k = idx_(t, d.id); if (k < 0) return;
        const l = t.linhas[k];
        const q = d.qtd == null || d.qtd === '' ? (rap ? 0 : num_(l[I.padrao])) : Math.max(0, num_(d.qtd));
        const pego = d.pego === true && q > 0;
        const ms = Number(d.quando);
        l[I.qtd] = q; l[I.pego] = pego;
        l[I.por] = pego ? String(d.por == null ? '' : d.por).replace(/\s+/g, ' ').trim().slice(0, 20).trim() : '';
        l[I.quando] = ms > 0 ? new Date(ms) : '';
        l[I.obs] = texto_(d.obs, 80);
        l[I.falta] = d.falta === true && !pego;
      });
      P.setProperty('lista', 'aberta');
      if (rap) P.setProperty('listaModo', 'rapida'); else P.deleteProperty('listaModo');
      ativ('reabriu', '');
      return;
    }
    case 'finalizar': {
      const cid = idLimpo_(op.compra) || novoId_();
      if (linhas_(ABA_COMPRAS, 1).some(c => String(c[0]) === cid)) return;
      const info = op.info || {};
      const itens = t.linhas.filter(l => temId_(l) && verdade_(l[I.pego]) && !verdade_(l[I.falta]) && (l[I.qtd] === '' ? num_(l[I.padrao]) : num_(l[I.qtd])) > 0);
      if (!itens.length) {
        x.avisos.push({ op: String(op.id || ''), item: '', msg: 'Nenhum item foi marcado como pego.' });
        return;
      }
      const data = /^\d{4}-\d{2}-\d{2}$/.test(info.data) ? info.data : hoje_();
      const ci = itens.map(l => {
        const q = l[I.qtd] === '' ? num_(l[I.padrao]) : num_(l[I.qtd]); const unit = l[I.preco] === '' || l[I.preco] == null ? '' : num_(l[I.preco]);
        return [cid, data, l[I.id], l[I.nome], l[I.secao], q, l[I.un] || 'un', unit, unit === '' ? '' : Math.round(q * unit * 100) / 100];
      });
      const soma = ci.reduce((s, l) => s + (l[8] === '' ? 0 : l[8]), 0);
      const total = info.total === '' || info.total == null ? soma : num_(info.total);
      const mercado = String(info.mercado || '').trim().slice(0, 60);
      const sci = aba_(ABA_CI);
      sci.getRange(sci.getLastRow() + 1, 1, ci.length, CAB_CI.length).setValues(ci);
      anexaCompra_([cid, data, mercado, Math.round(total * 100) / 100, ci.length, x.quem, 'app', '', new Date()]);
      if (modoRapida_()) anotaCompraRapida_(cid);
      reiniciaMem_(t); fecharLista_();
      ativ('finalizou', mercado);
      return;
    }
    case 'excluirCompra': if (op.compra) excluirCompra_(String(op.compra)); return;
    case 'guardarCupom': {
      const url = String(op.url || '').trim(); if (!url || erroDoLink_(url)) return;   // só link da SEFAZ-PE fica guardado
      const l = pendentes_(); const ch = chaveDaUrl_(url);
      if (!l.some(p => p.url === url || (ch && p.chave === ch))) l.push({ url: url, chave: ch, em: hoje_() });
      P.setProperty('pendentes', JSON.stringify(l));
      return;
    }
    case 'descartarPendente': removerPendente_(String(op.url || '')); return;
    case 'secoes': {
      const ordem = secoesOrdem_(JSON.stringify(Array.isArray(op.ordem) ? op.ordem : []));
      P.setProperty('secoesOrdem', JSON.stringify(ordem));
      return;
    }
  }
  throw new Error('Operação desconhecida.');
}

// ---------- Chave de conexão (rodar pelo editor) ----------

// Cria a chave (se ainda não existe) e mostra o código que o casal cola no app.
function gerarChave() {
  const p = PropertiesService.getScriptProperties();
  let k = p.getProperty('chaveApi');
  if (!k) { k = Utilities.getUuid().replace(/-/g, ''); p.setProperty('chaveApi', k); }
  mostraConexao_(k);   // o código sai só no registro do editor; a função não devolve nada a quem chamou
}

// Gera outra chave. Os celulares precisam colar o código novo.
function trocarChave() {
  const k = Utilities.getUuid().replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('chaveApi', k);
  mostraConexao_(k);
}

function mostraConexao_(k) {
  let u = '';
  try { u = ScriptApp.getService().getUrl() || ''; } catch (e) {}
  const codigo = Utilities.base64EncodeWebSafe(JSON.stringify({ u: u, k: k }), Utilities.Charset.UTF_8).replace(/=+$/, '');
  Logger.log('Chave: ' + k);
  Logger.log('URL do app da web: ' + (u || '(implante como app da web primeiro e rode de novo)'));
  if (/\/dev$/.test(u)) Logger.log('Atenção: essa URL termina em /dev (teste). Use a da implantação, que termina em /exec.');
  Logger.log('Código de conexão (cole no app, ou abra o app com #c=<código> no fim do link):');
  Logger.log(codigo);
  if (u) Logger.log('App antigo (se ainda usar): ' + u + '?k=' + k);
}
