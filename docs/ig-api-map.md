# IG API map

Read from IG Labs on 27 December 2026: [REST reference](https://labs.ig.com/rest-trading-api-reference.html), [REST guide](https://labs.ig.com/rest-trading-api-guide.html), [streaming guide](https://labs.ig.com/streaming-api-guide.html), [streaming reference](https://labs.ig.com/streaming-api-reference.html), [FAQ](https://labs.ig.com/faq.html). **Nothing here has been called yet.** Request and response bodies must be confirmed against the demo account before each method is written.

Base URLs: demo `https://demo-api.ig.com/gateway/deal`, live `https://api.ig.com/gateway/deal`. Send `X-IG-API-KEY`, JSON `Content-Type` and `Accept`, and an explicit `Version` (it defaults to 1).

| Planned method | Call | Version | Notes |
|---|---|---|---|
| `login` | `POST /session` | 3, or 2 | v3 gives OAuth tokens and needs `IG-ACCOUNT-ID` on each call. v2 gives `CST` and `X-SECURITY-TOKEN` headers |
| `refresh` | `POST /session/refresh-token` | 1 | Access token lasts about 60 s, refresh token about 10 min |
| `stream_tokens` | `GET /session?fetchSessionTokens=true` | 1 | Streaming does not accept OAuth tokens |
| `logout` | `DELETE /session` | 1 | |
| `accounts` | `GET /accounts` | 1 | Check the configured account id is in the list before anything else |
| `search` | `GET /markets?searchTerm=` | 1 | |
| `market` | `GET /markets/{epic}` | 4 | Dealing rules, margin, expiry, status |
| `history` | `GET /prices/{epic}` | 3 | Counts against 10,000 points a week |
| `positions` | `GET /positions` | 2 | |
| `open_position` | `POST /positions/otc` | 2 | Returns a deal reference, not a result |
| `amend_position` | `PUT /positions/otc/{dealId}` | 2 | Stops and targets |
| `close_position` | `DELETE /positions/otc` | 1 | Has a body. If the HTTP client cannot send one: `POST` with `_method: DELETE` |
| `working_orders` | `GET /working-orders` | 2 | |
| `place_working` | `POST /working-orders/otc` | 2 | |
| `amend_working` | `PUT /working-orders/otc/{dealId}` | 2 | |
| `cancel_working` | `DELETE /working-orders/otc/{dealId}` | 2 | |
| `confirm` | `GET /confirms/{dealReference}` | 1 | Only when the stream did not deliver the confirmation |
| `activity` | `GET /history/activity` | 3 | |
| `transactions` | `GET /history/transactions` | 2 | |
| `sentiment` | `GET /client-sentiment/{marketId}` | 1 | |

| Stream | Mode | Use |
|---|---|---|
| `PRICE:{accountId}:{epic}` (adapter `Pricing`) | MERGE | Bid and ask ladder. Use tier 1 for the ticket |
| `ACCOUNT:{accountId}` | MERGE | Equity, funds, margin, available to deal |
| `TRADE:{accountId}` | DISTINCT | Confirmations, position and working-order updates |
| `CHART:{epic}:{scale}` | MERGE | Live candles |

Connect to the Lightstreamer address returned by `/session`, with the account id as user and `CST-{cst}|XST-{token}` as password.

## Limits to design around

| Limit | Value |
|---|---|
| Non-trading requests per app | 60 a minute |
| Non-trading requests per account | 30 a minute |
| Trading requests per account | 100 a minute |
| Historical price points | 10,000 a week |
| Concurrent subscriptions | 40. A second connection to get more breaks IG's terms |

## Findings that change the plan

1. **Share prices are not available to subscribe to.** The FAQ says so, and Getting started says share trading is available "without share price information". Share CFDs cannot meet our fresh-quote rule through the stream. They stay disabled until tested on your account.
2. **`MARKET:` and `L1:` streams were switched off on 8 May 2026.** Older sample code and libraries that use them will fail.
3. **The docs disagree on token life.** The REST guide says 6 hours, extended to at most 72 while in use. The FAQ says 12 hours, renewed by each call. Treat any 401 as "log in again". All tokens are dropped in weekend maintenance.
4. **DMA is not available through this API.**
5. **OTC orders are fill-or-kill or immediate-or-cancel**, so partial fills are possible and need their own state.
6. **One API key per account at present.** A demo key needs a demo account using the same email as the live one.
7. **The costs-and-charges endpoints list `igi`/`igm` and European site ids.** Whether an Australian account can use them is unknown. Until tested, show our own estimate and label it.
