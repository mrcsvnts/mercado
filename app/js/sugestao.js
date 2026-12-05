// Sugestão de quantidade para a compra do mês.
// Módulo PURO: sem tela, sem localStorage, sem rede. Recebe o histórico e a lista, devolve as sugestões.
// Testado em dev/teste-front.mjs.
//
// A ideia, em poucas linhas:
//   1) Cada COMPRA DO MÊS é uma âncora. O que vai de uma âncora até a seguinte é um CICLO (um "mês" da casa).
//   2) Compra rápida no meio do ciclo conta como consumo daquele ciclo, mas não é âncora: não mexe no intervalo.
//   3) Para cada item olha-se quanto entrou em cada ciclo (os mais recentes pesam mais) e tira-se o meio da série.
//      Se a quantidade de costume já está dentro do que a casa costuma levar (item que oscila), ela fica.
//   4) Com pouco histórico a sugestão é puxada para a quantidade de costume; com menos de MIN_MES compras do mês
//      o app só diz que ainda está aprendendo e não sugere nada.
// Nada aqui muda a lista: quem aplica (ou ignora) a sugestão é a pessoa, na tela.

// Números escolhidos pelo bom senso, ainda sem calibrar com meses de dados reais. Ficam todos aqui.
export const MIN_MES = 4;        // compras do mês para começar a sugerir
export const MES_CHEIO = 6;      // a partir daqui valem também "fora desta vez" e "voltar para a lista"
const MIN_OBS = 3;               // ciclos em que o item já existia, para sugerir para ele
const JANELA = 12;               // quantos ciclos olhar
const DECAI = 0.85;              // peso de cada ciclo mais antigo (0,85^idade)
const K_ENC = 3;                 // encolhimento para o costume: dados pesam n/(n+3)
const T_PADRAO = 30, T_MIN = 20, T_MAX = 45;   // intervalo típico entre compras do mês (dias)
const JUNTA = 10;                // duas compras do mês a menos de 10 dias = a mesma (feita em dois mercados)
const FURO = 1.8;                // ciclo maior que 1,8 × o típico: falta a nota de um mês no meio; fica de fora
const ABERTO = 0.6;              // o ciclo em andamento só conta depois de 60% do intervalo típico
const F_SEMPRE = 0.7, F_RARO = 0.3;            // presença: "sempre" ≥ 70%, "quase nunca" < 30%
const HISTERESE = 0.15;          // diferença menor que 15% do costume não vira sugestão
const C_ALTA = 0.6, C_MEDIA = 0.4;             // limites de confiança
const RECENTE = 10;              // "comprou há poucos dias": compra rápida nos últimos 10 dias
const FAIXA = 0.3;               // o costume entre os 30% e os 70% do que a casa levou: não há o que sugerir
const K_OSCILA = 4;              // quanto a oscilação da série derruba a confiança

// Nestas seções é normal repor no meio do mês: a sugestão olha só o que entrou na própria compra do mês.
const PERECIVEIS = ['Verduras e legumes', 'Frutas', 'Padaria e biscoitos', 'Laticínios e frios', 'Carnes, aves e peixes'];

const num = v => { const n = Number(v); return isNaN(n) ? 0 : n; };
// Data 'aaaa-mm-dd' que existe de verdade ('2025-06-99' não passa).
const ehData = d => {
  d = String(d || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const t = Date.parse(d + 'T00:00:00Z');
  return !isNaN(t) && new Date(t).toISOString().slice(0, 10) === d;
};
const r3 = v => Math.round(v * 1000) / 1000;

// Dias de 'a' até 'b' (datas 'aaaa-mm-dd').
export function dias(a, b) {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}

// Passo do − / + conforme a unidade (igual a passo() em util.js).
export const passoDe = u => (u === 'kg' || u === 'L' ? 0.5 : u === 'g' || u === 'ml' ? 100 : 1);

export function mediana(vals) {
  const v = vals.slice().sort((a, b) => a - b);
  if (!v.length) return 0;
  return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
}

// Mediana com pesos: o primeiro valor (em ordem) em que os pesos acumulados chegam à metade. Devolve sempre um
// valor que aconteceu de verdade (nada de "2,37 pacotes"). 'f' escolhe outro ponto da série (0,3 = os 30%).
export function medianaPond(vals, pesos, f = 0.5) {
  const p = vals.map((v, i) => [v, pesos[i]]).sort((a, b) => a[0] - b[0]);
  const meio = p.reduce((s, x) => s + x[1], 0) * f;
  let ac = 0;
  for (let i = 0; i < p.length; i++) { ac += p[i][1]; if (ac >= meio - 1e-9) return p[i][0]; }
  return p.length ? p[p.length - 1][0] : 0;
}

/* ---------- unidades ---------- */
const FATOR = { 'g>kg': 0.001, 'kg>g': 1000, 'ml>L': 0.001, 'L>ml': 1000, 'dz>un': 12 };
const PESO = { kg: 1, g: 0.001 }, VOLUME = { L: 1, ml: 0.001 };
const CONTADA = { un: 1, pct: 1, cx: 1 };       // embalagens contadas: 3 UN no cupom = 3 pct na lista
const U_TAM = '(?:KG|GR|G|ML|LT|L)';
const NAO_TAM = '(?!\\d)(?![.,]\\d)(?!\\s?' + U_TAM + '\\b)';   // o número que vem não é um tamanho ("COM 12G")
const RE_CONTA = [
  new RegExp('\\bC\\/\\s?(\\d{1,3})' + NAO_TAM),                 // C/12
  new RegExp('\\bCOM\\s(\\d{1,3})' + NAO_TAM),                   // COM 12
  /\b(\d{1,3})\s?X\s?(?=\d)/,                                    // 4X100G
  new RegExp(U_TAM + '\\s?X\\s?(\\d{1,3})' + NAO_TAM),             // 350ML X 12
  /\b(\d{1,3})\s?(?:UN|UND|UNID|UNIDADES)\b/,                    // 12 UN
  new RegExp('\\b(?:FD|FARDO|CX|PCT|PACK)\\s?(\\d{1,3})' + NAO_TAM),      // FD 12
];

// Quantas unidades vêm na embalagem, quando o nome do cupom diz ("OVOS C/12", "IOG 4X100G", "DZ"). null se não diz.
export function porEmbalagem(nome) {
  const t = String(nome || '').toUpperCase();
  for (let i = 0; i < RE_CONTA.length; i++) {
    const m = t.match(RE_CONTA[i]), n = m ? Number(m[1]) : 0;
    if (n >= 2) return n;
  }
  return /\b(DZ|DUZIA)\b/.test(t) ? 12 : null;
}

// Quanto vem na embalagem pelo nome do cupom, na unidade pedida: "ARROZ TIPO 1 5KG" → 5 kg; "CERV LATA 350ML C/12" →
// 4,2 L; "IOG 4X100G" → 0,4 kg. Dois tamanhos no nome ("FEIJAO 1KG PCT 10KG"): vale o maior se for o fardo do menor;
// se não for, não dá para saber. null = o nome não diz.
export function embalagem(nome, para) {
  const fam = para in PESO ? PESO : para in VOLUME ? VOLUME : null;
  if (!fam) return null;
  const tams = [];
  String(nome || '').toUpperCase().replace(new RegExp('(\\d+(?:[.,]\\d+)?)\\s?(' + U_TAM + ')\\b', 'g'), (_, n, uu) => {
    const v = Number(n.replace(',', '.'));
    const u = uu === 'KG' ? 'kg' : uu === 'G' || uu === 'GR' ? 'g' : uu === 'ML' ? 'ml' : 'L';
    if (v > 0 && u in fam) { const x = r3(v * fam[u] / fam[para]); if (tams.indexOf(x) < 0) tams.push(x); }
    return '';
  });
  if (!tams.length) return null;
  if (tams.length === 1) return r3(tams[0] * (porEmbalagem(nome) || 1));
  const mn = Math.min(...tams), mx = Math.max(...tams), k = mx / mn;
  return tams.length === 2 && k >= 2 && Math.abs(k - Math.round(k)) < 1e-6 ? mx : null;
}

// Quantidade 'q' (na unidade 'de') na unidade do item ('para'). null = não dá para converter.
// 'un', 'pct' e 'cx' são embalagens contadas: valem uma pela outra. Viram kg/g/L/ml só quando o nome do cupom diz o
// tamanho da embalagem, e dúzia só quando ele diz quantas unidades vêm nela.
export function converter(q, de, para, nomeCupom) {
  q = num(q); de = de || 'un'; para = para || 'un';
  if (de === para) return q;
  const f = FATOR[de + '>' + para];
  if (f) return r3(q * f);
  if (!(de in CONTADA)) return null;
  if (para in CONTADA) {
    // Caixa ou pacote "C/12" para item contado em unidades: não dá para saber se a lista conta caixas ou unidades.
    return para === 'un' && porEmbalagem(nomeCupom) ? null : q;
  }
  if (para === 'dz') { const n = porEmbalagem(nomeCupom); return n ? r3(q * n / 12) : null; }
  const e = embalagem(nomeCupom, para);
  return e == null ? null : r3(q * e);
}

/* ---------- compras e ciclos ---------- */
// 'mes' ou 'rapida'. Vale o tipo gravado; sem ele (compra antiga), compra do mês é a grande:
// pelo menos 8 linhas e 40% dos itens de costume. Mesma regra de palpiteTipo_ no Codigo.gs.
export function tipoDaCompra(c, nCostume) {
  if (c && (c.tipo === 'mes' || c.tipo === 'rapida')) return c.tipo;
  return num(c && c.itens) >= Math.max(8, 0.4 * num(nCostume)) ? 'mes' : 'rapida';
}

// compras: [{id, data, tipo:'mes'|'rapida'}] já com o tipo decidido. Devolve as âncoras (compras do mês, juntando
// as que estão a menos de JUNTA dias), os ciclos entre elas (o último é o que está em andamento) e o intervalo típico.
// 'teto' (dias) no ciclo em andamento: o que foi comprado depois disso não entra na conta daquele mês.
export function ciclos(compras, hoje) {
  const mes = compras.filter(c => c.tipo === 'mes').slice().sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
  const ancoras = [];
  mes.forEach(c => {
    const u = ancoras[ancoras.length - 1];
    if (u && dias(u.data, c.data) < JUNTA) u.ids.push(c.id); else ancoras.push({ data: c.data, ids: [c.id] });
  });
  const cs = [];
  for (let k = 0; k < ancoras.length; k++) {
    const ult = k === ancoras.length - 1, ate = ult ? hoje : ancoras[k + 1].data;
    cs.push({ de: ancoras[k].data, ate, d: Math.max(0, dias(ancoras[k].data, ate)), aberto: ult, furado: false, usa: !ult, teto: null });
  }
  const fechados = cs.filter(c => !c.aberto).map(c => c.d);
  const T = fechados.length ? Math.min(T_MAX, Math.max(T_MIN, Math.round(mediana(fechados.slice(-6))))) : T_PADRAO;
  cs.forEach(c => {
    // Ciclo em andamento comprido demais (meses sem compra do mês): só conta o que entrou no primeiro "mês" dele.
    if (c.aberto) { c.usa = c.d >= ABERTO * T; if (c.d > FURO * T) c.teto = T; }
    else if (c.d > FURO * T) { c.furado = true; c.usa = false; }
  });
  return { ancoras, ciclos: cs, T };
}

// Arredonda para o passo da unidade. Perecível: para o mais perto. O resto: para cima a partir de 0,3 do passo
// (faltar é pior do que sobrar).
export function arredondar(q, un, perecivel) {
  const s = passoDe(un), x = q / s;
  return r3(Math.max(0, (perecivel ? Math.round(x) : Math.ceil(x - 0.3)) * s));
}

/* ---------- textos ---------- */
const fmt = v => String(r3(v)).replace('.', ',');
const comUn = (v, un) => fmt(v) + (un && un !== 'un' ? ' ' + un : '');
const lista = l => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' e ' + l[l.length - 1]);
const meses = n => (n === 1 ? 'no último mês' : `nos últimos ${n} meses`);
const NIVEL_TXT = { alta: 'confiança alta', media: 'confiança média', baixa: 'confiança baixa' };

/* ---------- o cálculo ---------- */
// hist  = { compras:[{id, data, tipo?, itens (nº de linhas), total}], itens:[{c, i, q, u, o?}] }  (formato de 'mercado:hist')
// itens = itens da lista (id, nome, padrao, un, secao, preco)
// hoje  = 'aaaa-mm-dd'
// Devolve {
//   nivel: 'aprendendo' | 'media' | 'alta', nMes, faltam, intervalo, diasDesde, furos:[{de, ate}],
//   porItem: { [id]: S }, lista: [S que mudam alguma coisa], gasto: {costume, sugerido, semPreco, comPreco, ultimas:[totais]} }
// S = { id, nome, un, costume, q, tipo:'igual'|'mais'|'menos'|'pular'|'voltar', classe:'sempre'|'asVezes'|'raro'|'novo',
//       nivel:'aprendendo'|'baixa'|'media'|'alta', n, vezes, de, ultimas:[q|null], motivo, muda, unMista, recente:{q, dias}|null }
export function sugerir(hist, itens, hoje) {
  itens = (itens || []).filter(i => i && i.id);
  hoje = ehData(hoje) ? hoje : '9999-12-31';
  const nCostume = itens.filter(i => num(i.padrao) > 0).length;
  const linhas = (hist && Array.isArray(hist.itens) ? hist.itens : []).filter(x => x && x.c != null);
  const nLinhas = {}; linhas.forEach(x => { nLinhas[x.c] = (nLinhas[x.c] || 0) + 1; });

  // Compras válidas, uma vez cada, com o tipo decidido.
  const vistas = new Set(), compras = [];
  (hist && Array.isArray(hist.compras) ? hist.compras : []).forEach(c => {
    if (!c || c.id == null || !ehData(c.data) || c.data > hoje || vistas.has(String(c.id))) return;
    vistas.add(String(c.id));
    const id = String(c.id);
    compras.push({ id, data: c.data, total: num(c.total), tipo: tipoDaCompra({ tipo: c.tipo, itens: c.itens != null ? c.itens : nLinhas[id] }, nCostume) });
  });

  const { ancoras, ciclos: cs, T } = ciclos(compras, hoje);
  const nMes = ancoras.length;
  const usados = cs.map((c, k) => k).filter(k => cs[k].usa).slice(-JANELA);      // índices dos ciclos que entram na conta
  const pos = {}; usados.forEach((k, j) => { pos[k] = j; });
  const N = usados.length;
  const aprendendo = nMes < MIN_MES || N < MIN_OBS;
  const cheio = nMes >= MES_CHEIO;
  const ultimaAncora = nMes ? ancoras[nMes - 1].data : '';

  // Em que ciclo caiu cada compra (a última âncora com data ≤ a da compra) e se ela é a própria compra do mês.
  const daCompra = {};
  const ehAncora = new Set(); ancoras.forEach(a => a.ids.forEach(id => ehAncora.add(id)));
  compras.forEach(c => {
    let k = -1;
    for (let j = 0; j < ancoras.length; j++) { if (ancoras[j].data <= c.data) k = j; else break; }
    const fora = k >= 0 && cs[k].teto != null && dias(ancoras[k].data, c.data) > cs[k].teto;
    daCompra[c.id] = { k, ancora: ehAncora.has(c.id), data: c.data, tipo: c.tipo, fora };
  });

  // Por item: o que entrou em cada ciclo usado.
  const porId = {}; itens.forEach(i => { porId[i.id] = i; });
  const dados = {};
  linhas.forEach(x => {
    const it = porId[x.i], cp = daCompra[String(x.c)];
    if (!it || !cp || cp.k < 0) return;
    const d = dados[it.id] || (dados[it.id] = { tot: [], anc: [], tem: [], temA: [], inc: [], incA: [], rep: [], incU: '', recente: null });
    // Compra rápida do item nos últimos dias (no ciclo em andamento): só para avisar.
    if (cs[cp.k].aberto && !cp.ancora) {
      const ha = dias(cp.data, hoje);
      if (ha <= RECENTE && (!d.recente || ha < d.recente.dias)) d.recente = { q: num(x.q), un: x.u || 'un', dias: ha };
    }
    const j = pos[cp.k]; if (j == null || cp.fora) return;
    d.tem[j] = true; if (cp.ancora) d.temA[j] = true;
    const q = converter(x.q, x.u, it.un, x.o || x.n);
    if (q == null) { d.inc[j] = true; if (cp.ancora) d.incA[j] = true; d.incU = x.u || 'un'; return; }
    d.tot[j] = (d.tot[j] || 0) + q;
    if (cp.ancora) d.anc[j] = (d.anc[j] || 0) + q; else d.rep[j] = (d.rep[j] || 0) + q;
  });

  const porItem = {};
  itens.forEach(it => {
    const p = Math.max(0, num(it.padrao)), un = it.un || 'un', s = passoDe(un), perecivel = PERECIVEIS.indexOf(it.secao) >= 0;
    const S = { id: it.id, nome: String(it.nome || ''), un, costume: p, q: p, tipo: 'igual', classe: 'novo', nivel: 'aprendendo',
      n: 0, vezes: 0, de: 0, ultimas: [], motivo: '', muda: false, unMista: false, recente: null };
    porItem[it.id] = S;
    const d = dados[it.id];
    if (d && d.recente) S.recente = d.recente;
    if (aprendendo) { S.motivo = 'O app ainda está aprendendo o que a casa compra.'; return; }
    // A série do item começa no primeiro ciclo em que ele aparece (item novo não leva zero pelos meses em que não existia).
    let ini = -1;
    if (d) for (let j = 0; j < N; j++) if (d.tem[j]) { ini = j; break; }
    if (ini < 0) { S.nivel = 'baixa'; S.motivo = 'Este item ainda não apareceu nas compras guardadas.'; return; }
    const n = N - ini;
    // Perecível: a quantidade é a da própria compra do mês, então a presença também (o que só entra nas compras
    // rápidas não é "comprado sempre na compra do mês").
    const pres = perecivel ? d.temA : d.tem, qtds = perecivel ? d.anc : d.tot, incs = perecivel ? d.incA : d.inc;
    const vals = [], pesos = [], tem = [];
    let comItem = 0, incomp = 0, soma = 0, somaTem = 0, somaTudo = 0, comReposicao = false;
    for (let j = ini; j < N; j++) {
      const w = Math.pow(DECAI, N - 1 - j), t = !!pres[j];
      // Ciclo em que o item entrou mas em unidade que não dá para somar: conta a presença, não a quantidade.
      const semQtd = t && incs[j] && !(qtds[j] > 0);
      if (t) comItem++;
      if (incs[j]) incomp++;
      soma += w; if (t) somaTem += w; if (d.tem[j]) somaTudo += w;
      tem.push(t);
      const v = semQtd ? null : r3(qtds[j] || 0);
      if (!perecivel && d.rep[j] > 0) comReposicao = true;
      S.ultimas.push(v);
      if (v != null) { vals.push(v); pesos.push(w); }
    }
    const f = soma ? somaTem / soma : 0, fTudo = soma ? somaTudo / soma : 0;
    const ult6 = tem.slice(-6);
    S.n = n; S.de = ult6.length; S.vezes = ult6.filter(Boolean).length;
    S.ultimas = S.ultimas.slice(-4);
    S.classe = f >= F_SEMPRE ? 'sempre' : f >= F_RARO ? 'asVezes' : 'raro';
    const presenca = `Entrou em ${S.vezes} ${S.de === 1 ? 'do último mês' : 'dos últimos ' + S.de + ' meses'}.`;
    if (n < MIN_OBS) { S.motivo = 'O app ainda está aprendendo este item. ' + presenca; return; }
    if (incomp > comItem / 3) {
      S.unMista = true; S.nivel = 'baixa';
      S.motivo = `As notas trazem este item em ${d.incU || 'outra unidade'} e na lista ele está em ${un}: não dá para somar. Para ter sugestão de quantidade, troque a unidade do item. ` + presenca;
      return;
    }
    // Perecível que a casa repõe em compras rápidas e quase não leva na compra do mês: nada de "talvez não precise".
    if (perecivel && S.classe !== 'sempre' && fTudo >= F_RARO && fTudo > f + 1e-9) {
      S.nivel = 'baixa'; S.repoe = true;
      S.motivo = 'Vocês costumam comprar este item nas compras rápidas, no meio do mês. Fica a quantidade de costume.';
      return;
    }
    const positivos = vals.filter(v => v > 0);
    let base = null, conf = n / (n + K_ENC);
    if (S.classe === 'sempre') {
      if (!positivos.length) { S.nivel = 'baixa'; S.motivo = presenca; return; }
      // O meio da série, sem perseguir o último mês: quem alterna 2 e 4 fica em 3 nos dois meses.
      base = (medianaPond(vals, pesos, 0.4) + medianaPond(vals, pesos, 0.6)) / 2;
      // Oscilação: quanto a série se afasta desse meio, já no passo da unidade (1,3 kg e 1,7 kg são o mesmo 1,5).
      const noPasso = v => Math.round(v / s) * s, meio = noPasso(base);
      const desvio = vals.reduce((a, v, k) => a + pesos[k] * Math.abs(noPasso(v) - meio), 0) / pesos.reduce((a, w) => a + w, 0);
      conf = conf / (1 + K_OSCILA * desvio / Math.max(meio, s));
      // O costume já está dentro do que a casa costuma levar (ora menos, ora mais): não há o que sugerir.
      if (p > 0 && medianaPond(vals, pesos, FAIXA) <= p + 1e-9 && p <= medianaPond(vals, pesos, 1 - FAIXA) + 1e-9) base = null;
      else if (base <= 0) base = null;
    } else {
      conf *= 0.75;     // "às vezes" e "quase nunca" nunca passam de confiança média
      if (cheio && S.classe === 'asVezes' && positivos.length) {
        // De quantos em quantos meses o item entra, e há quantos meses entrou pela última vez.
        const idx = []; tem.forEach((t, j) => { if (t) idx.push(j); });
        const saltos = []; for (let j = 1; j < idx.length; j++) saltos.push(idx[j] - idx[j - 1]);
        const salto = saltos.length ? saltos.slice().sort((a, b) => a - b)[Math.floor((saltos.length - 1) / 2)] : n;
        const desde = n - idx[idx.length - 1];
        S.salto = salto; S.desde = desde;
        base = desde >= salto ? mediana(positivos) : 0;
      } else if (cheio && S.classe === 'raro') base = 0;
    }
    S.nivel = conf >= C_ALTA && S.classe === 'sempre' ? 'alta' : conf >= C_MEDIA ? 'media' : 'baixa';
    let q = p, alvo = null;
    if (base != null) {
      if (base <= 0) q = 0;
      else {
        const lam = n / (n + K_ENC);
        alvo = arredondar(base, un, perecivel);
        q = arredondar(p > 0 ? lam * base + (1 - lam) * p : base, un, perecivel);
        if (q <= 0) q = s;
        // Diferença pequena demais para valer a troca: fica o de costume.
        if (p > 0 && (Math.abs(q - p) < s - 1e-9 || Math.abs(q - p) < HISTERESE * p)) q = p;
      }
    }
    S.q = q;
    if (p > 0) S.tipo = q > p ? 'mais' : q <= 0 ? 'pular' : q < p ? 'menos' : 'igual';
    else if (q > 0 && S.classe === 'sempre' && cheio) S.tipo = 'voltar';
    else S.q = 0;
    S.muda = S.tipo !== 'igual' && (S.nivel === 'media' || S.nivel === 'alta');
    if (!S.muda) { S.q = p; if (S.tipo !== 'igual') S.tipo = 'igual'; }

    const levou = S.ultimas.filter(v => v != null);
    const serie = levou.length ? `${meses(levou.length).replace(/^n/, 'N')} vocês levaram ${lista(levou.map(fmt))}${un !== 'un' ? ' ' + un : ''}` : '';
    if (S.tipo === 'mais' || S.tipo === 'menos') {
      S.motivo = serie + (comReposicao ? ', contando o que foi reposto no meio do mês.' : '.');
      // A sugestão parou no meio do caminho entre o costume e o que foi levado: diz por quê.
      if (alvo != null && Math.abs(alvo - S.q) > 1e-9) S.motivo += ` O app muda aos poucos: por enquanto sugere ${comUn(S.q, un)}.`;
    } else if (S.tipo === 'pular' && S.classe === 'asVezes') S.motivo = `Costuma durar uns ${S.salto} meses e entrou ${S.desde === 1 ? 'na última compra' : 'há ' + S.desde + ' compras'}.`;
    else if (S.tipo === 'pular') S.motivo = `Quase nunca entra: só em ${comItem} dos últimos ${n} meses.`;
    else if (S.tipo === 'voltar') S.motivo = `Não está na lista do mês, mas entrou em ${S.vezes} dos últimos ${S.de} meses.`;
    else S.motivo = presenca + (serie && S.classe === 'sempre' ? ' ' + serie + '.' : '');
    if (S.nivel !== 'aprendendo') S.confianca = NIVEL_TXT[S.nivel];
  });

  const ORDEM = { mais: 0, menos: 0, pular: 1, voltar: 2 };
  const mudam = Object.keys(porItem).map(id => porItem[id]).filter(S => S.muda)
    .sort((a, b) => ORDEM[a.tipo] - ORDEM[b.tipo] || a.nome.localeCompare(b.nome, 'pt'));

  // Quanto deve dar: pelos preços guardados na lista. 'sugerido' leva só as trocas de quantidade ('mais' e 'menos'):
  // "talvez não precise" e "voltar" são escolha da pessoa na folha de sugestões e não entram na conta de saída.
  const gasto = { costume: 0, sugerido: 0, semPreco: 0, comPreco: 0, ultimas: [] };
  itens.forEach(it => {
    const p = num(it.padrao), S = porItem[it.id];
    if (p <= 0) return;
    if (!(num(it.preco) > 0)) { gasto.semPreco++; return; }
    gasto.comPreco++;
    gasto.costume += p * it.preco;
    gasto.sugerido += (S.muda && (S.tipo === 'mais' || S.tipo === 'menos') ? S.q : p) * it.preco;
  });
  gasto.costume = Math.round(gasto.costume * 100) / 100; gasto.sugerido = Math.round(gasto.sugerido * 100) / 100;
  const totalDe = {}; compras.forEach(c => { totalDe[c.id] = c.total; });
  gasto.ultimas = ancoras.slice(-3).map(a => Math.round(a.ids.reduce((t, id) => t + (totalDe[id] || 0), 0) * 100) / 100);

  return {
    nivel: aprendendo ? 'aprendendo' : cheio ? 'alta' : 'media',
    nMes, faltam: Math.max(0, MIN_MES - nMes), intervalo: T, diasDesde: ultimaAncora ? dias(ultimaAncora, hoje) : null,
    furos: cs.filter(c => c.furado).map(c => ({ de: c.de, ate: c.ate })),
    porItem, lista: mudam, gasto,
  };
}

// O servidor que mandou este estado entrega o que a sugestão precisa (tipo das compras e versão do histórico)?
// Servidor ainda antigo: o app esconde as sugestões e segue como antes.
export const servidorSugere = base => !!base && base.hv != null;

// Frase curta de uma sugestão, para a linha do item e para a folha de sugestões.
export function fraseCurta(S) {
  if (!S) return '';
  if (S.tipo === 'mais' || S.tipo === 'menos') return `de costume ${comUn(S.costume, S.un)}, sugestão ${comUn(S.q, S.un)}`;
  if (S.tipo === 'pular') return 'talvez não precise desta vez';
  if (S.tipo === 'voltar') return `pôr ${comUn(S.q, S.un)} nesta compra`;
  return '';
}
