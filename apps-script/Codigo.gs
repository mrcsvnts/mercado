// Lista do Mercado (versão 8)
// A planilha vinculada guarda tudo. Cada casa (cada família) tem as suas quatro abas:
//   Itens       → a lista fixa da casa (o que costumam comprar) + o estado da compra em andamento
//   Compras     → cada compra finalizada (pelo app ou pelo cupom fiscal)
//   CompraItens → os produtos de cada compra, com quantidade e preço
//   Apelidos    → nome do produto no cupom → item da lista (o app aprende a cada cupom)
// A casa do dono da planilha (casa "0") usa as abas sem sufixo. As outras usam o sufixo "_<id>" (Itens_k7qp3m).
//
// O app (PWA) fala por doPost com JSON — veja "API JSON". O doGet não entrega página nenhuma.
// Só doGet, doPost e as funções de editor (no fim do arquivo) têm nome sem "_" no fim: o resto não roda de fora.
// Para ligar a casa do dono: rode gerarChave() pelo editor e cole no app o código que aparece no registro.

// Alvo das funções de editor (apagarCasa, conviteDeSocorro, trocarChave, criarCasaPeloEditor).
// Edite aqui, salve e rode a função. Elas não recebem argumento e não devolvem nada: só escrevem no registro.
const ALVO_ID = '';     // id da casa (6 letras e números), como aparece em listarCasas(). Vazio = a casa do dono.
const ALVO_NOME = '';   // nome da lista que criarCasaPeloEditor() vai criar

const ABA = 'Itens';
const CAB = ['id', 'secao', 'nome', 'padrao', 'un', 'qtd', 'pego', 'por', 'quando', 'ordem', 'preco'];
// As duas últimas colunas ('obs' e 'falta') entraram depois, no fim.
const CAB_API = CAB.concat(['obs', 'falta']);
const NCOL = CAB_API.length;
const I = {}; CAB_API.forEach((k, i) => I[k] = i);           // índice (base 0) de cada campo na linha lida
let QUEM_API = '';                                           // nome de quem chamou pela API
const ABA_COMPRAS = 'Compras';
// 'tipo' = 'mes' | 'rapida' (vazio nas compras antigas: o app decide pelo tamanho da compra).
// 'hist' = true no cupom antigo que entrou "só no histórico" (não vira a "última compra" da tela inicial).
// 'resumo' = JSON pequeno com o resumo da compra na hora de finalizar (ver resumoMem_). Entrou depois, no fim: a
// aba que ainda não tem a coluna ganha a coluna e o título na primeira compra gravada (anexaCompra_).
const CAB_COMPRAS = ['id', 'data', 'mercado', 'total', 'itens', 'por', 'origem', 'chave', 'criadoEm', 'tipo', 'hist', 'resumo'];
const C_RESUMO = CAB_COMPRAS.length - 1;
const ABA_CI = 'CompraItens';
// 'orig' = nome do produto como veio no cupom (traz o tamanho da embalagem e deixa religar o que ficou "só no histórico").
const CAB_CI = ['compraId', 'data', 'itemId', 'nome', 'secao', 'qtd', 'un', 'unit', 'total', 'orig'];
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
  if (e && e.parameter && e.parameter.api) {
    const c = cab_();
    return json_({ ok: true, app: 'mercado', v: Number((c ? c.v : loja_().getProperty('versao')) || 0) });
  }
  return ContentService.createTextOutput('Mercado');
}

// =====================================================================
// Casas: contexto, cabeçalho e travas
// =====================================================================

// A casa desta execução. Toda aba, Property e chave de cache sai daqui; nenhuma função recebe nome de aba de fora.
const CASA0 = { id: '0', suf: '', pre: '' };
let CASA = CASA0;
const RE_CASA = /^[a-z2-9]{6}$/;
const RE_IDEM = /^[A-Za-z0-9]{16,40}$/;
const RE_TOKEN = /^(0|[a-z2-9]{6})-([0-9a-f]{32})$/;
const RE_COD = /^[A-HJKMNP-Z2-9]{6}$/;
const LETRAS_CASA = 'abcdefghjkmnpqrstuvwxyz23456789';
const LETRAS_COD = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

// Limites. Valem também na casa do dono, menos os três do histórico e o teto de cupons por hora (ver abaixo).
const MAX_CASAS = 40;            // 4 abas por casa: 164 abas, sob o teto de 200 da planilha
const MAX_CASAS_DIA = 5;
const RESERVA_MS = 10 * 60 * 1000;   // criação que não terminou em 10 minutos é reserva morta
const MAX_LOJA = 400000;         // BYTES de Properties (o teto do Google é 500 KB); acima disso não se cria casa
const MAX_ITENS = 400;
const MAX_PENDENTES = 8;
const MAX_PEND_LETRAS = 2000;    // soma do tamanho dos links guardados na espera (igual em app/js/ops.js)
const MAX_ATIV_BYTES = 3000;     // tamanho da Property 'atividade'
const MAX_PESSOAS = 8;
const MAX_APARELHOS = 10;        // por convite, do começo ao fim (renovar o convite não devolve vagas)
// Orçamento de Properties: cada casa cabe em cerca de 10 KB no pior caso (cabeçalho 2, atividade 3, pendentes 3,
// opsVistas 1,4, convite 0,7), qualquer que seja o texto que o aparelho mande. 41 casas ficam sob os 500 KB.
// Histórico das casas criadas pelo app (a do dono não tem teto: a planilha é dele). Passou do teto, saem as compras
// mais antigas (podaHist_). Com isso cada casa cabe em cerca de 90 mil células, e as 40 sob os 10 milhões da planilha.
const MAX_COMPRAS = 600;
const MAX_CI = 6000;
const MAX_APELIDOS = 2000;
const MAX_CUPONS_HORA = 10;      // cupons gravados por hora, por casa criada pelo app
const MAX_TENT = 30;             // tentativas de código curto por hora (todas as casas juntas: o servidor não vê IP)
const VALE_MS = 7 * 86400000;    // validade do convite, contada da última vez que alguém abriu "Convidar"

function casa_(id) {
  id = String(id);
  if (id === '0') return CASA0;
  if (!RE_CASA.test(id)) throw new Error('Casa inválida.');
  return { id: id, suf: '_' + id, pre: id + ':' };
}
function ck_(n) { return CASA.id + ':' + n; }                 // chave de cache desta casa
function loja_() { return PropertiesService.getScriptProperties(); }
function cache_() { return CacheService.getScriptCache(); }
function erro_(codigo, msg) { return { ok: false, codigo: codigo, erro: msg }; }
function segredo_() { return Utilities.getUuid().replace(/-/g, ''); }

// Tamanho do texto em bytes (UTF-8): é assim que as Properties são medidas aqui. "ç" vale 2, "中" vale 3.
function bytes_(s) {
  s = String(s); let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1; else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++; }
    else n += 3;
  }
  return n;
}

// n caracteres sorteados de 'letras' (31 letras: sem viés, descartando os bytes que sobram).
function sorteia_(letras, n) {
  let out = '';
  while (out.length < n) {
    const h = Utilities.getUuid().replace(/-/g, '');
    for (let i = 0; i + 1 < h.length && out.length < n; i += 2) {
      if (i === 12 || i === 16) continue;                     // bytes do UUID que não são sorteados
      const b = parseInt(h.substr(i, 2), 16);
      if (b < 248) out += letras.charAt(b % 31);
    }
  }
  return out;
}

// Idas à SEFAZ por casa e por dia, contadas no cabeçalho ('sef': {d, n, p}), com a trava: o contador dura o dia inteiro
// (o cache guarda por 6 horas no máximo) e não depende de o cache lembrar. 'n' = leituras pedidas pela pessoa (lerCupom);
// 'p' = conferências dos cupons guardados (verificarPendentes). A cota de UrlFetch é do script inteiro, de todas as casas.
// Pede 'quantas' e devolve quantas a casa ainda pode fazer hoje (já descontadas).
const MAX_SEFAZ_DIA = { n: 30, p: 60 };
function reservaSefaz_(tipo, quantas) {
  let dadas = 0;
  comTravaCasa_(() => {
    const c = cab_(); const hoje = hoje_();
    const s = c.sef && c.sef.d === hoje ? { d: hoje, n: Number(c.sef.n) || 0, p: Number(c.sef.p) || 0 } : { d: hoje, n: 0, p: 0 };
    dadas = Math.max(0, Math.min(Number(quantas) || 0, MAX_SEFAZ_DIA[tipo] - s[tipo]));
    if (dadas) { s[tipo] += dadas; mudaCab_('sef', s); }
  }, 15000);
  return dadas;
}

// Soma 1 num contador do cache e devolve o total.
function conta_(chave, seg) {
  const c = cache_(); let n = 1;
  try { n = Number(c.get(chave) || 0) + 1; c.put(chave, String(n), seg); } catch (e) {}
  return n;
}

// ---------- Cabeçalho da casa (Property 'cab') ----------
// Um JSON pequeno com tudo o que o poll precisa: k (segredo), v (versão), hv (versão do histórico), esq e esqApi
// (esquemas), lista, modo, rap (compras rápidas), sec (ordem das seções), pes (pessoas), nome, visto (dia da última
// escrita), em (criação), trocas ({d, n}: trocas de chave do dia) e ab ({i, q, em}: a abertura da lista, ver abertura_).
// Só é gravado dentro da trava de casa (comTravaCasa_). Fora dela é lido do cache ('H:<id>', 60 s).
const CAMPOS_CAB = {
  chaveApi: 'k', versao: 'v', histV: 'hv', esquema: 'esq', esquemaApi: 'esqApi', lista: 'lista', listaModo: 'modo',
  comprasRapidas: 'rap', secoesOrdem: 'sec', pessoas: 'pes', nomeCasa: 'nome',
};
let CABS = {};          // memória da execução: id da casa → { o: cabeçalho, txt: texto como está na Property }
let TRAVADO = false;    // esta execução está com a trava de casa?

function cab_() {
  const id = CASA.id; const m = CABS[id];
  if (m) return m.o;
  const st = loja_(); const nome = CASA.pre + 'cab';
  let txt = null;
  if (TRAVADO) txt = st.getProperty(nome);
  else {
    const cache = cache_(); const kc = 'H:' + id;
    try { txt = cache.get(kc); } catch (e) {}
    if (txt === '-') { CABS[id] = { o: null, txt: null }; return null; }   // casa que não existe: nem lê Property
    if (!txt) {
      txt = st.getProperty(nome);
      if (txt != null) {
        // Guarda no cache e confere de novo: se alguém gravou no meio (troca de chave, por exemplo), o que foi
        // para o cache já nasceu velho e é jogado fora. Compara o texto inteiro, não só a versão.
        try { cache.put(kc, txt, 60); } catch (e) {}
        const agora = st.getProperty(nome);
        if (agora !== txt) { try { cache.remove(kc); } catch (e) {} txt = agora; }
      }
      if (txt == null && id !== '0') { try { cache.put(kc, '-', 60); } catch (e) {} }
    }
  }
  let o = null;
  if (txt != null) { try { o = JSON.parse(txt); } catch (e) { o = null; } }
  if (!o || typeof o !== 'object') { o = null; txt = null; }
  if (!o && TRAVADO && id === '0') o = migraCasa0_();
  CABS[id] = { o: o, txt: txt };
  return o;
}

// A casa do dono nasceu antes do cabeçalho: na primeira vez, ele é montado com as Properties antigas.
// Elas ficam onde estão, como cópia, e não são mais lidas (desfazerCab() copia de volta, se um dia precisar).
function migraCasa0_() {
  const st = loja_(); const o = {};
  const k = st.getProperty('chaveApi'); if (k) o.k = String(k);
  o.v = Number(st.getProperty('versao') || 0); o.hv = Number(st.getProperty('histV') || 0);
  [['esquema', 'esq'], ['esquemaApi', 'esqApi'], ['lista', 'lista'], ['listaModo', 'modo'], ['comprasRapidas', 'rap']].forEach(par => {
    const v = st.getProperty(par[0]); if (v != null && v !== '') o[par[1]] = String(v);
  });
  const sec = lista_(st.getProperty('secoesOrdem')); if (sec.length) o.sec = sec.map(String);
  o.pes = lista_(st.getProperty('pessoas')).map(String).slice(-MAX_PESSOAS);
  return o;
}

function mudaCab_(campo, valor) {
  if (!TRAVADO) throw new Error('Erro interno: cabeçalho da casa alterado sem exclusividade.');
  const c = cab_();
  if (!c) throw new Error('Esta lista não existe mais.');
  if (valor == null) delete c[campo]; else c[campo] = valor;
}

function gravaCab_() {
  const m = CABS[CASA.id]; if (!m || !m.o) return;
  const txt = JSON.stringify(m.o);
  if (txt === m.txt) return;
  loja_().setProperty(CASA.pre + 'cab', txt);
  m.txt = txt;
  try { cache_().remove('H:' + CASA.id); } catch (e) {}
}

// As Properties desta casa. Os nomes de CAMPOS_CAB são campos do cabeçalho (texto, como sempre foram); qualquer outro
// nome é uma Property de verdade, com o prefixo da casa. Nunca lê a loja inteira.
function props_() {
  const txt = (f, v) => (v == null ? null : (f === 'sec' || f === 'pes' ? JSON.stringify(v) : String(v)));
  const P = {
    getProperty: function (n) {
      const f = CAMPOS_CAB[n];
      if (!f) return loja_().getProperty(CASA.pre + n);
      const c = cab_(); return c ? txt(f, c[f]) : null;
    },
    setProperty: function (n, v) {
      const f = CAMPOS_CAB[n];
      if (!f) { loja_().setProperty(CASA.pre + n, String(v)); return P; }
      mudaCab_(f, f === 'v' || f === 'hv' ? Number(v) || 0 : (f === 'sec' || f === 'pes' ? lista_(v).map(String) : String(v)));
      return P;
    },
    deleteProperty: function (n) {
      const f = CAMPOS_CAB[n];
      if (f) mudaCab_(f, null); else loja_().deleteProperty(CASA.pre + n);
      return P;
    },
    getProperties: function () {
      const c = cab_() || {}; const o = {};
      Object.keys(CAMPOS_CAB).forEach(n => { const v = txt(CAMPOS_CAB[n], c[CAMPOS_CAB[n]]); if (v != null) o[n] = v; });
      return o;
    },
  };
  return P;
}

// ---------- Travas ----------
// Trava de casa = a trava de script. Só para gravar dados de uma casa, e só é pega por quem já provou a chave
// (ou por 'entrar', depois de o convite conferir). Toda seção travada passa por aqui:
// pega a trava, relê o cabeçalho, roda fn, efetiva a planilha, grava o cabeçalho se mudou e solta.
// tentar = true: não espera além de esperaMs (lança erro de "trava" se não conseguir).
function comTravaCasa_(fn, esperaMs, tentar) {
  if (TRAVADO) return fn();
  const lock = LockService.getScriptLock();
  if (tentar) { if (!lock.tryLock(esperaMs)) throw new Error('trava ocupada'); } else lock.waitLock(esperaMs || 15000);
  TRAVADO = true;
  delete CABS[CASA.id];
  try {
    let r; let certo = false;
    try { r = fn(); certo = true; }
    finally {
      // Planilha antes do cabeçalho: ninguém lê "versão nova" com a planilha ainda antiga.
      try { SpreadsheetApp.flush(); } catch (e) { if (certo) throw e; }
      efetivaHist_();
      gravaCab_();
    }
    return r;
  } finally { TRAVADO = false; lock.releaseLock(); }
}

// Trava pública = a trava de usuário. Como o app da web roda como o dono, ela é uma segunda trava global, separada da
// de script: protege o contador de tentativas de código e o registro de casas, e um estranho sem convite nunca segura
// a trava que o sync usa. Sempre tryLock, e seções de poucos milissegundos.
// Plano B (se, no Google de verdade, a trava de usuário não se comportar assim): troque para false.
const TRAVA_PUB_PROPRIA = true;
function comTravaPub_(ms, fn) {
  if (!TRAVA_PUB_PROPRIA && TRAVADO) return { ok: true, r: fn() };
  const lock = TRAVA_PUB_PROPRIA ? LockService.getUserLock() : LockService.getScriptLock();
  if (!lock.tryLock(TRAVA_PUB_PROPRIA ? ms : Math.min(ms, 1500))) return { ok: false };
  try { return { ok: true, r: fn() }; } finally { lock.releaseLock(); }
}

// ---------- Estrutura da planilha ----------

function ss_() { return SpreadsheetApp.getActive(); }
function aba_(nome) { return ss_().getSheetByName(nome + CASA.suf); }

function criaAba_(nome, cab) {
  const s = ss_().insertSheet(nome + CASA.suf);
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

// Cria o que falta e converte a planilha das versões anteriores, sem perder itens. Só a casa do dono passa por aqui:
// as outras já nascem no formato final (montaCasa_).
function prepara_() {
  if (CASA.id !== '0') return;
  const p = props_();
  if (p.getProperty('esquema') === '3' && aba_(ABA)) return;
  comTravaCasa_(() => {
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
  }, 20000);
}

function novoId_() { return Utilities.getUuid().slice(0, 8); }

// Sobe a versão da casa (só na memória: o cabeçalho é gravado ao sair da trava) e anota o dia da escrita.
function bump_() {
  const v = Number(cab_().v || 0) + 1;
  mudaCab_('v', v); mudaCab_('visto', hoje_());
  return v;
}

function versao_() { const c = cab_(); return c ? Number(c.v || 0) : 0; }

function num_(v) { const n = Number(v); return isNaN(n) ? 0 : n; }
function hoje_() { return Utilities.formatDate(new Date(), 'America/Recife', 'yyyy-MM-dd'); }
function dataTxt_(v) { return v instanceof Date ? Utilities.formatDate(v, 'America/Recife', 'yyyy-MM-dd') : String(v || '').slice(0, 10); }

// Lê até 'ncol' colunas. Aba que ainda não tem as colunas mais novas devolve as que faltam vazias.
function linhas_(nome, ncol) {
  const s = aba_(nome);
  if (!s || s.getLastRow() < 2) return [];
  const tem = Math.min(ncol, s.getMaxColumns());
  const v = s.getRange(2, 1, s.getLastRow() - 1, tem).getValues();
  if (tem < ncol) v.forEach(r => { while (r.length < ncol) r.push(''); });
  return v;
}

function garanteColunas_(sh, n) {
  const falta = n - sh.getMaxColumns();
  if (falta > 0) sh.insertColumnsAfter(sh.getMaxColumns(), falta);
}

// Dias de 'a' até 'b' (datas 'aaaa-mm-dd').
function diasEntre_(a, b) {
  return Math.round((Date.parse(String(b) + 'T00:00:00Z') - Date.parse(String(a) + 'T00:00:00Z')) / 86400000);
}

// Versão do HISTÓRICO (Property 'histV'): só sobe quando Compras/CompraItens mudam. Vai no estado como 'hv';
// o app busca o histórico de novo (e refaz as sugestões de quantidade) só quando ela muda.
// Quem muda o histórico só ANOTA (bumpHist_); a Property sobe depois do flush da planilha (efetivaHist_), para ninguém
// ler "versão nova" com a planilha ainda antiga. Uma execução sobe a versão no máximo uma vez.
let HIST_MUDOU = false;
function bumpHist_() { HIST_MUDOU = true; }
function efetivaHist_() {
  if (!HIST_MUDOU) return;
  HIST_MUDOU = false;
  mudaCab_('hv', Number(cab_().hv || 0) + 1);
}

// A "última compra" da tela inicial: a última linha da aba que não é cupom antigo guardado só no histórico.
function ultimaCompra_(comp) {
  for (let i = comp.length - 1; i >= 0; i--) if (comp[i][0] !== '' && comp[i][0] != null && !(comp[i][10] === true || comp[i][10] === 'TRUE')) return comp[i];
  return null;
}

// Tipo gravado de uma compra ('mes' | 'rapida' | ''). Compras de antes da coluna 'tipo': vale a Property comprasRapidas.
function tipoDaLinha_(r, rapidas) {
  if (r[9] === 'mes' || r[9] === 'rapida') return r[9];
  return (rapidas || comprasRapidas_()).indexOf(String(r[0])) >= 0 ? 'rapida' : '';
}

// Palpite para compra sem tipo: compra do mês é a grande. Mesma regra de tipoDaCompra em app/js/sugestao.js.
function palpiteTipo_(nLinhas) {
  const nCostume = linhas_(ABA, CAB.length).filter(r => r[0] && num_(r[3]) > 0).length;
  return nLinhas >= Math.max(8, 0.4 * nCostume) ? 'mes' : 'rapida';
}

function linhaDe_(sh, id) {
  const ids = sh.getRange(2, 1, Math.max(sh.getLastRow() - 1, 1), 1).getValues();
  for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 2;
  return 0;
}

// Seção que grava na casa: roda fn com a trava e sobe a versão (se fn não lançar erro).
function comTrava_(fn) {
  prepara_();
  return comTravaCasa_(() => { const r = fn(); bump_(); return r; }, 15000);
}

// ---------- Estado da lista ----------

// Lista fechada depois de finalizar; abre de novo com o que a casa costuma comprar.
// Fechar também encerra a "compra rápida" (campo 'modo'): a próxima lista nasce normal.
function fecharLista_() { const p = props_(); p.setProperty('lista', 'fechada'); p.deleteProperty('listaModo'); }
// Compra rápida em andamento? (a lista começa vazia e só entra o que a pessoa põe; ver 'abrirLista' em aplicaOp_)
function modoRapida_() { return props_().getProperty('listaModo') === 'rapida'; }
// Ids das últimas compras finalizadas como compra rápida (campo 'rap', no máximo 12).
// O cupom que substitui uma delas atualiza preços, mas não a quantidade de costume da lista do mês.
function comprasRapidas_() { return String(props_().getProperty('comprasRapidas') || '').split(',').filter(String); }
function anotaCompraRapida_(id) {
  props_().setProperty('comprasRapidas', comprasRapidas_().concat([String(id)]).slice(-12).join(','));
}

function mercados_(comp) {
  const m = {}; comp.forEach(r => { if (r[2]) m[r[2]] = (m[r[2]] || 0) + 1; });
  return Object.keys(m).sort((a, b) => m[b] - m[a]);
}

// ---------- Histórico ----------

function historico_() {
  prepara_();
  // A versão é lida ANTES dos dados: se o outro celular mudar o histórico no meio da leitura, a resposta sai com a
  // versão antiga e o app busca de novo (o contrário deixaria a cópia velha marcada como em dia).
  const hv = Number((cab_() || {}).hv || 0);
  const compras = linhas_(ABA_COMPRAS, CAB_COMPRAS.length).filter(r => r[0]).map(r => {
    const c = {
      id: String(r[0]), data: dataTxt_(r[1]), mercado: String(r[2] || ''), total: num_(r[3]),
      itens: num_(r[4]), por: r[5] || '', origem: r[6] || 'app',
    };
    const res = resumoDaLinha_(r); if (res) c.resumo = res;   // campo opcional (o app em cache ignora)
    return c;
  });
  const itens = linhas_(ABA_CI, CAB_CI.length).filter(r => r[0]).map(r => {
    const x = {
      c: String(r[0]), d: dataTxt_(r[1]), i: String(r[2] || ''), n: String(r[3]), s: r[4] || 'Outros',
      q: num_(r[5]), u: r[6] || 'un', p: r[7] === '' ? null : num_(r[7]), t: r[8] === '' ? null : num_(r[8]),
    };
    if (r[9] !== '' && r[9] != null) x.o = String(r[9]);   // nome no cupom (campo opcional)
    return x;
  });
  compras.sort((a, b) => a.data < b.data ? 1 : a.data > b.data ? -1 : 0);
  // Campos a mais (o app em cache ignora): o tipo de cada compra que tem tipo gravado e a versão do histórico.
  const rapidas = comprasRapidas_(); const tipos = {};
  linhas_(ABA_COMPRAS, CAB_COMPRAS.length).forEach(r => { if (!r[0]) return; const t = tipoDaLinha_(r, rapidas); if (t) tipos[String(r[0])] = t; });
  return { compras: compras, itens: itens, tipos: tipos, hv: hv };
}

// Tira a compra do histórico. Os itens dela saem numa escrita só (não uma chamada à planilha por linha).
function excluirCompra_(id) {
  id = String(id);
  const comp = aba_(ABA_COMPRAS); const l = linhaDe_(comp, id); if (l) comp.deleteRow(l);
  const ci = aba_(ABA_CI);
  const v = linhas_(ABA_CI, CAB_CI.length); const fica = v.filter(r => String(r[0]) !== id);
  if (fica.length < v.length) {
    garanteColunas_(ci, CAB_CI.length);
    if (fica.length) ci.getRange(2, 1, fica.length, CAB_CI.length).setValues(fica);
    ci.getRange(2 + fica.length, 1, v.length - fica.length, CAB_CI.length).clearContent();
  }
  bumpHist_();
}

// Regrava uma aba de histórico com as linhas que ficam (as de cima) e limpa o que sobrou embaixo.
function regrava_(sh, antes, fica, ncol) {
  garanteColunas_(sh, ncol);
  if (fica.length) sh.getRange(2, 1, fica.length, ncol).setValues(fica);
  if (antes > fica.length) sh.getRange(2 + fica.length, 1, antes - fica.length, ncol).clearContent();
}

// Teto do histórico das casas criadas pelo app (chamar com a trava, depois de gravar uma compra). Passou de
// MAX_COMPRAS compras ou de MAX_CI produtos, saem as compras mais antigas (pela data) até sobrar 90% do teto.
// 'manter' = a compra que acabou de entrar, que nunca sai. A casa do dono não tem teto.
function podaHist_(manter) {
  if (CASA.id === '0') return;
  const sc = aba_(ABA_COMPRAS); const sci = aba_(ABA_CI);
  if (sc.getLastRow() - 1 <= MAX_COMPRAS && sci.getLastRow() - 1 <= MAX_CI) return;
  const comp = linhas_(ABA_COMPRAS, CAB_COMPRAS.length); const ci = linhas_(ABA_CI, CAB_CI.length);
  const porCompra = {}; let nci = 0;
  ci.forEach(r => { if (!temId_(r)) return; nci++; porCompra[String(r[0])] = (porCompra[String(r[0])] || 0) + 1; });
  let nc = comp.filter(temId_).length;
  const velhas = comp.map((r, i) => ({ id: String(r[0]), d: dataTxt_(r[1]), i: i }))
    .filter(x => x.id && x.id !== String(manter))
    .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.i - b.i));
  const sai = {};
  for (let k = 0; k < velhas.length && (nc > 0.9 * MAX_COMPRAS || nci > 0.9 * MAX_CI); k++) {
    sai[velhas[k].id] = true; nc--; nci -= porCompra[velhas[k].id] || 0;
  }
  regrava_(sc, comp.length, comp.filter(r => temId_(r) && !sai[String(r[0])]), CAB_COMPRAS.length);
  regrava_(sci, ci.length, ci.filter(r => temId_(r) && !sai[String(r[0])]), CAB_CI.length);
  bumpHist_();
}

// O mesmo para os apelidos (nome no cupom → item): ficam os aprendidos por último.
function podaApelidos_() {
  if (CASA.id === '0') return;
  const ap = aba_(ABA_APELIDOS);
  if (ap.getLastRow() - 1 <= MAX_APELIDOS) return;
  const v = linhas_(ABA_APELIDOS, 2);
  regrava_(ap, v.length, v.filter(temId_).slice(-Math.floor(0.9 * MAX_APELIDOS)), 2);
}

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
  if (String(url || '').trim().length > 400) return 'Isso não parece o link do QR do cupom.';
  // O link do QR só tem letras, números e sinais comuns. Fora disso (acento, aspas, barra invertida) não é ele.
  if (/[^\x20-\x7e]|["\\]/.test(String(url || '').trim())) return 'Isso não parece o link do QR do cupom.';
  const m = String(url || '').trim().match(/^https?:\/\/([^\/?#:@\s\\]+)(?::\d+)?(?:[\/?#]|$)/i);
  if (!m) return 'Isso não parece o link do QR do cupom.';
  if (!/(^|\.)sefaz\.pe\.gov\.br$/i.test(m[1])) return 'Por enquanto o app só lê cupom de Pernambuco (SEFAZ-PE).';
  return '';
}

function baixarNota_(url) {
  url = String(url || '').trim();
  const ruim = erroDoLink_(url);
  if (ruim) throw new Error(ruim);
  // Cada falha leva o 'motivo' (vai na resposta de lerCupom, para o app oferecer "Importar arquivo da nota"):
  //   'fora' = a SEFAZ não respondeu ou respondeu outra coisa; 'bloqueio' = o site pediu "não sou um robô" (ou recusou o
  //   acesso); 'contingencia' / 'ausente' = a SEFAZ respondeu, mas ainda não tem a nota.
  const falha = (motivo, msg) => { const e = new Error(msg); e.motivo = motivo; return e; };
  let txt; let cod = 200;
  try {
    const resp = UrlFetchApp.fetch(urlSegura_(url), { muteHttpExceptions: true, followRedirects: true });
    try { cod = Number(resp.getResponseCode()) || 200; } catch (e2) {}
    txt = String(resp.getContentText('UTF-8') || '');
  } catch (e) { throw falha('fora', 'A SEFAZ não respondeu agora. Guarde o cupom e tente mais tarde, ou baixe a nota no site da SEFAZ e toque em "Importar arquivo da nota".'); }
  if (txt.indexOf('<nfeProc') < 0) {
    if (cod === 403 || cod === 429 || /captcha|n[ãa]o\s+sou\s+(?:um\s+)?rob[ôo]|robot/i.test(txt.slice(0, 200000))) {
      throw falha('bloqueio', 'A SEFAZ bloqueou a consulta automática (o site pediu para provar que não é um robô). Baixe a nota no site da SEFAZ e toque em "Importar arquivo da nota".');
    }
    throw falha('fora', 'A SEFAZ não devolveu o cupom agora. Guarde e tente mais tarde, ou baixe a nota no site da SEFAZ e toque em "Importar arquivo da nota".');
  }
  let doc;
  try { doc = XmlService.parse(txt); }
  catch (e) { throw falha('fora', 'A SEFAZ devolveu o cupom com defeito. Tente mais tarde, ou baixe a nota no site da SEFAZ e toque em "Importar arquivo da nota".'); }
  const ns = XmlService.getNamespace('http://www.portalfiscal.inf.br/nfe');
  const raiz = doc.getRootElement();
  const nfe = raiz.getChild('NFe', ns);
  if (!nfe) {
    const err = raiz.getChildText('erro', ns);
    // Nota em contingência (o mercado emitiu sem conexão com a SEFAZ): a chave diz, e é o caso que mais demora.
    const cont = contingencia_(chaveDaUrl_(url));
    const e = falha(cont ? 'contingencia' : 'ausente', (cont
      ? 'Esse cupom saiu em contingência: o mercado estava sem conexão com a SEFAZ e ainda não mandou a nota' + (err ? ' (código ' + err + ')' : '') + '. Pode levar até o dia seguinte.'
      : 'A SEFAZ ainda não tem esse cupom' + (err ? ' (código ' + err + ')' : '') + '. Costuma aparecer em algumas horas, às vezes no dia seguinte.')
      + ' Guarde o cupom que o app tenta de novo. Se a nota já aparece no site da SEFAZ, baixe e toque em "Importar arquivo da nota".');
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
  // Alguns mercados mandam a unidade com número colado ("KG0001", "UN0001"): vale só a parte em letras.
  un = String(un || '').toUpperCase().replace(/[^A-Z]/g, '');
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
function lerCupom_(url) {
  prepara_();
  // No máximo 30 leituras por dia por casa (só conta o que vai mesmo à SEFAZ).
  if (!erroDoLink_(url) && !reservaSefaz_('n', 1)) throw new Error('Muitos cupons lidos hoje. Tente de novo amanhã.');
  let nota;
  try { nota = baixarNota_(url); }
  catch (e) {
    // Cupom de meses atrás que a SEFAZ não devolve: não adianta guardar "para tentar depois" (erro 'velho').
    if (!erroDoLink_(url) && chaveVelha_(chaveDaUrl_(url))) {
      const v = new Error((e.pendente ? 'A SEFAZ não devolveu esse cupom. Ele é de meses atrás e pode não estar mais disponível para consulta.'
        : e.motivo === 'bloqueio' ? 'A SEFAZ bloqueou a consulta automática desse cupom. Ele é de meses atrás, então o app não guarda para depois.'
          : 'Não consegui buscar esse cupom na SEFAZ agora. Ele é de meses atrás, então o app não guarda para depois: tente ler de novo mais tarde.')
        + ' Se você tem o arquivo da nota, toque em "Importar arquivo da nota".');
      v.velho = true; v.motivo = e.motivo || 'fora'; throw v;
    }
    if (e.pendente) guardarCupom_(url);
    throw e;
  }
  return cruzaNota_(nota, url);
}

// Com a nota lida (da SEFAZ ou de um arquivo): confere a data, procura duplicata e compra a substituir, e cruza os
// produtos com a lista. Não grava nada. 'url' = o link do QR ('' na nota que veio de arquivo).
function cruzaNota_(nota, url) {
  // Nota com mais produtos que o teto (MAX_NOTA_LINHAS): ficam os primeiros, e 'cortados' (campo opcional, que o app
  // em cache ignora) diz quantos ficaram de fora, para a conferência avisar. O total continua sendo o da nota inteira.
  // Vale para a nota lida de arquivo (que já chega contada) e para a que veio da consulta pelo QR.
  let cortados = Math.max(0, Math.floor(Number(nota.cortados) || 0));
  if (nota.linhas.length > MAX_NOTA_LINHAS) { cortados += nota.linhas.length - MAX_NOTA_LINHAS; nota.linhas = nota.linhas.slice(0, MAX_NOTA_LINHAS); }
  if (cortados > 0) nota.cortados = cortados; else delete nota.cortados;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nota.data) || nota.data > hoje_()) nota.data = hoje_();
  const compras = linhas_(ABA_COMPRAS, CAB_COMPRAS.length);
  nota.jaImportado = !!nota.chave && compras.some(r => r[7] && String(r[7]) === nota.chave);
  // Campos opcionais (o app em cache ignora). 'antiga': cupom de mais de 3 dias, que entra só no histórico
  // (ver confirmarCupom_; calculado mais abaixo, depois de cruzar os produtos com a lista).
  // 'tipo': palpite de compra do mês ou rápida. 'parecida': já existe um cupom desse dia com o mesmo valor.
  nota.tipo = palpiteTipo_(nota.linhas.length);
  nota.parecida = !nota.jaImportado && compras.some(r => r[6] === 'cupom' && dataTxt_(r[1]) === nota.data && Math.abs(num_(r[3]) - nota.total) < 0.005);
  // Compra lançada pelo app no mesmo dia: o cupom pode substituir (valores exatos).
  // Sem nenhuma no mesmo dia, vale a de um dia vizinho (até 3 dias) com o valor quase igual: é a mesma ida ao mercado,
  // finalizada no app com outra data. Sem isso as duas ficariam no histórico e o consumo contaria em dobro.
  const doApp = compras.filter(r => r[6] === 'app');
  const mesmoDia = doApp.filter(r => dataTxt_(r[1]) === nota.data);
  let alvo = mesmoDia.length ? mesmoDia[mesmoDia.length - 1] : null;
  if (!alvo) {
    let melhor = null;
    doApp.forEach(r => {
      const dd = Math.abs(diasEntre_(dataTxt_(r[1]), nota.data)); const dv = Math.abs(num_(r[3]) - nota.total);
      if (!(dd <= 3) || dv > Math.max(1, 0.05 * nota.total)) return;
      if (!melhor || dd < melhor.dd || (dd === melhor.dd && dv < melhor.dv)) melhor = { r: r, dd: dd, dv: dv };
    });
    if (melhor) alvo = melhor.r;
  }
  // 'data' (campo opcional): o dia da compra a substituir, que pode não ser o do cupom.
  nota.substituir = alvo ? { id: String(alvo[0]), total: num_(alvo[3]), mercado: String(alvo[2]), data: dataTxt_(alvo[1]) } : null;
  // Campo opcional (o app em cache ignora): a compra a substituir foi uma compra rápida.
  if (alvo && tipoDaLinha_(alvo) === 'rapida') nota.substituir.rapida = true;
  const itens = linhas_(ABA, CAB.length).filter(temId_).map(r => ({ id: String(r[0]), nome: String(r[2]) }));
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
  const noCupom = {}; nota.linhas.forEach(l => { if (l.itemId) noCupom[l.itemId] = true; });
  nota.antiga = antiga_(nota.data) && !cupomDaCompraAberta_(nota.data, noCupom);
  nota.url = url;
  return nota;
}

// ---------- Nota importada de arquivo (XML da NFC-e/NF-e, página salva ou texto colado) ----------
// A pessoa baixa a nota no site da SEFAZ e o app manda o conteúdo (ação 'lerNota'). Tudo aqui trata o conteúdo como
// texto qualquer, vindo de fora: nada é executado nem buscado, o XML não passa pelo XmlService (nenhuma entidade
// externa é resolvida; arquivo com DOCTYPE ou ENTITY é recusado) e todo campo tem tamanho máximo. O que sai daqui
// ainda passa pelos filtros de confirmarCupom_ antes de chegar à planilha.
const MAX_NOTA_LETRAS = 190000;   // o pedido inteiro tem teto de 200.000 (doPost): o app enxuga o arquivo antes de mandar
const MAX_NOTA_LINHAS = 300;      // produtos lidos de uma nota
const MAX_NOTAS_HORA = 60;        // leituras de arquivo por hora, por casa

function erroNota_(msg) { const e = new Error(msg); e.nota = true; return e; }
const MSG_NOTA_SEM_ITENS = 'Não achei os produtos nesse arquivo. Baixe a nota no site da SEFAZ (arquivo XML), ou copie a página inteira da nota e cole aqui.';

// Número de nota: "27.9000" (XML), "27,90" ou "1.234,56" (página). Nunca negativo nem absurdo.
function numNota_(v) {
  let s = String(v == null ? '' : v).replace(/[^\d.,]/g, '').slice(0, 20);
  if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(/,/, '.').replace(/,/g, '');
  else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  const n = Number(s);
  return isFinite(n) && n > 0 && n < 1e7 ? n : 0;
}

// Só as entidades de texto mais comuns e as numéricas. Uma passada só: "&amp;lt;" vira "&lt;", e para aí.
const ENT_NOTA = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ordm: 'º', ordf: 'ª', aacute: 'á', agrave: 'à', acirc: 'â',
  atilde: 'ã', ccedil: 'ç', eacute: 'é', ecirc: 'ê', iacute: 'í', oacute: 'ó', ocirc: 'ô', otilde: 'õ', uacute: 'ú', uuml: 'ü',
};
function semEnt_(s) {
  return String(s).replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (t, e) => {
    if (e.charAt(0) === '#') {
      const c = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return c > 31 && c < 0x110000 && !(c >= 0xd800 && c <= 0xdfff) ? String.fromCodePoint(c) : ' ';
    }
    if (Object.prototype.hasOwnProperty.call(ENT_NOTA, e)) return ENT_NOTA[e];
    const k = e.toLowerCase();
    return k.length > 4 && e.charAt(0) !== k.charAt(0) && Object.prototype.hasOwnProperty.call(ENT_NOTA, k) ? ENT_NOTA[k].toUpperCase() : t;
  });
}
function limpoNota_(s, max) { return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim(); }

// Os leitores abaixo andam pelo texto uma vez só, do começo ao fim (nada de busca que recomeça a cada "<"): um
// arquivo montado para dar trabalho custa o mesmo que uma nota de verdade do mesmo tamanho.

// Troca cada trecho que vai de 'ini' até 'fim' (textos fixos, em minúsculas) por fn(miolo). Trecho que abre e não
// fecha fica como está. semCaixa: acha <SCRIPT> como <script>.
function trocaEntre_(txt, ini, fim, fn, semCaixa) {
  const base = semCaixa ? txt.replace(/[A-Z]/g, c => c.toLowerCase()) : txt;   // mesma posição de cada letra
  let p = base.indexOf(ini); if (p < 0) return txt;
  let out = ''; let de = 0;
  while (p >= 0) {
    const f = base.indexOf(fim, p + ini.length); if (f < 0) break;
    out += txt.slice(de, p) + fn(txt.slice(p + ini.length, f));
    de = f + fim.length; p = base.indexOf(ini, de);
  }
  return out + txt.slice(de);
}

// A primeira tag <nome> a partir da posição 'de' (com ou sem prefixo, como <nfe:xProd>): {c: conteúdo, fim: posição
// logo depois do fechamento}, ou null se não há (ou se abre e não fecha).
function tagXmlEm_(txt, nome, de) {
  const ra = new RegExp('<(?:[\\w.-]{1,20}:)?' + nome + '(?:\\s[^<>]{0,300})?>', 'g'); ra.lastIndex = de || 0;
  if (!ra.exec(txt)) return null;
  const rf = new RegExp('</(?:[\\w.-]{1,20}:)?' + nome + '\\s{0,20}>', 'g'); rf.lastIndex = ra.lastIndex;
  const f = rf.exec(txt);
  return f ? { c: txt.slice(ra.lastIndex, f.index), fim: rf.lastIndex } : null;
}
function tagXml_(txt, nome) { const r = tagXmlEm_(txt, nome, 0); return r ? r.c : ''; }
function textoXml_(txt, nome, max) { return limpoNota_(semEnt_(tagXml_(txt, nome).slice(0, 600).replace(/<[^<>]*>/g, ' ')), max); }

// Dígito verificador da chave de 44 dígitos (módulo 11, pesos de 2 a 9 da direita para a esquerda).
function chaveConfere_(ch) {
  if (!/^\d{44}$/.test(ch)) return false;
  let soma = 0; let peso = 2;
  for (let i = 42; i >= 0; i--) { soma += Number(ch.charAt(i)) * peso; peso = peso === 9 ? 2 : peso + 1; }
  const dv = 11 - (soma % 11);
  return Number(ch.charAt(43)) === (dv >= 10 ? 0 : dv);
}

// XML da NFC-e ou da NF-e: <nfeProc> com <NFe> dentro, ou só o <NFe>. Lê por tags, sem montar árvore.
function lerXmlNota_(txt) {
  if (/<!DOCTYPE|<!ENTITY/i.test(txt)) throw erroNota_('Esse arquivo não é a nota da SEFAZ. Baixe a nota de novo (arquivo XML).');
  txt = trocaEntre_(trocaEntre_(txt, '<!--', '-->', () => ''), '<?', '?>', () => '');
  txt = trocaEntre_(txt, '<![cdata[', ']]>', c => c.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'), true);
  const inf = tagXml_(txt, 'infNFe');
  if (!inf) throw erroNota_(MSG_NOTA_SEM_ITENS);
  const linhas = [];
  let m; let pos = 0; let voltas = 0; let fora = 0;
  while (voltas++ < 40 * MAX_NOTA_LINHAS && (m = tagXmlEm_(inf, 'det', pos))) {
    pos = m.fim;
    const p = tagXml_(m.c, 'prod') || m.c;
    const nome = textoXml_(p, 'xProd', 120); if (!nome) continue;
    if (linhas.length >= MAX_NOTA_LINHAS) { fora++; continue; }   // passou do teto: só conta, para avisar
    const qtd = numNota_(textoXml_(p, 'qCom', 20)) || 1;
    let total = numNota_(textoXml_(p, 'vProd', 20)); let unit = numNota_(textoXml_(p, 'vUnCom', 20));
    if (!unit && total) unit = Math.round(total / qtd * 10000) / 10000;
    if (!total && unit) total = Math.round(qtd * unit * 100) / 100;
    linhas.push({ nomeCupom: nome, qtd: qtd, un: textoXml_(p, 'uCom', 6).toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^([A-Z]+)\d+$/, '$1'), unit: unit, total: total });
  }
  const mi = /<(?:[\w.-]{1,20}:)?infNFe\s[^<>]{0,300}?\bId\s{0,5}=\s{0,5}["']\s{0,5}(?:NFe)?(\d{44})\s{0,5}["']/.exec(txt);
  const ch = textoXml_(txt, 'chNFe', 60).replace(/\D/g, '');
  const emit = tagXml_(inf, 'emit'); const ide = tagXml_(inf, 'ide');
  const soma = linhas.reduce((t, l) => t + l.total, 0);
  return {
    chave: mi ? mi[1] : (ch.length === 44 ? ch : ''),
    mercado: nomeBonito_(textoXml_(emit, 'xFant', 80) || textoXml_(emit, 'xNome', 80)).slice(0, 60),
    data: (textoXml_(ide, 'dhEmi', 40) || textoXml_(ide, 'dEmi', 40)).slice(0, 10),
    total: numNota_(textoXml_(tagXml_(tagXml_(inf, 'total'), 'ICMSTot'), 'vNF', 20)) || Math.round(soma * 100) / 100,
    linhas: juntaRepetidos_(linhas), cortados: fora,
  };
}

// Página de consulta da nota (salva em HTML) ou o texto dela copiado e colado. Dois desenhos conhecidos:
//   A) cada produto com os rótulos "Qtde.: 1 UN: UN Vl. Unit.: 27,90 Vl. Total 27,90" (o nome vem antes);
//   B) tabela, uma linha por produto: "[código] NOME 1,000 UN 27,90 27,90" (só entra a linha em que a conta fecha).
function lerPaginaNota_(txt) {
  let mercado = '';
  if (/<[a-zA-Z!\/][^<>]*>/.test(txt)) {
    const mt = /class\s{0,5}=\s{0,5}["'][^"'<>]{0,200}\btxtTopo\b[^"'<>]{0,200}["'][^<>]{0,300}>([^<]{2,160})</i.exec(txt);
    if (mt) mercado = limpoNota_(semEnt_(mt[1]), 80);
    txt = trocaEntre_(txt, '<!--', '-->', () => ' ');
    txt = trocaEntre_(trocaEntre_(txt, '<script', '</script>', () => ' ', true), '<style', '</style>', () => ' ', true);
    txt = semEnt_(txt
      .replace(/<(?:br|\/tr|\/p|\/div|\/li|\/h[1-6]|\/table|\/ul|\/ol|\/section|\/label|\/legend|\/fieldset|\/dt|\/dd|\/title)\b[^<>]*>/gi, '\n')
      .replace(/<\/t[dh]\s{0,5}>/gi, '\t')
      .replace(/<[^<>]*>/g, ' '));
  }
  txt = txt.replace(/\r\n?/g, '\n').replace(/[  -​ ﻿]/g, ' ').replace(/[^\S\n]+/g, ' ').replace(/ ?\n[ \n]*/g, '\n');
  const rotulos = txt.split('\n').filter(String);

  const linhas = [];
  // Desenho A.
  const reA = /Qtde\.? ?:?\s*([\d.,]{1,12})\s*UN\.? ?:?\s*([A-Za-z]{1,6})\s*Vl\.? ?Unit\.? ?:?\s*(?:R\$ ?)?([\d.,]{1,14})(?:\s*Vl\.? ?Total ?:?\s*(?:R\$ ?)?([\d.,]{1,14}))?/gi;
  let m; let fim = 0; let fora = 0;
  while ((m = reA.exec(txt))) {
    if (linhas.length >= MAX_NOTA_LINHAS) { fora++; continue; }   // passou do teto: só conta, para avisar
    // O "(Código: 123)" pode vir quebrado em linhas dentro do <span> da página; e linha sem letra nem número (um ")"
    // solto) nunca é o nome do produto.
    const antes = txt.slice(Math.max(fim, m.index - 400), m.index).replace(/\(\s*C[óo]d(?:igo)?\.?\s{0,5}:?[^()]{0,60}\)/gi, '\n').split('\n').map(s => s.trim()).filter(s => /[A-Za-zÀ-ú0-9]/.test(s));
    fim = reA.lastIndex;
    const nome = limpoNota_(antes[antes.length - 1], 120); if (!nome) continue;
    const qtd = numNota_(m[1]) || 1; const unit = numNota_(m[3]);
    linhas.push({ nomeCupom: nome, qtd: qtd, un: m[2].toUpperCase(), unit: unit, total: (m[4] ? numNota_(m[4]) : 0) || Math.round(qtd * unit * 100) / 100 });
  }
  // Desenho B.
  if (!linhas.length) {
    const reB = /^(?:\d{1,3} )?(?:\d{1,14} )?(.{2,120}?) (\d{1,5}(?:[.,]\d{1,4})?) ?([A-Za-z]{1,4}) (?:[xX] )?(?:R\$ ?)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,4})?|\d{1,7}(?:[.,]\d{1,4})?) (?:R\$ ?)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d{1,7}(?:[.,]\d{1,2})?)$/;
    for (let i = 0; i < rotulos.length; i++) {
      const l = rotulos[i].trim(); if (l.length > 300) continue;
      const b = reB.exec(l); if (!b) continue;
      const qtd = numNota_(b[2]); const unit = numNota_(b[4]); const total = numNota_(b[5]);
      if (!qtd || !unit || !total || Math.abs(qtd * unit - total) > Math.max(0.03, 0.02 * total)) continue;
      const nome = limpoNota_(b[1], 120); if (!/[A-Za-zÀ-ú]{2}/.test(nome)) continue;
      if (linhas.length >= MAX_NOTA_LINHAS) { fora++; continue; }
      linhas.push({ nomeCupom: nome, qtd: qtd, un: b[3].toUpperCase(), unit: unit, total: total });
    }
  }
  if (!linhas.length) throw erroNota_(MSG_NOTA_SEM_ITENS);

  // Mercado: o topo da página conhecida; senão um rótulo de nome; senão a linha logo acima do CNPJ.
  if (!mercado) {
    const mr = /(?:Raz[ãa]o Social|Nome Fantasia|Nome ?\/ ?Raz[ãa]o Social|Emitente) ?:\s*([^\n]{2,80})/i.exec(txt);
    if (mr) mercado = mr[1];
    else {
      const generico = /DOCUMENTO AUXILIAR|NOTA FISCAL|CONSUMIDOR|DANFE|SEFAZ|SECRETARIA|FAZENDA|CONSULTA|GOVERNO/i;
      const k = rotulos.findIndex(l => /CNPJ/i.test(l));
      if (k >= 0) {
        const mesma = rotulos[k].split(/CNPJ/i)[0].replace(/[-–:|]\s*$/, '').trim();
        if (/[A-Za-zÀ-ú]{3}/.test(mesma) && !generico.test(mesma)) mercado = mesma;
        for (let j = k - 1; !mercado && j >= 0 && j >= k - 3; j--) if (/[A-Za-zÀ-ú]{3}/.test(rotulos[j]) && !generico.test(rotulos[j])) mercado = rotulos[j];
      }
    }
  }
  const md = /Emiss[ãa]o ?:?\s*(\d{2})\/(\d{2})\/(20\d{2})/i.exec(txt) || /(?:^|[^\d\/])(\d{2})\/(\d{2})\/(20\d{2})(?!\d)/.exec(txt);
  const data = md && Number(md[1]) >= 1 && Number(md[1]) <= 31 && Number(md[2]) >= 1 && Number(md[2]) <= 12 ? md[3] + '-' + md[2] + '-' + md[1] : '';
  const mv = /Valor a pagar ?(?:R\$)? ?:?\s*(?:R\$ ?)?([\d.,]{1,14})/i.exec(txt) || /Valor total ?(?:da nota)? ?(?:R\$)? ?:?\s*(?:R\$ ?)?([\d.,]{1,14})/i.exec(txt);
  const soma = linhas.reduce((t, l) => t + l.total, 0);
  // Chave: a do link do QR, se a página o traz; senão, 44 dígitos (juntos ou em grupos) cujo dígito verificador confere.
  let chave = '';
  const mu = /[?&]p=(\d{44})(?!\d)/.exec(txt);
  if (mu && chaveConfere_(mu[1])) chave = mu[1];
  if (!chave) {
    const rc = /\d(?:[ .\-]?\d){43}/g; let c; let n = 0;
    while (!chave && (c = rc.exec(txt)) && n++ < 200) {
      const d = c[0].replace(/\D/g, '');
      if (chaveConfere_(d)) chave = d; else rc.lastIndex = c.index + 1;
    }
  }
  return {
    chave: chave, mercado: nomeBonito_(limpoNota_(mercado, 80)).slice(0, 60), data: data,
    total: (mv ? numNota_(mv[1]) : 0) || Math.round(soma * 100) / 100, linhas: juntaRepetidos_(linhas), cortados: fora,
  };
}

// lerNota: o mesmo resultado de lerCupom_, a partir do conteúdo que o app mandou. A nota sai com url '' e
// origem 'arquivo'; o resto do caminho (conferir e confirmarCupom) é o de sempre.
function lerNota_(conteudo) {
  prepara_();
  let txt = String(conteudo == null ? '' : conteudo).replace(/^﻿/, '');
  if (txt.length > MAX_NOTA_LETRAS) throw erroNota_('Esse arquivo é grande demais para o app. Baixe só a nota (arquivo XML) e tente de novo.');
  if (!txt.trim()) throw erroNota_('Escolha o arquivo da nota ou cole o texto dela.');
  if (conta_(ck_('nota:' + Math.floor(Date.now() / 3600000)), 3900) > MAX_NOTAS_HORA) throw erroNota_('Muitas notas lidas agora. Tente daqui a uma hora.');
  txt = txt.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ');
  const nota = /<(?:[\w.-]{1,20}:)?infNFe[\s>]/.test(txt) ? lerXmlNota_(txt) : lerPaginaNota_(txt);
  if (!nota.linhas.length) throw erroNota_(MSG_NOTA_SEM_ITENS);
  const pronta = cruzaNota_(nota, '');
  pronta.origem = 'arquivo';   // campo a mais: a nota não veio da consulta pelo QR
  return pronta;
}

// Cupom de mais de 3 dias é "antigo".
function antiga_(data) { return diasEntre_(data, hoje_()) > 3; }

// O cupom (com mais de 3 dias) é da compra que ainda está aberta na lista? Sim quando algum item pego está no cupom e
// a nota é dos dias em que os itens foram pegos (um dia de folga para cada lado). É a compra de sábado cujo cupom só
// foi lido na quinta: não é "cupom antigo", é a compra de agora. noCupom: {idDoItem: true}.
function cupomDaCompraAberta_(data, noCupom) {
  if (props_().getProperty('lista') === 'fechada') return false;
  const pegos = linhas_(ABA, CAB.length).filter(r => r[0] && verdade_(r[6]));
  if (!pegos.length || !pegos.some(r => noCupom[String(r[0])])) return false;
  const dias = pegos.map(r => {
    const q = r[8]; const d = q instanceof Date ? q : (q ? new Date(isNaN(Number(q)) ? q : Number(q)) : null);
    return d && !isNaN(d.getTime()) ? dataTxt_(d) : '';
  }).filter(String).sort();
  if (!dias.length) return false;
  return diasEntre_(data, dias[0]) <= 1 && diasEntre_(dias[dias.length - 1], data) <= 1;
}

// O 35º dígito da chave é a forma de emissão: 9 = contingência (a nota foi emitida sem conexão com a SEFAZ).
function contingencia_(ch) { return /^\d{44}$/.test(String(ch || '')) && String(ch).charAt(34) === '9'; }

// A chave de 44 dígitos traz o ano e o mês da nota (posições 3 a 6: AAMM). Velha = de pelo menos 2 meses atrás.
function chaveVelha_(ch) {
  if (!/^\d{44}$/.test(String(ch || ''))) return false;
  const h = hoje_();
  return (Number(h.slice(0, 4)) * 12 + Number(h.slice(5, 7))) - ((2000 + Number(ch.slice(2, 4))) * 12 + Number(ch.slice(4, 6))) >= 2;
}

// O app aprendeu que o produto 'k' do cupom é o item 'id': as linhas do histórico desse mesmo produto que tinham
// ficado "só no histórico" (sem item) passam a contar para o item. porCupom: nome do cupom normalizado → id.
// porNome: o mesmo para as linhas de antes da coluna 'orig', que só guardaram o nome arrumado.
function religaOrfaos_(porCupom, porNome) {
  const sh = aba_(ABA_CI); const n = sh.getLastRow() - 1; if (n < 1) return;
  const v = linhas_(ABA_CI, CAB_CI.length); let mudou = false;
  const col = v.map(r => {
    if (!r[0] || String(r[2] || '') !== '') return [r[2]];
    const id = r[9] !== '' && r[9] != null ? porCupom[normaliza_(r[9])] : porNome[normaliza_(r[3])];
    if (!id) return [r[2]];
    mudou = true; return [id];
  });
  if (mudou) sh.getRange(2, 3, col.length, 1).setValues(col);
}

function anexaCI_(ci) {
  if (!ci.length) return;
  const sci = aba_(ABA_CI); garanteColunas_(sci, CAB_CI.length);
  const l = sci.getLastRow() + 1; garanteLinhas_(sci, l + ci.length - 1);
  // Texto livre fica como texto (id da compra e do item, nome, seção e nome no cupom).
  [1, 3, 4, 5, 10].forEach(c => sci.getRange(l, c, ci.length, 1).setNumberFormat('@'));
  sci.getRange(l, 1, ci.length, CAB_CI.length).setValues(ci);
}

// Passo 2: grava a compra do cupom no histórico.
// decisoes: [{nomeCupom, acao:'item'|'novo'|'so', itemId, nome, secao, qtd, un, unit, total}]
// opc: {substituirId, atualizarPadrao, soHistorico, tipo}
// Compra rápida: o cupom de uma compra rápida (a que ele substitui, ou a que está aberta quando não substitui nenhuma)
// atualiza só os preços. A quantidade de costume da lista do mês não muda, e item novo nasce com costume 0.
// A lista: o cupom que substitui uma compra já lançada não mexe na lista (ela é de outra compra); sem substituir,
// ele encerra a compra aberta com itens pegos. Numa compra rápida, só se algum item pego está no cupom.
// Só histórico (cupom antigo): a compra entra com a data da nota e NADA da lista de agora muda: não encerra a lista,
// não mexe em quantidade nem em quantidade de costume, não troca preço que já existe (só preenche o que estava vazio),
// item novo nasce fora da lista do mês (costume 0) e a compra não vira a "última compra" (a não ser que substitua a
// compra que já era a última). Vale quando o app pede (opc.soHistorico) ou, se ele não diz nada (app em cache), quando
// a nota tem mais de 3 dias e não é da compra aberta (cupomDaCompraAberta_). Vale também para a nota antiga que
// SUBSTITUI uma compra lançada pelo app: troca a compra no histórico e não reescreve a lista de agora.
// opc.tipo ('mes' | 'rapida') diz o que foi a compra; sem ele: herda da compra substituída, ou vale o palpite pelo tamanho.
function confirmarCupom_(nota, decisoes, opc) {
  opc = opc && typeof opc === 'object' ? opc : {}; nota = nota && typeof nota === 'object' ? nota : {};
  // Nada do que vem do aparelho chega à planilha sem passar por num_, celula_, lista fechada ou regex.
  decisoes = (Array.isArray(decisoes) ? decisoes : []).filter(d => d && typeof d === 'object').slice(0, MAX_NOTA_LINHAS);   // o mesmo teto de quem lê a nota
  const mercado = celula_(nota.mercado, 60); const totalNota = num_(nota.total);
  const chave = /^\d{44}$/.test(String(nota.chave || '')) ? String(nota.chave) : '';
  const substId = idLimpo_(opc.substituirId);
  const url = String(nota.url || '').slice(0, 400);
  let res = null;
  comTrava_(() => {
    // Teto de cupons gravados por hora, só nas casas criadas pelo app (na do dono, guardar uma pilha de cupons antigos
    // é uso normal). Conta o cupom que entrou, não a tentativa recusada ("já foi importado" não gasta).
    const kCup = ck_('cup:' + Math.floor(Date.now() / 3600000));
    if (CASA.id !== '0') {
      let nCup = 0; try { nCup = Number(cache_().get(kCup) || 0); } catch (e) {}
      if (nCup >= MAX_CUPONS_HORA) throw new Error('Muitos cupons importados agora. Tente daqui a uma hora.');
    }
    const compras = linhas_(ABA_COMPRAS, CAB_COMPRAS.length);
    let data = /^\d{4}-\d{2}-\d{2}$/.test(String(nota.data || '')) ? String(nota.data) : hoje_();
    if (data > hoje_()) data = hoje_();
    if (chave && compras.some(r => String(r[7]) === chave)) throw new Error('Esse cupom já foi importado.');
    // Sem chave não dá para conferir pela chave: recusa o cupom igual (mesmo dia, mesmo mercado, mesmo valor).
    if (!chave && compras.some(r => r[6] === 'cupom' && dataTxt_(r[1]) === data && String(r[2]) === mercado && Math.abs(num_(r[3]) - totalNota) < 0.005)) {
      throw new Error('Esse cupom já foi importado.');
    }
    const noCupom = {}; decisoes.forEach(d => { const i = idLimpo_(d.itemId); if (d.acao === 'item' && i) noCupom[i] = true; });
    const soHist = opc.soHistorico != null ? opc.soHistorico === true : (antiga_(data) && !cupomDaCompraAberta_(data, noCupom));
    const rapidas = comprasRapidas_();
    const subst = substId ? compras.filter(r => String(r[0]) === substId)[0] : null;
    const ult = ultimaCompra_(compras);
    const eraUltima = !!(subst && ult && String(ult[0]) === String(subst[0]));
    const tipoSubst = subst ? tipoDaLinha_(subst, rapidas) : '';
    // O resumo da compra substituída (o que faltou, o que ficou sem pegar) segue com a compra do cupom: é a mesma ida ao mercado.
    let resumo = subst && resumoDaLinha_(subst) ? String(subst[C_RESUMO]) : '';
    if (substId) excluirCompra_(substId);
    const ap = aba_(ABA_APELIDOS); const apMap = apelidos_();
    const cid = novoId_();
    // A aba Itens inteira na memória: uma leitura e uma escrita, qualquer que seja o tamanho do cupom.
    const t = tabela_();
    let ord = 0; let nItens = 0;
    t.linhas.forEach(r => { if (temId_(r)) nItens++; ord = Math.max(ord, num_(r[I.ordem])); });
    const rap = modoRapida_();   // compra rápida aberta: o que o cupom cria ou atualiza não entra nela
    const semPadrao = substId ? tipoSubst === 'rapida' : rap;
    // Se a compra ainda estava aberta na lista, o cupom a encerra (ver as regras acima da função).
    const pegos = t.linhas.filter(r => temId_(r) && verdade_(r[I.pego]));
    let encerra = pegos.length > 0 && !substId && !soHist;
    if (encerra && rap) encerra = pegos.some(r => noCupom[String(r[0])]);
    const ci = []; const apNovos = []; const porCupom = {}; const porNome = {};
    decisoes.forEach(d => {
      let id = idLimpo_(d.itemId);
      let nome = celula_(d.nome, 60) || celula_(nomeBonito_(d.nomeCupom), 60);
      let secao = SECOES.indexOf(d.secao) >= 0 ? d.secao : '';
      const un = UNIDADES.indexOf(d.un) >= 0 ? d.un : 'un';
      const qtd = num_(d.qtd); const unit = num_(d.unit); const total = num_(d.total);
      let acao = d.acao === 'novo' || d.acao === 'item' ? d.acao : 'so';
      if (acao === 'novo' && nItens >= MAX_ITENS) acao = 'so';        // lista no limite: o produto fica só no histórico
      if (acao === 'novo') {
        id = novoId_(); nItens++;
        const pad = semPadrao || soHist ? 0 : (un === 'un' ? Math.max(1, Math.round(qtd)) : 1);
        t.linhas.push([id, secao || 'Outros', nome, pad, un, rap ? 0 : pad, false, '', '', ++ord, unit, '', false]);
        suja_(t, t.linhas.length - 1);
      } else if (acao === 'item') {
        const i = idx_(t, id);
        if (i >= 0) {
          const r = t.linhas[i];
          nome = String(r[I.nome]); secao = r[I.secao];
          if (!soHist || r[I.preco] === '' || r[I.preco] == null) r[I.preco] = unit;
          if (opc.atualizarPadrao && !semPadrao && !soHist) { r[I.padrao] = qtd; r[I.un] = un; r[I.qtd] = rap ? (r[I.qtd] === '' ? 0 : r[I.qtd]) : qtd; }
          suja_(t, i);
        }
      } else { id = ''; secao = secao || adivinhaSecao_(d.nomeCupom); }
      const k = normaliza_(d.nomeCupom);
      if (id && k && apMap[k] !== id) { apNovos.push([k, id]); apMap[k] = id; porCupom[k] = id; porNome[normaliza_(nomeBonito_(d.nomeCupom))] = id; }
      ci.push([cid, data, id, nome, secao || 'Outros', qtd, un, unit, total, celula_(d.nomeCupom, 80)]);
    });
    const nCostume = t.linhas.filter(r => temId_(r) && num_(r[I.padrao]) > 0).length;
    const palpite = n => (n >= Math.max(8, 0.4 * nCostume) ? 'mes' : 'rapida');   // a mesma conta de palpiteTipo_
    if (encerra) { resumo = JSON.stringify(resumoMem_(t)); reiniciaMem_(t); }
    gravaTabela_(t);
    if (apNovos.length) {
      const l = ap.getLastRow() + 1; garanteLinhas_(ap, l + apNovos.length - 1);
      ap.getRange(l, 1, apNovos.length, 2).setNumberFormat('@').setValues(apNovos);
      religaOrfaos_(porCupom, porNome);
      podaApelidos_();
    }
    anexaCI_(ci);
    const tipo = (opc.tipo === 'mes' || opc.tipo === 'rapida') ? opc.tipo
      : substId ? (tipoSubst || 'mes')
        : soHist ? palpite(ci.length) : rap ? 'rapida' : encerra ? 'mes' : palpite(ci.length);
    anexaCompra_([cid, data, mercado, totalNota, ci.length, QUEM_API, 'cupom', chave, new Date(), tipo, soHist && !eraUltima ? true : '', resumo]);
    if (tipo === 'rapida' && substId) anotaCompraRapida_(cid);
    podaHist_(cid);
    if (CASA.id !== '0') conta_(kCup, 3900);
    removerPendente_(url, chave);   // também o cupom guardado com esta chave, quando a nota veio de arquivo
    if (encerra) { fecharLista_(); mudaCab_('ab', null); }
    bumpHist_();
    // Cupom antigo (só histórico) não é "finalizou a compra": o outro celular vê "guardou um cupom antigo".
    atividade_([{ q: QUEM_API, t: soHist ? 'importou' : 'finalizou', n: mercado.slice(0, 40), em: Date.now() }]);
    res = { soHist: soHist, tipo: tipo };
  });
  return res;
}

// Confere, no máximo a cada 20 minutos, se a SEFAZ já liberou os cupons guardados.
// A conversa com a SEFAZ acontece fora da trava; só a anotação do resultado é travada.
// Cada conferência é uma ida à SEFAZ e conta no teto do dia da casa (reservaSefaz_): guardar, conferir e descartar
// em laço não passa dele. O que ficou sem vez hoje continua na espera, sem 'checado', e é conferido outro dia.
function verificarPendentes_() {
  const agora = Date.now(); const mud = []; const ir = [];
  pendentes_().forEach(p => {
    const m = {};
    // Mais de 3 dias esperando: para de tentar sozinho ('velho'; o app oferece tentar de novo ou desistir).
    if (!p.pronto && !p.velho && p.em && diasEntre_(p.em, hoje_()) > 3) m.velho = true;
    if (!(p.pronto || p.velho || m.velho || (p.checado && agora - p.checado < 20 * 60 * 1000))) ir.push({ url: p.url, m: m });
    else if (m.velho) mud.push({ url: p.url, m: m });
  });
  const dadas = ir.length ? reservaSefaz_('p', ir.length) : 0;
  ir.slice(0, dadas).forEach(x => {
    x.m.checado = agora;
    try { baixarNota_(x.url); x.m.pronto = true; } catch (e) {}
    mud.push(x);
  });
  if (!mud.length) return;
  comTravaCasa_(() => {
    const l = pendentes_();
    mud.forEach(x => { const p = l.filter(q => q.url === x.url)[0]; if (p) Object.assign(p, x.m); });
    props_().setProperty('pendentes', JSON.stringify(l));
    bump_();
  }, 15000);
}

// Cupons que a SEFAZ ainda não liberou ficam guardados para tentar depois (no máximo 8 por casa).
function pendentes_() {
  return lista_(props_().getProperty('pendentes')).filter(p => p && typeof p === 'object');
}
// Põe o cupom na espera (chamar com a trava). Devolve false se já estava lá ou se a espera está cheia
// (8 cupons, ou 2000 letras de link ao todo: o link de verdade tem de 130 a 200).
function juntaPendente_(url, ch) {
  const l = pendentes_();
  if (l.some(p => p.url === url || (ch && p.chave === ch)) || l.length >= MAX_PENDENTES) return false;
  if (l.reduce((t, p) => t + String(p.url || '').length, 0) + url.length > MAX_PEND_LETRAS) return false;
  l.push({ url: url, chave: ch, em: hoje_() });
  props_().setProperty('pendentes', JSON.stringify(l));
  return true;
}
function guardarCupom_(url) {
  url = String(url || '').trim();
  const ruim = erroDoLink_(url);
  if (ruim) throw new Error(ruim);
  const ch = chaveDaUrl_(url);
  // Cupom de meses atrás não fica na espera (a SEFAZ não vai "liberar depois"): é ler de novo na hora.
  if (chaveVelha_(ch)) throw new Error('Esse cupom é de meses atrás: o app não guarda para depois. Tente ler de novo.');
  comTravaCasa_(() => { if (juntaPendente_(url, ch)) bump_(); }, 15000);
}
function removerPendente_(url, chave) {
  const ch = (url ? chaveDaUrl_(url) : '') || String(chave || '');
  if (!url && !ch) return;
  const antes = pendentes_(); const l = antes.filter(p => !(url && p.url === url) && !(ch && p.chave === ch));
  if (l.length !== antes.length) props_().setProperty('pendentes', JSON.stringify(l));
}

// =====================================================================
// API JSON
// =====================================================================
// O app manda POST com um JSON em texto:
//   { k:'<chave>', quem:'<nome>', acao:'sync'|'ping'|'historico'|'lerCupom'|'lerNota'|'confirmarCupom'|'verificarPendentes'|
//     'convidar'|'cancelarConvite'|'trocarChave', v:<versão que o app tem>, ops:[...] }
// 'lerNota' {conteudo}: a nota que a pessoa baixou (XML) ou copiou do site da SEFAZ; devolve o mesmo que 'lerCupom'.
// A chave diz a casa: '<id>.<segredo>' nas casas novas; só o segredo na casa do dono (os aparelhos antigos).
// Sem chave só existem duas ações: 'criarCasa' {quem, nomeLista?, idem} e 'entrar' {quem, convite, idem, mesmo?}.
// 'historico' devolve também 'tipos' ({idDaCompra: 'mes'|'rapida'}) e 'hv' (versão do histórico), que o app usa
// para sugerir quantidades (app/js/sugestao.js). O estado do sync leva o mesmo 'hv'.
// A resposta é sempre JSON: { ok:true, v, c:'<id da casa>', ... } ou
//   { ok:false, codigo:'chave'|'erro'|'pendente'|'velho'|'nota'|'convite'|'nome'|'limite'|'fechado', erro:'...' }.
// As falhas de 'lerCupom' na SEFAZ levam também 'motivo' ('bloqueio'|'fora'|'contingencia'|'ausente') e importar:true
// (o app oferece "Importar arquivo da nota"). O app em cache ignora os dois.

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  let r;
  try {
    const txt = String((e && e.postData && e.postData.contents) || '{}');
    if (txt.length > 200000) r = erro_('erro', 'Pedido grande demais.');
    else {
      const req = JSON.parse(txt);
      r = api_(req && typeof req === 'object' && !Array.isArray(req) ? req : {});
    }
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

// Nome de pessoa: aparado, 20 caracteres, sem "=", "+", "-" ou "@" na frente (vai para a planilha, na coluna "por").
function nomeLimpo_(q) {
  return String(q == null ? '' : q).replace(/\s+/g, ' ').trim().replace(/^[=+\-@\s]+/, '').slice(0, 20).trim();
}
function nomeApi_(q) { return nomeLimpo_(q) || 'Alguém'; }

function verdade_(v) { return v === true || v === 'TRUE'; }

// Texto livre (nome, observação): aparado, sem "=" ou "+" na frente (a planilha leria como fórmula). Igual em app/js/ops.js.
function texto_(v, max) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().replace(/^[=+]+\s*/, '').slice(0, max).trim(); }

// Texto que vem do aparelho e vai para uma célula: texto_ e mais nada na frente que a planilha leia como fórmula
// ("=", "+", "-", "@"; tab e quebra de linha já viram espaço). texto_ fica como está, porque é espelhado em app/js/ops.js.
function celula_(v, max) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().replace(/^[=+\-@\s]+/, '').slice(0, max).trim(); }

function garanteLinhas_(sh, ate) {
  const falta = ate - sh.getMaxRows();
  if (falta > 0) sh.insertRowsAfter(sh.getMaxRows(), falta);
}

// Nova linha na aba Compras. id, mercado, quem e a chave do cupom vão como TEXTO: sem isso a planilha
// transforma a chave de 44 dígitos em número (perde os dígitos) e "já foi importado" nunca funciona.
function anexaCompra_(linha) {
  const sc = aba_(ABA_COMPRAS); const l = sc.getLastRow() + 1;
  linha = linha.slice(); while (linha.length < CAB_COMPRAS.length) linha.push('');
  garanteLinhas_(sc, l); garanteColunas_(sc, CAB_COMPRAS.length);
  // Aba de antes da coluna 'resumo': o título entra agora (as linhas antigas ficam com a coluna vazia).
  if (sc.getRange(1, CAB_COMPRAS.length).getValue() !== CAB_COMPRAS[C_RESUMO]) sc.getRange(1, 1, 1, CAB_COMPRAS.length).setValues([CAB_COMPRAS]);
  [1, 3, 6, 8, C_RESUMO + 1].forEach(c => sc.getRange(l, c).setNumberFormat('@'));
  sc.getRange(l, 1, 1, CAB_COMPRAS.length).setValues([linha]);
}

function api_(req) {
  const acao = String(req.acao || '');
  QUEM_API = nomeApi_(req.quem);
  // As duas únicas ações públicas (sem chave).
  if (acao === 'criarCasa') return apiCriarCasa_(req);
  if (acao === 'entrar') return apiEntrar_(req);

  // A chave diz a casa: '<id>.<segredo>' nas casas novas; só o segredo (sem ponto) na casa do dono.
  const k = String(req.k == null ? '' : req.k);
  const m = /^([a-z2-9]{6})\.([0-9a-f]{32})$/.exec(k);
  CASA = m ? casa_(m[1]) : CASA0;
  const segredo = m ? m[2] : k;
  let cab = cab_();
  if (!cab && CASA.id === '0') {
    // Casa do dono ainda sem cabeçalho: confere a chave antiga e, se bater, migra (uma vez só).
    const velha = String(loja_().getProperty('chaveApi') || '');
    if (!velha) return erro_('chave', 'Rode gerarChave() no editor.');
    if (velha === segredo) { comTravaCasa_(() => { cab_(); }, 15000); cab = cab_(); }
  }
  if (cab && !cab.k && CASA.id === '0') return erro_('chave', 'Rode gerarChave() no editor.');
  if (!cab || !cab.k || !segredo || String(cab.k) !== segredo) {
    return erro_('chave', 'Este celular não está mais nesta lista. Peça um convite novo.');
  }
  const r = apiCasa_(acao, req);
  if (r && r.ok) r.c = CASA.id;   // de que casa é a resposta: o app confere antes de gravar qualquer coisa
  return r;
}

function casaApi_() {
  const c = cab_() || {};
  return { id: CASA.id, nome: String(c.nome || (CASA.id === '0' ? 'Nossa lista' : 'Lista')) };
}
// A chave que o aparelho guarda.
function chaveCompleta_() { const k = String(cab_().k); return CASA.id === '0' ? k : CASA.id + '.' + k; }

function apiCasa_(acao, req) {
  if (acao === 'ping') return { ok: true, v: versao_(), casa: casaApi_() };
  if (acao === 'sync') return apiSync_(req);
  if (acao === 'convidar') return apiConvidar_();
  if (acao === 'cancelarConvite') { comTravaCasa_(() => { apagaConvite_(); }, 15000); return { ok: true }; }
  if (acao === 'trocarChave') return apiTrocarChave_();
  // sair {era?}: este aparelho está saindo da lista. O nome sai de "Pessoas" (se outro celular da mesma pessoa
  // continuar, o nome volta sozinho na consulta seguinte dele). A chave continua valendo: sair não tira acesso.
  if (acao === 'sair') {
    const era = req.era == null ? '' : nomeLimpo_(req.era);
    try {
      comTravaCasa_(() => { const a = tiraPessoa_(QUEM_API); const b = era ? tiraPessoa_(era) : false; if (a || b) bump_(); }, 3000, true);
    } catch (e) { return erro_('erro', MSG_OCUPADO); }
    return { ok: true };
  }

  if (acao === 'historico') {
    preparaApi_();
    const h = historico_();
    return { ok: true, v: versao_(), compras: h.compras, itens: h.itens, tipos: h.tipos, hv: h.hv };
  }
  if (acao === 'lerCupom') {
    preparaApi_();
    try { return { ok: true, v: versao_(), nota: lerCupom_(String(req.url || '')) }; }
    catch (err) {
      // 'velho': cupom de meses atrás que a SEFAZ não devolveu. O app não oferece guardar para depois.
      const codigo = err && err.pendente ? 'pendente' : err && err.velho ? 'velho' : '';
      if (!codigo && !(err && err.motivo)) throw err;
      // A consulta na SEFAZ falhou: 'motivo' diz por quê e 'importar' diz que vale oferecer o arquivo da nota.
      return { ok: false, codigo: codigo || 'erro', erro: err.message, v: versao_(), motivo: String(err.motivo || 'fora'), importar: true };
    }
  }
  // lerNota {conteudo}: lê a nota de um arquivo ou de um texto colado. Não vai à SEFAZ e não grava nada.
  if (acao === 'lerNota') {
    preparaApi_();
    try { return { ok: true, v: versao_(), nota: lerNota_(req.conteudo) }; }
    catch (err) {
      if (err && err.nota) return { ok: false, codigo: 'nota', erro: err.message, v: versao_() };
      throw err;
    }
  }
  if (acao === 'confirmarCupom') {
    preparaApi_();
    confirmarCupom_(req.nota, req.decisoes, req.opc);
    const est = estadoApi_();
    return { ok: true, v: est.v, estado: est };
  }
  if (acao === 'verificarPendentes') {
    preparaApi_();
    verificarPendentes_();
    const est = estadoApi_();
    return { ok: true, v: est.v, estado: est };
  }
  return erro_('erro', 'Atualize o app: ele pediu algo que o servidor não conhece.');
}

// ---------- Estrutura (colunas novas) ----------

// Acrescenta 'obs' e 'falta' no fim da aba Itens e põe as colunas de texto livre em formato texto.
// Roda uma vez só por versão do esquema ('1' = só as colunas; '2' = também os formatos de texto;
// '3' = colunas 'tipo' e 'hist' na aba Compras e 'orig' na aba CompraItens, todas no fim).
const ESQ_API = '3';
function preparaApi_() {
  if (CASA.id !== '0') return;
  prepara_();
  const p = props_();
  if (p.getProperty('esquemaApi') === ESQ_API) return;
  comTravaCasa_(() => {
    if (p.getProperty('esquemaApi') === ESQ_API) return;
    const sh = aba_(ABA);
    const falta = NCOL - sh.getMaxColumns();
    if (falta > 0) sh.insertColumnsAfter(sh.getMaxColumns(), falta);
    const cab = sh.getRange(1, 1, 1, NCOL).getValues()[0];
    if (cab[I.obs] !== 'obs' || cab[I.falta] !== 'falta') sh.getRange(1, CAB.length + 1, 1, 2).setValues([['obs', 'falta']]);
    // Os ids agora também nascem no celular: guardados como texto, para a planilha
    // não transformar "00123456" ou "12e45678" em número. O mesmo vale para o texto livre
    // (nome, quem pegou, observação, mercado, chave do cupom): "1/2" viraria data, "5,50" número, "=x" fórmula.
    // Colunas novas no fim de Compras e CompraItens. As compras rápidas que só estavam anotadas no campo 'rap'
    // ganham o tipo na coluna; as outras ficam sem tipo (o app decide).
    const sc = aba_(ABA_COMPRAS); const sci = aba_(ABA_CI);
    if (sc && sci) {
      garanteColunas_(sc, CAB_COMPRAS.length); garanteColunas_(sci, CAB_CI.length);
      sc.getRange(1, 1, 1, CAB_COMPRAS.length).setValues([CAB_COMPRAS]);
      sci.getRange(1, 1, 1, CAB_CI.length).setValues([CAB_CI]);
      const rapidas = comprasRapidas_(); const nc = sc.getLastRow() - 1;
      if (nc > 0 && rapidas.length) {
        const col = sc.getRange(2, 1, nc, CAB_COMPRAS.length).getValues().map(r => [r[9] || (rapidas.indexOf(String(r[0])) >= 0 ? 'rapida' : '')]);
        sc.getRange(2, 10, nc, 1).setValues(col);
      }
    }
    textoPuro_(ABA, COLS_TEXTO.map(c => c + 1)); textoPuro_(ABA_COMPRAS, [1, 3, 6, 8]); textoPuro_(ABA_CI, [1, 3, 4, 10]); textoPuro_(ABA_APELIDOS, [2]);
    p.setProperty('esquemaApi', ESQ_API);
    SpreadsheetApp.flush();
    bump_();
  }, 20000);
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
function secoesOrdem_(ordem) {
  const out = [];
  (Array.isArray(ordem) ? ordem : lista_(ordem)).forEach(s => { if (SECOES.indexOf(s) >= 0 && out.indexOf(s) < 0) out.push(s); });
  SECOES.forEach(s => { if (out.indexOf(s) < 0) out.push(s); });
  return out;
}

// linhas: a aba Itens já lida (opcional). pres: presença já calculada (opcional).
// vFixo: a versão a que 'linhas' corresponde (lidas dentro da trava). Sem ele, a versão do cabeçalho.
function estadoApi_(linhas, pres, vFixo) {
  preparaApi_();
  const c = cab_(); const p = props_();
  const itens = (linhas || linhas_(ABA, NCOL)).filter(temId_).map(itemApi_);
  itens.sort((a, b) => a.ordem - b.ordem);
  const comp = linhas_(ABA_COMPRAS, CAB_COMPRAS.length).filter(temId_);
  const u = ultimaCompra_(comp);
  const aberta = c.lista ? c.lista !== 'fechada' : (!comp.length || itens.some(i => i.pego));
  // Campos a mais na última compra (o app em cache ignora): id, quem finalizou, quando, tipo e o resumo (se houver).
  let ultima = null;
  if (u) {
    ultima = {
      data: dataTxt_(u[1]), mercado: String(u[2]), total: num_(u[3]), itens: num_(u[4]), origem: u[6] || 'app',
      id: String(u[0]), por: String(u[5] || ''), em: u[8] instanceof Date ? u[8].getTime() : (Number(u[8]) || null),
    };
    const tp = tipoDaLinha_(u); if (tp) ultima.tipo = tp;
    const res = resumoDaLinha_(u); if (res) ultima.resumo = res;
  }
  return {
    // 'hv' = versão do histórico (ver bumpHist_). O app que recebe 'hv' sabe que este servidor entrega o tipo das compras.
    hv: Number(c.hv || 0),
    v: vFixo || Number(c.v || 0), itens: itens, secoes: secoesOrdem_(c.sec), unidades: UNIDADES, pistas: PISTAS,
    aberta: aberta,
    // 'abertura' = {id, por, em}: quem abriu a lista e um id que muda a cada lista aberta. Fica como está quando a
    // lista é fechada sem finalizar (o "Desfazer" reabre a MESMA lista) e some ao finalizar. Só vale como "lista
    // aberta por alguém" com aberta = true. null = não se sabe quem abriu (lista aberta antes desta versão).
    abertura: abertura_(c),
    // 'rapida' = compra rápida (só o que foi posto nela; o resto fica com qtd 0).
    modo: c.modo === 'rapida' ? 'rapida' : 'completa',
    ultima: ultima,
    mercados: mercados_(comp), pendentes: lista_(p.getProperty('pendentes')),
    atividade: lista_(p.getProperty('atividade')), presenca: pres || presenca_(''),
    // De que casa é este estado (o id não é segredo) e o nome da lista.
    casa: casaApi_(),
    // Quem já entrou nesta lista (os nomes aparecem em Ajustes › Pessoas).
    pessoas: (c.pes || []).map(String),
  };
}

// ---------- Presença e atividade ----------

function chavePres_(nome) { return ck_('pres:' + nome); }

// Marca que 'quem' está com o app aberto e devolve quem apareceu nos últimos 10 minutos.
// Só usa o cache (rápido): é chamado a cada poucos segundos. Não grava Property nenhuma.
function presenca_(quem) {
  const agora = Date.now();
  const nomes = ((cab_() || {}).pes || []).map(String);
  const r = {};
  try {
    const cache = cache_();
    if (quem) cache.put(chavePres_(quem), String(agora), 600);
    const outros = nomes.filter(n => n !== quem);
    if (outros.length) {
      const g = cache.getAll(outros.map(chavePres_)) || {};
      outros.forEach(n => { const t = Number(g[chavePres_(n)]); if (t && agora - t < 600000) r[n] = t; });
    }
  } catch (e) {}
  if (quem) r[quem] = agora;
  return r;
}

// As pessoas da casa e o dia em que cada nome foi visto por último ('pd', em dias desde 1970, na mesma ordem de 'pes').
// O dia é anotado quando o nome entra e quando ele grava alguma coisa na lista (nunca numa consulta de rotina).
// Cabeçalho antigo, sem 'pd': os dias valem 0 ("faz muito tempo").
const DIAS_NOME_PARADO = 30;
function diaN_() { return Math.floor(Date.now() / 86400000); }
function pesDias_(c) {
  const pes = ((c || {}).pes || []).map(String);
  const pd = c && Array.isArray(c.pd) && c.pd.length === pes.length ? c.pd.map(x => Number(x) || 0) : pes.map(() => 0);
  return { pes: pes, pd: pd };
}
function gravaPes_(pes, pd) { mudaCab_('pes', pes); mudaCab_('pd', pd); }
// Cabe mais um nome? Há lugar, ou há nome parado há 30 dias ou mais para dar a vez. Só olha o cabeçalho.
function temVaga_(c) {
  const x = pesDias_(c); const lim = diaN_() - DIAS_NOME_PARADO;
  return x.pes.length < MAX_PESSOAS || x.pd.some(d => d <= lim);
}

// Acrescenta o nome às pessoas da casa (chamar com a trava). Devolve true se entrou.
// carimba = true (quem está gravando na lista): anota o dia de hoje no nome que já está lá.
// Com a lista de pessoas cheia, o nome novo só entra no lugar de um nome parado há 30 dias ou mais (nome antigo de
// quem trocou de nome, gente que já saiu), o mais parado primeiro. Nome parado que está com o app aberto agora não
// sai: ganha o dia de hoje. Sem nome parado, o nome novo NÃO entra e ninguém sai: tirar o mais antigo faria os nomes
// se expulsarem em rodízio, com uma gravação do cabeçalho a cada consulta (assim, cada nome dá a vez no máximo uma
// vez a cada 30 dias). Quem fica de fora usa a lista do mesmo jeito; só não aparece em "Pessoas" nem na presença.
function juntaPessoa_(quem, carimba) {
  if (!quem) return false;
  const x = pesDias_(cab_()); const pes = x.pes; const pd = x.pd; const hoje = diaN_();
  const i = pes.indexOf(quem);
  if (i >= 0) {
    if (carimba && pd[i] !== hoje) { pd[i] = hoje; gravaPes_(pes, pd); }
    return false;
  }
  if (pes.length < MAX_PESSOAS) { pes.push(quem); pd.push(hoje); gravaPes_(pes, pd); return true; }
  const lim = hoje - DIAS_NOME_PARADO;
  const parados = pes.map((n, j) => j).filter(j => pd[j] <= lim).sort((a, b) => pd[a] - pd[b] || a - b);
  if (!parados.length) return false;
  let aqui = {};
  try { aqui = cache_().getAll(parados.map(j => chavePres_(pes[j]))) || {}; } catch (e) {}
  const agora = Date.now(); let sai = -1;
  parados.forEach(j => {
    const t = Number(aqui[chavePres_(pes[j])]);
    if (t && agora - t < 600000) pd[j] = hoje; else if (sai < 0) sai = j;
  });
  if (sai >= 0) { pes.splice(sai, 1); pd.splice(sai, 1); pes.push(quem); pd.push(hoje); }
  gravaPes_(pes, pd);
  return sai >= 0;
}

// Tira um nome das pessoas da casa (chamar com a trava). Devolve true se tirou.
function tiraPessoa_(nome) {
  const x = pesDias_(cab_()); const i = x.pes.indexOf(nome);
  if (!nome || i < 0) return false;
  x.pes.splice(i, 1); x.pd.splice(i, 1); gravaPes_(x.pes, x.pd);
  try { cache_().remove(chavePres_(nome)); } catch (e) {}
  return true;
}

// A pessoa trocou o próprio nome no app: o nome antigo dá lugar ao novo (chamar com a trava). Devolve true se mudou.
function trocaPessoa_(era, quem) {
  const c = cab_(); const x = pesDias_(c); const i = x.pes.indexOf(era);
  if (!era || !quem || era === quem || i < 0) return false;
  // A lista que a pessoa abriu com o nome antigo continua sendo dela ("Sua compra está aberta", e não "Fulano abriu").
  const ab = c.ab;
  if (ab && typeof ab === 'object' && ab.i && String(ab.q || '') === era) mudaCab_('ab', { i: ab.i, q: quem, em: ab.em });
  if (x.pes.indexOf(quem) >= 0) { tiraPessoa_(era); return true; }
  x.pes[i] = quem; x.pd[i] = diaN_(); gravaPes_(x.pes, x.pd);
  try { cache_().remove(chavePres_(era)); } catch (e) {}
  return true;
}

// novos: do mais antigo para o mais recente. Guardado do mais recente para o mais antigo, no máximo 30.
function atividade_(novos) {
  if (!novos || !novos.length) return;
  const p = props_();
  const l = novos.slice().reverse().concat(lista_(p.getProperty('atividade'))).slice(0, 30);
  // Teto em bytes: nomes com letras de 3 bytes não fazem a Property crescer além do orçamento da casa.
  let txt = JSON.stringify(l);
  while (l.length > 1 && bytes_(txt) > MAX_ATIV_BYTES) { l.pop(); txt = JSON.stringify(l); }
  // A atividade é só um aviso para o outro celular: se não der para gravar, a alteração da lista vale do mesmo jeito.
  try { p.setProperty('atividade', txt); } catch (e) {}
}

// ---------- Sincronia ----------

function curto_(id) {
  const s = String(id || '');
  return (s.replace(/[^0-9a-f]/gi, '').slice(0, 8) || s.replace(/[^0-9a-z]/gi, '').slice(0, 8)).toLowerCase();
}

function apiSync_(req) {
  const quem = QUEM_API;
  const ops = (Array.isArray(req.ops) ? req.ops : []).filter(o => o && typeof o === 'object').slice(0, 200);
  const vCli = Number(req.v);
  let cab = cab_();
  // 'era' (opcional): o nome que este aparelho usava antes de a pessoa trocar o próprio nome. O nome antigo sai de
  // "Pessoas" e o novo fica no lugar; a versão sobe para todos verem. Uma vez só: depois o app para de mandar.
  const era = req.era == null ? '' : nomeLimpo_(req.era);
  if (era && era !== quem && (cab.pes || []).indexOf(era) >= 0) {
    try { comTravaCasa_(() => { if (trocaPessoa_(era, quem)) bump_(); }, 3000, true); } catch (e) {}
    cab = cab_();
  }
  // Nome novo que só consulta: entra nas pessoas da casa uma vez, com a trava (sem insistir: se a trava estiver
  // ocupada, fica para a consulta seguinte). Com as pessoas no limite e ninguém parado, a consulta nunca grava nem
  // pega trava.
  if (!ops.length && (cab.pes || []).indexOf(quem) < 0 && temVaga_(cab)) {
    try { comTravaCasa_(() => { juntaPessoa_(quem); }, 3000, true); } catch (e) {}
    cab = cab_();
  }
  const pres = presenca_(quem);

  // Consulta de rotina: nada a enviar e nada novo. Não abre a planilha, não lê Property e não pega trava.
  if (!ops.length && cab.esqApi === ESQ_API && vCli === Number(cab.v || 0)) {
    return { ok: true, v: vCli, presenca: pres };
  }
  if (!ops.length) {
    const est = estadoApi_(null, pres);
    return { ok: true, v: est.v, estado: est, feitos: [], avisos: [], presenca: pres };
  }

  preparaApi_();
  const feitos = []; const avisos = []; let aplicou = 0; let vNovo = 0; let t;
  comTravaCasa_(() => {
    const p = props_();
    juntaPessoa_(quem, true);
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
      p.setProperty('opsVistas', vistos.slice(-150).join(','));
      atividade_(x.ativ);
      vNovo = bump_();
    }
  }, 15000);

  // Com ops aplicadas, o estado sai das linhas lidas dentro da trava e leva a versão DAQUELE momento.
  // Se o outro celular já gravou depois, este fica com a versão antiga e o próximo poll busca o resto.
  const v = aplicou ? vNovo : versao_();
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
// O retrato tirado pelo servidor na hora de cada 'fecharLista' fica 1 h no cache da casa, com o id da op como chave.
function chaveRetrato_(c) { return ck_('retrato:' + c); }
function guardaRetrato_(c, o) { try { cache_().put(chaveRetrato_(c), JSON.stringify(o), 3600); } catch (e) {} }
function pegaRetrato_(c) {
  try { const v = cache_().get(chaveRetrato_(c)); const o = v ? JSON.parse(v) : null; return o && typeof o === 'object' ? o : null; } catch (e) { return null; }
}
function soltaRetrato_(c) { try { cache_().remove(chaveRetrato_(c)); } catch (e) {} }

// ---------- Abertura da lista e resumo da compra ----------

// A abertura da lista, como vai no estado: {id, por, em}, ou null. Campo 'ab' do cabeçalho: {i, q, em}.
function abertura_(c) {
  const a = c && c.ab;
  return a && typeof a === 'object' && a.i ? { id: String(a.i), por: String(a.q || ''), em: Number(a.em) || 0 } : null;
}
// Lista nova aberta agora por 'quem' (chamar com a trava). O id é o começo do id da operação (curto_), o mesmo que o
// aparelho calcula em app/js/ops.js: quem abriu sabe o id antes de o servidor responder.
function marcaAbertura_(idOp, quem, agora) {
  mudaCab_('ab', { i: curto_(idOp) || novoId_(), q: String(quem || ''), em: agora instanceof Date ? agora.getTime() : Date.now() });
}

// Resumo da compra em andamento, tirado na hora de finalizar (igual a resumoDaCompra em app/js/ops.js). Só conta o que
// está na compra (quantidade > 0):
//   pegos = quantos foram levados; comPreco = quantos desses têm preço (o total é a soma deles, se ninguém digitou outro);
//   faltou = nomes do que foi marcado "não tinha"; semPegar = nomes do que ficou na lista sem pegar (no máximo
//   MAX_RESUMO_NOMES nomes cada, na ordem da lista; nFaltou e nSemPegar são as contagens inteiras);
//   quem = {nome: quantos pegou}.
const MAX_RESUMO_NOMES = 20;
function resumoMem_(t) {
  const fal = []; const sem = []; const quem = {}; let pegos = 0; let comPreco = 0;
  t.linhas.forEach(r => {
    if (!temId_(r)) return;
    const q = r[I.qtd] === '' ? num_(r[I.padrao]) : num_(r[I.qtd]); if (!(q > 0)) return;
    const x = { n: String(r[I.nome]).slice(0, 40), o: num_(r[I.ordem]), i: String(r[I.id]) };
    if (verdade_(r[I.falta])) fal.push(x);
    else if (verdade_(r[I.pego])) {
      pegos++;
      if (r[I.preco] !== '' && r[I.preco] != null && num_(r[I.preco]) > 0) comPreco++;
      const por = String(r[I.por] || ''); if (por) quem[por] = (quem[por] || 0) + 1;
    } else sem.push(x);
  });
  const nomes = l => l.sort((a, b) => a.o - b.o || (a.i < b.i ? -1 : a.i > b.i ? 1 : 0)).slice(0, MAX_RESUMO_NOMES).map(x => x.n);
  const q2 = {}; Object.keys(quem).sort((a, b) => quem[b] - quem[a] || (a < b ? -1 : 1)).slice(0, 10).forEach(n => { q2[n] = quem[n]; });
  return { pegos: pegos, comPreco: comPreco, faltou: nomes(fal), nFaltou: fal.length, semPegar: nomes(sem), nSemPegar: sem.length, quem: q2 };
}
// O resumo gravado numa linha da aba Compras (ou null: compra de antes do resumo).
function resumoDaLinha_(r) {
  const v = r[C_RESUMO];
  if (v === '' || v == null || String(v).charAt(0) !== '{') return null;
  try { const o = JSON.parse(String(v)); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch (e) { return null; }
}

// A lista está aberta? Mesma conta de estadoApi_, com as linhas já lidas.
function abertaMem_(t) {
  const v = props_().getProperty('lista');
  if (v) return v !== 'fechada';
  return !linhas_(ABA_COMPRAS, 1).filter(temId_).length || t.linhas.some(r => temId_(r) && verdade_(r[I.pego]));
}

function idLimpo_(s) { return String(s == null ? '' : s).replace(/[^0-9a-zA-Z]/g, '').slice(0, 16); }

function aplicaOp_(op, x) {
  const t = x.t; const tipo = String(op.t || ''); const P = props_();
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
        if (t.linhas.filter(temId_).length >= MAX_ITENS) {
          x.avisos.push({ op: String(op.id || ''), item: '', msg: 'A lista chegou ao limite de itens.' });
          return;
        }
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
      marcaAbertura_(op.id, x.quem, x.agora);   // lista nova: id novo ("trazer a lista do mês", acima, mantém o que havia)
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
        if (g) { foto = g; soltaRetrato_(de); }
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
        l[I.por] = pego ? nomeLimpo_(d.por) : '';
        l[I.quando] = ms > 0 ? new Date(ms) : '';
        l[I.obs] = texto_(d.obs, 80);
        l[I.falta] = d.falta === true && !pego;
      });
      P.setProperty('lista', 'aberta');
      if (rap) P.setProperty('listaModo', 'rapida'); else P.deleteProperty('listaModo');
      // É a mesma lista de antes de fechar: a abertura continua a que estava (só nasce uma se não havia nenhuma).
      if (!abertura_(cab_())) marcaAbertura_(op.id, x.quem, x.agora);
      ativ('reabriu', '');
      return;
    }
    case 'finalizar': {
      const cid = idLimpo_(op.compra) || novoId_();
      if (linhas_(ABA_COMPRAS, 1).some(c => String(c[0]) === cid)) return;
      const info = op.info && typeof op.info === 'object' ? op.info : {};
      const itens = t.linhas.filter(l => temId_(l) && verdade_(l[I.pego]) && !verdade_(l[I.falta]) && (l[I.qtd] === '' ? num_(l[I.padrao]) : num_(l[I.qtd])) > 0);
      if (!itens.length) {
        x.avisos.push({ op: String(op.id || ''), item: '', msg: 'Nenhum item foi marcado como pego.' });
        return;
      }
      const data = /^\d{4}-\d{2}-\d{2}$/.test(String(info.data)) ? String(info.data) : hoje_();
      const ci = itens.map(l => {
        const q = l[I.qtd] === '' ? num_(l[I.padrao]) : num_(l[I.qtd]); const unit = l[I.preco] === '' || l[I.preco] == null ? '' : num_(l[I.preco]);
        return [cid, data, l[I.id], l[I.nome], l[I.secao], q, l[I.un] || 'un', unit, unit === '' ? '' : Math.round(q * unit * 100) / 100, ''];
      });
      const soma = ci.reduce((s, l) => s + (l[8] === '' ? 0 : l[8]), 0);
      const total = info.total === '' || info.total == null ? soma : num_(info.total);
      const mercado = celula_(info.mercado, 60);
      anexaCI_(ci);
      anexaCompra_([cid, data, mercado, Math.round(total * 100) / 100, ci.length, x.quem, 'app', '', new Date(), modoRapida_() ? 'rapida' : 'mes', '', JSON.stringify(resumoMem_(t))]);
      if (modoRapida_()) anotaCompraRapida_(cid);
      podaHist_(cid);
      bumpHist_();
      reiniciaMem_(t); fecharLista_(); mudaCab_('ab', null);
      ativ('finalizou', mercado);
      return;
    }
    case 'excluirCompra': if (idLimpo_(op.compra)) excluirCompra_(idLimpo_(op.compra)); return;
    // tipoCompra {compra, tipo:'mes'|'rapida'}: corrige, no histórico, se a compra foi a do mês ou uma compra rápida.
    case 'tipoCompra': {
      const tp = op.tipo === 'mes' || op.tipo === 'rapida' ? op.tipo : ''; if (!tp || !op.compra) return;
      const sc = aba_(ABA_COMPRAS); const l = linhaDe_(sc, idLimpo_(op.compra)); if (!l) return;
      garanteColunas_(sc, CAB_COMPRAS.length);
      sc.getRange(l, 10).setValue(tp); bumpHist_();
      return;
    }
    case 'guardarCupom': {
      const url = String(op.url || '').trim(); if (!url || erroDoLink_(url)) return;   // só link da SEFAZ-PE fica guardado
      const ch = chaveDaUrl_(url);
      if (chaveVelha_(ch)) return;                                                     // cupom de meses atrás não fica na espera
      juntaPendente_(url, ch);                                                         // no máximo 8 na espera
      return;
    }
    case 'descartarPendente': removerPendente_(String(op.url || '')); return;
    case 'secoes': {
      const ordem = secoesOrdem_(Array.isArray(op.ordem) ? op.ordem : []);
      P.setProperty('secoesOrdem', JSON.stringify(ordem));
      return;
    }
    // nomeLista {nome}: o nome da lista da casa (aparece em Ajustes e no convite).
    case 'nomeLista': {
      const nome = celula_(op.nome, 30);
      if (nome) P.setProperty('nomeCasa', nome);
      return;
    }
  }
  throw new Error('Operação desconhecida.');
}

// =====================================================================
// Casas e convites
// =====================================================================

// O que uma casa nova traz para tocar em "O que está faltando em casa?": sem marca, tudo com costume 0.
const INICIAL_NOVA = [
  ['Mercearia', ['Arroz', 'Feijão', 'Macarrão', 'Açúcar', 'Sal', 'Café', 'Óleo', 'Farinha de trigo', 'Farinha de mandioca', 'Cuscuz']],
  ['Molhos e enlatados', ['Molho de tomate', 'Sardinha']],
  ['Laticínios e frios', ['Leite', 'Manteiga', 'Margarina', 'Queijo', 'Presunto', 'Iogurte', 'Ovos']],
  ['Padaria e biscoitos', ['Pão francês', 'Pão de forma', 'Biscoito']],
  ['Carnes, aves e peixes', ['Frango', 'Carne moída', 'Carne', 'Charque', 'Linguiça', 'Peixe']],
  ['Verduras e legumes', ['Cebola', 'Tomate', 'Alho', 'Batata', 'Cenoura', 'Coentro']],
  ['Frutas', ['Banana', 'Laranja', 'Maçã', 'Mamão', 'Limão']],
  ['Higiene pessoal', ['Papel higiênico', 'Sabonete', 'Pasta de dente', 'Shampoo']],
  ['Limpeza', ['Sabão em pó', 'Detergente', 'Água sanitária']],
  ['Bebidas', ['Refrigerante', 'Água']],
];

const MSG_OCUPADO = 'O app está ocupado agora. Tente de novo.';
const MSG_CONVITE = 'Esse convite não vale mais. Peça outro a quem convidou você.';
const MSG_SEM_VAGA = 'No momento não há vaga para lista nova. Fale com quem mantém o app.';

// ---------- Registro de casas (Property 'casas': [{id, em, ok, idem}]) ----------
// Só é gravado com a trava pública.
function casasReg_() { return lista_(loja_().getProperty('casas')).filter(c => c && typeof c === 'object' && RE_CASA.test(String(c.id))); }
function gravaCasas_(l) { loja_().setProperty('casas', JSON.stringify(l)); }

// Este pedido de criação (mesmo 'idem') já foi atendido, ou está sendo? Devolve a resposta, ou null.
function achaCriada_(reg, idem, agora) {
  const c = reg.filter(x => x.idem === idem)[0];
  if (!c) return null;
  let o = null;
  try { o = JSON.parse(loja_().getProperty(c.id + ':cab') || 'null'); } catch (e) {}
  if (o && o.k) return { ok: true, k: c.id + '.' + o.k, casa: { id: c.id, nome: String(o.nome || 'Lista') }, v: Number(o.v || 1) };
  if (!c.ok && agora - Number(c.em) < RESERVA_MS) return erro_('pendente', 'Ainda estou criando a sua lista. Aguarde um instante.');
  return null;
}

// Contam as casas prontas e as reservas com menos de 10 minutos.
function limiteCasas_(reg, agora, peloEditor) {
  const vivas = reg.filter(c => c.ok || agora - Number(c.em) < RESERVA_MS);
  if (vivas.length >= MAX_CASAS) return erro_('limite', MSG_SEM_VAGA);
  if (!peloEditor && vivas.filter(c => agora - Number(c.em) < 86400000).length >= MAX_CASAS_DIA) {
    return erro_('limite', 'Muitas listas foram criadas hoje. Tente de novo amanhã.');
  }
  return null;
}

// criarCasa (pública): {quem, nomeLista?, idem} → {ok, k:'<id>.<segredo>', casa:{id,nome}, v}. O estado vem pelo primeiro sync.
// 'idem' é obrigatório e fica na reserva: toque duplo, reenvio ou app reaberto recebem a mesma casa, nunca uma segunda.
function apiCriarCasa_(req) {
  const idem = String(req.idem == null ? '' : req.idem);
  if (!RE_IDEM.test(idem)) return erro_('erro', 'Atualize o app e tente de novo.');
  const quem = nomeLimpo_(req.quem);
  if (!quem) return erro_('erro', 'Escreva seu nome primeiro.');
  return criaCasa_(idem, quem, celula_(req.nomeLista, 30) || celula_('Lista de ' + quem, 30), false);
}

// Valida tudo fora de trava; só a reserva no registro usa a trava pública. Nunca pega a trava de casa.
function criaCasa_(idem, quem, nome, peloEditor) {
  const st = loja_(); const agora = Date.now();
  if (!peloEditor && st.getProperty('criacao') === 'fechada') {
    return erro_('fechado', 'Por enquanto não dá para criar lista nova por aqui. Peça um convite a quem já usa.');
  }
  const reg0 = casasReg_();
  let ja = achaCriada_(reg0, idem, agora) || limiteCasas_(reg0, agora, peloEditor);
  if (ja) return ja;
  // O único ponto que lê a loja inteira, e só depois de os limites passarem.
  if (bytes_(JSON.stringify(st.getProperties())) > MAX_LOJA) return erro_('limite', MSG_SEM_VAGA);

  let id = ''; const mortas = [];
  const t = comTravaPub_(3000, () => {
    let reg = casasReg_();
    ja = achaCriada_(reg, idem, agora) || limiteCasas_(reg, agora, peloEditor);
    if (ja) return ja;
    // Sai do registro a reserva morta (criação que caiu no meio). Reserva cuja casa já tem cabeçalho nunca é apagada:
    // só é corrigida para pronta.
    reg = reg.filter(c => {
      if (c.ok && c.idem !== idem) return true;
      if (st.getProperty(c.id + ':cab') != null) { c.ok = 1; return true; }
      if (c.idem !== idem && agora - Number(c.em) < RESERVA_MS) return true;
      mortas.push(String(c.id)); return false;
    });
    do { id = sorteia_(LETRAS_CASA, 6); } while (reg.some(c => c.id === id) || st.getProperty(id + ':cab') != null);
    reg.push({ id: id, em: agora, ok: 0, idem: idem });
    gravaCasas_(reg);
    return null;
  });
  if (!t.ok) return erro_('erro', MSG_OCUPADO);
  if (t.r) return t.r;

  const antes = CASA;
  try {
    mortas.forEach(apagaCasa_);
    CASA = casa_(id);
    montaCasa_();
    const cab = { k: segredo_(), v: 1, hv: 0, esq: '3', esqApi: ESQ_API, lista: 'aberta', modo: 'rapida', pes: quem ? [quem] : [], pd: quem ? [diaN_()] : [], nome: nome, visto: hoje_(), em: agora };
    if (quem) cab.ab = { i: novoId_(), q: quem, em: agora };   // a primeira lista da casa: aberta por quem criou
    // A única escrita de cabeçalho fora da trava de casa: ninguém tem a chave ainda.
    st.setProperty(id + ':cab', JSON.stringify(cab));
    delete CABS[id];
    try { cache_().remove('H:' + id); } catch (e) {}
    // Se a trava pública estiver ocupada, a reserva fica como está e é corrigida depois (o cabeçalho existe).
    comTravaPub_(3000, () => {
      const reg = casasReg_(); const c = reg.filter(x => x.id === id)[0];
      if (c) { c.ok = 1; gravaCasas_(reg); }
    });
    return { ok: true, k: id + '.' + cab.k, casa: { id: id, nome: nome }, v: 1 };
  } catch (err) {
    try {
      apagaCasa_(id);
      comTravaPub_(3000, () => { gravaCasas_(casasReg_().filter(c => c.id !== id)); });
    } catch (e2) {}
    CASA = antes;
    return erro_('erro', 'Não consegui criar a lista agora. Tente de novo.');
  }
}

// As quatro abas da casa, já no formato final e cortadas (a planilha tem teto de células): Itens com 100 linhas,
// as outras com 50. Elas crescem sozinhas (garanteLinhas_) quando a casa precisa.
function montaCasa_() {
  const faz = (nome, cab, linhas, textos) => {
    const s = criaAba_(nome, cab);
    const sobraC = s.getMaxColumns() - cab.length; if (sobraC > 0) s.deleteColumns(cab.length + 1, sobraC);
    const sobraL = s.getMaxRows() - linhas; if (sobraL > 0) s.deleteRows(linhas + 1, sobraL);
    // Texto livre em formato texto: "=x" não vira fórmula, "1/2" não vira data.
    textos.forEach(c => s.getRange(1, c, s.getMaxRows(), 1).setNumberFormat('@'));
    return s;
  };
  const sh = faz(ABA, CAB_API, 100, COLS_TEXTO.map(c => c + 1));
  faz(ABA_COMPRAS, CAB_COMPRAS, 50, [1, 3, 6, 8]);
  faz(ABA_CI, CAB_CI, 50, [1, 3, 4, 5, 10]);
  faz(ABA_APELIDOS, CAB_APELIDOS, 50, [1, 2]);
  const linhas = []; let n = 0;
  INICIAL_NOVA.forEach(par => par[1].forEach(nome => { linhas.push([novoId_(), par[0], nome, 0, 'un', 0, false, '', '', ++n, '', '', false]); }));
  sh.getRange(2, 1, linhas.length, NCOL).setValues(linhas);
  SpreadsheetApp.flush();
}

// Apaga uma casa: primeiro o cabeçalho (a chave morre na hora), depois abas, Properties e o código do convite.
// Não mexe no registro 'casas' (quem chama cuida). Nunca apaga a casa do dono.
function apagaCasa_(id) {
  id = String(id);
  if (!RE_CASA.test(id)) return;
  const antes = CASA; CASA = casa_(id);
  try {
    const st = loja_(); const cv = convite_();
    st.deleteProperty(CASA.pre + 'cab');
    delete CABS[id];
    try { cache_().removeAll(['H:' + id, 'nc:' + id]); } catch (e) {}
    [ABA, ABA_COMPRAS, ABA_CI, ABA_APELIDOS].forEach(n => { const s = aba_(n); if (s) ss_().deleteSheet(s); });
    ['atividade', 'opsVistas', 'pendentes', 'convite'].forEach(n => { st.deleteProperty(CASA.pre + n); });
    if (cv && cv.c) st.deleteProperty('cod:' + cv.c);
  } finally { CASA = antes; }
}

// ---------- Convite ----------
// Um por casa (Property 'convite': {t: token, c: código curto, ate, ap: [aparelhos que já entraram], por}).
// 'cod:<CÓDIGO>' (global) → id da casa. O convite não é a chave: vence e aceita no máximo 10 aparelhos.
function convite_() {
  try {
    const o = JSON.parse(props_().getProperty('convite') || 'null');
    return o && typeof o === 'object' && Array.isArray(o.ap) && o.t && o.c ? o : null;
  } catch (e) { return null; }
}
function apagaConvite_() {
  const cv = convite_();
  if (cv) loja_().deleteProperty('cod:' + cv.c);
  props_().deleteProperty('convite');
}
// Convite novo no lugar do que houver (chamar com a trava de casa).
function novoConvite_(por) {
  apagaConvite_();
  const st = loja_(); let c;
  do { c = sorteia_(LETRAS_COD, 6); } while (st.getProperty('cod:' + c) != null);
  const cv = { t: segredo_(), c: c, ate: Date.now() + VALE_MS, ap: [], por: String(por || '') };
  st.setProperty('cod:' + c, CASA.id);
  props_().setProperty('convite', JSON.stringify(cv));
  try { cache_().remove('nc:' + CASA.id); } catch (e) {}
  return cv;
}

// convidar (com chave) → {ok, convite:'<id>-<token>', codigo:'K7QP3M', ate:<ms>, casa}.
// Convite vivo é renovado (mesmo token, mesmo código, mais 7 dias): abrir "Convidar" nunca mata o link já enviado.
// Renovar não devolve vagas: o mesmo link aceita 10 aparelhos ao todo. Convite que já encheu não vale mais para
// ninguém; aí (e só aí) "Convidar" entrega um convite novo, com outro link e outro código.
function apiConvidar_() {
  let cv = null;
  comTravaCasa_(() => {
    cv = convite_();
    if (cv && Number(cv.ate) > Date.now() && cv.ap.length < MAX_APARELHOS) {
      cv.ate = Date.now() + VALE_MS;
      props_().setProperty('convite', JSON.stringify(cv));
    } else cv = novoConvite_(QUEM_API);
  }, 15000);
  return { ok: true, convite: CASA.id + '-' + cv.t, codigo: cv.c, ate: cv.ate, casa: casaApi_() };
}

// entrar (pública): {quem, convite, idem, mesmo?} → {ok, k, casa:{id,nome}, de}.
// 'convite' é o token do link ('<id>-<32 hex>') ou o código curto de 6 caracteres. 'idem' identifica o aparelho:
// repetir o pedido devolve a mesma chave sem gastar outro lugar. Toda falha do convite tem a mesma resposta.
function apiEntrar_(req) {
  const idem = String(req.idem == null ? '' : req.idem);
  if (!RE_IDEM.test(idem)) return erro_('erro', 'Atualize o app e tente de novo.');
  const quem = nomeLimpo_(req.quem);
  if (!quem) return erro_('erro', 'Escreva seu nome primeiro.');
  const naoVale = () => erro_('convite', MSG_CONVITE);
  const bruto = String(req.convite == null ? '' : req.convite).trim().slice(0, 100);
  let id = ''; let token = ''; let cod = '';
  const mt = RE_TOKEN.exec(bruto);
  if (mt) { id = mt[1]; token = mt[2]; }       // 128 bits: não precisa de contador
  else {
    cod = bruto.toUpperCase().replace(/[\s-]+/g, '');
    if (!RE_COD.test(cod)) return naoVale();   // malformado: não conta e não lê nada
    // Conta a TENTATIVA (não o erro) antes de consultar, com a trava pública: pedidos em paralelo não furam o teto.
    // Janela deslizante (hora atual + hora anterior), para não dobrar na virada da hora.
    const h = Math.floor(Date.now() / 3600000);
    const t = comTravaPub_(2000, () => {
      const cache = cache_(); const g = cache.getAll(['tent:' + h, 'tent:' + (h - 1)]) || {};
      const n = Number(g['tent:' + h] || 0);
      if (n + Number(g['tent:' + (h - 1)] || 0) >= MAX_TENT) return false;
      cache.put('tent:' + h, String(n + 1), 7500);
      return true;
    });
    if (!t.ok) return erro_('erro', MSG_OCUPADO);
    if (!t.r) return erro_('limite', 'Muitas tentativas de código agora. Copie a mensagem do convite inteira e cole aqui, ou tente daqui a uma hora.');
    id = String(loja_().getProperty('cod:' + cod) || '');
    if (id !== '0' && !RE_CASA.test(id)) return naoVale();
  }
  CASA = casa_(id);
  const confere = cv => !!cv && (token ? cv.t === token : cv.c === cod) && Number(cv.ate) > Date.now();
  const knc = 'nc:' + id; let semConvite = false;
  try { semConvite = cache_().get(knc) === '1'; } catch (e) {}
  if (semConvite) return naoVale();
  let cv = convite_();
  if (!cv) { try { cache_().put(knc, '1', 60); } catch (e) {} return naoVale(); }
  const cab = cab_();
  if (!confere(cv) || !cab || !cab.k) return naoVale();
  const pronto = () => ({ ok: true, k: chaveCompleta_(), casa: casaApi_(), de: String(cv.por || '') });
  if (cv.ap.indexOf(idem) >= 0) return pronto();                       // este aparelho já entrou: nada a gravar
  if (cv.ap.length >= MAX_APARELHOS) return naoVale();
  if ((cab.pes || []).indexOf(quem) >= 0 && req.mesmo !== true) return erro_('nome', 'Já tem alguém com esse nome nesta lista.');
  // Só agora a trava de casa, numa seção só.
  let r = null;
  try {
    comTravaCasa_(() => {
      cv = convite_();
      if (!confere(cv) || !cab_() || !cab_().k) { r = naoVale(); return; }
      if (cv.ap.indexOf(idem) >= 0) return;
      if (cv.ap.length >= MAX_APARELHOS) { r = naoVale(); return; }
      cv.ap.push(idem);
      props_().setProperty('convite', JSON.stringify(cv));
      juntaPessoa_(quem);
      atividade_([{ q: quem, t: 'entrou', n: '', em: Date.now() }]);
      bump_();
    }, 5000, true);
  } catch (e) { return erro_('erro', MSG_OCUPADO); }
  return r || pronto();
}

// trocarChave (com chave) → {ok, k}. "Tirar o acesso dos outros celulares": segredo novo, convite apagado.
// No máximo 3 por dia por casa. A criação da casa deixa de responder ao 'idem' antigo (senão devolveria a chave nova).
function apiTrocarChave_() {
  let r = null;
  comTravaCasa_(() => {
    const c = cab_(); const hoje = hoje_();
    const n = c.trocas && c.trocas.d === hoje ? Number(c.trocas.n) || 0 : 0;
    if (n >= 3) { r = erro_('limite', 'A chave já foi trocada 3 vezes hoje. Tente amanhã.'); return; }
    if (!esqueceIdem_()) { r = erro_('erro', MSG_OCUPADO); return; }
    mudaCab_('trocas', { d: hoje, n: n + 1 });
    mudaCab_('k', segredo_());
    // Os outros celulares saíram: em "Pessoas" fica só quem pediu. Os outros voltam à lista ao entrar de novo.
    gravaPes_([QUEM_API], [diaN_()]);
    apagaConvite_();
    bump_();
  }, 15000);
  return r || { ok: true, k: chaveCompleta_() };
}
function esqueceIdem_() {
  if (CASA.id === '0') return true;
  const id = CASA.id;
  return comTravaPub_(2000, () => {
    const reg = casasReg_(); const c = reg.filter(x => x.id === id)[0];
    if (c && c.idem) { delete c.idem; gravaCasas_(reg); }
  }).ok;
}

// =====================================================================
// Funções de editor (o dono roda pelo editor do Apps Script)
// =====================================================================
// Nenhuma recebe argumento nem devolve valor: só escrevem no registro. O alvo vem de ALVO_ID e ALVO_NOME, no começo
// do arquivo.

// Cria a chave da casa do dono (se ainda não existe) e mostra o código que se cola no app.
function gerarChave() {
  CASA = CASA0; let k = '';
  comTravaCasa_(() => { if (!cab_().k) mudaCab_('k', segredo_()); k = String(cab_().k); }, 20000);
  mostraConexao_(k);   // o código sai só no registro do editor
}

// Gera outra chave para a casa ALVO_ID (vazio: a do dono). Todos os celulares dela saem e precisam entrar de novo.
function trocarChave() {
  const id = alvo_(true); if (!id) return;
  CASA = casa_(id); let k = '';
  comTravaCasa_(() => {
    if (!cab_()) return;
    esqueceIdem_();
    mudaCab_('k', segredo_()); gravaPes_([], []); apagaConvite_(); bump_();
    k = String(cab_().k);
  }, 20000);
  if (!k) { Logger.log('Não achei a casa ' + id + '.'); return; }
  if (id === '0') mostraConexao_(k);
  else Logger.log('Chave da casa ' + id + ' trocada. Para alguém voltar a ela, rode conviteDeSocorro().');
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
}

// O id em ALVO_ID. comDono: vazio (ou "0") vale a casa do dono.
function alvo_(comDono) {
  const id = String(ALVO_ID || '').trim().toLowerCase();
  if (comDono && (id === '' || id === '0')) return '0';
  if (RE_CASA.test(id)) return id;
  Logger.log('Escreva o id da casa em ALVO_ID, no começo do arquivo (6 letras e números, como aparece em listarCasas), salve e rode de novo.');
  return '';
}

function cabDe_(id) {
  try { return JSON.parse(loja_().getProperty((id === '0' ? '' : id + ':') + 'cab') || 'null'); } catch (e) { return null; }
}

// Conferência rápida da casa do dono.
function conferir() {
  CASA = CASA0;
  Logger.log(ss_().getSheets().map(s => s.getName() + ':' + s.getLastRow()).join(' | '));
  const sh = aba_(ABA);
  if (!sh) { Logger.log('A aba Itens ainda não existe: ela nasce no primeiro uso do app.'); return; }
  Logger.log(sh.getRange(1, 1, 1, CAB.length).getValues()[0].join(','));
  const itens = linhas_(ABA, CAB.length).filter(temId_);
  Logger.log(itens.length + ' itens; ex.: ' + itens.slice(0, 3).map(r => r[2]).join(', '));
}

// Todas as casas: id, nome, pessoas, criada, última escrita e versão.
function listarCasas() {
  const linha = (id, c, extra) => id + ' | ' + (c ? [c.nome || (id === '0' ? '(casa do dono)' : ''), (c.pes || []).join(', '), c.em ? dataTxt_(new Date(Number(c.em))) : '-', c.visto || '-', 'v' + (c.v || 0)].join(' | ') : '(sem cabeçalho)') + (extra || '');
  Logger.log('id | nome | pessoas | criada | última escrita | versão');
  Logger.log(linha('0', cabDe_('0')));
  const reg = casasReg_();
  reg.forEach(r => { Logger.log(linha(String(r.id), cabDe_(String(r.id)), r.ok ? '' : ' | (criação não terminou)')); });
  Logger.log(reg.length + ' de ' + MAX_CASAS + ' vagas usadas. Criação pelo app: ' + (loja_().getProperty('criacao') === 'fechada' ? 'fechada' : 'aberta') + '.');
}

// Casas sem escrita há 60 dias, ou com uma pessoa só e nenhuma compra.
function casasParadas() {
  let n = 0;
  casasReg_().forEach(r => {
    const id = String(r.id); const c = cabDe_(id); if (!c) return;
    const dias = c.visto ? diasEntre_(c.visto, hoje_()) : 9999;
    CASA = casa_(id);
    const semCompra = linhas_(ABA_COMPRAS, 1).filter(temId_).length === 0;
    if (dias >= 60 || ((c.pes || []).length <= 1 && semCompra)) {
      n++; Logger.log(id + ' | ' + (c.nome || '') + ' | ' + (c.pes || []).join(', ') + ' | última escrita: ' + (c.visto || '-') + (semCompra ? ' | nenhuma compra' : ''));
    }
  });
  CASA = CASA0;
  Logger.log(n ? n + ' casa(s) parada(s). Para apagar uma: escreva o id em ALVO_ID e rode apagarCasa().' : 'Nenhuma casa parada.');
}

// Apaga a casa ALVO_ID inteira (abas, Properties, convite e a vaga no registro). Não tem volta.
function apagarCasa() {
  const id = alvo_(false); if (!id) return;
  const c = cabDe_(id);
  apagaCasa_(id);
  const t = comTravaPub_(5000, () => { gravaCasas_(casasReg_().filter(x => x.id !== id)); });
  Logger.log((c ? 'Casa ' + id + ' (' + (c.nome || '') + ') apagada.' : 'Não havia cabeçalho da casa ' + id + '; limpei o que restava dela.') + (t.ok ? '' : ' O registro estava ocupado: rode reconstruirCasas().'));
}

function mostraConvite_(cv) {
  Logger.log('Código do convite: ' + cv.c.slice(0, 3) + ' ' + cv.c.slice(3) + ' (a pessoa abre o app, toca em "Tenho um convite" e digita).');
  Logger.log('Ou acrescente isto ao endereço do app: #j=' + CASA.id + '-' + cv.t + '&c=' + cv.c);
  Logger.log('Vale até ' + Utilities.formatDate(new Date(cv.ate), 'America/Recife', 'dd/MM/yyyy HH:mm') + ', para ' + MAX_APARELHOS + ' aparelhos.');
}

// Para a casa em que todos perderam o acesso: cria um convite novo na casa ALVO_ID (vazio: a do dono).
function conviteDeSocorro() {
  const id = alvo_(true); if (!id) return;
  CASA = casa_(id); let cv = null;
  comTravaCasa_(() => { if (cab_() && cab_().k) cv = novoConvite_(''); }, 20000);
  if (!cv) { Logger.log('Não achei a casa ' + id + '.'); return; }
  Logger.log('Convite novo da casa ' + id + ' (' + casaApi_().nome + '). O convite anterior deixou de valer.');
  mostraConvite_(cv);
}

// Cria uma casa com o nome ALVO_NOME, mesmo com a criação pelo app fechada, e mostra o convite dela.
function criarCasaPeloEditor() {
  const nome = celula_(ALVO_NOME, 30);
  if (!nome) { Logger.log('Escreva o nome da lista em ALVO_NOME, no começo do arquivo, salve e rode de novo.'); return; }
  const r = criaCasa_(sorteia_(LETRAS_CASA, 20), '', nome, true);
  if (!r.ok) { Logger.log('Não criei: ' + r.erro); return; }
  CASA = casa_(r.casa.id); let cv = null;
  comTravaCasa_(() => { cv = novoConvite_(''); }, 20000);
  Logger.log('Casa criada: ' + r.casa.id + ' (' + nome + ').');
  mostraConvite_(cv);
}

// Liga e desliga a criação de casa pelo app (a ação pública 'criarCasa'). Fechada, só criarCasaPeloEditor() cria.
function fecharCriacao() { loja_().setProperty('criacao', 'fechada'); Logger.log('Criação de lista pelo app: fechada.'); }
function abrirCriacao() { loja_().deleteProperty('criacao'); Logger.log('Criação de lista pelo app: aberta.'); }

// Refaz o registro 'casas' a partir dos cabeçalhos que existem.
function reconstruirCasas() {
  const st = loja_(); const velho = {};
  casasReg_().forEach(c => { velho[c.id] = c; });
  const reg = [];
  st.getKeys().forEach(k => {
    const m = /^([a-z2-9]{6}):cab$/.exec(k); if (!m) return;
    const c = cabDe_(m[1]) || {}; const a = velho[m[1]] || {};
    const novo = { id: m[1], em: Number(a.em || c.em || Date.now()), ok: 1 };
    if (a.idem) novo.idem = a.idem;
    reg.push(novo);
  });
  const t = comTravaPub_(5000, () => { gravaCasas_(reg); });
  Logger.log(t.ok ? 'Registro refeito: ' + reg.length + ' casa(s).' : 'O registro estava ocupado. Rode de novo.');
}

// Só para voltar ao Codigo.gs de antes das casas: copia o cabeçalho da casa do dono para as Properties antigas.
function desfazerCab() {
  const c = cabDe_('0');
  if (!c) { Logger.log('A casa do dono ainda não tem cabeçalho: não há o que desfazer.'); return; }
  const st = loja_();
  const poe = (n, v) => { if (v == null || v === '') st.deleteProperty(n); else st.setProperty(n, String(v)); };
  poe('chaveApi', c.k); poe('versao', c.v || 0); poe('histV', c.hv || 0); poe('esquema', c.esq); poe('esquemaApi', c.esqApi);
  poe('lista', c.lista); poe('listaModo', c.modo); poe('comprasRapidas', c.rap);
  poe('secoesOrdem', c.sec ? JSON.stringify(c.sec) : ''); poe('pessoas', JSON.stringify(c.pes || []));
  Logger.log('Properties antigas atualizadas com o cabeçalho da casa do dono (versão ' + (c.v || 0) + ').');
}
