// Ícones dos trechos de tela montados pelo JavaScript. Cada nome tem o desenho de cada pele:
// traço fino na pele iOS (os originais do app) e glifo no estilo Material Symbols na pele Material 3.
// Tudo SVG embutido: nada vem da rede. Os ícones fixos de index.html trazem as duas versões lado a lado
// (classes ic-ios / ic-m3) e o CSS mostra a da pele em uso.

const T = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';
const t = (d, w = 1.9, extra = '') => `<svg ${T} stroke-width="${w}"${extra}>${d}</svg>`;
const m = (d, extra = '') => `<svg class="ms" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"${extra}><path d="${d}"/></svg>`;

const QR_M3 = 'M9.5 6.5v3h-3v-3h3M11 5H5v6h6V5zm-1.5 9.5v3h-3v-3h3M11 13H5v6h6v-6zm6.5-6.5v3h-3v-3h3M19 5h-6v6h6V5zm-6 8h1.5v1.5H13V13zm1.5 1.5H16V16h-1.5v-1.5zM16 13h1.5v1.5H16V13zm-3 3h1.5v1.5H13V16zm1.5 1.5H16V19h-1.5v-1.5zM16 16h1.5v1.5H16V16zm1.5-1.5H19V16h-1.5v-1.5zm0 3H19V19h-1.5v-1.5zM22 7h-2V4h-3V2h5v5zm0 15v-5h-2v3h-3v2h5zM2 22h5v-2H4v-3H2v5zM2 2v5h2V4h3V2H2z';

const IOS = {
  lixo: t('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>'),
  naoTinha: t('<circle cx="12" cy="12" r="9"/><path d="M6 6l12 12"/>'),
  fora: t('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  volta: t('<path d="M19 12H5M11 6l-6 6 6 6"/>'),
  ok: t('<path d="M5 12.5l4.5 4.500L19 7.500"/>'),
  okGrande: t('<path d="M5 12.500l4.500 4.500L19 7.500"/>', 2.2),
  mais: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.800"/><circle cx="12" cy="12" r="1.800"/><circle cx="19" cy="12" r="1.800"/></svg>',
  seta: '<svg class="seta" viewBox="0 0 8 13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M1.500 1.500l5 5-5 5"/></svg>',
  chev: '<svg class="chev" width="8" height="13" viewBox="0 0 8 13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M1.500 1.500l5 5-5 5"/></svg>',
  erro: t('<circle cx="12" cy="12" r="9"/><path d="M12 7.500v5M12 16h.01"/>'),
  okCirc: t('<circle cx="12" cy="12" r="9"/><path d="M8 12.500l2.600 2.500L16 9.500"/>'),
  relogio: t('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  lista: t('<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>'),
  mes: t('<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>'),
  raio: t('<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>'),
  qr: t('<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M8 8h3v3H8zM13 13h3v3h-3z"/>'),
  cima: t('<path d="M6 14l6-6 6 6"/>', 2),
  baixo: t('<path d="M6 10l6 6 6-6"/>', 2),
  lanterna: t('<path d="M8 3h8v4l-2 3v10a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1V10L8 7z"/><path d="M8 7h8M12 13v2"/>', 1.8),
};

const M3 = {
  lixo: m('M16 9v10H8V9h8m-1.5-6h-5l-1 1H5v2h14V4h-3.5l-1-1zM18 7H6v12c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7z'),
  naoTinha: m('M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zM4 12c0-4.42 3.58-8 8-8 1.85 0 3.55.63 4.9 1.69L5.69 16.9C4.63 15.55 4 13.85 4 12zm8 8c-1.85 0-3.55-.63-4.9-1.69L18.31 7.1C19.37 8.45 20 10.15 20 12c0 4.42-3.58 8-8 8z'),
  fora: m('M12 4l-1.41 1.41L16.17 11H4v2h12.17l-5.58 5.59L12 20l8-8z'),
  volta: m('M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z'),
  ok: m('M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z'),
  okGrande: m('M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z'),
  mais: m('M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z'),
  seta: '<svg class="seta ms" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16.59 8.59L12 13.17 7.41 8.59 6 10l6 6 6-6z"/></svg>',
  chev: '<svg class="chev ms" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg>',
  erro: m('M11 15h2v2h-2zm0-8h2v6h-2zm.99-5C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8z'),
  okCirc: m('M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z'),
  relogio: m('M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67z'),
  lista: m('M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z'),
  mes: m('M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z'),
  raio: m('M7 2v11h3v9l7-12h-4l4-8z'),
  qr: m(QR_M3),
  cima: m('M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z'),
  baixo: m('M20 12l-1.41-1.41L13 16.17V4h-2v12.17l-5.58-5.59L4 12l8 8 8-8z'),
  lanterna: m('M9 2h6v3l-1 1.5V8h-4V6.500L9 5V2zm1 8h4v11a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1V10zm2 2.250a1.250 1.250 0 1 0 0 2.500 1.250 1.250 0 0 0 0-2.500z', ' fill-rule="evenodd"'),
};

export const peleM3 = () => typeof document === 'undefined' || document.documentElement.dataset.pele !== 'ios';

// ico('lixo') → o SVG do ícone na pele em uso.
export function ico(nome) {
  return (peleM3() ? M3 : IOS)[nome] || '';
}
