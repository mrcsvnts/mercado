// Gera os PNG do app a partir de app/icons/icon.svg.
//
// O projeto não tem package.json nem node_modules. Para rodar, instale o
// 'sharp' numa pasta qualquer fora do repositório e chame o script de lá:
//
//   mkdir ../icones-tmp && cd ../icones-tmp
//   npm init -y && npm i sharp
//   node ../<pasta-do-projeto>/dev/gerar-icones.mjs
//
// (o 'sharp' é procurado na pasta de onde o comando é chamado)

import { createRequire } from 'node:module';
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const require = createRequire(pathToFileURL(path.join(process.cwd(), 'x.js')));
let sharp;
try { sharp = require('sharp'); }
catch { console.error("Não achei o pacote 'sharp' nesta pasta. Veja as instruções no topo do arquivo."); process.exit(1); }

const pasta = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'app', 'icons');
const svg = await readFile(path.join(pasta, 'icon.svg'), 'utf8');

// Versão "maskable": fundo cheio (sem cantos) e desenho encolhido para caber
// na zona segura (círculo de 80% no centro), porque o Android recorta a borda.
const ESCALA = 0.8;
const maskable = svg
  .replace(/(<rect id="fundo"[^>]*?) rx="\d+"/, '$1')
  .replace(/<g id="desenho" transform="([^"]*)">/,
    `<g id="desenho" transform="translate(256 256) scale(${ESCALA}) translate(-256 -256) $1">`);
if (maskable === svg) throw new Error('icon.svg mudou de formato: não achei #fundo / #desenho.');

const saidas = [
  ['icon-192.png', svg, 192],
  ['icon-512.png', svg, 512],
  ['icon-maskable-512.png', maskable, 512],
  ['apple-touch-icon.png', maskable, 180],   // o iOS arredonda sozinho; precisa de fundo cheio
  ['favicon.png', svg, 48],
];

await mkdir(pasta, { recursive: true });
for (const [nome, fonte, lado] of saidas) {
  await sharp(Buffer.from(fonte), { density: 72 * lado / 512 * 4 })
    .resize(lado, lado)
    .png({ compressionLevel: 9 })
    .toFile(path.join(pasta, nome));
  console.log('ok', nome, lado + 'px');
}
