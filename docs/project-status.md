# Project status

Updated 27 December 2026.

**Current milestone: Phase 2 has started.** Live Bitcoin and daily closes of the Nasdaq and Dow Jones are on the chart, view only.

| Phase | State |
|---|---|
| 0. Plan | Done |
| 1. No-key terminal | Done |
| 2. Real data and IG demo | Started. View-only prices work; IG needs your demo key |
| 3. Strategies and models | Not started |
| 4. Research coverage | Not started |
| 5. Live readiness | Not started. No live order code exists |

## Needed from you

1. **Live Nasdaq and Dow.** No free source without a key gives them live with clear permission. An IG demo key is the best fit, since it has the CFDs you trade. A free Alpaca paper key is the stopgap: live prices of QQQ and DIA, funds that track the two indices. Steps for IG are in [api-setup.md](api-setup.md#ig-demo-account). Demo orders will still wait for your go-ahead.
2. **Whether to keep FRED.** It gives the daily index closes, but its terms say not to store or cache its data. See [View-only prices](api-setup.md#view-only-prices).
3. **ASX price source**, when you want Australian shares. See [api-setup.md](api-setup.md#a-decision-for-you-asx-prices).

Settled on 27 December 2026: your IG account is for CFDs and forex, mainly CFDs. Free data sources for now. University library databases are not connected: their terms bar commercial use, sharing with outside companies and scripted bulk downloads.

## Next task

Live Nasdaq and Dow behind the same boundary as Bitcoin (`marketdata/reference.py`), once there is a key. Start with IG login and read-only account discovery. Check first whether IG's demo prices are real-time. Done when both indices move on the chart while US markets are open, with their source and age, and an order on them is still refused.

IG prices that can be dealt on come later, behind `marketdata/base.py`.

## What was checked

All on 27 December 2026, on an Apple silicon Mac with Docker 27.5.1.

| Check | Result |
|---|---|
| `scripts/test.sh` | 219 backend tests passed with 99% coverage, and every function is run by a test. Lint, format, types and import rules passed |
| `scripts/e2e.sh` | 191 Jest tests passed (99.8% of statements, 98.4% of branches, every function). 18 browser tests, lint and type check passed. 50 endpoint checks up, 0 down |
| `scripts/lint-workflows.sh` | Passed. Every check, Jest and endpoints included, passed on GitHub on pull request 4. **The view-only price work has not run there yet** |
| Live prices, by hand against the real sources | 28 finished one-minute Bitcoin bars matched Coinbase exactly, three times over. The index closes matched FRED's file |
| A separate QA pass in a real browser | Orders, previews, alerts, drafts, backtests and the permitted list all refused the real markets. It found that an order clicked while the browser was offline was sent by itself on reconnection, that a frozen price still read "Live", and that slow Coinbase answers held up paper orders. All fixed, with tests |
| 14 breaks made on purpose in the view-only code | Tests caught 13. The other showed a line that did nothing, now removed |
| Bad change made on purpose | Refused as it should be: wrong type, a model importing execution, execution importing a price provider, a model change without a migration, low coverage, a function with no test (web and Python), and a badly formatted commit |
| 14 functions broken on purpose, 7 web and 7 Python | Tests failed for every one |
| Worker, API, database and web server stopped in turn | `scripts/check-endpoints.sh` reported each one. Recovery was seen for the worker, API and database |
| Clean copy started with the one README command | Started and traded. Images were already partly cached, so a first start will be slower |
| Backup, new order, restore | The new order was gone and the earlier ones were intact |
| Safety code removed on purpose | Tests failed as they should when the account lock, pending-order counting, resend guard, look-ahead guard or origin check was broken |
| Worker stopped | The header changed to "Order matching stopped" |
| `npm audit` (runtime packages), `pip-audit` | No known vulnerabilities. Jest 30.5 brings in a `glob` with moderate advisories. It is a test tool and not in the app |

Not checked: Windows, Linux or Intel machines; Safari and Firefox; screen readers; days of continuous running; real Wi-Fi loss; laptop sleep; Coinbase refusing for too many requests. No IG or hosted-model call was made. OpenBB was tried in a scratch environment only and is not part of the app yet.

## Decisions

| Decision | Why |
|---|---|
| Named Southerly, with its own design | You asked for an original identity. Easy to rename |
| No Ceres code | It has no licence file, and its README wording is ambiguous |
| Fictional `SYN:` markets, open at all times | Nobody can mistake a made-up price for a real one, and the first run works on a weekend |
| One net position per market in the simulator | Simplest to follow. IG lists deals separately, so its adapter will differ |
| Pending orders count at their worst case | Several orders cannot slip past a limit together. It can refuse an order that would have been fine |
| Daily loss includes open losses from earlier days | Errs on the safe side |
| Browser polls once a second | Enough so far, with live Bitcoin too. The server holds the one stream |
| Real prices are view only, with their own ids, types and routes | An outside price must never price or fill an order. They cannot set off an alert, feed a backtest or reach a model either |
| Real prices are kept in memory, never in the database | The rights to store them are unconfirmed or refused |
| Index closes are drawn as a line | There is one price a day. Candles would invent a high and a low |
| No Automation screen yet | Nothing would run behind it. Phase 3 |
| Checks run on GitHub for every pull request, and there is no delivery step | The app has no server to deploy to and must stay on this computer. Needs the settings in the README |
| Every function is tested, and coverage stays at 98% or more | You asked for it. The rule is in the README and the checks enforce it |
| Strategy code is read-only | Your code must not run until it can be isolated. Phase 3 |

## Assumptions to correct if wrong

- Starting paper cash of A$100,000. Limits of A$50,000 an order, A$100,000 a market, A$250,000 in total, A$2,000 daily loss and 10 orders a minute. All limits can be changed on the Portfolio screen.
- Fictional contract terms: margin of 3.33% for FX, 5% for indices and gold, 10% for oil, 20% for shares. IG's real terms will replace them.
- A quote counts as stale after 10 seconds.
