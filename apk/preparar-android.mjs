// Ajusta o projeto Android que o Capacitor acabou de criar ("npx cap add android").
// Roda só no GitHub Actions (.github/workflows/apk.yml), dentro da pasta de trabalho:
//
//   node preparar-android.mjs <pasta com os ícones do app> <versionCode> <versionName>
//
// Faz três coisas:
//   1. permissões no AndroidManifest (câmera para ler o QR do cupom, microfone, vibrar, tela ligada);
//   2. versão e assinatura no app/build.gradle (dados da chave vêm de variáveis de ambiente);
//   3. ícones e tela de abertura a partir dos PNG do app.

import { createRequire } from 'node:module';
import { readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

// O 'sharp' é procurado na pasta de onde o comando é chamado (a pasta de trabalho).
const require = createRequire(pathToFileURL(path.join(process.cwd(), 'x.js')));
const sharp = require('sharp');

const [pastaIcones, versionCode = '1', versionName = '1.0'] = process.argv.slice(2);
if (!pastaIcones) throw new Error('Informe a pasta dos ícones.');
if (!/^\d+$/.test(versionCode)) throw new Error('versionCode tem de ser número inteiro.');

const android = path.resolve('android');
const main = path.join(android, 'app', 'src', 'main');
const res = path.join(main, 'res');

async function trocar(arquivo, fn) {
  const antes = await readFile(arquivo, 'utf8');
  const depois = fn(antes);
  if (depois === antes) throw new Error('Nada mudou em ' + arquivo + ' (o modelo do Capacitor mudou?)');
  await writeFile(arquivo, depois);
  console.log('ok', path.relative(android, arquivo));
}

// ---------- 1. permissões ----------
// O Capacitor (BridgeWebChromeClient.onPermissionRequest) já pede CAMERA e
// RECORD_AUDIO + MODIFY_AUDIO_SETTINGS ao usuário quando a página chama
// getUserMedia, e repassa a resposta para a WebView. Só precisam estar no manifesto.
const PERMISSOES = ['CAMERA', 'RECORD_AUDIO', 'MODIFY_AUDIO_SETTINGS', 'VIBRATE', 'WAKE_LOCK'];
await trocar(path.join(main, 'AndroidManifest.xml'), xml => {
  const novas = PERMISSOES
    .filter(p => !xml.includes(`android.permission.${p}"`))
    .map(p => `    <uses-permission android:name="android.permission.${p}" />`);
  // O app funciona em aparelho sem câmera (só não lê o QR).
  const recursos = [
    '    <uses-feature android:name="android.hardware.camera" android:required="false" />',
    '    <uses-feature android:name="android.hardware.camera.autofocus" android:required="false" />',
    '    <uses-feature android:name="android.hardware.microphone" android:required="false" />',
  ].filter(l => !xml.includes(l.trim()));
  return xml.replace(/\s*<\/manifest>\s*$/, '\n' + novas.concat(recursos).join('\n') + '\n</manifest>\n');
});

// ---------- 1b. ícones das barras do sistema ----------
// No Android 15+ o app ocupa a tela de ponta a ponta e a barra de status fica transparente. O tema do
// modelo não diz a cor dos ícones (relógio, bateria): ficariam brancos sobre o fundo claro do app.
// Tema claro → ícones escuros; tema escuro (values-night) → ícones claros. Se o modelo mudar, só avisa.
try {
  const estilos = path.join(res, 'values', 'styles.xml');
  const xml = await readFile(estilos, 'utf8');
  const re = /(<style\s+name="AppTheme\.NoActionBar"[^>]*>)([\s\S]*?)(<\/style>)/;
  const m = xml.match(re);
  if (!m) throw new Error('não achei o estilo AppTheme.NoActionBar');
  if (!m[2].includes('windowLightStatusBar')) {
    const itens = v => `\n        <item name="android:windowLightStatusBar">${v}</item>\n        <item name="android:windowLightNavigationBar" tools:targetApi="27">${v}</item>\n    `;
    const comTools = s => (s.includes('xmlns:tools') ? s : s.replace(/<resources(\s|>)/, '<resources xmlns:tools="http://schemas.android.com/tools"$1'));
    await writeFile(estilos, comTools(xml.replace(re, (_, a, b, c) => a + b.replace(/\s*$/, '') + itens('true') + c)));
    await mkdir(path.join(res, 'values-night'), { recursive: true });
    await writeFile(path.join(res, 'values-night', 'styles.xml'),
      `<?xml version="1.0" encoding="utf-8"?>\n<resources xmlns:tools="http://schemas.android.com/tools">\n    ${m[1]}${m[2].replace(/\s*$/, '')}${itens('false')}${m[3]}\n</resources>\n`);
    console.log('ok ícones das barras do sistema (claro e escuro)');
  }
} catch (e) {
  console.warn('aviso: não ajustei a cor dos ícones da barra de status: ' + e.message);
}

// ---------- 2. versão e assinatura ----------
await trocar(path.join(android, 'app', 'build.gradle'), g => {
  g = g.replace(/versionCode\s+\d+/, 'versionCode ' + versionCode)
       .replace(/versionName\s+"[^"]*"/, `versionName "${versionName.replace(/[^\w.+-]/g, '')}"`);
  if (!g.includes('signingConfigs')) {
    const antes = g;
    g = g.replace(/(\n[ \t]*)buildTypes\s*\{/, `$1signingConfigs {
        mercado {
            storeFile file(System.getenv('MERCADO_KEYSTORE'))
            storePassword System.getenv('MERCADO_KEYSTORE_PASSWORD')
            keyAlias System.getenv('MERCADO_KEY_ALIAS')
            keyPassword System.getenv('MERCADO_KEY_PASSWORD') ?: System.getenv('MERCADO_KEYSTORE_PASSWORD')
        }
    }
    lint {
        checkReleaseBuilds false
        abortOnError false
    }$1buildTypes {`);
    if (g === antes) throw new Error('Não achei o bloco buildTypes no app/build.gradle.');
    const meio = g;
    g = g.replace(/(\n[ \t]*release\s*\{)/, '$1\n            signingConfig signingConfigs.mercado');
    if (g === meio) throw new Error('Não achei o bloco release no app/build.gradle.');
  }
  return g;
});

// ---------- 3. ícones e tela de abertura ----------
const icone = path.join(pastaIcones, 'icon-512.png');                  // com cantos arredondados
const cheio = path.join(pastaIcones, 'icon-maskable-512.png');         // fundo cheio, desenho na zona segura de 80%
const { data: px } = await sharp(cheio).extract({ left: 2, top: 2, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
const fundo = { r: px[0], g: px[1], b: px[2], alpha: 1 };
const hex = '#' + [px[0], px[1], px[2]].map(n => n.toString(16).padStart(2, '0')).join('').toUpperCase();

const DENSIDADES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [nome, k] of Object.entries(DENSIDADES)) {
  const pasta = path.join(res, 'mipmap-' + nome);
  const lado = Math.round(48 * k);
  await sharp(icone).resize(lado, lado).png().toFile(path.join(pasta, 'ic_launcher.png'));
  const circulo = Buffer.from(`<svg width="${lado}" height="${lado}"><circle cx="${lado / 2}" cy="${lado / 2}" r="${lado / 2}"/></svg>`);
  await sharp(cheio).resize(lado, lado).composite([{ input: circulo, blend: 'dest-in' }]).png().toFile(path.join(pasta, 'ic_launcher_round.png'));
  // Ícone adaptativo: tela de 108dp com zona segura de 66dp (61%). O desenho do
  // "maskable" fica dentro de um raio de ~72%, então entra a 84% do lado e o resto é a cor do fundo.
  const tela = Math.round(108 * k), dentro = Math.round(tela * 0.84);
  await sharp({ create: { width: tela, height: tela, channels: 4, background: fundo } })
    .composite([{ input: await sharp(cheio).resize(dentro, dentro).png().toBuffer(), gravity: 'centre' }])
    .png().toFile(path.join(pasta, 'ic_launcher_foreground.png'));
}
await trocar(path.join(res, 'values', 'ic_launcher_background.xml'),
  x => x.replace(/(<color name="ic_launcher_background">)[^<]*/, '$1' + hex));
console.log('ok ícones', hex);

// Tela de abertura: troca cada splash.png do modelo (logo do Capacitor) por fundo verde + carrinho.
let telas = 0;
for (const d of await readdir(res)) {
  if (!d.startsWith('drawable')) continue;
  const arq = path.join(res, d, 'splash.png');
  let meta;
  try { meta = await sharp(arq).metadata(); } catch { continue; }
  const lado = Math.round(Math.min(meta.width, meta.height) * 0.5);
  const novo = await sharp({ create: { width: meta.width, height: meta.height, channels: 4, background: fundo } })
    .composite([{ input: await sharp(cheio).resize(lado, lado).png().toBuffer(), gravity: 'centre' }])
    .png().toBuffer();
  await writeFile(arq, novo);
  telas++;
}
if (!telas) throw new Error('Não achei nenhuma splash.png no modelo.');
console.log('ok telas de abertura', telas);
