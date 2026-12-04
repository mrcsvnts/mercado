// Espelho, no aparelho, do que o servidor faz com cada operação.
// aplicarOp é PURA: não mexe no estado recebido, devolve um novo (copiando só o que muda).
// Serve para a tela responder na hora e para reaplicar a fila por cima do estado que chega do servidor.

const num = v => { const n = Number(v); return isNaN(n) ? 0 : n; };
const r2 = v => Math.round(v * 100) / 100;
const chaveDaUrl = url => { const m = String(url).match(/[?&]p=(\d{44})/) || String(url).match(/(\d{44})/); return m ? m[1] : ''; };
// Iguais a texto_ e erroDoLink_ no Codigo.gs.
const texto = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().replace(/^[=+]+\s*/, '').slice(0, max).trim();
const linkSefaz = url => { const m = String(url || '').trim().match(/^https?:\/\/([^\/?#:@\s\\]+)(?::\d+)?(?:[\/?#]|$)/i); return !!m && /(^|\.)sefaz\.pe\.gov\.br$/i.test(m[1]); };
const hoje = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
// Mesma lista (e mesma ordem) de SECOES no Codigo.gs.
const SECOES_PADRAO = ['Mercearia', 'Molhos e enlatados', 'Doces e sobremesas', 'Padaria e biscoitos',
  'Laticínios e frios', 'Carnes, aves e peixes', 'Verduras e legumes', 'Frutas', 'Congelados',
  'Higiene pessoal', 'Limpeza', 'Bebidas', 'Outros'];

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

  switch (op.t) {
    case 'marcar': {
      const atual = s.itens.find(i => i.id === op.item);
      if (!atual) break;
      const valor = !!op.valor;
      // Conflito: o outro já pegou (ou está pego sem dono, pelo app antigo). Não troca o dono (o servidor manda o aviso).
      if (valor && atual.pego && atual.por !== (quem || '')) break;
      // Como no servidor: marcar o que eu já peguei, ou soltar o que não está pego, não muda nada.
      if (valor ? (atual.pego && atual.por === (quem || '')) : !atual.pego) break;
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
    case 'abrirLista': reiniciar(); s.aberta = true; ativ('abriu'); break;
    case 'fecharLista': reiniciar(); s.aberta = false; ativ('fechou'); break;
    case 'limpar': reiniciar(); break;
    case 'finalizar': {
      const pegos = s.itens.filter(i => i.pego && !i.falta);
      if (!pegos.length) break;
      const info = op.info || {};
      const soma = pegos.reduce((t, i) => t + (i.preco ? r2(num(i.qtd) * i.preco) : 0), 0);
      const total = info.total === '' || info.total == null ? soma : num(info.total);
      const mercado = String(info.mercado || '').trim().slice(0, 60);
      s.ultima = { data: /^\d{4}-\d{2}-\d{2}$/.test(info.data) ? info.data : hoje(), mercado, total: r2(total), itens: pegos.length, origem: 'app' };
      if (mercado && (s.mercados || []).indexOf(mercado) < 0) s.mercados = (s.mercados || []).concat([mercado]);
      reiniciar(); s.aberta = false; ativ('finalizou', mercado);
      break;
    }
    case 'excluirCompra': break;   // só muda o histórico, que é lido do servidor
    case 'guardarCupom': {
      const url = String(op.url || '').trim(), ch = chaveDaUrl(url), l = s.pendentes || [];
      if (url && linkSefaz(url) && !l.some(p => p.url === url || (ch && p.chave === ch))) s.pendentes = l.concat([{ url, chave: ch, em: hoje() }]);
      break;
    }
    case 'descartarPendente': {
      const ch = chaveDaUrl(op.url);
      s.pendentes = (s.pendentes || []).filter(p => p.url !== op.url && !(ch && p.chave === ch));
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
