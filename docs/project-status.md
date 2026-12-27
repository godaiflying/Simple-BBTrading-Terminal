# Project status

Updated 27 December 2026.

**Current milestone: Phase 1 is complete.** Phase 2 has not started and needs the decisions below.

| Phase | State |
|---|---|
| 0. Plan | Done |
| 1. No-key terminal | Done |
| 2. Real data and IG demo | Next. Research feed can start now; IG needs your demo key |
| 3. Strategies and models | Not started |
| 4. Research coverage | Not started |
| 5. Live readiness | Not started. No live order code exists |

## Needed from you

1. **IG account type and markets.** Is your account CFD, share dealing or both, and which markets do you want to trade? If mainly ASX or US shares: IG's API does not stream share prices, so that may need a different price feed or broker. No market is treated as tradeable at IG until this is settled.
2. **ASX price source.** The free one that works, `openbb-yfinance`, is AGPL-3.0 and uses Yahoo's unofficial feed. See [api-setup.md](api-setup.md#a-decision-for-you-asx-prices).
3. **IG demo key**, when you are ready. Steps are in [api-setup.md](api-setup.md#ig-demo-account). Demo orders will wait for your go-ahead.

## Next task

Add the OpenBB `nasdaq` daily-bars provider behind `backend/southerly/marketdata/base.py`, labelled as research data that can never price an order. It needs no key and none of the decisions above. Done when AAPL shows on the chart with its source and date, and a test proves a research price cannot fill an order.

After that: the `federal_reserve` yield curve, then IG login and read-only account discovery.

## What was checked

All on 27 December 2026, on an Apple silicon Mac with Docker 27.5.1.

| Check | Result |
|---|---|
| `scripts/test.sh` | 167 backend tests passed with 99% coverage, and every function is run by a test. Lint, format, types and import rules passed |
| `scripts/e2e.sh` | 162 Jest tests passed (99.7% of statements, 98.5% of branches, every function). 14 browser tests, lint and type check passed. 47 endpoint checks up, 0 down |
| `scripts/lint-workflows.sh` | Passed. The workflows also passed on GitHub on pull requests 1 to 3. **The Jest and endpoint checks have not run there yet** |
| Bad change made on purpose | Refused as it should be: wrong type, a model importing execution, execution importing a price provider, a model change without a migration, low coverage, a function with no test (web and Python), and a badly formatted commit |
| 14 functions broken on purpose, 7 web and 7 Python | Tests failed for every one |
| Worker, API, database and web server stopped in turn | `scripts/check-endpoints.sh` reported each one. Recovery was seen for the worker, API and database |
| Clean copy started with the one README command | Started and traded. Images were already partly cached, so a first start will be slower |
| Backup, new order, restore | The new order was gone and the earlier ones were intact |
| Safety code removed on purpose | Tests failed as they should when the account lock, pending-order counting, resend guard, look-ahead guard or origin check was broken |
| Worker stopped | The header changed to "Order matching stopped" |
| `npm audit` (runtime packages), `pip-audit` | No known vulnerabilities. Jest 30.5 brings in a `glob` with moderate advisories. It is a test tool and not in the app |

Not checked: Windows, Linux or Intel machines; Safari and Firefox; screen readers; days of continuous running. No IG, FRED or hosted-model call was made. OpenBB was tried in a scratch environment only and is not part of the app yet.

## Decisions

| Decision | Why |
|---|---|
| Named Southerly, with its own design | You asked for an original identity. Easy to rename |
| No Ceres code | It has no licence file, and its README wording is ambiguous |
| Fictional `SYN:` markets, open at all times | Nobody can mistake a made-up price for a real one, and the first run works on a weekend |
| One net position per market in the simulator | Simplest to follow. IG lists deals separately, so its adapter will differ |
| Pending orders count at their worst case | Several orders cannot slip past a limit together. It can refuse an order that would have been fine |
| Daily loss includes open losses from earlier days | Errs on the safe side |
| Browser polls once a second | Enough for a local fixture. Streaming comes with real quotes |
| No Automation screen yet | Nothing would run behind it. Phase 3 |
| Checks run on GitHub for every pull request, and there is no delivery step | The app has no server to deploy to and must stay on this computer. Needs the settings in the README |
| Every function is tested, and coverage stays at 98% or more | You asked for it. The rule is in the README and the checks enforce it |
| Strategy code is read-only | Your code must not run until it can be isolated. Phase 3 |

## Assumptions to correct if wrong

- Starting paper cash of A$100,000. Limits of A$50,000 an order, A$100,000 a market, A$250,000 in total, A$2,000 daily loss and 10 orders a minute. All limits can be changed on the Portfolio screen.
- Fictional contract terms: margin of 3.33% for FX, 5% for indices and gold, 10% for oil, 20% for shares. IG's real terms will replace them.
- A quote counts as stale after 10 seconds.
