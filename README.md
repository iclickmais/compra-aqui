# COMPRA AQUI · Loja online

PWA de loja online, encomendas e painel de gestão para vendas de roupas,
cosméticos, perfumes e acessórios em Angola. Frontend estático (um `index.html`)
+ funções serverless na Vercel. **Sem Supabase**: os dados vivem no **Vercel
Blob**, dentro do próprio projeto.

**Produção:** <https://compraaqui.vercel.app>

```bash
npm install
cp .env.example .env      # preenche APP_SECRET e ADMIN_PASSWORD
npm run dev              # http://localhost:8080
npm test                 # testes da API + fumo do frontend (jsdom)
```

---

## O que a app faz

- **Cliente**: catálogo com categorias (Roupas, Cosméticos, Perfumes,
  Acessórios) e busca, ficha do produto (variantes como tamanho, cor ou volume,
  extras e nota), carrinho, código promocional, checkout com entrega/recolha,
  pagamentos em Kz, pedido por WhatsApp, confirmação com recibo e estado em
  tempo real. Depois da primeira compra, nome e número ficam guardados e o
  cliente entra já preenchido.
- **Clube**: carteira de cashback, desafio de compras, histórico. O cartão fica
  guardado no servidor pelo número de telefone e o cashback só entra quando a
  loja confirma o pagamento.
- **Painel**: estatísticas, pedidos (confirmar pagamento, avançar estado,
  apagar), catálogo (preços, promo, disponibilidade, stock, fotos por
  upload/busca/geração IA), importação de catálogos por IA (texto, PDF, DOCX,
  PPTX ou foto), equipa com contas e papéis (master/admin/armazém), clube e
  definições (logo + tema automático a partir da cor do logo).
- **Pagamento confirmado pela loja**: o pedido fica registado logo, mas só entra
  na receita, nas estatísticas e no cashback do clube quando o dono confirma o
  pagamento no painel. O cliente nunca consegue marcar sozinho um pedido como
  pago.
- **Notificações push** de novos pedidos no painel, mesmo com a app fechada
  (service worker + Web Push). **Stock** por item: desconta ao encomendar, repõe
  ao apagar e mostra "Esgotado" quando chega a zero.
- **Plataforma multi-loja**: o master cria lojas em `/<identificador>` e a conta
  do dono, e vê o estado de todas no separador **Lojas** (pode também ativar
  planos diretamente, sem esperar um pedido). O painel do dono mostra só
  **Menu, Pedidos, Marketing e Equipa**; o master vê todos os separadores.
- **Marketing da loja**: plano trimestral de 15.000 Kz (90 dias, com 4 dias de
  link patrocinado), dia extra a 2.000 Kz, estimativa de alcance e pedido de
  pagamento. O master confirma o pagamento em **Lojas** e o patrocínio é
  creditado. Os valores/estimativa ficam em `MARKETING` no `index.html`.
- **Convites por WhatsApp**: ao criar a loja (ou um gestor) gera-se a mensagem
  com o link da loja, email e senha temporária; sem links mágicos de auto-login.
- **Fidelidade configurável**: o dono escolhe entre cartão de pontos (selos e
  recompensas) ou **cashback** de 5/10/15/20% numa carteira do cliente que só
  serve na própria loja — aplica-se no checkout e nunca é levantável.
- **Foto de capa** da loja carregável no painel (cada loja pode ter a sua).
- **Agente de WhatsApp** na área de Marketing: 25.000 Kz/mês (promo de Dezembro
  −50%), com atendimento 24/7, catálogo, pedidos e confirmação de pagamentos. O
  pedido é confirmado pelo master em **Lojas** e ativa o agente por 30 dias.
- **Multi-loja**: cada loja vive num caminho (`/compraaqui`, `/bella-store`).

## Onde ficam os dados (Vercel Blob)

```
tenants/<loja>/menu.enc              catálogo
tenants/<loja>/tenant.enc            marca, contactos, logo, tema
tenants/<loja>/equipa.enc            equipa e convites
tenants/<loja>/pedidos/<KZ-...>.enc  um ficheiro por encomenda
tenants/<loja>/fotos/<hash>.jpg      fotos do catálogo (público)
```

- Os documentos JSON são **cifrados com AES-256-GCM** (`APP_SECRET`) antes de irem
  para o Blob: quem tiver acesso ao store não lê os pedidos nem os clientes.
- Um ficheiro por pedido evita conflitos de escrita; cada pedido tem número único.
- Sem `BLOB_READ_WRITE_TOKEN` (desenvolvimento local), tudo é guardado em
  `.dados/` e as imagens em `uploads/`.

> O Blob é armazenamento de objetos, não uma base de dados transacional. Para
> esta escala (pedidos de uma loja) chega bem; se um dia precisares de
> consultas, relatórios históricos ou múltiplas escritas concorrentes no mesmo
> documento, podes trocar só a camada `api/_lib/blobstore.js`.

## Deploy na Vercel

1. `vercel` (ou importa a pasta no dashboard).
2. Cria um **Blob store** no projeto: *Storage → Blob* (injeta
   `BLOB_READ_WRITE_TOKEN` automaticamente).
3. Define as variáveis em *Settings → Environment Variables*:
   `APP_SECRET`, `ADMIN_PASSWORD`, `GROQ_API_KEY`, `GEMINI_API_KEY`.
4. `vercel --prod`.

Na app, abre **Info → Abrir painel**, cria a conta master e, em **Servidor**,
introduz a `ADMIN_PASSWORD` para ligar a sincronização. A partir daí o catálogo,
os pedidos e a equipa são partilhados entre todos os dispositivos.

## API

| Rota | Métodos | Acesso |
|------|---------|--------|
| `/api/login` | POST | pública (chave de admin) |
| `/api/menu?tenant=` | GET / PUT | leitura pública · escrita admin |
| `/api/pedidos?tenant=` | GET, POST, PATCH, DELETE | POST público · resto admin |
| `/api/tenant?tenant=` | GET / PUT / POST | configuração, backup, lojas e subscrição |
| `/api/equipa?tenant=` | GET / PUT | admin |
| `/api/upload` | POST | admin |
| `/api/clube?tenant=&tel=` | GET / POST | pública (cartão por telefone) |
| `/api/push?tenant=` | GET, POST, DELETE | chave pública · subscrição admin |
| `/api/catalogar`, `/api/importar`, `/api/ler-menu`, `/api/gerar-imagem`, `/api/buscar-imagem` | POST | admin (IA do catálogo) |

Autenticação do painel: `POST /api/login { senha }` devolve um token HMAC
(`Authorization: Bearer <token>`). `PATCH /api/pedidos` aceita `estadoAdmin`
(0–3) e `pago` (booleano) — o `pago` só é aceite com token de admin.

## Segurança

- Todo o texto vindo de clientes, IA ou do painel é escapado antes de entrar no
  HTML (`esc`) e os atributos JS usam `JSON.stringify` (`jsAttr`) contra XSS.
- Sessões assinadas com HMAC; comparação de chaves em tempo constante.
- Documentos cifrados no Blob; chaves só em variáveis de ambiente.
- A entrada no painel por conta de equipa usa senhas com `scrypt`; a chave de
  administração partilhada continua a funcionar como acesso de emergência.
  Os papéis são verificados no servidor (só master gere a equipa).
- O resgate de recompensas do clube pode ser protegido por PIN (4 dígitos).
  Ver o saldo continua a bastar o número de telefone: numa versão de produção
  deve ser pedido um OTP ao telefone.
- As funções que gastam chaves de IA exigem sessão de admin; `/api/login`,
  `/api/pedidos` (POST) e `/api/clube` têm limite de pedidos por IP. O limite é
  por instância da função (best-effort): em produção ativa também o Vercel
  Firewall / rate limit do dashboard.
- O talão do pedido pode ser impresso do painel (`window.print`).

## Limitações conhecidas

- Pagamentos (Multicaixa Express, transferência, TPA) são registados, não cobrados
  automaticamente; falta ligar a um gateway (EMIS/AppyPay). O pagamento só é
  confirmado manualmente pela loja no painel.
- O clube de fidelidade é guardado no browser desta demo; para um clube real por
  cliente, falta persistir os cartões no servidor (ex.: por número de telefone).
- Sem notificações push nem impressão de talões.
- O `sw.js` guarda a interface; a API vai sempre à rede.
- O stock é best-effort (o Blob não é transacional): dois pedidos simultâneos do
  último item podem esgotar antes do tempo, mas o stock nunca fica negativo.
- As notificações push precisam de permissão do utilizador e de HTTPS; no iPhone
  só funcionam com a PWA instalada (iOS 16.4+).

## Créditos de imagens (demo)

- `img/bolsa-masculina.jpg` — "Man leather hand bag", Gemoutlook, Wikimedia
  Commons, CC BY-SA.
- `img/bolsa-feminina.jpg` — "Stylish Brown Leather Handbag Isolated On White
  Background", personalgraphic.official, Flickr, CC0.
- Restantes fotos de produto — StockSnap.io e Rawpixel.com (CC0 / domínio
  público).

As fotos são de demonstração; substitui-as pelas fotos reais dos teus produtos
no painel (Menu → item → Upload).
