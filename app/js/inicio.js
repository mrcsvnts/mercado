// Regras da tela inicial que não dependem da tela (por isso são testadas em dev/teste-front.mjs, sem navegador):
//   - este aparelho está "dentro" da lista aberta, ou vê só o cartão "Fulano abriu uma compra"?
//   - o texto desse cartão;
//   - o resumo da compra finalizada (o que o servidor manda em estado.ultima.resumo e em historico.compras[].resumo);
//   - o arquivo da nota fiscal (XML, página salva ou texto colado) pronto para a ação 'lerNota'.
// Nada aqui toca em document nem em localStorage: quem guarda e desenha é ui-lista.js, ui-resumo.js e ui-cupom.js.

import { enxugarNota, MAX_NOTA_LETRAS } from './ops.js';

/* ---------- a lista não abre sozinha ---------- */
// O que o aparelho guarda por lista: {id, dentro}. 'id' é o da abertura (estado.abertura.id, muda a cada lista
// aberta); 'dentro' diz se a pessoa entrou nela (true) ou voltou para a tela inicial sem fechar (false).
export function lerEntrada(txt) {
  try {
    const o = typeof txt === 'string' ? JSON.parse(txt) : txt;
    if (!o || typeof o.id !== 'string' || !o.id || o.id.length > 40) return null;
    return { id: o.id, dentro: o.dentro !== false };
  } catch (_) { return null; }
}

// Dá para saber quem abriu esta lista? (servidor novo, lista aberta depois da atualização)
export const temAbertura = est => !!(est && est.aberta !== false && est.abertura && est.abertura.id);

// A tela mostra a lista (true) ou a tela inicial com o cartão "abriu uma compra" (false)?
//   lista fechada                                  → tela inicial
//   sem 'abertura' (servidor antigo, lista antiga) → dentro, como sempre foi
//   este aparelho já decidiu nesta abertura        → o que ele decidiu (entrou, ou voltou para a tela inicial)
//   lista nova                                     → só quem abriu entra direto
export function estouDentro(est, eu, guardado) {
  if (!est || est.aberta === false) return false;
  if (!temAbertura(est)) return true;
  const g = lerEntrada(guardado);
  if (g && g.id === est.abertura.id) return g.dentro;
  return !!eu && est.abertura.por === eu;
}

const plural = (n, um, varios) => n + ' ' + (n === 1 ? um : varios);

// O cartão da tela inicial para a lista que está aberta: {titulo, detalhe, botao, inicial, minha}.
export function cartaoAberta(est, eu) {
  const ab = (est && est.abertura) || {}, rap = est && est.modo === 'rapida';
  const na = ((est && est.itens) || []).filter(i => Number(i.qtd) > 0);
  const pegos = na.filter(i => i.pego).length, falta = na.filter(i => !i.pego && i.falta).length;
  const minha = !!eu && ab.por === eu, tipo = rap ? 'compra rápida' : 'compra do mês';
  const det = [na.length ? plural(na.length, 'item', 'itens') : 'Ainda sem itens'];
  if (pegos) det.push(pegos === na.length ? 'tudo pego' : plural(pegos, 'já pego', 'já pegos'));
  if (falta) det.push(falta + ' não tinha');
  return {
    titulo: minha ? `Sua ${tipo} está aberta` : `${ab.por || 'Alguém'} abriu uma ${tipo}`,
    detalhe: det.join(' · '),
    botao: minha ? 'Voltar para a lista' : 'Abrir a lista',
    inicial: String(ab.por || '?').trim().charAt(0).toUpperCase() || '?',
    minha, itens: na.length, pegos,
  };
}

/* ---------- resumo da compra ---------- */
const MAX_NOMES = 20;
const inteiro = v => { const n = Math.floor(Number(v)); return n > 0 && isFinite(n) ? n : 0; };
const nomes = l => (Array.isArray(l) ? l : []).filter(x => typeof x === 'string' && x.trim()).slice(0, MAX_NOMES).map(x => x.trim().slice(0, 60));

// O resumo como veio do servidor (ou do espelho), conferido campo a campo. null = não há resumo (compra antiga).
export function resumoLimpo(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
  const faltou = nomes(r.faltou), semPegar = nomes(r.semPegar), quem = {};
  if (r.quem && typeof r.quem === 'object' && !Array.isArray(r.quem)) {
    Object.keys(r.quem).slice(0, 10).forEach(n => { const q = inteiro(r.quem[n]); if (q && n.trim()) quem[n.trim().slice(0, 20)] = q; });
  }
  const pegos = inteiro(r.pegos);
  return {
    pegos, comPreco: Math.min(pegos, inteiro(r.comPreco)),
    faltou, nFaltou: Math.max(inteiro(r.nFaltou), faltou.length),
    semPegar, nSemPegar: Math.max(inteiro(r.nSemPegar), semPegar.length), quem,
  };
}

// O que a folha "Resumo da compra" escreve. c = estado.ultima ou uma compra do histórico (com .resumo).
// Devolve null quando a compra não tem resumo. Tudo texto puro: quem desenha é que escapa.
export function textoDoResumo(c, eu) {
  const r = resumoLimpo(c && c.resumo);
  if (!r) return null;
  const certo = r.nFaltou === 0 && r.nSemPegar === 0;
  const lista = (l, n) => ({ n, nomes: l, mais: Math.max(0, n - l.length) });
  const gente = Object.keys(r.quem).map(n => ({ nome: n, n: r.quem[n], eu: !!eu && n === eu })).sort((a, b) => b.n - a.n || (a.nome < b.nome ? -1 : 1));
  const falhas = [];
  if (r.nFaltou) falhas.push(r.nFaltou === 1 ? '1 item não tinha no mercado' : r.nFaltou + ' itens não tinham no mercado');
  if (r.nSemPegar) falhas.push(r.nSemPegar === 1 ? '1 ficou sem pegar' : r.nSemPegar + ' ficaram sem pegar');
  return {
    certo,
    titulo: certo ? 'Tudo certo!' : 'Compra finalizada',
    frase: certo ? (r.pegos === 1 ? 'O item da lista foi pego.' : `Os ${r.pegos} itens da lista foram pegos.`) : falhas.join(' e ') + '.',
    pegos: r.pegos, pegosTxt: plural(r.pegos, 'item pego', 'itens pegos'),
    semPreco: Math.max(0, r.pegos - r.comPreco),
    faltou: lista(r.faltou, r.nFaltou), semPegar: lista(r.semPegar, r.nSemPegar),
    // Uma pessoa só, e fui eu: não há o que contar.
    quem: gente.length > 1 || (gente.length === 1 && !gente[0].eu) ? gente : [],
    // Para o cartão da tela inicial: "Tudo certo" ou "2 não tinha · 1 sem pegar".
    selos: certo ? [{ t: 'Tudo certo', bom: true }]
      : [r.nFaltou ? { t: r.nFaltou + ' não tinha' } : null, r.nSemPegar ? { t: r.nSemPegar + ' sem pegar' } : null].filter(Boolean),
  };
}

// O resumo abre sozinho neste aparelho? Só o de uma compra que ele ainda não mostrou e que acabou de acontecer
// (12 h): no primeiro uso depois da atualização, a compra do mês passado não pula na tela.
export const RESUMO_NOVO_MS = 12 * 3600 * 1000;
// O que o aparelho guarda da última compra cujo resumo já mostrou: {id, em} ('em' = a hora da compra no servidor).
// Aceita também só o id (texto puro). null = nada guardado.
export function lerVisto(v) {
  if (v && typeof v === 'object') return typeof v.id === 'string' && v.id ? { id: v.id.slice(0, 40), em: Number(v.em) > 0 ? Number(v.em) : 0 } : null;
  const t = String(v == null ? '' : v).trim();
  if (!t) return null;
  if (t.charAt(0) === '{') { try { return lerVisto(JSON.parse(t)); } catch (_) { return null; } }
  return { id: t.slice(0, 40), em: 0 };
}
// Além de "é outra compra", tem de ser uma compra MAIS NOVA que a última vista: quando a última compra é excluída do
// histórico, a anterior volta a ser "a última" e não pode pular na tela de novo como se fosse novidade.
export function resumoPorVer(ultima, visto, agora) {
  if (!ultima || !ultima.id || !resumoLimpo(ultima.resumo)) return false;
  const v = lerVisto(visto), em = Number(ultima.em);
  if (v && String(ultima.id) === v.id) return false;
  if (!(em > 0) || (v && v.em > 0 && em <= v.em)) return false;
  return Math.abs((agora || Date.now()) - em) < RESUMO_NOVO_MS;
}

// "Tudo pego! · Finalizar compra": o aviso sai quando o último item é marcado, uma vez por lista aberta (o botão
// "Finalizar compra" do cartão do topo continua lá). Na compra rápida, em que a pessoa põe e marca um item de cada
// vez, não sai com um item só. c = {on, nt, tot} (pegos, "não tinha", itens na compra); 'avisada' = a lista (id da
// abertura, ou '1') que já recebeu o aviso neste aparelho.
export function ofereceFinalizar(c, rapida, lista, avisada) {
  if (!nadaAPegar(c)) return false;
  if (rapida && c.tot < 2) return false;
  return String(lista || '1') !== String(avisada || '');
}
// Não sobrou nada para pegar (e algo foi pego): cada item da compra está pego ou marcado "não tinha". Enquanto isso
// for verdade o aviso pode ficar na tela; deixou de ser (desmarcaram um item, entrou item novo), o aviso sai.
export function nadaAPegar(c) { return !!c && c.on > 0 && c.tot > 0 && c.on + c.nt === c.tot; }
// O texto do aviso (curto: cabe numa linha ao lado do botão): só diz "Tudo pego!" quando tudo foi mesmo pego.
export function textoTudoPego(c) {
  return c && c.nt > 0 ? 'Nada mais a pegar' : 'Tudo pego!';
}

// Quem abriu a lista entra direto, e o aparelho já anota que entrou: se a pessoa corrigir o próprio nome depois, a
// lista continua na tela. Devolve o id da abertura a anotar, ou '' (já anotado, lista de outra pessoa, lista fechada).
export function entradaDeDono(est, eu, guardado) {
  if (!temAbertura(est) || !eu || est.abertura.por !== eu) return '';
  const g = lerEntrada(guardado);
  return g && g.id === est.abertura.id ? '' : est.abertura.id;
}

/* ---------- arquivo da nota fiscal ---------- */
export const MAX_ARQUIVO_NOTA = 5 * 1024 * 1024;   // maior que isso nem é lido (uma nota tem dezenas de kB)
// O pedido inteiro ao servidor tem teto de 200.000 caracteres, já com as aspas e quebras de linha escapadas.
const MAX_NOTA_NO_PEDIDO = 199000;
export const MSG_NOTA_GRANDE = 'Esse arquivo é grande demais para o app. Baixe só a nota (arquivo XML) e tente de novo.';
export const MSG_NOTA_VAZIA = 'Escolha o arquivo da nota ou cole o texto dela.';

// Os bytes do arquivo viram texto: UTF-8 (o XML da SEFAZ), UTF-16 com marca, ou Windows-1252 (página salva antiga).
export function textoDoArquivo(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || 0);
  if (b.length >= 2 && ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff))) {
    try { return new TextDecoder(b[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(b); } catch (_) {}
  }
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch (_) {}
  try { return new TextDecoder('windows-1252').decode(b); } catch (_) {}
  return new TextDecoder('utf-8').decode(b);
}

// Confere e enxuga o que a pessoa escolheu ou colou. {ok:true, conteudo} pronto para chamar('lerNota', {conteudo}),
// ou {ok:false, erro} com a frase para a tela. O arquivo é só texto para o app: nada dele é interpretado aqui.
export function prepararNota(texto) {
  const t = String(texto == null ? '' : texto);
  if (!t.trim()) return { ok: false, erro: MSG_NOTA_VAZIA };
  if (/^\s*%PDF-/.test(t)) return { ok: false, erro: 'Esse arquivo é um PDF, e o app não lê PDF. Baixe a nota em XML, ou copie a página inteira da nota e cole aqui.' };
  if (/^PK\x03\x04/.test(t) || /\x00/.test(t.slice(0, 2000))) return { ok: false, erro: 'Esse arquivo não é a nota da SEFAZ. Baixe a nota de novo (arquivo XML).' };
  if (t.length > 4 * MAX_ARQUIVO_NOTA) return { ok: false, erro: MSG_NOTA_GRANDE };
  const conteudo = enxugarNota(t);
  if (!conteudo) return { ok: false, erro: MSG_NOTA_VAZIA };
  if (conteudo.length > MAX_NOTA_LETRAS || JSON.stringify(conteudo).length > MAX_NOTA_NO_PEDIDO) return { ok: false, erro: MSG_NOTA_GRANDE };
  return { ok: true, conteudo };
}

// Nota com mais produtos do que o app lê de uma vez (o servidor manda 'cortados'): a frase para a conferência, ou ''.
export function avisoNotaCortada(nota) {
  const fora = Math.floor(Number(nota && nota.cortados)), lidos = nota && Array.isArray(nota.linhas) ? nota.linhas.length : 0;
  if (!(fora > 0) || !lidos) return '';
  return `Nota muito grande: o app leu os primeiros ${lidos} produtos e ${fora === 1 ? '1 ficou' : fora + ' ficaram'} de fora. O total é o da nota inteira, então não bate com a soma dos produtos abaixo.`;
}

// O que dizer quando 'lerNota' falha. Servidor ainda antigo: ele não conhece a ação.
export function erroDaNota(e) {
  const cod = e && e.codigo, msg = (e && e.message) || '';
  if (cod === 'rede') return 'Sem internet agora. Tente de novo quando a conexão voltar.';
  if (cod === 'demora') return 'Está demorando. Aguarde um instante e tente de novo.';
  if (cod === 'erro' && /servidor n[ãa]o conhece/i.test(msg)) return 'O servidor da lista ainda não sabe ler o arquivo da nota. Peça a quem cuida do app para atualizar o servidor.';
  if (cod === 'erro' && /grande demais/i.test(msg)) return MSG_NOTA_GRANDE;
  return msg || 'Não consegui ler essa nota. Tente de novo.';
}
