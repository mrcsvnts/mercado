// Espelho, no aparelho, do que o servidor faz com cada operação.
// aplicarOp é PURA: não mexe no estado recebido, devolve um novo (copiando só o que muda).
// Serve para a tela responder na hora e para reaplicar a fila por cima do estado que chega do servidor.

const num = v => { const n = Number(v); return isNaN(n) ? 0 : n; };
const r2 = v => Math.round(v * 100) / 100;
export const chaveDaUrl = url => { const m = String(url).match(/[?&]p=(\d{44})/) || String(url).match(/(\d{44})/); return m ? m[1] : ''; };
// Iguais a texto_ e erroDoLink_ no Codigo.gs.
const texto = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().replace(/^[=+]+\s*/, '').slice(0, max).trim();
// Igual a celula_ e nomeLimpo_ no Codigo.gs: texto que vai para a planilha não começa por "=", "+", "-" nem "@".
const celula = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().replace(/^[=+\-@\s]+/, '').slice(0, max).trim();
// Limites por casa (MAX_ITENS, MAX_PENDENTES e MAX_PEND_LETRAS no Codigo.gs).
const MAX_ITENS = 400, MAX_PENDENTES = 8, MAX_PEND_LETRAS = 2000;
export const linkSefaz = url => { if (String(url || '').trim().length > 400 || /[^\x20-\x7e]|["\\]/.test(String(url || '').trim())) return false; const m = String(url || '').trim().match(/^https?:\/\/([^\/?#:@\s\\]+)(?::\d+)?(?:[\/?#]|$)/i); return !!m && /(^|\.)sefaz\.pe\.gov\.br$/i.test(m[1]); };
const hoje = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
// Igual a chaveVelha_ no Codigo.gs: a chave do cupom traz o ano e o mês (AAMM); velha = de pelo menos 2 meses atrás.
// Cupom assim não fica guardado "para importar depois".
export function chaveVelha(ch) {
  ch = String(ch || '');
  if (!/^\d{44}$/.test(ch)) return false;
  const h = hoje();
  return (Number(h.slice(0, 4)) * 12 + Number(h.slice(5, 7))) - ((2000 + Number(ch.slice(2, 4))) * 12 + Number(ch.slice(4, 6))) >= 2;
}
// Mesma lista (e mesma ordem) de SECOES no Codigo.gs.
const SECOES_PADRAO = ['Mercearia', 'Molhos e enlatados', 'Doces e sobremesas', 'Padaria e biscoitos',
  'Laticínios e frios', 'Carnes, aves e peixes', 'Verduras e legumes', 'Frutas', 'Congelados',
  'Higiene pessoal', 'Limpeza', 'Bebidas', 'Outros'];

// Retrato da compra em andamento, para a op 'restaurar' (o "Desfazer" de fechar a lista).
// Leva só os itens que estão diferentes do ponto de partida do modo: quantidade de costume (ou 0 na compra rápida),
// nada pego, sem observação e sem "não tinha".
export function retratoDaCompra(est) {
  const rap = est.modo === 'rapida';
  return {
    modo: rap ? 'rapida' : 'completa',
    itens: (est.itens || []).filter(i => i.qtd !== (rap ? 0 : i.padrao) || i.pego || i.obs || i.falta)
      .map(i => ({ id: i.id, qtd: i.qtd, pego: !!i.pego, por: i.por || '', quando: i.quando || null, obs: i.obs || '', falta: !!i.falta })),
  };
}

// Igual a curto_ no Codigo.gs: o começo do id de uma operação. É o id da abertura da lista que essa op criou.
export function curto(id) {
  const s = String(id || '');
  return (s.replace(/[^0-9a-f]/gi, '').slice(0, 8) || s.replace(/[^0-9a-z]/gi, '').slice(0, 8)).toLowerCase();
}

// Resumo da compra em andamento, como o servidor grava ao finalizar (resumoMem_ no Codigo.gs). Só conta o que está na
// compra (quantidade > 0): pegos, comPreco (quantos dos pegos têm preço), faltou e semPegar (até 20 nomes cada, na
// ordem da lista; nFaltou e nSemPegar são as contagens inteiras) e quem ({nome: quantos pegou}).
const MAX_RESUMO_NOMES = 20;
export function resumoDaCompra(est) {
  const fal = [], sem = [], quem = {}; let pegos = 0, comPreco = 0;
  ((est && est.itens) || []).forEach(i => {
    if (!(num(i.qtd) > 0)) return;
    if (i.falta) fal.push(i);
    else if (i.pego) {
      pegos++;
      if (i.preco != null && i.preco !== '' && num(i.preco) > 0) comPreco++;
      if (i.por) quem[i.por] = (quem[i.por] || 0) + 1;
    } else sem.push(i);
  });
  const nomes = l => l.slice().sort((a, b) => num(a.ordem) - num(b.ordem) || (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0))
    .slice(0, MAX_RESUMO_NOMES).map(i => String(i.nome).slice(0, 40));
  const q2 = {}; Object.keys(quem).sort((a, b) => quem[b] - quem[a] || (a < b ? -1 : 1)).slice(0, 10).forEach(n => { q2[n] = quem[n]; });
  return { pegos, comPreco, faltou: nomes(fal), nFaltou: fal.length, semPegar: nomes(sem), nSemPegar: sem.length, quem: q2 };
}

// Enxuga o arquivo da nota antes de mandar ao servidor (ação 'lerNota', que aceita até 190.000 caracteres): tira o
// que o servidor não lê. XML: impostos, assinatura, pagamento, transporte e afins. Página salva: scripts, estilos e os
// atributos das tags (fica só 'class'). Texto colado: só os espaços repetidos. Não muda o que o servidor entende.
export const MAX_NOTA_LETRAS = 190000;
// Tudo aqui anda pelo texto uma vez só (como os leitores do servidor): nenhuma busca recomeça a cada "<" que abre e
// não fecha. Um arquivo estragado de vários MB custa o mesmo que uma nota de verdade do mesmo tamanho: não trava a tela.
// Tira cada trecho que vai de 'ini' até 'fim' (textos fixos). O que abre e não fecha fica como está.
function tiraEntre(t, ini, fim) {
  let p = t.indexOf(ini); if (p < 0) return t;
  let out = '', de = 0;
  while (p >= 0) {
    const f = t.indexOf(fim, p + ini.length); if (f < 0) break;
    out += t.slice(de, p); de = f + fim.length; p = t.indexOf(ini, de);
  }
  return out + t.slice(de);
}
// Tira os elementos inteiros, da abertura ao primeiro fechamento de mesmo nome. 'abre' é a regex global da abertura,
// com o nome no grupo 1. Nome que abre e não fecha mais adiante só é procurado uma vez.
function tiraElementos(t, abre, semCaixa) {
  const semFim = {};
  let out = '', de = 0, m;
  abre.lastIndex = 0;
  while ((m = abre.exec(t))) {
    const nome = semCaixa ? m[1].toLowerCase() : m[1];
    if (semFim[nome] || /\/\s*>$/.test(m[0])) continue;   // <dest/> não tem miolo
    const fecha = new RegExp('</(?:[\\w.-]{1,20}:)?' + nome + '\\s{0,20}>', semCaixa ? 'gi' : 'g');
    fecha.lastIndex = abre.lastIndex;
    const f = fecha.exec(t);
    if (!f) { semFim[nome] = true; continue; }
    out += t.slice(de, m.index); de = abre.lastIndex = fecha.lastIndex;
  }
  return out + t.slice(de);
}
export function enxugarNota(texto) {
  let t = String(texto == null ? '' : texto).replace(/^﻿/, '');
  if (/<(?:[\w.-]{1,20}:)?infNFe[\s>]/.test(t)) {
    return tiraElementos(tiraEntre(t, '<!--', '-->'),
      /<(?:[\w.-]{1,20}:)?(imposto|Signature|infAdic|infNFeSupl|transp|pag|cobr|dest|enderEmit|autXML|infRespTec|entrega|retirada|infIntermed|exporta|compra)(?:\s[^<>]{0,2000})?>/g)
      .replace(/>\s+</g, '><').trim();
  }
  if (/<[a-zA-Z!\/][^<>]*>/.test(t)) {
    t = tiraElementos(tiraEntre(t, '<!--', '-->'), /<(script|style|head|noscript|svg|select|textarea)\b/gi, true)
      .replace(/<([a-zA-Z][\w-]*)(\s[^<>]*)?>/g, (tag, nome, attrs) => {
        const c = attrs && /\sclass\s*=\s*"([^"]*)"/i.exec(attrs);
        return '<' + nome + (c ? ' class="' + c[1] + '"' : '') + '>';
      });
  }
  return t.replace(/\r\n?/g, '\n').replace(/[ \t ]+/g, ' ').replace(/ ?\n[ \n]*/g, '\n').trim();
}

export function aplicarOp(est, op, quem) {
  if (!est || !op || !op.t) return est;
  const s = { ...est };
  const itens0 = est.itens || [];
  s.itens = itens0;
  // Devolve uma cópia editável do item (ou null se ele não existe mais).
  const pega = id => {
    const k = s.itens.findIndex(i => i.id === id);
    if (k < 0) return null;
    if (s.itens === itens0) s.itens = itens0.slice();
    return (s.itens[k] = { ...s.itens[k] });
  };
  const ativ = (t, n) => { s.atividade = [{ q: quem || '', t, n: String(n || '').slice(0, 40), em: op.em || Date.now() }].concat(est.atividade || []).slice(0, 30); };
  const reiniciar = () => { s.itens = s.itens.map(i => ({ ...i, qtd: i.padrao, pego: false, por: '', quando: null, obs: '', falta: false })); };
  // Compra rápida: tudo com quantidade 0 até a pessoa pôr o item na compra (zeraQtdMem_ no servidor).
  const zerar = () => { s.itens = s.itens.map(i => ({ ...i, qtd: 0 })); };

  switch (op.t) {
    case 'marcar': {
      const atual = s.itens.find(i => i.id === op.item);
      if (!atual) break;
      const valor = !!op.valor;
      // Conflito: o outro já pegou (ou está pego sem dono, pelo app antigo). Não troca o dono (o servidor manda o aviso).
      if (valor && atual.pego && atual.por !== (quem || '')) break;
      // Como no servidor: marcar o que eu já peguei, ou soltar o que não está pego, não muda nada.
      if (valor ? (atual.pego && atual.por === (quem || '')) : !atual.pego) break;
      // Fora da compra (quantidade 0): não marca (o servidor manda o aviso).
      if (valor && atual.qtd <= 0) break;
      const it = pega(op.item);
      it.pego = valor; it.por = valor ? (quem || '') : ''; it.quando = op.em || Date.now();
      if (valor) it.falta = false;
      ativ(valor ? 'pegou' : 'soltou', it.nome);
      break;
    }
    case 'falta': {
      const it = pega(op.item); if (!it) break;
      it.falta = !!op.valor;
      if (it.falta) { it.pego = false; it.por = ''; it.quando = op.em || Date.now(); ativ('faltou', it.nome); }
      break;
    }
    case 'ajustar': {
      const it = pega(op.item); if (!it) break;
      if (op.qtd != null && op.qtd !== '') { it.qtd = Math.max(0, num(op.qtd)); if (it.qtd <= 0) { it.pego = false; it.por = ''; } }
      if ('preco' in op) it.preco = op.preco === null || op.preco === '' ? null : num(op.preco);
      if (op.obs != null) it.obs = texto(op.obs, 80);
      break;
    }
    case 'salvarItem': {
      const d = op.d || {};
      const nome = texto(d.nome, 60);
      const idNovo = String(op.item == null ? '' : op.item).replace(/[^0-9a-zA-Z]/g, '').slice(0, 16);
      if (!nome || !idNovo) break;
      const secao = (s.secoes || []).indexOf(d.secao) >= 0 ? d.secao : 'Outros';
      const un = (s.unidades || []).indexOf(d.un) >= 0 ? d.un : 'un';
      const padrao = Math.max(0, num(d.padrao));
      const temQtd = d.qtd != null && d.qtd !== '';
      const preco = d.preco === '' || d.preco == null ? null : num(d.preco);
      const obs = texto(d.obs, 80);
      const it = pega(op.item);
      if (it) {
        // Item que já existe: quantidade, preço e observação só mudam se vierem na operação (como no servidor).
        Object.assign(it, { nome, secao, padrao, un });
        if (temQtd) { it.qtd = Math.max(0, num(d.qtd)); if (it.qtd <= 0) { it.pego = false; it.por = ''; } }
        if ('preco' in d) it.preco = preco;
        if (d.obs != null) it.obs = obs;
      } else {
        if (s.itens.length >= MAX_ITENS) break;   // lista no limite: o servidor manda o aviso
        const qtd = temQtd ? Math.max(0, num(d.qtd)) : padrao;
        const ordem = s.itens.reduce((m, i) => Math.max(m, num(i.ordem)), 0) + 1;
        s.itens = s.itens.concat([{ id: idNovo, secao, nome, padrao, un, qtd, pego: false, por: '', quando: null, ordem, preco, obs, falta: false }]);
        ativ('adicionou', nome);
      }
      break;
    }
    case 'remover': {
      const it = s.itens.find(i => i.id === op.item); if (!it) break;
      s.itens = s.itens.filter(i => i.id !== op.item);
      ativ('removeu', it.nome);
      break;
    }
    // abrirLista: modo:'rapida' abre a compra rápida (vazia); manter:true traz a lista do mês para a compra rápida aberta,
    // sem mexer no que já está nela (sem compra rápida aberta, não faz nada).
    case 'abrirLista': {
      const rap = op.modo === 'rapida';
      if (!rap && op.manter) {
        if (est.aberta === false || est.modo !== 'rapida') break;
        s.itens = s.itens.map(i => (i.qtd > 0 ? i : { ...i, qtd: i.padrao, pego: false, por: '', quando: null, obs: '', falta: false }));
        ativ('abriu', 'lista do mês');
      } else {
        reiniciar();
        if (rap) zerar();
        ativ('abriu', rap ? 'compra rápida' : '');
        // Lista nova: abertura nova (marcaAbertura_ no servidor). "Trazer a lista do mês", acima, mantém a que havia.
        s.abertura = { id: curto(op.id), por: quem || '', em: op.em || Date.now() };
      }
      s.aberta = true; s.modo = rap ? 'rapida' : 'completa';
      break;
    }
    case 'fecharLista':
      // Fechar o que já estava fechado: o 'restaurar' que aponta para esta op (campo 'de') não faz nada. No servidor
      // isso fica no cache; aqui, num campo que só existe na visão do aparelho.
      if (est.aberta === false && op.id) s.fechosVazios = (est.fechosVazios || []).concat([op.id]).slice(-20);
      reiniciar(); s.aberta = false; s.modo = 'completa'; ativ('fechou'); break;
    case 'limpar': reiniciar(); if (est.modo === 'rapida') zerar(); break;
    // restaurar: o "Desfazer" de fechar a lista. Só vale com a lista fechada; devolve a compra como estava.
    // 'de' = id da op fecharLista que está sendo desfeita. No servidor vale o retrato que ELE tirou naquele fechar
    // (inclui o que o outro celular fez no meio-tempo); aqui, o retrato do aparelho, até a resposta chegar.
    case 'restaurar': {
      if (est.aberta !== false) break;
      if (op.de && (est.fechosVazios || []).indexOf(op.de) >= 0) break;
      const rap = op.modo === 'rapida';
      reiniciar();
      if (rap) zerar();
      (Array.isArray(op.itens) ? op.itens : []).slice(0, 500).forEach(d => {
        if (!d || typeof d !== 'object') return;
        const it = pega(String(d.id == null ? '' : d.id)); if (!it) return;
        const q = d.qtd == null || d.qtd === '' ? (rap ? 0 : it.padrao) : Math.max(0, num(d.qtd));
        const pego = d.pego === true && q > 0;
        const ms = Number(d.quando);
        it.qtd = q; it.pego = pego;
        it.por = pego ? celula(d.por, 20) : '';
        it.quando = ms > 0 ? ms : null;
        it.obs = texto(d.obs, 80);
        it.falta = d.falta === true && !pego;
      });
      s.aberta = true; s.modo = rap ? 'rapida' : 'completa';
      // É a mesma lista de antes de fechar: a abertura continua (só nasce uma se não havia nenhuma).
      if (!(est.abertura && est.abertura.id)) s.abertura = { id: curto(op.id), por: quem || '', em: op.em || Date.now() };
      ativ('reabriu');
      break;
    }
    case 'finalizar': {
      const pegos = s.itens.filter(i => i.pego && !i.falta && i.qtd > 0);
      if (!pegos.length) break;
      const resumo = resumoDaCompra(s);
      const info = op.info || {};
      const soma = pegos.reduce((t, i) => t + (i.preco ? r2(num(i.qtd) * i.preco) : 0), 0);
      const total = info.total === '' || info.total == null ? soma : num(info.total);
      const mercado = celula(info.mercado, 60);
      s.ultima = {
        data: /^\d{4}-\d{2}-\d{2}$/.test(String(info.data)) ? String(info.data) : hoje(), mercado, total: r2(total), itens: pegos.length, origem: 'app',
        // Campos a mais (como no estado do servidor): id da compra, quem finalizou, quando, tipo e o resumo.
        id: String(op.compra == null ? '' : op.compra).replace(/[^0-9a-zA-Z]/g, '').slice(0, 16), por: quem || '', em: op.em || Date.now(),
        tipo: est.modo === 'rapida' ? 'rapida' : 'mes', resumo,
      };
      if (mercado && (s.mercados || []).indexOf(mercado) < 0) s.mercados = (s.mercados || []).concat([mercado]);
      reiniciar(); s.aberta = false; s.modo = 'completa'; s.abertura = null; ativ('finalizou', mercado);
      break;
    }
    case 'excluirCompra': break;   // só muda o histórico, que é lido do servidor
    case 'tipoCompra': break;      // idem: compra do mês ou compra rápida fica no histórico
    case 'guardarCupom': {
      const url = String(op.url || '').trim(), ch = chaveDaUrl(url), l = s.pendentes || [];
      if (url && linkSefaz(url) && !chaveVelha(ch) && l.length < MAX_PENDENTES && l.reduce((t, p) => t + String(p.url || '').length, 0) + url.length <= MAX_PEND_LETRAS && !l.some(p => p.url === url || (ch && p.chave === ch))) s.pendentes = l.concat([{ url, chave: ch, em: hoje() }]);
      break;
    }
    case 'descartarPendente': {
      const ch = chaveDaUrl(op.url);
      s.pendentes = (s.pendentes || []).filter(p => p.url !== op.url && !(ch && p.chave === ch));
      break;
    }
    // nomeLista {nome}: o nome da lista da casa (vai no campo 'casa' do estado).
    case 'nomeLista': {
      const nome = celula(op.nome, 30);
      if (nome) s.casa = { ...(est.casa || {}), nome };
      break;
    }
    case 'secoes': {
      const atuais = s.secoes || [];
      const ordem = (Array.isArray(op.ordem) ? op.ordem : []).filter((n, i, a) => atuais.indexOf(n) >= 0 && a.indexOf(n) === i);
      // As que não vieram vão para o fim, na ordem de fábrica (a mesma lista SECOES do servidor).
      const pos = n => { const k = SECOES_PADRAO.indexOf(n); return k < 0 ? SECOES_PADRAO.length : k; };
      s.secoes = ordem.concat(atuais.filter(n => ordem.indexOf(n) < 0).sort((a, b) => pos(a) - pos(b)));
      break;
    }
  }
  return s;
}
