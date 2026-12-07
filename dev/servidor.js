// Servidor local de desenvolvimento do Mercado. Sem dependências: só Node.
//
//   node dev/servidor.js            → http://localhost:5173
//   node dev/servidor.js --limpar   → começa com a planilha de mentira vazia
//   node dev/servidor.js --lento=800  → atrasa cada resposta da API (simula sinal ruim)
//   node dev/servidor.js --rede     → aceita conexões da rede local (testar no celular)
//   outras: --porta=5173  --dados=caminho/do/arquivo.json
//   node dev/servidor.js --teste    → liga POST /dev (relógio, Properties, falhas simuladas): só para os testes
//   node dev/servidor.js --api=     → o que /config.js entrega em API (padrão '/api'; vazio = app sem servidor configurado)
//
// Faz duas coisas:
//   1) serve a pasta app/ como site estático;
//   2) em POST /api roda o apps-script/Codigo.gs DE VERDADE dentro de node:vm, com imitações
//      dos serviços do Apps Script (planilha em memória, Properties, Cache, UrlFetch, XmlService...).
// O que seria a planilha fica em dev/dados.json.
// Cada resposta de /api leva o cabeçalho X-Dev-Conta: quantas vezes aquela execução pegou cada trava, leu ou gravou
// Properties, mexeu no cache e chamou a planilha (os testes conferem o "caminho rápido" por ele).
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const RAIZ = path.resolve(__dirname, '..');
const PASTA_APP = path.join(RAIZ, 'app');
const CODIGO = path.join(RAIZ, 'apps-script', 'Codigo.gs');
const NFCE = path.join(__dirname, 'nfce-exemplo.xml');

function opcao(nome, padrao) {
  const a = process.argv.slice(2).find(x => x === '--' + nome || x.startsWith('--' + nome + '='));
  if (!a) return padrao;
  return a.includes('=') ? a.slice(a.indexOf('=') + 1) : true;
}
const PORTA = Number(opcao('porta', 5173));
const LENTO = Number(opcao('lento', 0)) || 0;
const DADOS = path.resolve(String(opcao('dados', path.join(__dirname, 'dados.json'))));
const REDE = !!opcao('rede', false);
const TESTE = !!opcao('teste', false);
const API_CONFIG = String(opcao('api', '/api') === true ? '' : opcao('api', '/api'));
const CHAVE_DEV = 'dev';

// =====================================================================
// O "mundo": tudo o que no Google ficaria guardado (planilha, Properties, cache)
// =====================================================================

const mundo = {
  abas: [], props: {}, cache: new Map(), sujo: false, novaData: ms => new Date(ms),
  desloca: 0,       // relógio simulado: milissegundos somados à hora de verdade
  falhar: null,     // {ponto, n, morre}: a n-ésima passagem pelo ponto lança erro (morre: a execução inteira "cai")
  gatilho: null,    // {ponto, props}: ao passar pelo ponto, outra execução "grava" essas Properties no meio
  ocupar: null,     // 'script' | 'user': na próxima execução, essa trava está com outro
};
const agora = () => Date.now() + mundo.desloca;

// A execução em andamento (cada pedido é uma): contadores e travas que ela segura.
let exec = null; let ultimaConta = null;
const contaZero = () => ({ travaCasa: 0, travaPub: 0, planilha: 0, planilhaNaTrava: 0, propsLe: 0, propsLeTudo: 0, propsGrava: 0, cache: 0, busca: 0 });
function conta(tipo) {
  if (!exec) return;
  if (exec.morta) throw new Error('Execução interrompida (simulado).');
  exec.conta[tipo]++;
  if (tipo === 'planilha' && exec.travaScript) exec.conta.planilhaNaTrava++;
}
// Ponto nomeado (ex.: 'insertSheet', 'setProperty:casas', 'cachePut:H:0'), para os testes de falha e de corrida.
function passo(nome) {
  const g = mundo.gatilho;
  if (g && g.ponto === nome) {
    mundo.gatilho = null;
    Object.keys(g.props || {}).forEach(k => { if (g.props[k] == null) delete mundo.props[k]; else mundo.props[k] = String(g.props[k]); });
    mundo.sujo = true;
  }
  const f = mundo.falhar;
  if (f && f.ponto === nome && --f.n <= 0) {
    mundo.falhar = null;
    if (f.morre && exec) exec.morta = true;
    throw new Error('Falha simulada em ' + nome + '.');
  }
}
const LINHAS_NOVA = 1000; const COLUNAS_NOVA = 26;   // tamanho de uma aba recém-criada

function carregar() {
  if (opcao('limpar', false)) { try { fs.unlinkSync(DADOS); } catch (e) {} }
  try {
    const d = JSON.parse(fs.readFileSync(DADOS, 'utf8'));
    mundo.abas = (d.abas || []).map(a => ({
      nome: a.nome, linhas: a.linhas || [], congeladas: a.congeladas || 0,
      maxL: a.maxL || Math.max(LINHAS_NOVA, (a.linhas || []).length), maxC: a.maxC || COLUNAS_NOVA,
    }));
    mundo.props = d.props || {};
  } catch (e) { mundo.abas = []; mundo.props = {}; }
  if (!mundo.abas.length) mundo.abas.push({ nome: 'Página1', linhas: [], congeladas: 0, maxL: LINHAS_NOVA, maxC: COLUNAS_NOVA });   // planilha recém-criada
  // A casa do dono usa sempre a chave 'dev'. Na primeira vez ela está só na Property antiga (o Codigo.gs migra
  // sozinho para o cabeçalho 'cab'); depois, no cabeçalho.
  mundo.props.chaveApi = CHAVE_DEV;
  try { const c = JSON.parse(mundo.props.cab); if (c && typeof c === 'object') { c.k = CHAVE_DEV; mundo.props.cab = JSON.stringify(c); } } catch (e) {}
  mundo.sujo = true;
}

function salvar() {
  if (!mundo.sujo) return;
  mundo.sujo = false;
  fs.mkdirSync(path.dirname(DADOS), { recursive: true });
  fs.writeFileSync(DADOS, JSON.stringify({ props: mundo.props, abas: mundo.abas }, null, 1));
}

// ---------- SpreadsheetApp ----------

function ehData(v) { return Object.prototype.toString.call(v) === '[object Date]'; }
// Datas ficam guardadas como {__d: ms}; cada execução recebe um Date do seu próprio contexto.
function guarda(v) {
  if (v === undefined || v === null) return '';
  if (ehData(v)) return { __d: Number(v) };
  if (typeof v === 'object') return String(v);
  return v;
}
function entrega(v) { return v && typeof v === 'object' && '__d' in v ? mundo.novaData(v.__d) : (v === undefined || v === null ? '' : v); }
function vazia(v) { return v === '' || v === undefined || v === null; }

function fazIntervalo(aba, l, c, nl, nc) {
  l = Number(l); c = Number(c); nl = nl === undefined ? 1 : Number(nl); nc = nc === undefined ? 1 : Number(nc);
  if (!(l >= 1) || !(c >= 1) || !(nl >= 1) || !(nc >= 1)) {
    throw new Error('Intervalo inválido na aba ' + aba.nome + ': getRange(' + [l, c, nl, nc].join(', ') + ')');
  }
  if (l + nl - 1 > aba.maxL || c + nc - 1 > aba.maxC) {
    throw new Error('Intervalo fora da aba ' + aba.nome + ' (' + aba.maxL + ' linhas x ' + aba.maxC + ' colunas): getRange(' + [l, c, nl, nc].join(', ') + ')');
  }
  const celula = (i, j) => { const r = aba.linhas[l - 1 + i]; return r ? r[c - 1 + j] : ''; };
  const poe = (i, j, v) => {
    while (aba.linhas.length < l + i) aba.linhas.push([]);
    const r = aba.linhas[l - 1 + i];
    while (r.length < c - 1 + j) r.push('');
    r[c - 1 + j] = guarda(v);
    mundo.sujo = true;
  };
  const R = {
    getValues() {
      conta('planilha');
      const out = [];
      for (let i = 0; i < nl; i++) { const r = []; for (let j = 0; j < nc; j++) r.push(entrega(celula(i, j))); out.push(r); }
      return out;
    },
    getValue() { conta('planilha'); return entrega(celula(0, 0)); },
    setValues(m) {
      conta('planilha'); passo('setValues'); passo('setValues:' + aba.nome);
      if (!Array.isArray(m) || m.length !== nl || m.some(r => !Array.isArray(r) || r.length !== nc)) {
        throw new Error('O número de linhas ou colunas dos dados não bate com o intervalo (' + nl + ' x ' + nc + ') na aba ' + aba.nome + '.');
      }
      for (let i = 0; i < nl; i++) for (let j = 0; j < nc; j++) poe(i, j, m[i][j]);
      return R;
    },
    setValue(v) { conta('planilha'); for (let i = 0; i < nl; i++) for (let j = 0; j < nc; j++) poe(i, j, v); return R; },
    clearContent() {
      conta('planilha');
      for (let i = 0; i < nl; i++) { const r = aba.linhas[l - 1 + i]; if (r) for (let j = 0; j < nc; j++) if (c - 1 + j < r.length) r[c - 1 + j] = ''; }
      mundo.sujo = true; return R;
    },
    clear() { return R.clearContent(); },
    setNumberFormat() { conta('planilha'); return R; },
    setFontWeight() { return R; },
    getNumRows() { return nl; },
    getNumColumns() { return nc; },
  };
  return R;
}

function fazAba(aba) {
  const ultima = () => { for (let i = aba.linhas.length - 1; i >= 0; i--) if (aba.linhas[i].some(v => !vazia(v))) return i + 1; return 0; };
  // Como na planilha de verdade: a aba tem um número de linhas e de colunas, e escrever além do fim dá erro.
  const tira = (n, q) => {
    n = Number(n); q = q === undefined ? 1 : Number(q);
    if (!(n >= 1) || !(q >= 1) || n + q - 1 > aba.maxL) throw new Error('deleteRows fora da aba ' + aba.nome + '.');
    if (q >= aba.maxL) throw new Error('Não dá para apagar todas as linhas da aba ' + aba.nome + '.');
    aba.linhas.splice(n - 1, q); aba.maxL -= q; mundo.sujo = true;
  };
  const S = {
    getName() { return aba.nome; },
    setName(n) { conta('planilha'); aba.nome = String(n); mundo.sujo = true; return S; },
    getLastRow() { conta('planilha'); return ultima(); },
    getLastColumn() { conta('planilha'); let m = 0; aba.linhas.forEach(r => { for (let j = r.length - 1; j >= m; j--) if (!vazia(r[j])) { m = j + 1; break; } }); return m; },
    getMaxRows() { conta('planilha'); return aba.maxL; },
    getMaxColumns() { conta('planilha'); return aba.maxC; },
    insertColumnsAfter(depois, q) {
      conta('planilha'); depois = Number(depois); q = q === undefined ? 1 : Number(q);
      if (!(depois >= 1) || depois > aba.maxC || !(q >= 1)) throw new Error('insertColumnsAfter fora da aba ' + aba.nome + '.');
      aba.linhas.forEach(r => { if (r.length > depois) r.splice(depois, 0, ...new Array(q).fill('')); });
      aba.maxC += q; mundo.sujo = true; return S;
    },
    insertRowsAfter(depois, q) {
      conta('planilha'); depois = Number(depois); q = q === undefined ? 1 : Number(q);
      if (!(depois >= 1) || depois > aba.maxL || !(q >= 1)) throw new Error('insertRowsAfter fora da aba ' + aba.nome + '.');
      if (aba.linhas.length > depois) aba.linhas.splice(depois, 0, ...Array.from({ length: q }, () => []));
      aba.maxL += q; mundo.sujo = true; return S;
    },
    deleteColumns(c, q) {
      conta('planilha'); c = Number(c); q = q === undefined ? 1 : Number(q);
      if (!(c >= 1) || !(q >= 1) || c + q - 1 > aba.maxC || q >= aba.maxC) throw new Error('deleteColumns fora da aba ' + aba.nome + '.');
      aba.linhas.forEach(r => { r.splice(c - 1, q); });
      aba.maxC -= q; mundo.sujo = true; return S;
    },
    getRange(l, c, nl, nc) { return fazIntervalo(aba, l, c, nl, nc); },
    getDataRange() { return fazIntervalo(aba, 1, 1, Math.max(ultima(), 1), Math.max(S.getLastColumn(), 1)); },
    appendRow(r) {
      conta('planilha');
      if (r.length > aba.maxC) throw new Error('appendRow com mais colunas do que a aba ' + aba.nome + ' tem.');
      aba.linhas.length = ultima(); aba.linhas.push(Array.from(r, guarda));
      if (aba.linhas.length > aba.maxL) aba.maxL = aba.linhas.length;
      mundo.sujo = true; return S;
    },
    deleteRow(n) { conta('planilha'); tira(n, 1); return S; },
    deleteRows(n, q) { conta('planilha'); tira(n, q); return S; },
    setFrozenRows(n) { conta('planilha'); aba.congeladas = n; mundo.sujo = true; return S; },
    clear() { conta('planilha'); aba.linhas = []; mundo.sujo = true; return S; },
    clearContents() { return S.clear(); },
  };
  return S;
}

const planilha = {
  getSheetByName(n) { conta('planilha'); const a = mundo.abas.find(x => x.nome === n); return a ? fazAba(a) : null; },
  insertSheet(n) {
    conta('planilha'); passo('insertSheet'); passo('insertSheet:' + n);
    if (mundo.abas.some(x => x.nome === n)) throw new Error('Já existe uma página com o nome "' + n + '".');
    if (mundo.abas.length >= 200) throw new Error('A planilha chegou ao limite de 200 páginas.');
    const a = { nome: String(n || 'Página' + (mundo.abas.length + 1)), linhas: [], congeladas: 0, maxL: LINHAS_NOVA, maxC: COLUNAS_NOVA };
    mundo.abas.push(a); mundo.sujo = true; return fazAba(a);
  },
  getSheets() { conta('planilha'); return mundo.abas.map(fazAba); },
  deleteSheet(s) {
    conta('planilha'); passo('deleteSheet');
    const n = s.getName();
    if (mundo.abas.length <= 1) throw new Error('Não dá para apagar a única página da planilha.');
    mundo.abas = mundo.abas.filter(x => x.nome !== n); mundo.sujo = true;
  },
  getName() { return 'Lista do Mercado (local)'; },
  getId() { return 'planilha-local'; },
  getUrl() { return 'http://localhost:' + PORTA + '/'; },
  addEditor() {},
};

// ---------- Properties, Cache, Lock ----------

const tem = k => Object.prototype.hasOwnProperty.call(mundo.props, k);
const EH_CAB = /^(?:[a-z2-9]{6}:)?cab$/;   // o cabeçalho de uma casa
const propriedades = {
  getProperty(k) { conta('propsLe'); passo('getProperty:' + k); return tem(k) ? mundo.props[k] : null; },
  setProperty(k, v) {
    conta('propsGrava'); passo('setProperty'); passo('setProperty:' + k);
    k = String(k); v = String(v);
    if (Buffer.byteLength(v, 'utf8') > 9 * 1024) throw new Error('Property "' + k + '" passou de 9 KB (limite do Apps Script).');
    // O cabeçalho de uma casa só muda com a trava de script. A exceção é a criação (ele ainda não existe).
    if (EH_CAB.test(k) && tem(k) && exec && !exec.travaScript) throw new Error('O cabeçalho "' + k + '" foi gravado sem a trava de script.');
    let total = Buffer.byteLength(k + v, 'utf8');
    Object.keys(mundo.props).forEach(n => { if (n !== k) total += Buffer.byteLength(n + mundo.props[n], 'utf8'); });
    if (total > 500 * 1024) throw new Error('As Properties passaram de 500 KB (limite do Apps Script).');
    mundo.props[k] = v; mundo.sujo = true; return propriedades;
  },
  setProperties(o, apagaOutras) {
    if (apagaOutras) throw new Error('setProperties(obj, true) apagaria as Properties de todas as casas.');
    Object.keys(o).forEach(k => propriedades.setProperty(k, o[k])); return propriedades;
  },
  getProperties() { conta('propsLeTudo'); return Object.assign({}, mundo.props); },
  deleteProperty(k) { conta('propsGrava'); passo('deleteProperty:' + k); delete mundo.props[k]; mundo.sujo = true; return propriedades; },
  getKeys() { conta('propsLeTudo'); return Object.keys(mundo.props); },
};

const le = k => { const e = mundo.cache.get(k); if (!e) return null; if (e.ate < agora()) { mundo.cache.delete(k); return null; } return e.v; };
const cache = {
  get(k) { conta('cache'); return le(String(k)); },
  put(k, v, seg) { conta('cache'); passo('cachePut:' + k); mundo.cache.set(String(k), { v: String(v), ate: agora() + Math.min(Number(seg) || 600, 21600) * 1000 }); },
  getAll(ks) { conta('cache'); const o = {}; ks.forEach(k => { const v = le(String(k)); if (v !== null) o[k] = v; }); return o; },
  putAll(o, seg) { Object.keys(o).forEach(k => cache.put(k, o[k], seg)); },
  remove(k) { conta('cache'); mundo.cache.delete(String(k)); },
  removeAll(ks) { conta('cache'); ks.forEach(k => mundo.cache.delete(String(k))); },
};

// Duas travas com estado: a de script (a "trava de casa" do Codigo.gs) e a de usuário (a "trava pública").
// O servidor local atende um pedido de cada vez, então ninguém disputa de verdade: 'ocupar' simula a trava com outro.
function fazTrava(tipo) {
  const campo = tipo === 'script' ? 'travaScript' : 'travaUser';
  const pega = () => {
    conta(tipo === 'script' ? 'travaCasa' : 'travaPub');
    if (mundo.ocupar === tipo) { exec.conta[tipo === 'script' ? 'travaCasa' : 'travaPub']--; return false; }
    exec[campo] = true; return true;
  };
  return {
    waitLock() { if (!pega()) throw new Error('Lock timeout: another process was holding the lock for too long.'); },
    tryLock() { return pega(); },
    releaseLock() { if (exec) exec[campo] = false; },
    hasLock() { return !!(exec && exec[campo]); },
  };
}
const travaScript = fazTrava('script'); const travaUser = fazTrava('user');

// ---------- Utilities ----------

function formataData(d, fuso, fmt) {
  const partes = {};
  new Intl.DateTimeFormat('en-GB', {
    timeZone: fuso || 'America/Recife', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(Number(d))).forEach(p => { partes[p.type] = p.value; });
  return String(fmt).replace(/yyyy|MM|dd|HH|mm|ss/g, t => ({
    yyyy: partes.year, MM: partes.month, dd: partes.day, HH: partes.hour, mm: partes.minute, ss: partes.second,
  }[t]));
}

const utilitarios = {
  getUuid() { return crypto.randomUUID(); },
  formatDate: formataData,
  base64Encode(s) { return Buffer.from(String(s), 'utf8').toString('base64'); },
  base64EncodeWebSafe(s) { return Buffer.from(String(s), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_'); },
  base64Decode(s) { return [...Buffer.from(String(s), 'base64')]; },
  sleep() {},
  Charset: { UTF_8: 'UTF-8' },
};

// ---------- UrlFetchApp (SEFAZ de mentira) ----------

const XML_PENDENTE = '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><erro>236</erro></nfeProc>';

const HTML_BLOQUEIO = '<!DOCTYPE html><html><head><title>Consulta NFC-e</title></head><body><form>' +
  '<div class="g-recaptcha" data-sitekey="exemplo"></div><p>Marque a opção "Não sou um robô" para continuar.</p></form></body></html>';

const buscador = {
  fetch(url) {
    conta('busca');                                   // idas à SEFAZ (o teto por dia de cada casa é medido por aqui)
    url = String(url);
    let txt;
    // "&sefaz=fora" no link: a SEFAZ não responde. "&sefaz=bloqueio": responde a página do "não sou um robô".
    if (/[?&]sefaz=fora/i.test(url)) throw new Error('Timeout: ' + url);
    if (/[?&]sefaz=bloqueio/i.test(url)) {
      return { getContentText() { return HTML_BLOQUEIO; }, getResponseCode() { return 200; }, getHeaders() { return {}; } };
    }
    if (/pendente/i.test(url)) txt = XML_PENDENTE;
    else if (/sefaz\.pe\.gov\.br/i.test(url)) {
      txt = fs.readFileSync(NFCE, 'utf8');
      // Cupom "de hoje"; e, se o link trouxer uma chave de 44 dígitos, o cupom assume essa chave
      // (assim dá para importar mais de um cupom de teste).
      // Para testar cupom antigo: "&dia=aaaa-mm-dd" no link define a data da nota.
      const dia = url.match(/[?&]dia=(\d{4}-\d{2}-\d{2})/);
      txt = txt.replace(/<dhEmi>\d{4}-\d{2}-\d{2}/, '<dhEmi>' + (dia ? dia[1] : formataData(agora(), 'America/Recife', 'yyyy-MM-dd')));
      const m = url.match(/(\d{44})/);
      if (m) txt = txt.replace(/Id="NFe\d{44}"/, 'Id="NFe' + m[1] + '"');
    } else throw new Error('DNS error: ' + url);
    return { getContentText() { return txt; }, getResponseCode() { return 200; }, getHeaders() { return {}; } };
  },
};

// ---------- XmlService (leitor de XML pequeno, o bastante para a NFC-e) ----------

const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function semEntidades(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (t, e) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return Object.prototype.hasOwnProperty.call(ENTIDADES, e) ? ENTIDADES[e] : t;
  });
}
function local(nome) { const i = nome.indexOf(':'); return i < 0 ? nome : nome.slice(i + 1); }

function leXml(txt) {
  const topo = { nome: '#documento', attrs: {}, filhos: [], texto: '' };
  const pilha = [topo];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<![^>]*>|<\/\s*([^\s>]+)\s*>|<([^\s>\/!?]+)((?:\s+[^\s=>\/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m; let fim = 0;
  while ((m = re.exec(txt))) {
    if (m.index !== fim) throw new Error('XML malformado perto da posição ' + fim + '.');
    fim = re.lastIndex;
    const atual = pilha[pilha.length - 1];
    if (m[1] !== undefined) atual.texto += m[1];
    else if (m[2] !== undefined) {
      if (pilha.length < 2 || local(m[2]) !== atual.nome) throw new Error('XML malformado: fechou <' + m[2] + '> fora de lugar.');
      pilha.pop();
    } else if (m[3] !== undefined) {
      const el = { nome: local(m[3]), attrs: {}, filhos: [], texto: '' };
      const ra = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g; let a;
      while ((a = ra.exec(m[4] || ''))) el.attrs[a[1]] = semEntidades(a[2] !== undefined ? a[2] : a[3]);
      atual.filhos.push(el);
      if (!m[5]) pilha.push(el);
    } else if (m[6] !== undefined) atual.texto += semEntidades(m[6]);
  }
  if (fim !== txt.length || pilha.length !== 1 || topo.filhos.length !== 1) throw new Error('XML malformado.');
  return topo.filhos[0];
}

function fazElemento(el) {
  if (!el) return null;
  const E = {
    getName() { return el.nome; },
    getChild(n) { return fazElemento(el.filhos.find(f => f.nome === n)); },
    getChildren(n) { return el.filhos.filter(f => n === undefined || f.nome === n).map(fazElemento); },
    getChildText(n) { const f = el.filhos.find(x => x.nome === n); return f ? f.texto : null; },
    getText() { return el.texto; },
    getValue() { return el.texto + el.filhos.map(f => fazElemento(f).getValue()).join(''); },
    getAttribute(n) { return Object.prototype.hasOwnProperty.call(el.attrs, n) ? { getName() { return n; }, getValue() { return el.attrs[n]; } } : null; },
    getAttributes() { return Object.keys(el.attrs).map(n => E.getAttribute(n)); },
  };
  return E;
}

const servicoXml = {
  parse(txt) { const raiz = fazElemento(leXml(String(txt).replace(/^﻿/, '').trim())); return { getRootElement() { return raiz; } }; },
  getNamespace(a, b) { return { getURI() { return b === undefined ? a : b; }, getPrefix() { return b === undefined ? '' : a; } }; },
};

// ---------- O resto (o mínimo para o Codigo.gs carregar e rodar) ----------

function saidaTexto(txt) {
  const o = { tipo: 'text/plain', setMimeType(t) { o.tipo = t; return o; }, getContent() { return txt; }, getMimeType() { return o.tipo; } };
  return o;
}

function servicos() {
  return {
    SpreadsheetApp: { getActive() { return planilha; }, getActiveSpreadsheet() { return planilha; }, flush() { conta('planilha'); passo('flush'); } },
    PropertiesService: { getScriptProperties() { return propriedades; } },
    CacheService: { getScriptCache() { return cache; } },
    LockService: { getScriptLock() { return travaScript; }, getUserLock() { return travaUser; } },
    Utilities: utilitarios,
    Session: { getActiveUser() { return { getEmail() { return ''; } }; }, getScriptTimeZone() { return 'America/Recife'; } },
    Logger: { log(...a) { console.log('[Logger]', ...a); } },
    console: console,
    ContentService: { MimeType: { JSON: 'application/json', TEXT: 'text/plain' }, createTextOutput: saidaTexto },
    // Não existe HtmlService: o Codigo.gs não entrega mais página nenhuma (se voltar a usar, o erro aparece aqui).
    ScriptApp: { getService() { return { getUrl() { return 'http://localhost:' + PORTA + '/api'; } }; } },
    UrlFetchApp: buscador,
    XmlService: servicoXml,
  };
}

// =====================================================================
// Rodar o Codigo.gs
// =====================================================================

let roteiro = null; let roteiroDe = 0;
function compila() {
  const mt = fs.statSync(CODIGO).mtimeMs;
  if (!roteiro || mt !== roteiroDe) {
    roteiro = new vm.Script(fs.readFileSync(CODIGO, 'utf8'), { filename: 'Codigo.gs' });
    if (roteiroDe) console.log('Codigo.gs mudou: recarregado.');
    roteiroDe = mt;
  }
  return roteiro;
}

// Cada chamada roda num contexto novo, como cada execução no Apps Script.
const RELOGIO = '(off) => { if (!off) return; const D = Date; ' +
  'class Relogio extends D { constructor(...a) { if (a.length) super(...a); else super(D.now() + off); } static now() { return D.now() + off; } } ' +
  'globalThis.Date = Relogio; }';
function executa(funcao, argumento) {
  const ctx = vm.createContext(servicos());
  vm.runInContext(RELOGIO, ctx)(mundo.desloca);     // o relógio simulado vale para o Date de dentro do Codigo.gs
  exec = { conta: contaZero(), travaScript: false, travaUser: false, morta: false };
  try {
    compila().runInContext(ctx);
    mundo.novaData = vm.runInContext('(ms) => new Date(ms)', ctx);
    return vm.runInContext('(f, a) => globalThis[f](a)', ctx)(funcao, argumento);
  } finally {
    ultimaConta = exec.conta; exec = null; mundo.ocupar = null;
    salvar();
  }
}

// POST /dev (só com --teste): mexe no mundo de fora. Corpo JSON, todos os campos opcionais:
//   relogio: <ms>            a hora simulada passa a ser essa (null volta à hora de verdade);  avanca: <ms> soma
//   props: {nome: valor}     grava Properties (null apaga)
//   falhar: {ponto, n, morre}  ver 'passo';  gatilho: {ponto, props};  ocupar: 'script' | 'user'
//   cacheApaga: '<regex>'    tira do cache as chaves que casam
// Devolve {ok, agora, props, cache:{chave: valor}}.
function dev(corpo) {
  const d = corpo && typeof corpo === 'object' ? corpo : {};
  if ('relogio' in d) mundo.desloca = d.relogio == null ? 0 : Number(d.relogio) - Date.now();
  if (d.avanca) mundo.desloca += Number(d.avanca);
  if (d.props) { Object.keys(d.props).forEach(k => { if (d.props[k] == null) delete mundo.props[k]; else mundo.props[k] = String(d.props[k]); }); mundo.sujo = true; }
  if ('falhar' in d) mundo.falhar = d.falhar ? { ponto: String(d.falhar.ponto || d.falhar), n: Number(d.falhar.n) || 1, morre: !!d.falhar.morre } : null;
  if ('gatilho' in d) mundo.gatilho = d.gatilho ? { ponto: String(d.gatilho.ponto), props: d.gatilho.props || {} } : null;
  if ('ocupar' in d) mundo.ocupar = d.ocupar || null;
  if (d.cacheApaga) { const re = new RegExp(d.cacheApaga); [...mundo.cache.keys()].forEach(k => { if (re.test(k)) mundo.cache.delete(k); }); }
  salvar();
  const vivo = {}; mundo.cache.forEach((e, k) => { if (e.ate >= agora()) vivo[k] = e.v; });
  return { ok: true, agora: agora(), props: mundo.props, cache: vivo };
}

// =====================================================================
// HTTP
// =====================================================================

const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav',
};
const SEM_CACHE = { 'Cache-Control': 'no-store, max-age=0', 'Pragma': 'no-cache' };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };

function responde(res, status, tipo, corpo, extra) {
  res.writeHead(status, Object.assign({ 'Content-Type': tipo }, SEM_CACHE, extra || {}));
  res.end(corpo);
}

function estatico(req, res, caminho) {
  let rel;
  try { rel = decodeURIComponent(caminho); } catch (e) { return responde(res, 400, 'text/plain; charset=utf-8', 'Endereço inválido.'); }
  let arq = path.join(PASTA_APP, path.normalize(rel));
  if (arq !== PASTA_APP && !arq.startsWith(PASTA_APP + path.sep)) return responde(res, 403, 'text/plain; charset=utf-8', 'Fora da pasta do app.');
  fs.stat(arq, (e, st) => {
    if (!e && st.isDirectory()) {
      if (!caminho.endsWith('/')) { res.writeHead(302, Object.assign({ Location: caminho + '/' }, SEM_CACHE)); return res.end(); }
      arq = path.join(arq, 'index.html');
    }
    fs.readFile(arq, (e2, buf) => {
      if (e2) {
        const semApp = caminho === '/' ? 'Ainda não existe app/index.html. A API local está em POST /api.' : 'Não achei ' + caminho;
        return responde(res, 404, 'text/plain; charset=utf-8', semApp);
      }
      const tipo = TIPOS[path.extname(arq).toLowerCase()] || 'application/octet-stream';
      if (req.method === 'HEAD') { res.writeHead(200, Object.assign({ 'Content-Type': tipo, 'Content-Length': buf.length }, SEM_CACHE)); return res.end(); }
      responde(res, 200, tipo, buf);
    });
  });
}

function api(req, res, url) {
  const manda = saida => {
    const corpo = saida && typeof saida.getContent === 'function' ? saida.getContent() : JSON.stringify(saida);
    const fim = () => responde(res, 200, 'application/json; charset=utf-8', corpo, Object.assign({ 'X-Dev-Conta': JSON.stringify(ultimaConta || contaZero()) }, CORS));
    if (LENTO) setTimeout(fim, LENTO); else fim();
  };
  const falha = e => {
    console.error('Erro na API local:', e && e.stack || e);
    manda({ ok: false, codigo: 'erro', erro: 'Erro no servidor local: ' + (e && e.message || e) });
  };
  if (req.method === 'OPTIONS') { res.writeHead(204, Object.assign({}, CORS, SEM_CACHE)); return res.end(); }
  if (req.method === 'GET') {
    const parametros = Object.fromEntries(url.searchParams);
    // ?pagina=1 imita abrir a URL /exec no navegador (sem ?api): serve para testar que o doGet não entrega página nenhuma.
    if (!parametros.api && !parametros.pagina) parametros.api = '1';
    try { return manda(executa('doGet', { parameter: parametros })); } catch (e) { return falha(e); }
  }
  if (req.method !== 'POST') return responde(res, 405, 'text/plain; charset=utf-8', 'Use POST.', CORS);
  const pedacos = []; let tam = 0;
  req.on('data', p => { tam += p.length; if (tam > 5e6) req.destroy(); else pedacos.push(p); });
  req.on('end', () => {
    const texto = Buffer.concat(pedacos).toString('utf8');
    try {
      manda(executa('doPost', { postData: { contents: texto, type: req.headers['content-type'] || 'text/plain', length: texto.length }, parameter: Object.fromEntries(url.searchParams) }));
    } catch (e) { falha(e); }
  });
}

function codigoDeConexao(u) {
  return Buffer.from(JSON.stringify({ u: u, k: CHAVE_DEV }), 'utf8').toString('base64url');
}

function sobe() {
  carregar();
  compila();                      // erro de sintaxe no Codigo.gs aparece já aqui
  salvar();
  const servidor = http.createServer((req, res) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); }
    catch (e) { return responde(res, 400, 'text/plain; charset=utf-8', 'Endereço inválido.'); }
    if (url.pathname === '/api') return api(req, res, url);
    if (url.pathname === '/dev' && TESTE && req.method === 'POST') {
      const pedacos = [];
      req.on('data', p => pedacos.push(p));
      req.on('end', () => {
        try { responde(res, 200, 'application/json; charset=utf-8', JSON.stringify(dev(JSON.parse(Buffer.concat(pedacos).toString('utf8') || '{}')))); }
        catch (e) { responde(res, 400, 'application/json; charset=utf-8', JSON.stringify({ ok: false, erro: String(e && e.message || e) })); }
      });
      return;
    }
    // O endereço do servidor que o app usa (em produção, app/config.js é gravado na publicação).
    if (url.pathname === '/config.js' && (req.method === 'GET' || req.method === 'HEAD')) {
      return responde(res, 200, 'text/javascript; charset=utf-8', req.method === 'HEAD' ? '' : 'export const API = ' + JSON.stringify(API_CONFIG) + ';\n');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return responde(res, 405, 'text/plain; charset=utf-8', 'Método não aceito.');
    estatico(req, res, url.pathname);
  });
  servidor.on('error', e => {
    console.error(e.code === 'EADDRINUSE' ? 'A porta ' + PORTA + ' já está em uso. Feche o outro servidor ou use --porta=outra.' : e);
    process.exit(1);
  });
  servidor.listen(PORTA, REDE ? undefined : '127.0.0.1', () => {
    const base = 'http://localhost:' + PORTA;
    const codigo = codigoDeConexao(base + '/api');
    console.log('Mercado (desenvolvimento)');
    console.log('  App:                ' + base + '/');
    console.log('  API:                POST ' + base + '/api');
    console.log('  Código de conexão:  ' + codigo);
    console.log('  Abrir já conectado: ' + base + '/#c=' + codigo);
    console.log('  Dados:              ' + DADOS + (LENTO ? '   (atraso de ' + LENTO + ' ms na API)' : ''));
    console.log('Servidor pronto.');
  });
}

if (require.main === module) sobe();
module.exports = { leXml, formataData, carregar, executa, mundo, dev };
