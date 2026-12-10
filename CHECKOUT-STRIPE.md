# Checkout Stripe — El Canto Sagrado

Checkout transparente (o cliente não sai do site) com **Stripe Checkout Sessions API + Payment Element**
(`ui_mode: "elements"`, API `2026-11-18.endive`, SDK `stripe@23.3.0`, Stripe.js `endive`).
Idioma espanhol, moeda USD, pagamentos únicos.

| Produto | Preço | Onde |
|---|---|---|
| El Canto Sagrado de San Miguel Arcángel | US$ 27,00 | checkout |
| Order bump: *Devocional 7 Días de Fe y Prosperidad* (sku `devocional-7-dias`) | US$ 4,90 | checkout, **desmarcado por padrão** |
| El Ritual de 21 Días de Fe y Abundancia (upsell) | US$ 17,00 | `oferta.html`, 1 clique com consentimento |

Os preços ficam **só no servidor** (`api/_lib/config.js`). O navegador envia apenas `bump: true/false`.

---

## Status — o que falta antes de vender

| Item | Situação |
|---|---|
| Checkout, bump, upsell, 3DS, recusa, webhook | ✅ testado em sandbox (ver "Resultados") |
| **Materiais de entrega** (`PRODUCT_URL_MAIN/BUMP/UPSELL`) | ⛔ **faltando** — sem eles a entrega fica bloqueada |
| **Serviço de e-mail** (`RESEND_API_KEY`, `EMAIL_FROM`) | ⛔ **faltando** — sem ele a entrega fica bloqueada |
| Nome/material real do order bump | ⛔ confirmar (hoje é provisório) |
| Push da branch + preview na Vercel | ✅ publicado (preview, não produção) |
| Variáveis na Vercel (Preview) | ✅ `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `SITE_URL`, `STRIPE_WEBHOOK_SECRET` (teste) |
| Webhook no Dashboard Stripe | ✅ teste (preview) criado e validado · ⏳ produção após aprovação |
| Pagamentos reais | 🔒 bloqueados até aprovação (`ALLOW_LIVE_PAYMENTS=1` + chaves live) |
| Botão na VSL em produção | 🔒 desativado (`ECS_ENABLED=false` no `index.html`) |

**Bloqueio de entrega é proposital:** se faltar material ou e-mail, o webhook **não** finge sucesso — grava
`fulfillment_status=blocked` + motivo nos metadados do pagamento na Stripe, registra `BLOQUEIO DE ENTREGA`
no log e responde 500, para a Stripe reenviar automaticamente (até 3 dias). Assim que as variáveis forem
cadastradas, os reenvios entregam sozinhos.

---

## Fluxo

1. `index.html` (VSL) → botão **QUIERO MI CANTO SAGRADO AHORA** → `checkout.html` (UTMs repassadas).
2. `checkout.html` cria a sessão (`POST /api/checkout-session`), monta o Payment Element, e o bump chama
   `POST /api/update-bump` via `actions.runServerUpdate()` (total recalculado pela própria Stripe).
3. Pagamento aprovado → Stripe redireciona para `oferta.html?session_id=…`.
4. `oferta.html` confirma o pagamento no servidor (`GET /api/session-status`), dispara **Purchase** e mostra
   o upsell. Aceitar exige marcar a caixa de autorização → `POST /api/upsell` cobra o cartão salvo com o
   cliente presente; se o banco pedir 3DS, abre `stripe.handleNextAction()`.
5. `gracias.html` mostra os acessos (links só saem com pagamento confirmado) e dispara Purchase pendente.
6. Em paralelo, `POST /api/webhook` entrega os produtos por e-mail (uma única vez por pagamento).

## Arquivos

| Arquivo | Função |
|---|---|
| `api/_lib/config.js` | catálogo e preços (servidor), origens autorizadas, URLs |
| `api/_lib/http.js` | CORS restrito, leitura de JSON com limite, rate limit, erros sem detalhes internos |
| `api/_lib/store.js` | Redis (Upstash) para idempotência/rate limit; fallback em memória |
| `api/_lib/stripe.js` | cliente Stripe; **bloqueia chave live sem `ALLOW_LIVE_PAYMENTS=1`** |
| `api/_lib/fulfillment.js` | entrega idempotente (e-mail Resend + UTMify opcional), bloqueio sem materiais |
| `api/_lib/order.js`, `tracking.js` | itens cobrados (lidos da Stripe), sanitização de UTMs |
| `api/config.js` | `GET` chave publicável + catálogo |
| `api/checkout-session.js` | `POST` cria Checkout Session |
| `api/update-bump.js` | `POST` adiciona/remove bump na sessão aberta |
| `api/session-status.js` | `GET` status do pedido, acessos, dados do Purchase, elegibilidade do upsell |
| `api/upsell.js` | `POST` cobra upsell / `GET` confere após 3DS |
| `api/webhook.js` | webhook com assinatura sobre corpo bruto + idempotência |
| `checkout.html`, `oferta.html`, `gracias.html` | páginas novas (mesmos pixels Meta ×2, Kwai, UTMify, GTM do site) |
| `assets/ecs.js` | UTMs, chamadas à API, Purchase sem duplicidade |
| `assets/checkout.js`, `oferta.js`, `gracias.js`, `checkout.css` | lógica e estilo das páginas |
| `index.html` | **só acrescentado**: bloco do botão (oculto) + script de ativação. VSL e pixels intactos |
| `vercel.json` | cabeçalhos de segurança, `no-store` nas páginas de pagamento |
| `.env.example`, `.gitignore` | variáveis documentadas; `.env*` nunca versionado |
| `test/` | 25 testes unitários (`npm test`) |
| `scripts/dev-server.js` | servidor local para testes (`npm run dev`) |

Arquivos existentes **não alterados**: `upsell.html` (Cakto/Hotmart, produção), `quiz.html`, `soporte.html`,
`privacidad.html`, `youtube-*`, `CNAME`.

---

## Variáveis de ambiente (Vercel → Settings → Environment Variables)

Cadastre primeiro em **Preview** com chaves de **teste**. Nunca coloque segredos no código ou no GitHub.

| Variável | Obrigatória | Exemplo / origem |
|---|---|---|
| `STRIPE_SECRET_KEY` | sim | `sk_test_…` (Dashboard → Desenvolvedores → Chaves de API) |
| `STRIPE_PUBLISHABLE_KEY` | sim | `pk_test_…` |
| `STRIPE_WEBHOOK_SECRET` | sim | `whsec_…` do endpoint criado no Dashboard (cada endpoint tem o seu) |
| `SITE_URL` | sim | `https://elcantodesanmiguel.online` |
| `PRODUCT_URL_MAIN` / `_BUMP` / `_UPSELL` | p/ entregar | links HTTPS dos materiais |
| `RESEND_API_KEY`, `EMAIL_FROM` | p/ entregar | conta Resend com domínio verificado |
| `EMAIL_REPLY_TO` | não | `contato@caminodefeyluz.com` |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` (ou `KV_REST_API_URL` / `_TOKEN`) | recomendado | Vercel Marketplace → Upstash Redis |
| `UTMIFY_API_TOKEN` | não | envia pedidos aprovados à API da UTMify |
| `ALLOWED_ORIGINS` | não | origens extras, separadas por vírgula |
| `ALLOW_LIVE_PAYMENTS` | só na aprovação | `1` libera chaves `sk_live_` |

Sem Redis, a idempotência da entrega usa os **metadados do PaymentIntent na Stripe** (`fulfilled_at`),
que persistem entre instâncias; e a chave de idempotência do e-mail (Resend) evita reenvio. Com Redis,
o bloqueio é atômico entre requisições simultâneas e o rate limit vale entre instâncias.

---

## Formas de pagamento e moeda local

- O checkout aceita **cartão** (com Apple Pay e Google Pay) e **Link**. Todos guardam o meio de pagamento, então o upsell de 1 clique continua funcionando.
- **Apple Pay** só aparece depois de cadastrar `elcantodesanmiguel.online` em Stripe → Configurações → Domínios de formas de pagamento.
- **Moeda local (Adaptive Pricing)**: `ADAPTIVE_PRICING=1` mostra e cobra o pedido principal na moeda do comprador (México, Colômbia, Chile, Costa Rica…; a Argentina continua em USD). Antes, ative em Stripe → Configurações → Adaptive Pricing. A página mostra um seletor de moeda (exigido pela Stripe).
  - O upsell de 1 clique continua cobrando em **USD**.
- Recusa por moeda ("no admite esta divisa") mostra uma orientação em espanhol (outra tarjeta, Link/Google Pay/Apple Pay ou habilitar compras internacionais).

## Webhook (Stripe Dashboard → Desenvolvedores → Webhooks → Adicionar destino)

- **URL:** `https://<domínio-da-API>/api/webhook`
  - produção (após merge): `https://el-canto-sagrado-two.vercel.app/api/webhook`
  - preview: ver "Preview na Vercel" abaixo (exige bypass da proteção)
- **Eventos:** `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
  `checkout.session.async_payment_failed`, `payment_intent.succeeded`, `payment_intent.payment_failed`
- Copie o **Signing secret** (`whsec_…`) para `STRIPE_WEBHOOK_SECRET` no mesmo ambiente e faça Redeploy.
- O webhook sempre consulta a Stripe de novo (não confia só no corpo do evento) e confere o total com o catálogo.

## Preview na Vercel

O projeto Vercel `el-canto-sagrado` (time `car-custom`) já está ligado ao GitHub: cada push em
`stripe-checkout` gera um **preview deploy** automaticamente. URL fixa da branch (verificada em 09/12/2026, deploy `dpl_AwSJMBp48c9QuXJVBJZVNWXNmPAe`, build OK):
`https://el-canto-sagrado-git-stripe-checkout-car-custom.vercel.app`. Com as chaves de teste cadastradas, `/api/config` responde 200 com `testMode: true` (verificado).

⚠️ Os previews têm **Vercel Authentication** ligada (`ssoProtection: all_except_custom_domains`). Visitantes
e a Stripe recebem tela de login. Para testar o webhook no preview: Settings → Deployment Protection →
**Protection Bypass for Automation** → gerar segredo, e usar
`https://<preview>/api/webhook?x-vercel-protection-bypass=<segredo>` como URL do webhook de teste.
É uma configuração de segurança do projeto — decisão do responsável pela conta.

## Entrega pela área de membros

Com `DELIVERY_MODE=members` (Production), o webhook deste site **não** envia e-mail de entrega: a área de membros
(membros.elcantodesanmiguel.online) recebe o mesmo pagamento pelo seu próprio webhook, libera o acesso pelo `sku` e envia o e-mail.
Aqui continuam só a conferência do valor, a UTMify e a marca `fulfillment_status=delivered_by_members` no PaymentIntent.
Nesse modo `PRODUCT_URL_*`, `RESEND_API_KEY` e `EMAIL_FROM` não são necessários.

## Produção (somente após aprovação)

O site continua no GitHub Pages; a API roda na Vercel. Depois do merge em `main`:
1. Cadastrar as variáveis em **Production** (chaves live só depois de aprovar; `ALLOW_LIVE_PAYMENTS=1`).
2. Em `checkout.html`, `oferta.html` e `gracias.html`, preencher
   `<meta name="ecs-api-base" content="https://el-canto-sagrado-two.vercel.app">` (o GitHub Pages não roda a API).
3. Criar o webhook de produção (live) apontando para a API.
4. No `index.html`, trocar `ECS_ENABLED=false` → `true` (`ECS_DELAY=3000` = 50 minutos, igual ao `pitchTime` do player) (segundos do pitch na VSL;
   usa `displayHiddenElements` do VTurb). Se preferir o botão nativo do VTurb, apontar o link dele para
   `https://elcantodesanmiguel.online/checkout.html` no painel VTurb.
5. Fazer uma compra real de baixo valor e reembolsar.

**Não fazer:** alterar DNS, apontar o domínio para a Vercel, ou ativar `ECS_ENABLED` antes da aprovação.

---

## Rastreamento

- UTMs (`utm_*`, `src`, `sck`, `fbclid`, `gclid`…) e cookies `_fbp/_fbc` vão para os metadados da sessão e
  do PaymentIntent (verificado na Stripe: `utm_source`, `utm_campaign`, `sck` gravados).
- **Purchase** só dispara depois que o servidor confirma `payment_status=paid`:
  Meta (`fbq('track','Purchase', …, {eventID})`), Kwai (`EVENT_PURCHASE`) e GTM (`dataLayer` `purchase`).
  `eventID` = id da sessão (compra principal) ou do PaymentIntent (upsell) + trava em `localStorage` → sem duplicidade.
- **Modo teste:** com chaves `pk_test_`, o Purchase **não** é enviado (aparece no console), para não sujar
  as campanhas. Para testar o pixel de verdade, adicione `?pixel_test=1`.
- **Eventos do Meta Pixel no funil** (os dois pixels da página; sem e-mail nem outros dados pessoais, só valor, moeda e código do produto):

  | Evento | Quando | Valor |
  |---|---|---|
  | `PageView` | Todas as páginas | — |
  | `ViewContent` | O botão de compra aparece na VSL (50 min) | US$ 27 (canto-sagrado) |
  | `InitiateCheckout` | Abre o checkout | US$ 27 |
  | `AddToCart` | Marca o bump | US$ 4,90 (devocional-7-dias) |
  | `AddPaymentInfo` | Clica em pagar (1 vez por visita) | Total do pedido |
  | `Purchase` | Pagamento confirmado pelo servidor | Total pago |
  | `ViewContent` | Vê a oferta de upsell | US$ 17 (ritual-21-dias) |
  | `AddToCart` | Clica para aceitar o upsell | US$ 17 |
  | `Purchase` | Upsell confirmado | US$ 17 |

  Com chaves de teste (e nos previews), só envia com `?pixel_test=1`; sem isso, aparece no console.
- **API de Conversões do Meta (servidor):** quando o pagamento é confirmado, o webhook envia a `Purchase` também
  pelo servidor, com o **mesmo `event_id`** do navegador (id da sessão ou do PaymentIntent do upsell), e o Meta conta uma vez só.
  Envia só `_fbp`/`_fbc` (cookies do pixel), valor, moeda e códigos dos produtos: **sem e-mail, telefone, nome ou IP**.
  Variáveis (Vercel → Production): `META_PIXEL_IDS` (ex.: `1820495999257708,2293640131368245`), `META_CAPI_TOKEN`
  (ou `META_CAPI_TOKEN_<pixel>` para um token por pixel) e, só para testar, `META_TEST_EVENT_CODE`.
  Com chaves de teste da Stripe, só envia se `META_TEST_EVENT_CODE` estiver definido. Falha no Meta nunca bloqueia a entrega;
  o resultado fica em `meta_capi_status` nos metadados do PaymentIntent.
- Se o GTM (`GTM-PK56ZDPC`) também disparar eventos do Meta, desligue lá os mesmos eventos para não contar em dobro.
- UTMify: o script da UTMify continua em todas as páginas; opcionalmente o webhook envia o pedido aprovado
  à API da UTMify (`UTMIFY_API_TOKEN`). Conferir o formato do payload com a documentação da UTMify antes de ativar.

## Segurança

- Preços no servidor; total conferido no webhook (`valor_divergente` bloqueia a entrega).
- Assinatura do webhook validada sobre o corpo bruto (`stripe.webhooks.constructEvent`).
- CORS: só `SITE_URL` (+ `www`), URLs da própria implantação Vercel e `ALLOWED_ORIGINS`.
- Rate limit por IP em todos os endpoints; JSON limitado a 8 KB; IDs validados por regex.
- Upsell: exige `consent: true`, compra original paga, janela de 1 h, chave de idempotência
  determinística (`upsell-v1-<sessão>`) — clique repetido devolve o mesmo pagamento.
- Chave live bloqueada sem `ALLOW_LIVE_PAYMENTS=1`. Erros ao cliente sem detalhes internos.
- Cartão salvo com `setup_future_usage: on_session` (só reutilizado com o cliente presente);
  a Stripe exibe o aviso de salvamento e o checkout tem o texto de consentimento.

---

## Resultados dos testes (09/12/2026)

### Unitários — `npm test`: **25/25 passando**
Preço no servidor (ignora valores do cliente) · bump soma 4,90 · UTMs sanitizadas · rejeita bump inválido,
origem não autorizada, Content-Type errado e método errado · CORS preflight · rate limit 429 · bump
adiciona/remove · update recusa sessão concluída e id malformado · webhook rejeita assinatura inválida e
corpo alterado · entrega bloqueada sem materiais · entrega única com evento duplicado e evento irmão ·
idempotência após "cold start" sem memória · não entrega sessão não paga · bloqueia valor divergente ·
status só libera acessos pagos · upsell exige consentimento e compra paga · upsell cobra 1700 no cartão
salvo com idempotência e não cobra 2× · upsell 3DS devolve clientSecret · recusa amigável · upsell expirado ·
webhook do upsell entrega só o ritual · config não expõe segredo · chave live bloqueada.

### Sandbox Stripe (conta MV Digital, modo teste, servidor local + `stripe listen`)

| Cenário | Cartão | Resultado verificado |
|---|---|---|
| Compra principal + bump | 4242… | ✅ sessão `elements` paga, US$ 31,90 (2700 + 490), cliente criado, cartão salvo `on_session`, UTMs nos metadados, redireciona p/ oferta |
| Order bump marcar/desmarcar | — | ✅ total da sessão Stripe 27,00 ↔ 31,90; bump desmarcado ao abrir |
| Upsell 1 clique | 4242… (salvo) | ✅ US$ 17 cobrado sem redigitar cartão; botão só habilita com consentimento |
| Upsell clique repetido | — | ✅ mesmo PaymentIntent; cliente com exatamente 2 cobranças (3190 + 1700) |
| Upsell sem consentimento (API) | — | ✅ HTTP 400 |
| Recusa (celular 375×812) | 4000 0000 0000 0002 | ✅ "Tu tarjeta ha sido rechazada.", sem redirecionar, permite tentar de novo |
| 3DS falha (checkout) | 4000 0027 6000 3184 | ✅ mensagem de autenticação, permite tentar de novo |
| 3DS aprovado (checkout) | 4000 0027 6000 3184 | ✅ pago, redireciona p/ oferta |
| 3DS no upsell aprovado | 4000 0027 6000 3184 | ✅ `handleNextAction` abre o desafio; aprovado → gracias com 2 itens |
| 3DS no upsell falha | 4000 0027 6000 3184 | ✅ mensagem, sem cobrança; "No, gracias" segue com só o produto principal |
| Webhook assinado | — | ✅ eventos chegam e são validados; `payment_intent.succeeded` da compra principal é ignorado |
| Webhook duplicado (`stripe events resend` 2×) | — | ✅ tratado de forma idêntica, sem efeito duplicado |
| Entrega sem materiais/e-mail | — | ✅ **bloqueada** (500 + `fulfillment_status=blocked` + motivo na Stripe), nada simulado |
| Purchase | — | ✅ só após confirmação; em teste fica retido no console; dedupe: 3 chamadas → 1 evento Meta, 1 Kwai, 1 GTM (fbq simulado) |
| Mobile | — | ✅ sem rolagem horizontal em 375 px; resumo no topo; Payment Element completo |
| Botão da VSL | — | ✅ oculto por padrão; com `?checkout=stripe` aparece e repassa UTMs; VTurb e pixels carregam |

**Não testado em sandbox (coberto só por teste unitário):** entrega real por e-mail e o caminho "entregue →
duplicado → já entregue" com a Stripe real — dependem de `PRODUCT_URL_*` e Resend, que ainda não existem.
Recusa de cartão **no upsell** (a Stripe não tem cartão de teste que aprova a 1ª cobrança e recusa a 2ª).
Webhook no preview: ver tabela abaixo (testado com bypass da proteção e `STRIPE_WEBHOOK_SECRET` em Preview).

### Preview na Vercel (09/12/2026, deploy do commit `1ca72f6`)
Acesso pela proteção da Vercel com link temporário de compartilhamento.

| Cenário | Resultado verificado |
|---|---|
| Checkout carrega | ✅ Payment Element, faixa "MODO DE PRUEBA", total US$ 27,00 |
| Bump marcar/desmarcar | ✅ 27,00 → 31,90 → 27,00 (sessão atualizada na Stripe) |
| Compra principal + bump (4242) | ✅ PaymentIntent 3190 `succeeded`, `utm_source=preview_test` nos metadados, redireciona p/ oferta |
| Upsell 1 clique | ✅ botão bloqueado até marcar o consentimento; PaymentIntent 1700 `succeeded`, vinculado ao original (`upsell_payment_intent`) |
| Página de obrigado | ✅ 3 produtos listados ("Llegará a tu correo" — materiais ainda não cadastrados) |
| Purchase | ✅ retido em modo teste (console: 31,90 com eventID da sessão; 17,00 com eventID do upsell) |
| Webhook assinado no preview (endpoint de teste `we_1UksJb…`, 5 eventos, URL com bypass) | ✅ chega à função e a assinatura é validada (`STRIPE_WEBHOOK_SECRET` de Preview) |
| `payment_intent.succeeded` da compra principal | ✅ 200, `ignored_not_upsell` |
| `checkout.session.completed` sem materiais/e-mail | ✅ **bloqueado** de propósito: 500 + log `BLOQUEIO DE ENTREGA`, PaymentIntent com `fulfillment_status=blocked` e motivo `material_ausente:PRODUCT_URL_MAIN;email_nao_configurado:RESEND_API_KEY/EMAIL_FROM`; a Stripe mantém o evento pendente para reenvio |

O endpoint de teste usa a versão de API `2026-08-26.dahlia` da conta; funciona porque o webhook busca os
objetos de novo pela API (SDK `endive`) em vez de confiar no formato do evento.

Correção feita no preview: `assets/ecs.js` usava `credentials: "omit"`, o que impedia o cookie de acesso da
Vercel de chegar à API no preview protegido. Agora usa `same-origin` (cookies só na mesma origem; chamadas
cross-origin do GitHub Pages continuam sem cookies). O domínio de produção `el-canto-sagrado-two.vercel.app`
responde sem login (verificado), então a API de produção não é afetada pela proteção.

### Correções feitas durante os testes
- API `endive`: `payment_method_types` foi removido → Checkout Session usa `allowed_payment_method_types: ["card"]`
  e o upsell usa `automatic_payment_methods: {enabled: true, allow_redirects: "never"}`.
- Upsell: parâmetros tornados determinísticos (o consentimento é gravado depois), senão um clique repetido
  falhava com erro de idempotência.
- Checkout: botão não dependia mais de `canConfirm` (que só fica verdadeiro após enviar o e-mail à sessão);
  e-mail agora é enviado à sessão ao sair do campo.

### Observações
- O 3DS de teste exibe o nome **"VM DIGITAL"** (descritor da conta). Conferir se o descritor de fatura está correto
  (Dashboard → Configurações → Dados públicos) — o cliente verá isso no extrato.
- Nome do evento Kwai (`EVENT_PURCHASE`) e payload da API UTMify: validar nos painéis antes de ativar em produção.

## Testar localmente

```powershell
npm install
npm test
# .env.local com STRIPE_SECRET_KEY / STRIPE_PUBLISHABLE_KEY de teste
stripe listen --api-key <sk_test> --print-secret   # cole em STRIPE_WEBHOOK_SECRET
stripe listen --api-key <sk_test> --forward-to http://localhost:3000/api/webhook
npm run dev   # http://localhost:3000/checkout.html
```
Cartões: `4242 4242 4242 4242` (aprova), `4000 0000 0000 0002` (recusa), `4000 0027 6000 3184` (3DS).
