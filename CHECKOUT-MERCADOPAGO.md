# Checkout Mercado Pago (multi-país) — El Canto Sagrado

Pagamento direto na página de vendas, sem redirecionar. O visitante vê a conta Mercado Pago
do país dele (México, Colômbia, Peru, Chile, Argentina, Uruguai). Em país sem conta
configurada, aparece um botão para o checkout reserva (ex: Hotmart).

## Arquivos

- `api/_lib/config.js` — **preços por país** (moeda local) e lista de países
- `api/mp-config.js` — informa ao navegador país, preço e chave pública
- `api/process-payment.js` — cria o pagamento na conta MP do país
- `api/webhook-mercadopago.js` — recebe a confirmação de pagamentos (OXXO, SPEI, Efecty...)
- `assets/mp-checkout.js` — mostra o checkout na página
- `index.html` — seção `#pagar` (fica escondida até alguém clicar em um link para `#pagar`)

## Configurar na Vercel (Settings > Environment Variables)

Para CADA país em que você tiver conta Mercado Pago (troque MX pelo código do país):

| Variável | Onde pegar |
|---|---|
| `MP_PUBLIC_KEY_MX` | MP Developers > Suas integrações > aplicação > Credenciais |
| `MP_ACCESS_TOKEN_MX` | mesmo lugar (é secreta!) |
| `MP_WEBHOOK_SECRET_MX` | Suas integrações > Webhooks > assinatura secreta |

Gerais:

| Variável | Exemplo |
|---|---|
| `FALLBACK_CHECKOUT_URL` | link do checkout da Hotmart (para países sem conta MP) |
| `SITE_URL` | `https://elcantodesanmiguel.online` |
| `MP_STATEMENT_DESCRIPTOR` | nome curto na fatura do cartão (opcional) |

Códigos: MX, CO, PE, CL, AR, UY. Depois de cadastrar as variáveis, faça **Redeploy**.

## Webhook (em cada conta MP)

URL: `https://elcantodesanmiguel.online/api/webhook-mercadopago?country=MX`
(troque o país conforme a conta), evento **Pagamentos**.

## Botão de compra

No vturb (botão abaixo do vídeo), coloque o link: `#pagar`
Qualquer link `<a href="#pagar">` na página também abre o checkout.

## Testar

- Use credenciais de **teste** primeiro.
- Forçar um país: `https://seusite/?country=CO#pagar`
- Cartão de teste com nome do titular `APRO` = aprovado, `OTHE` = recusado.

## Pendências (marcadas com TODO no código)

- Entrega do produto após aprovação (no webhook).
- Purchase server-side (Meta CAPI / Kwai) no webhook, usando `event_id = id do pagamento`.
- Página de obrigado: preencha `data-thankyou` na seção `#pagar` do `index.html` se quiser
  redirecionar após cartão aprovado.
