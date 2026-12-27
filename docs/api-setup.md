# Connecting services

Nothing here is needed to use the paper terminal. Settings go in a file called `.env` next to `compose.yaml` (copy `.env.example`). They are read by the server and never sent to the browser. After a change, run `docker compose up -d`.

**Only the three view-only addresses below have an effect so far.** For the rest, Connections shows "Settings found, not in use" so you can tell they were read.

| Service | Who issues it | Settings | Test without dealing | Powers | Known limits | Phase |
|---|---|---|---|---|---|---|
| Synthetic market | Built in | None | Connections, **Test** | Charts, quotes, paper fills, backtests | Fictional. Never closes or gaps | 1, works |
| Coinbase | No key | `COINBASE_REST_URL`, `COINBASE_STREAM_URL` | Connections, **Test** | Live Bitcoin chart. View only | See [View-only prices](#view-only-prices) | 2, works |
| FRED index closes | No key | `FRED_CSV_URL` | Connections, **Test** | Nasdaq 100, Nasdaq Composite and Dow closes. View only | One close a day, published the next US morning | 2, works |
| Paper simulator | Built in | None | Connections, **Test** | Orders, positions, cash | Full fills only. No overnight financing | 1, works |
| Fixture model | Built in | None | Connections, **Test** | Example drafts | Fixed rules, not a language model | 1, works |
| OpenBB, Nasdaq provider | No key | None | Fetch AAPL daily bars | US daily bars | US only, daily | 2 |
| OpenBB, Federal Reserve provider | No key | None | Fetch the yield curve | US yield curve | Published daily, days behind | 2 |
| FRED, through OpenBB | [FRED](https://fred.stlouisfed.org/docs/api/api_key.html), free | `FRED_API_KEY` | Fetch `DGS10` | US economic series | Some series carry third-party copyright | 2 |
| ASX bars | Your choice, see below | To be decided | Fetch BHP daily bars | Australian research charts | See below | 2 |
| IG demo | IG, see below | `IG_DEMO_API_KEY`, `IG_DEMO_IDENTIFIER`, `IG_DEMO_PASSWORD`, `IG_DEMO_ACCOUNT_ID` | Log in and list accounts | Demo quotes and orders | [IG API map](ig-api-map.md) | 2 |
| IG live | IG | `IG_LIVE_*`. Leave blank | None | Nothing. The app does not even read them | No live code exists | 5 |
| Claude | [Claude Console](https://platform.claude.com/) | `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | One short question | Research answers, drafts | Paid by use | 3 |
| OpenAI | [OpenAI Platform](https://platform.openai.com/) | `OPENAI_API_KEY`, `OPENAI_MODEL` | One short question | Same | Paid by use | 3 |
| Gemini | [Google AI Studio](https://aistudio.google.com/) | `GEMINI_API_KEY`, `GEMINI_MODEL` | One short question | Same | Check the data terms on free tiers | 3 |
| Ollama | You, on this computer | `OLLAMA_BASE_URL`, `OLLAMA_MODEL` | List installed models | Same, offline | From Docker, use `http://host.docker.internal:11434` | 3 |
| Other compatible server | Its operator | `COMPATIBLE_BASE_URL`, `COMPATIBLE_API_KEY`, `COMPATIBLE_MODEL` | One short question | Same | Features tested per server | 3 |

These model keys are separate from any Claude Code, Claude or ChatGPT subscription.

## View-only prices

On by default, with no key. The API contacts Coinbase all the time it is running, and FRED at start and every six hours. To turn one off, put its name in `.env` with nothing after the `=`, then run `docker compose up -d`.

These prices are for looking at. They cannot price or fill an order, trigger an alert, feed a backtest or go to a model.

| | Coinbase | FRED |
|---|---|---|
| Markets | `REF:BTCUSD` | `REF:NDX`, `REF:COMP`, `REF:DJIA` |
| Kept where | Memory only | Memory only |
| Terms | Its data terms page refused to load, so its rules on storing and showing data are **unread** | [FRED's terms](https://fred.stlouisfed.org/legal/) allow personal, non-commercial use, but **say not to "store, cache, or archive"** its content, and restrict its use in software and AI. The index owners' copyright also applies |

The app holds one copy of the FRED closes in memory so that it does not ask again each time a chart opens. Read strictly, that is a cache. Turn FRED off if you are not comfortable with it.

## IG demo account

From [IG Labs, Getting started](https://labs.ig.com/gettingstarted):

1. Log in to IG's web platform with your live account. Use the account switcher at the top left to create a demo account, or switch to it.
2. While on demo, go to **My Account, Settings, API Keys**. Name a key and generate it.
3. Choose the demo login name and password on the same page. These are not your live login.
4. If a key cannot be created, IG's FAQ says to open another demo account using the same email address as your live account.
5. Put the four `IG_DEMO_*` values in `.env`. Leave every `IG_LIVE_*` line blank.

## OpenBB

Checked on 27 December 2026 at commit `97d575ea360144bafb71e986040f27f9df5d6cef`. The older `OpenBB-finance/OpenBB` address on PyPI redirects to the `openbq-org` one you gave, so they are the same project. OpenBB 5.0.0 is Apache-2.0.

Versions to pin in Phase 2, installed and called in a scratch environment: `openbb-core` 2.0.1, `openbb-equity` 2.0.0, `openbb-nasdaq` 2.0.0, `openbb-fixedincome` 2.0.0, `openbb-federal-reserve` 2.0.0, `openbb-fred` 2.0.0. **None is a dependency of the app yet.**

| Provider | Result on 27 December 2026 |
|---|---|
| `nasdaq` | AAPL daily bars returned. BHP.AX returned nothing |
| `federal_reserve` | Yield curve returned |
| `cboe` | Refused with HTTP 403 from this network |
| `fred` | Needs `FRED_API_KEY`, as expected |
| `yfinance` 2.1.0 | BHP.AX, ^AXJO and AUDUSD=X daily bars returned |

### A decision for you: ASX prices

None of the official OpenBB 5.0.0 providers returned ASX shares. The options are:

- **`openbb-yfinance`.** Free and it works. But it is licensed AGPL-3.0, not Apache-2.0, lists an individual author rather than the OpenBB team, and uses Yahoo's unofficial feed. Yahoo's terms, not the code licence, govern storing the data or sending it to a hosted model.
- **A paid licensed ASX feed.** Clear rights. It would need its own adapter, since the providers checked here do not cover it.
- **IG index and share CFD history.** IG's own prices, not the exchange's, and limited to 10,000 points a week.

Rights to cache, display and send data to hosted models have not been confirmed for any outside provider. Until they are, Phase 2 should cache only what a chart needs and send no provider data to hosted models.
