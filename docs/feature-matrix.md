# Feature matrix

One row per feature. Reviewed on 27 December 2026.

**Sources read**

- Ceres, commit `4cb3d811db909082aa3550a8ad2ca734de08ebe4`: README, docs index, API routes, view components, backend routers.
- IG web platform and API pages for Australia, and IG Labs. The logged-in IG platform was not inspected.
- OpenBB 5.0.0, commit `97d575ea360144bafb71e986040f27f9df5d6cef`: providers and routers.

**Reusing code.** Ceres says "MIT — personal/educational use" in its README but has no licence file, and that phrase is not the MIT licence. No Ceres code is used. Ask its author before copying any. Rights to code say nothing about rights to data: those are in the Data column.

**Status.** Done: works and is tested. Partial: the check says what is missing. Planned: not started. Blocked: needs your decision. Conditional: depends on an API, licence or account feature that may not exist. Off: deliberately absent. Later: outside the current phases.

| Done | Partial | Planned | Blocked | Conditional | Off | Later | Total |
|---|---|---|---|---|---|---|---|
| 35 | 6 | 81 | 1 | 13 | 2 | 2 | 140 |

## Trade screen

"Prompt" in the source column means your original brief. Ceres paths are relative to its repository.

| Feature | Source | Screen | Provider or implementation | Data and entitlement | Phase | Status | How to check |
|---|---|---|---|---|---|---|---|
| Market search | Prompt; Ceres `backend/symbol_search.py` | Trade (every screen) | Fixture catalogue | None | 1 | Done | `/`, type `gold`, Enter opens its chart |
| Search real markets | Prompt; IG web platform | Trade | OpenBB symbol lists, IG `GET /markets` | IG demo key for IG markets | 2 | Planned | Search returns an IG market with its EPIC and product type |
| Symbol to EPIC mapping | Prompt | Connections | New table: research symbol, EPIC, product, contract terms | IG demo key | 2 | Planned | No ticket opens for a research symbol without a confirmed mapping |
| Watchlists | Prompt; Ceres `routers/news_watchlist.py`, MKT WATCH | Trade | Postgres | None | 1 | Done | Create a list, add a market, reload, it is still there |
| Frequently viewed and most active lists | Ceres MKT FREQ and ACTIVE, `api/most-active` | Trade | View counts; OpenBB `nasdaq` movers | Redistribution terms to confirm | 4 | Planned | Lists fill from real views and a named source |
| Pinned groups and tags | Ceres `routers/pins.py` | Trade | Postgres | None | 4 | Planned | A tag filters the watchlist |
| Candlestick chart and timeframes | Prompt; Ceres `components/ceres/chart` | Trade | lightweight-charts (Apache-2.0) | None | 1 | Done | Six bar sizes load; scrolling back loads older bars |
| Volume | Prompt | Trade | Fixture feed | Per market; FX has none | 1 | Done | The button is disabled with a reason on AUDUSD |
| Common indicators | Prompt; Ceres `chart/indicators` | Trade | SMA, EMA, Bollinger, RSI in `web/lib/indicators.ts` | None | 1 | Partial | Four work. MACD, ATR, VWAP, stochastic and others: Phase 4 |
| Volume profile, VWAP and advanced studies | Ceres `routers/volume_profile.py`, `chart/indicators` | Trade | Computed from intraday bars | Real volume | 4 | Planned | Profile matches a hand-worked fixture |
| Drawing tools | Prompt; Ceres `routers/chart_drawings.py` | Trade | Postgres, per market | None | 1 | Partial | Levels and trendlines survive a reload. Moving a drawing: Phase 4 |
| Saved layout | Prompt | Trade | Postgres | None | 1 | Partial | Market, bar size, indicators and list survive a reload. Several named layouts: Phase 4 |
| Fill markers and order lines | Prompt | Trade | Fills, positions, working orders | None | 1 | Done | Buy, then see the entry line and marker |
| Bid, ask, quote source, age and market status | Prompt; IG web platform | Trade | Fixture feed | None | 1 | Done | Freeze prices and the age turns to a warning |
| Market hours and calendars | Prompt; Ceres `market_session.py` | Trade | Exchange calendars; IG market status | None | 2 | Planned | A closed market says so and blocks dealing |
| Live Bitcoin, view only | Your request, 27 December 2026 | Trade | Coinbase Exchange stream and candles, `marketdata/coinbase.py` | No key. Coinbase's data terms not read: the page refused to load | 2 | Done | Open `bitcoin`: the price moves, its age stays near 0 s, and there is no way to order |
| Nasdaq and Dow daily closes, view only | Your request, 27 December 2026 | Trade | FRED CSV, `marketdata/fred.py` | No key. FRED's terms restrict storing its data; held in memory only | 2 | Done | Open `nasdaq`: a line of closes with the date of the last one |
| Live streaming prices | Prompt; IG `PRICE` stream | Trade | Lightstreamer | IG demo key. Not available for shares | 2 | Planned | Quote updates; a disconnect turns stale within 10 s and recovers |
| Market depth | Ceres `depth-panel`, `routers/webull.py` | Trade | IG price ladder where configured; otherwise licensed exchange data | Exchange licence | 4 | Conditional | Shown only when the ladder has more than one tier |
| Order flow and time and sales | Ceres `routers/tape.py`, `orderflow.py`, `footprint.py` | Trade | None chosen | Trade-level exchange licence | 4 | Conditional | Hidden until a licensed feed exists |
| Correlation, geometry, rotation, implied volatility panels | Ceres MKT STRUCTURE | Trade | Computed from OpenBB bars and option chains | History; option data | 4 | Planned | Correlation matches a fixture to four decimals |
| Market board | Ceres MARKET MONITOR | Trade | OpenBB indices, rates, FX | Provider terms | 4 | Planned | Each tile shows its source and time |
| Keyboard navigation | Prompt; Ceres `docs/terminal-commands` | Everywhere | Built in | None | 1 | Done | `/`, `1` to `5`, `B`, `S` work; no key submits an order |
| Command line | Ceres `components/ceres/terminal` | Everywhere | Built in | None | 4 | Planned | `corr(A, B, 6m)` opens the right view |
| Deep links | Ceres `?view=` | Everywhere | URL state | None | 4 | Planned | A copied link reopens the same market |
| Small-screen layout | Prompt | Everywhere | CSS | None | 1 | Done | No screen scrolls sideways at 390 px |

## Dealing

| Feature | Source | Screen | Provider or implementation | Data and entitlement | Phase | Status | How to check |
|---|---|---|---|---|---|---|---|
| Market, limit and stop entry orders | Prompt; IG deal ticket | Trade | Paper simulator | None | 1 | Done | Each type fills only when it should |
| Order review with checks, cost and margin | Prompt | Trade | `POST orders/preview` | None | 1 | Done | A blocked order names the reason |
| Attached stop and target | Prompt; IG deal ticket | Trade | Paper simulator | None | 1 | Done | A touched stop closes the position once |
| Trailing and guaranteed stops | Prompt; IG deal ticket | Trade | IG | Per account and market | 2 | Conditional | Enabled only when the market details allow it |
| Edit and cancel working orders | Prompt | Trade, Portfolio | Order service | None | 1 | Done | An edit is rechecked; a repeated cancel is harmless |
| Close and part-close | Prompt | Trade, Portfolio | Reduce-only orders | None | 1 | Done | Six simultaneous closes cannot flip the position |
| Net and hedge positions | Prompt | Trade | Simulator nets; IG `forceOpen` | Account setting | 2 | Partial | Netting works. Hedging needs the IG adapter |
| Order duration and expiry | Prompt; IG deal ticket | Trade | IG good-till-date | Per market | 2 | Planned | An expired order shows as expired |
| Safe resend and crash recovery | Prompt | Server | `execution/service.py` | None | 1 | Done | Lose the response, resend, one order exists |
| Partial fills and pending reconciliation | Prompt | Trade | IG confirmations | IG demo key | 2 | Planned | A partial fill shows both sizes; a timeout never resends |
| IG login, renewal and account check | Prompt; IG `/session` | Connections | IG adapter | IG demo key | 2 | Planned | Wrong account id stops the connection |
| IG demo order lifecycle | Prompt | Trade | IG adapter | IG demo key and your go-ahead | 2 | Planned | Open, amend, close, cancel and reject, each reconciled |
| Reconnect and resubscribe | Prompt | Server | IG stream | IG demo key | 2 | Planned | After a cut, state matches a fresh REST read |
| Share dealing and DMA | Prompt; IG Labs | Trade | Link to IG | Not in this API with prices | 5 | Conditional | The app links to IG and says why |
| Account funding | Prompt | Connections | Link to IG | Not in the API | 5 | Conditional | Link only |
| Client sentiment | IG web platform; `/client-sentiment` | Trade | IG | IG demo key | 4 | Planned | Labelled as IG clients, not the market |
| IG signals, IG TV and news | IG web platform | Trade | Link to IG | Proprietary | 4 | Conditional | Link only |
| Live dealing | Prompt | Trade | IG adapter | Your activation | 5 | Off | No live path exists before Phase 5 |

## Risk limits and safety

| Feature | Source | Screen | Provider or implementation | Data and entitlement | Phase | Status | How to check |
|---|---|---|---|---|---|---|---|
| Order, market and total exposure limits | Prompt | Portfolio | `execution/risk.py` | None | 1 | Done | Six simultaneous orders cannot pass a limit together |
| Daily loss, order rate, permitted markets, hours | Prompt | Portfolio | `execution/risk.py` | None | 1 | Done | A breach blocks new risk but not a close |
| Stale price protection | Prompt | Everywhere | 10 s quote age limit | None | 1 | Done | Freeze prices; orders are refused |
| Audit trail and export | Prompt | Portfolio | `audit_events`, CSV | None | 1 | Done | **Trace** shows every step of an order |
| Backup and restore | Prompt | Command line | `scripts/backup.sh`, `restore.sh` | None | 1 | Done | An order made after the backup is gone after the restore |
| Request origin and host checks | Prompt | Server | `api/security.py` | None | 1 | Done | A post from another site gets 403 |
| Login and HTTPS for other devices | Prompt | Server | To be chosen | A certificate | 5 | Planned | Without it the app answers on this computer only |

## Portfolio and accounting

| Feature | Source | Screen | Provider or implementation | Data and entitlement | Phase | Status | How to check |
|---|---|---|---|---|---|---|---|
| Cash, equity, margin, available, P&L | Prompt | Portfolio | `portfolio.py` | None | 1 | Done | Equity equals the ledger plus open P&L |
| Positions, orders, fills and rejections | Prompt | Portfolio | Postgres | None | 1 | Done | A rejected order shows why |
| Foreign currency P&L in AUD | Prompt | Portfolio | Fixture AUD/USD | None | 1 | Done | A USD share round trip matches a hand calculation |
| Several accounts | Prompt; Ceres `account_scope.py` | Portfolio | Postgres | None | 2 | Planned | Paper and IG demo never mix |
| Manual ledger and trade import | Prompt; Ceres `ImportTab`, `routers/trade_history.py` | Portfolio | CSV import | Your statements | 4 | Planned | Importing twice adds nothing |
| Cost basis methods | Ceres `avco_replay.py`, `StockCardModal` | Portfolio | AVCO and FIFO | None | 4 | Planned | Both match worked examples |
| Dividends and reinvestment | Ceres `dividend_*.py` | Portfolio | OpenBB dividends | Provider coverage of ASX | 4 | Planned | Franking is recorded, not assumed |
| Options book, Greeks, payoff | Ceres `routers/options.py`, `OptionsTab` | Portfolio | Black-Scholes and binomial | Option prices | 4 | Planned | Greeks match a reference table |
| Time-weighted and money-weighted return | Ceres `nav_core.py`, `perf_core.py` | Portfolio | Computed | Valuation history | 4 | Planned | TWR ignores a deposit; XIRR does not |
| VaR and CVaR with a backtest | Ceres `routers/risk.py`, `VarValidationCard` | Portfolio | Computed | Price history | 4 | Planned | Breach count is shown beside the estimate |
| Monte Carlo, stress and bear paths | Ceres `port_mc.py`, `bear_paths.py` | Portfolio | Computed | Price history | 4 | Planned | Same seed gives the same answer |
| What-if and position sizing | Ceres `WhatIfSimPanel`, `GuardSizePicker` | Portfolio | Computed | None | 4 | Planned | Size from risk per trade matches a hand calculation |
| Factor exposure and CAPM | Ceres `factor_exposure.py` | Portfolio | OpenBB `famafrench` | Mostly US factors | 4 | Planned | Region of the factors is stated |
| Rebalancing and allocation targets | Ceres `rebalance.py` | Portfolio | Computed | None | 4 | Planned | Proposes orders, places none |
| Margin model | Ceres `margin.py` | Portfolio | IG margin rates | IG demo key | 4 | Planned | Matches IG for an open demo position |
| Loans and interest | Ceres `loans.py` | Portfolio | Manual entries | None | 4 | Planned | Interest accrues by day count |
| Broker statement reconciliation | Ceres `accounting_checks.py` | Portfolio | IG transaction history | IG demo key | 4 | Planned | A planted difference is found |
| Trade journal and decision log | Ceres `trade_journal.py`, `risk_journal.py` | Portfolio | Postgres | None | 4 | Planned | A note stays attached to its trade |
| Contract note reading from images | Ceres `slip_ocr` | Portfolio | None chosen | Reads private documents | 4 | Conditional | Runs locally only |
| Fund book | Prompt; Ceres `routers/fund.py` | Separate screen | Postgres | None | Later | Later | Kept apart from the trading ledger |

## Research

Ceres relies on Yahoo through `yfinance`. OpenBB 5.0.0 does not include Yahoo, so each row needs its replacement checked. Its Thai sources (Bank of Thailand, SEC Thailand) become Australian ones here.

| Feature | Source | Screen | Provider or implementation | Data and entitlement | Phase | Status | How to check |
|---|---|---|---|---|---|---|---|
| Real historical equity bars | Prompt | Trade, Strategy Lab | OpenBB `nasdaq` for US | US only, daily | 2 | Planned | AAPL loads with source and date |
| ASX historical bars | Prompt | Trade, Strategy Lab | Your decision: see api-setup | Licence and terms | 2 | Blocked | BHP loads with source, delay and adjustment shown |
| Ticker news | Prompt; Ceres `routers/news.py` | Research | OpenBB `nasdaq` company news; others to check | Headlines and links only | 4 | Planned | Each item links to its publisher |
| Topic feeds and themes | Ceres `news_themes.py` | Research | RSS | Per publisher | 4 | Planned | A theme groups related items |
| News archive and rotation | Ceres `news_archive.py`, `news_rotation.py` | Research | Stored headlines | Storage rights | 4 | Conditional | Only for sources that allow storage |
| Social feed | Ceres `routers/social.py` | Research | None chosen | Platform terms | 4 | Conditional | Off unless an approved API is set |
| Prediction markets | Ceres `routers/polymarket.py` | Research | Polymarket public data | Access from Australia to confirm | 4 | Conditional | Read-only, never a trading link |
| Company filings | Prompt; Ceres `routers/sec.py` | Research | OpenBB `sec` for US | ASX announcements need a source | 4 | Planned | A filing opens at its original |
| Economic series | Prompt; Ceres `routers/macro.py` | Research | OpenBB `fred`; RBA and ABS to add | `FRED_API_KEY` | 2 | Planned | DGS10 loads with units and release date |
| Economic calendar | Prompt; Ceres `calendar_feed.py` | Research | OpenBB `nasdaq` or `fred` | Coverage of Australia to check | 4 | Planned | Times show in Sydney time |
| Earnings, ex-dividend and expiry dates | Prompt; Ceres `event_calendar.py` | Research | OpenBB `nasdaq` | US first | 4 | Planned | A held market appears automatically |
| Research deadlines and reminders | Ceres `AddEventForm` | Research | Postgres | None | 4 | Planned | A reminder shows in the alert bar |
| Google Calendar sync | Ceres `routers/gcal.py` | Connections | Google API | Your consent | 4 | Conditional | Off by default |
| Price alerts | Prompt; Ceres `routers/alert_rules.py` | Alerts | Worker | None | 1 | Done | Fires once and shows on every screen |
| Event and custom alerts | Prompt; Ceres `alerts/customCondition.ts` | Alerts | Worker | Calendar data | 4 | Planned | An earnings alert fires on its date |
| Notifications outside the app | Ceres `api/alerts/notify` | Alerts | To be chosen | None | 4 | Planned | A test message arrives |
| Sector heatmap by market and period | Prompt; Ceres `routers/market_heatmap.py` | Research | OpenBB, market caps | ASX caps need a source | 4 | Planned | Area follows market value |
| Sector and country rotation | Ceres `rotation.py`, `country_rotation.py` | Research | Computed from ETF bars | History | 4 | Planned | Ranks match a fixture |
| Relative strength rating and screener | Ceres `rs_rating.py`, `screener.py` | Research | OpenBB `nasdaq` screener | US first | 4 | Planned | Filters state their universe |

## Bonds, credit and macro

| Feature | Source | Screen | Provider or implementation | Data and entitlement | Phase | Status | How to check |
|---|---|---|---|---|---|---|---|
| Yield curve | Prompt; Ceres `routers/rates.py` | Research | OpenBB `federal_reserve`, no key; RBA to add | None | 2 | Planned | US curve loads with its date |
| Yield decomposition | Ceres `bond_decomposition.py` | Research | Fed term-premium series | None | 4 | Planned | Parts add up to the yield |
| Credit spreads and breakevens | Ceres `routers/bonds.py` | Research | OpenBB `fred` | `FRED_API_KEY`. Some index series are licensed | 4 | Planned | Source and licence note shown |
| Corporate issuance and event study | Ceres BOND, SEC 424B | Research | OpenBB `sec` | US only | 4 | Planned | A known issue is found |
| Treasury auctions and debt | Ceres BOND | Research | OpenBB `government_us`; AOFM to add | None | 4 | Planned | Latest auction matches the source |
| Futures positioning | Ceres `routers/cot.py` | Research | OpenBB `cftc` | `CFTC_APP_TOKEN` to confirm | 4 | Planned | Report date shown, not today |
| Stress, mortgage and delinquency data | Ceres `conditions` | Research | OpenBB `fred`, `federal_reserve` | `FRED_API_KEY` | 4 | Planned | Frequency of each series shown |
| Sovereign and global yields | Ceres `sovereign.py`, `global_yields.py` | Research | OpenBB `oecd`, `ecb`, `imf` | Monthly for some | 4 | Planned | Australia is included |
| Central bank tracker | Ceres `central_banks.py`, `FomcDotPlot` | Research | OpenBB `federal_reserve`; RBA to add | None | 4 | Planned | RBA cash rate shown beside the Fed |
| Tail risk scores and event comparisons | Prompt; Ceres `routers/tail_risk.py`, `crisis.py` | Research | Computed | Macro series | 4 | Planned | Weights are visible; each part can be traced |
| Fear and greed, cycle, oil balance | Ceres `fear_greed.py`, `cycle.py`, `oil_inventory.py` | Research | Computed; OpenBB `us_eia` | `EIA_API_KEY` | 4 | Planned | Inputs listed beside the score |

## Security detail

| Feature | Source | Screen | Provider or implementation | Data and entitlement | Phase | Status | How to check |
|---|---|---|---|---|---|---|---|
| Fundamentals and ratios | Prompt; Ceres `routers/stock.py` | Security | OpenBB `sec`, `nasdaq` | US first | 4 | Planned | Period and currency shown |
| Estimates and price targets | Ceres stock view | Security | OpenBB `nasdaq` | US | 4 | Planned | Number of analysts shown |
| Earnings quality | Ceres `api/stock/quality` | Security | Computed | Statements | 4 | Planned | Each flag shows its inputs |
| DCF and rate sensitivity | Ceres `dcf.py`, `ir_stress.py` | Security | Computed | Statements | 4 | Planned | Changing the rate moves the value as expected |
| Option chain, volatility smile and surface | Prompt; Ceres `routers/options.py`, `svi-surface-heatmap` | Security | OpenBB `cboe` (refused here), `nasdaq`, `deribit` | Delayed; US and crypto | 4 | Conditional | Marked research only, never tradeable |
| Dealer gamma and open interest | Ceres `gex-panel`, `option_oi.py` | Security | Computed | Option open interest | 4 | Conditional | Assumption about dealer side is stated |
| Market regime | Prompt; Ceres `routers/regime.py`, `market_state.py` | Security | Computed | Price history | 4 | Planned | Uses only data known at each date |
| Ownership, insiders and short interest | OpenBB providers | Security | OpenBB `sec`, `nasdaq`, `finra`; ASIC to add | None | 4 | Planned | Report date shown |
| Crypto and perpetuals | Ceres `crypto.py`, `perps.py` | Security | OpenBB `deribit` | Research only | 4 | Planned | Never offered as an IG market |

## Research workspace

| Feature | Source | Screen | Provider or implementation | Data and entitlement | Phase | Status | How to check |
|---|---|---|---|---|---|---|---|
| Thesis and counter-thesis | Prompt; Ceres `routers/theses.py`, `antithesis.py` | Research | Postgres | None | 4 | Planned | Both sides sit together |
| Notes and linked research | Prompt; Ceres `routers/zettel.py`, `clippings.py` | Research | Postgres | None | 4 | Planned | A link works both ways |
| Open questions with evidence | Prompt; Ceres `routers/questions.py` | Research | Postgres | None | 4 | Planned | Closing one needs evidence |
| Tracked forecasts and thresholds | Prompt; Ceres `routers/tracking.py` | Research | Postgres | None | 4 | Planned | Crossing a threshold raises an alert |
| Optional sync between computers | Ceres `sync/` | Connections | Backup and restore today | None | Later | Later | Backup and restore covers moving computers |

## Strategy Lab

| Feature | Source | Screen | Provider or implementation | Data and entitlement | Phase | Status | How to check |
|---|---|---|---|---|---|---|---|
| Example strategies with settings | Prompt | Strategy Lab | Two built in | None | 1 | Done | Run both from the form |
| Backtest engine | Prompt | Strategy Lab | `backtest/engine.py` | None | 1 | Done | Changing future prices cannot change past results |
| Spread, slippage, commission, financing, FX | Prompt | Strategy Lab | Engine | None | 1 | Done | Costs listed add up to the difference |
| Results, trades and CSV | Prompt | Strategy Lab | Postgres | None | 1 | Done | Equity, drawdown, benchmark and trades shown |
| Reproducible runs | Prompt | Strategy Lab | Data hash, strategy revision, engine version | None | 1 | Done | The same run twice is identical |
| Compare runs | Prompt | Strategy Lab | Table | None | 1 | Partial | Side-by-side table works. Overlaid curves: Phase 3 |
| Write, import and version Python strategies | Prompt | Strategy Lab | Isolated container: no network, keys or host files | None | 3 | Planned | A strategy that opens a socket or a file fails |
| Resource limits and cancel | Prompt | Strategy Lab | Container limits | None | 3 | Partial | Cancel works. Limits come with the isolated runner |
| Train and test ranges, walk-forward | Prompt | Strategy Lab | Engine | None | 3 | Planned | Test range is never used for fitting |
| Splits, dividends and real calendars | Prompt | Strategy Lab | Engine | Adjusted data | 3 | Planned | A split leaves equity unchanged |
| Same strategy on paper and IG demo | Prompt | Automation | Shared clock and order interface | IG demo key | 3 | Planned | One file runs in all three |

## AI models and automation

| Feature | Source | Screen | Provider or implementation | Data and entitlement | Phase | Status | How to check |
|---|---|---|---|---|---|---|---|
| Order drafts | Prompt | Trade, **Ask a model** | Fixture model | None | 1 | Done | A draft places nothing until you submit it |
| Strict answer format | Prompt | Server | `ai/schema.py` | None | 1 | Done | Ten kinds of bad answer are blocked and kept |
| Claude, OpenAI, Gemini, Ollama, compatible servers | Prompt | Trade, Connections | One adapter each | Your keys | 3 | Planned | Switch model, same question, same checks |
| Research chat with sources | Prompt; Ceres ASK, `routers/news_ai.py` | Every screen | Read-only tools | A model key | 3 | Planned | Each claim links to a dated source |
| Chat history and images | Prompt; Ceres `ask_sessions.py` | Every screen | Postgres | A model key | 4 | Planned | A saved chat reopens |
| Paper and demo automation | Prompt | Automation | Scheduler over the order service | None | 3 | Planned | Stops at a limit, a stale price or its end time |
| Pause, cancel all, close all | Prompt | Automation | Three separate controls | None | 3 | Planned | Pausing leaves positions open and says so |
| Replay of recorded decisions, model comparison | Prompt | Strategy Lab | Stored decisions | A model key | 3 | Planned | Replay needs no model call |
| Unattended live automation | Prompt | Automation | Scoped, expiring permission | Your activation | 5 | Off | Expires by itself |
| Research MCP server | Prompt; Ceres `backend/mcp_server.py`; OpenBB MCP | Server | Allowlisted read-only queries | None | 4 | Planned | Has no order tool |

## Operations

| Feature | Source | Screen | Provider or implementation | Data and entitlement | Phase | Status | How to check |
|---|---|---|---|---|---|---|---|
| Connections screen with safe tests | Prompt | Connections | `api/system.py` | None | 1 | Done | No test can place an order |
| Feed and worker health | Prompt; Ceres `routers/health.py` | Every screen | Heartbeat, quote age | None | 1 | Done | Stop the worker; the header says so |
| Request budgets per provider | Prompt; Ceres `yahoo_gate.py` | Connections | Shared limiter | None | 2 | Planned | IG calls stay under 30 a minute |
| Provider switching | Ceres `routers/providers.py` | Connections | `marketdata/base.py` | None | 2 | Planned | The source label changes with the provider |
