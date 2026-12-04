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
- `teste-checkout.html` — **página de teste** (checkout já aberto, botões para trocar de país, sem pixel)

A página de vendas (`index.html`) **não foi alterada**. Quando os testes passarem, veja
"Colocar na página de vendas" no fim deste arquivo.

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


## Testar

- Abra `https://elcantodesanmiguel.online/teste-checkout.html` (ou o link de prévia da Vercel
  + `/teste-checkout.html`).
- A caixa no topo mostra se o país está ativo, o preço e se a credencial é de teste.
- Use credenciais de **teste** primeiro.
- Cartão de teste com nome do titular `APRO` = aprovado, `OTHE` = recusado.

## Pendências (marcadas com TODO no código)

- Entrega do produto após aprovação (no webhook).
- Purchase server-side (Meta CAPI / Kwai) no webhook, usando `event_id = id do pagamento`.
- Página de obrigado: preencha `data-thankyou` na seção `#pagar` do `index.html` se quiser
  redirecionar após cartão aprovado.

## Colocar na página de vendas (depois dos testes)

1. No `index.html`, antes de `</main>`, cole:
   ```html
   <section id="pagar" class="section mp-checkout" data-product="canto-sagrado" data-thankyou="" hidden><div class="wrap"><div class="divider"></div><h2>Completa tu acceso</h2><p class="section-lead">Pago 100% seguro procesado por Mercado Pago.</p><div style="max-width:520px;margin:0 auto"><div id="paymentBrick_container"></div><div id="statusScreenBrick_container"></div><div id="mp-fallback"></div></div></div></section>
   ```
2. Antes de `</body>`, cole: `<script src="/assets/mp-checkout.js" defer></script>`
3. No vturb, coloque `#pagar` como link do botão de compra.
