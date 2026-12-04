# Mercado

Lista de compras para duas pessoas usarem ao mesmo tempo, cada uma no seu celular.

- A lista fixa da casa já vem pronta; a cada ida ao mercado é só ajustar as quantidades.
- Quando um pega um item, o outro vê na hora quem pegou. Se os dois marcarem o mesmo item, o app avisa, para ninguém levar em dobro.
- Funciona sem sinal dentro do mercado: o que você marca fica guardado no celular e sobe quando a internet voltar.
- Ao finalizar, a compra vai para o histórico, com relatórios de gasto. Dá para importar o cupom fiscal pelo QR code (NFC-e de Pernambuco).

## Como funciona

```
celular (PWA ou APK)  ──►  GitHub Pages (pasta app/)        o app em si, só arquivos estáticos
        │
        └── POST JSON ──►  Google Apps Script (apps-script/)  a API
                                   │
                                   └──►  Planilha Google       o banco de dados
```

- **GitHub Pages** serve o app (HTML, CSS e módulos JavaScript puros, sem framework e sem etapa de build).
- **Apps Script** é o backend: recebe as ações do app, grava na planilha e devolve o estado da lista.
- **A planilha** guarda tudo: itens, compras e preços. Ela é sua, fica no seu Google Drive.

Nada de endereço, chave ou nome fica neste repositório. Cada casal publica o próprio backend e liga o app a ele com um **código de conexão**.

## Pastas

| Pasta | O que tem |
| --- | --- |
| `app/` | O app publicado no GitHub Pages (PWA). Ícones em `app/icons/`. |
| `apps-script/` | O backend: `Codigo.gs`, para colar no editor do Apps Script. `App.html` é o app antigo, só para quem ainda o usa. |
| `apk/` | O que o fluxo do APK usa: página de "sem internet" e o ajuste do projeto Android. |
| `dev/` | Ferramentas locais: servidor de desenvolvimento e gerador de ícones. |
| `.github/workflows/` | `pages.yml` publica o app; `apk.yml` gera o APK. |

## Rodar no computador

Precisa só do [Node.js](https://nodejs.org) (22 ou mais novo). Não tem `npm install`.

```
node dev/servidor.js
```

Abra o endereço que aparecer no terminal. O servidor local entrega a pasta `app/` e simula a API em `/api`, guardando os dados em `dev/dados.json` (fora do Git). Não precisa de planilha para testar.

## Publicar o backend (uma vez)

1. Crie uma planilha nova no Google Planilhas.
2. Nela, abra **Extensões → Apps Script**.
3. Cole o conteúdo de `apps-script/Codigo.gs` no arquivo `Código.gs`. (Só se alguém ainda usa o app antigo: crie também um arquivo HTML chamado `App` com o conteúdo de `apps-script/App.html`. Ele só abre em `<endereço /exec>?k=<chave>`; o endereço completo aparece no registro do `gerarChave`. Sem a chave, o endereço `/exec` não mostra nada.)
4. **Implantar → Nova implantação → App da Web**:
   - Executar como: **Eu**
   - Quem pode acessar: **Qualquer pessoa**

   Autorize quando o Google pedir. O endereço que termina em `/exec` é o da sua API.
5. No editor, escolha a função **`gerarChave`** e clique em **Executar**. O **código de conexão** aparece no registro de execução, embaixo do editor.
6. Abra o app em cada celular, digite o nome de quem usa aquele aparelho e cole o código. O app também aceita o código dentro de um link (o endereço do app terminando em `#c=<código>`), prático para mandar ao outro celular.

Quem tem o código de conexão consegue ler e alterar a lista. Mande só para quem vai usar. Se vazar, rode a função `trocarChave` (ela cria uma chave nova; `gerarChave` só mostra a que já existe) e conecte os celulares outra vez: o código antigo deixa de valer, tanto para o app quanto para a página do app antigo.

Para atualizar o backend depois: cole o `Codigo.gs` novo e use **Implantar → Gerenciar implantações → Editar → Nova versão**. O endereço e o código de conexão continuam os mesmos.

Atenção: "Nova versão" mantém a configuração da implantação. O app só funciona se ela for **Executar como: Eu** e **Quem pode acessar: Qualquer pessoa**. Se a sua implantação antiga é de outro tipo (por exemplo "usuário que acessa o app" ou "qualquer pessoa com Conta do Google"), o app fica mostrando "Sem internet" para sempre, porque o Google pede login em vez de responder. Nesse caso crie uma **nova implantação** com a configuração do passo 4, rode `gerarChave` de novo e use o código novo nos celulares (o endereço muda).

## Publicar o app (GitHub Pages)

1. No repositório: **Settings → Pages → Source: GitHub Actions**.
2. Todo push na `main` publica a pasta `app/` (fluxo **Publicar app**). Também dá para rodar na mão em **Actions**.

O app fica em `https://<usuario>.github.io/<repositorio>/`.

## Instalar no celular

**Pelo navegador (mais simples):** abra o endereço do app no Chrome, toque no menu **⋮ → Instalar app** (ou **Adicionar à tela inicial**). No iPhone: Safari → **Compartilhar → Adicionar à Tela de Início**.

**Pelo APK (Android):** na página do repositório, abra **Releases → apk** e baixe `mercado.apk`. Abra o arquivo no celular e permita instalar. Na primeira abertura precisa de internet.

O APK é só uma casca que abre o app do GitHub Pages. Quando o app é atualizado, o APK já mostra a versão nova; não precisa reinstalar.

## Gerar o APK

**Actions → APK → Run workflow.** Em alguns minutos o arquivo aparece no Release `apk` e nos artefatos da execução. Criar uma tag `v*` (por exemplo `v1.2.0`) também gera; sem os *secrets* de assinatura, rode antes uma vez pelo **Run workflow** na branch principal, porque é lá que a chave de assinatura é criada (uma chave criada numa tag não seria vista pelas outras tags).

Antes de gerar, o app precisa estar publicado no Pages, porque o APK aponta para esse endereço.

**Assinatura.** Sem configurar nada, o APK é assinado com uma chave criada pelo próprio fluxo e guardada no cache do Actions. O cache some depois de alguns dias sem uso; quando isso acontece, o APK seguinte tem outra assinatura e o Android só instala depois de desinstalar o antigo. A lista e o histórico não se perdem (ficam na planilha; é só colar o código de conexão de novo), mas o que foi feito sem internet e ainda não subiu se perde ao desinstalar: antes, abra o app com internet e espere aparecer "Ao vivo". Para ter uma chave definitiva, crie estes *secrets* em **Settings → Secrets and variables → Actions**:

| Secret | Valor |
| --- | --- |
| `ANDROID_KEYSTORE_B64` | o arquivo da chave (`.jks` ou `.keystore`) convertido para base64 |
| `ANDROID_KEYSTORE_PASSWORD` | a senha do arquivo |
| `ANDROID_KEY_ALIAS` | o apelido da chave |
| `ANDROID_KEY_PASSWORD` | opcional, só se a senha da chave for diferente da senha do arquivo |

Se o app usar domínio próprio, crie a variável de repositório `APP_URL` com o endereço completo.

## Ícones

O desenho é `app/icons/icon.svg`. Para gerar os PNG de novo, instale o pacote `sharp` numa pasta fora do repositório e rode o script de lá:

```
mkdir ../icones-tmp
cd ../icones-tmp
npm init -y
npm i sharp
node ../mercado/dev/gerar-icones.mjs
```
