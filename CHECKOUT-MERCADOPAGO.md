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

## Por que precisa de um servidor separado

O site é publicado pelo **GitHub Pages**, que só serve arquivos e não roda código. O
pagamento precisa do Access Token (secreto), que não pode ficar na página. Por isso as
funções da pasta `api/` rodam em um servidor gratuito separado (Vercel). **O site continua
no GitHub Pages**, e nada muda no domínio.

## Criar a API na Vercel (uma vez, ~5 min)

1. Entre em vercel.com > **Continue with GitHub** (plano Hobby, grátis).
2. **Add New > Project** > importe `el-canto-sagrado` > Framework: **Other** > Deploy.
3. Anote o endereço gerado (ex: `https://el-canto-sagrado-xxxx.vercel.app`). Esse é o endereço da API.
   NÃO conecte o domínio elcantodesanmiguel.online na Vercel (ele continua no GitHub Pages).
4. Em **Settings > Environment Variables**, cadastre as variáveis abaixo e faça **Redeploy**.
5. No `teste-checkout.html` (e depois no `index.html`), troque `https://SUA-API.vercel.app`
   no atributo `data-api` pelo endereço do passo 3.

## Variáveis de ambiente (na Vercel)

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
| `ALLOWED_ORIGINS` | `https://elcantodesanmiguel.online` (padrão; só mude se trocar o domínio) |
| `MP_STATEMENT_DESCRIPTOR` | nome curto na fatura do cartão (opcional) |

Códigos: MX, CO, PE, CL, AR, UY.

## Webhook (em cada conta MP)

URL: `https://SEU-ENDERECO.vercel.app/api/webhook-mercadopago?country=MX` (endereço da API, não do site)
(troque o país conforme a conta), evento **Pagamentos**.


## Testar

- Depois do merge, abra `https://elcantodesanmiguel.online/teste-checkout.html`.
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
   <section id="pagar" class="section mp-checkout" data-api="https://SEU-ENDERECO.vercel.app" data-product="canto-sagrado" data-thankyou="" hidden><div class="wrap"><div class="divider"></div><h2>Completa tu acceso</h2><p class="section-lead">Pago 100% seguro procesado por Mercado Pago.</p><div style="max-width:520px;margin:0 auto"><div id="paymentBrick_container"></div><div id="statusScreenBrick_container"></div><div id="mp-fallback"></div></div></div></section>
   ```
2. Antes de `</body>`, cole: `<script src="/assets/mp-checkout.js" defer></script>`
3. No vturb, coloque `#pagar` como link do botão de compra.
