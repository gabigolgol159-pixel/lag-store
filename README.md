# [LAG] STORE — loja de verdade, com anúncios salvos

Site de vendas estilo GGMAX, glitch roxo, só **Roblox** e **Free Fire**.

A diferença desta versão: os anúncios ficam salvos num **banco de dados no servidor**.
A pessoa anuncia, sai, volta horas ou meses depois — e o anúncio continua lá,
para qualquer um que abrir o link depois.

> Para ter o link público, você precisa colocar este projeto numa hospedagem
> com uma conta **no seu nome** (ex.: Render ou Railway). Ninguém consegue
> publicar por você sem essa conta. Os passos estão aqui embaixo.

## O que a loja faz

- Vitrine com busca, filtros só de Roblox e Free Fire, categorias e ordenação
- Criar conta e fazer login (e-mail + senha; a senha fica guardada só como
  código embaralhado/hash, nunca em texto puro)
- Verificação antes de anunciar (e-mail + contato + código de 6 números)
- Vendedor precisa adicionar **chave Pix** para publicar
- Carrinho, salvos/favoritos ligados à conta, minhas compras e meus anúncios
- Checkout mostrando a chave Pix do vendedor para copiar
- Velocidade do pedido: normal grátis, rápido **+R$ 0,50**, prioritário **+R$ 0,90**
- Suporte com assistente de perguntas frequentes na página
- Instalável como aplicativo (PWA): botão **Instalar aplicativo** na parte de
  baixo da página, ícone na tela inicial, sem passar pela Play Store

## Avisos importantes (lê isso, mn)

- **A loja não processa pagamento.** O Pix vai direto para a conta do vendedor.
  Não existe reembolso automático, garantia nem "seguro" da loja.
- **Verificação por e-mail é demonstração.** O código aparece na tela e nenhum
  e-mail é enviado de verdade. Para virar verificação real, precisa ligar um
  serviço de envio de e-mail e mudar `DEMO_VERIFICATION=false`.
- **Nunca compartilhe senha** — nem a da loja, nem a do Roblox/Free Fire.
  Não coloque senha de conta de jogo na descrição do anúncio.
- Comprar/vender contas pode ir contra as regras do Roblox e do Free Fire,
  e a conta pode ser banida. Desconfie de preço bom demais: golpe existe.
  Confira o nome de quem vai receber o Pix **antes** de pagar.

## Rodar no seu computador (teste)

Precisa do [Node.js](https://nodejs.org) versão 22.5 ou mais nova (recomendado 24).

```bash
cd lag-store-real
npm install
npm start
```

Abre no navegador: http://localhost:3000

Sem configurar nada, ele usa um banco **SQLite** no arquivo `data/lag-store.db`.
É esse arquivo que guarda contas, anúncios, salvos e pedidos.
Se apagar esse arquivo, apaga a loja inteira — faz backup dele.

## Colocar no ar e pegar o link público

### Opção 1 — Render (recomendada com PostgreSQL)

1. Cria uma conta no [Render](https://render.com) no seu nome.
2. Sobe esta pasta para um repositório seu no GitHub (sem a pasta
   `node_modules` e sem o arquivo `.env` — o `.gitignore` já cuida disso).
3. No Render: **New → PostgreSQL** e cria um banco grátis/pago.
   Copia a **Internal Database URL** dele.
4. No Render: **New → Web Service**, conecta seu repositório.
   - Build Command: `npm install`
   - Start Command: `npm start`
5. Em **Environment**, adiciona:
   - `DATABASE_URL` = a URL do banco que você copiou
   - `NODE_ENV` = `production`
   - `DEMO_VERIFICATION` = `true` (por enquanto)
6. Deploy. O Render te dá um link tipo `https://lag-store.onrender.com`.
   **Esse é o link público para mandar para a galera.**

Com PostgreSQL, os anúncios ficam salvos no banco da hospedagem e não somem
quando o servidor reinicia ou atualiza.

### Opção 2 — Railway

1. Cria uma conta no [Railway](https://railway.app) no seu nome.
2. **New Project → Deploy from GitHub repo** com este projeto.
3. Adiciona um banco **PostgreSQL** no mesmo projeto.
4. Nas variáveis do serviço da loja, coloca `DATABASE_URL` apontando para o
   banco (o Railway mostra a variável pronta para referenciar),
   `NODE_ENV=production` e `DEMO_VERIFICATION=true`.
5. Em **Settings → Networking**, gera o domínio público. Esse é o seu link.

### Opção 3 — VPS / servidor seu

```bash
npm install
DATABASE_URL=postgres://usuario:senha@host:5432/banco NODE_ENV=production npm start
```

Ou, sem PostgreSQL, usando SQLite num disco que não apaga:

```bash
DATA_DIR=/data NODE_ENV=production npm start
```

### Cuidado com SQLite em hospedagem grátis

Sem `DATABASE_URL`, a loja usa SQLite em arquivo. Isso funciona, **mas** em
muitas hospedagens o disco é temporário: quando o serviço reinicia ou faz
deploy novo, o arquivo some e os anúncios vão junto.

- Para link público de verdade: usa **PostgreSQL** (`DATABASE_URL`) **ou**
  um **disco persistente** pago apontando `DATA_DIR` para ele.
- No seu computador ou numa VPS com disco normal, o SQLite fica salvo sem problema.

## Variáveis de ambiente

Veja o arquivo `.env.example`. Resumo:

| Variável | Para que serve |
|---|---|
| `PORT` | Porta do servidor (a hospedagem define sozinha) |
| `DATABASE_URL` | PostgreSQL de produção (recomendado) |
| `DATA_DIR` / `DB_PATH` | Onde fica o arquivo SQLite, se não usar PostgreSQL |
| `NODE_ENV` | `production` quando estiver no ar (liga cookie seguro) |
| `DEMO_VERIFICATION` | `true` mostra o código na tela; `false` só com e-mail real ligado |

Nunca coloque senha, chave Pix ou `DATABASE_URL` de verdade dentro do código
ou no GitHub. Isso vai só nas variáveis da hospedagem.

## Como os dados ficam salvos

Tabelas no banco: `users` (contas), `sessions` (login), `verifications`,
`listings` (anúncios, com a chave Pix do vendedor), `favorites` (salvos),
`orders` e `order_items` (pedidos/compras).

- Anúncio publicado não expira. Só sai da vitrine se o vendedor excluir
  ou se o estoque acabar (aí aparece ESGOTADO).
- A chave Pix **não** aparece na vitrine (só mascarada, tipo `***1234`).
  Ela só aparece inteira, com botão de copiar, para o comprador logado
  na hora do checkout e depois em "Minhas compras".
- O carrinho fica no aparelho da pessoa; salvos, anúncios e compras ficam
  no servidor, ligados à conta.

## Arquivos do projeto

```
server.js                  servidor + API + banco de dados
public/index.html          página da loja
public/style.css           visual glitch roxo
public/app.js              loja no navegador (vitrine, conta, carrinho...)
public/manifest.webmanifest  instalar como aplicativo
public/sw.js               abre rápido como app (não guarda anúncios)
public/icons/              ícone [LAG] 192 e 512
.env.example               modelo das variáveis (sem segredos)
package.json               dependências: express e pg
```

## Limites desta versão

- Pagamento não é processado nem confirmado pela loja; o pedido nasce como
  "Aguardando pagamento" e a entrega é combinada entre comprador e vendedor.
- Verificação de e-mail é demonstração (código na tela).
- Não tem painel de admin, denúncia, chat entre comprador e vendedor,
  recuperação de senha por e-mail nem envio de foto de capa do anúncio.
  Dá para adicionar depois, um de cada vez.
- Antes de abrir para muita gente: usa PostgreSQL, faz backup do banco,
  coloca um e-mail de suporte de verdade e regras claras contra golpe.
