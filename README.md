# Southerly

A single-user trading terminal that runs on your own computer. Research markets, trade a paper account, and backtest strategies. IG Australia, real research data and hosted AI models come in later phases.

**Where it is now: Phase 2 has started.** Everything runs without keys. You trade fictional markets (all named `SYN:`) with simulated money, and can look at live Bitcoin and the daily closes of the Nasdaq and Dow Jones (named `REF:`, view only). There is no code in this version that can send an order to a broker.

## Start

You need [Docker Desktop](https://www.docker.com/products/docker-desktop/), running.

```bash
docker compose up --build -d --wait
```

Open <http://localhost:3100>. The first start takes a few minutes to download and build; later ones take seconds.

| To | Run |
|---|---|
| Stop it, keeping your data | `docker compose stop` |
| Start it again | `docker compose start` |
| See logs | `docker compose logs -f api worker` |
| Back up your data | `scripts/backup.sh` |
| Restore a backup | `scripts/restore.sh backups/<file>.dump` |
| Erase everything and start fresh | `docker compose down -v` |

No `.env` file is needed. To change the port or, later, add keys, copy `.env.example` to `.env`. See [docs/api-setup.md](docs/api-setup.md).

## Try it: five minutes

1. Press `/`, type `gold`, press Enter. The chart opens. Switch bar size, turn on RSI, draw a level.
2. Press `B`. Set a size, stop loss and take profit. **Review buy order** shows the cost, margin and every check. **Place paper buy order** fills it.
3. The position appears under the chart, with its lines and fill marker on the chart. **Close** all or part of it.
4. In the ticket, open **Ask a model**, type `sell 2`, then **Draft an order**. Nothing is placed until you open the draft in the ticket and place it yourself. (This is a fixed-rule stand-in, not a language model.)
5. Press `4` for Strategy Lab and **Run backtest**. Run the other strategy too and compare them in the table.
6. Press `5` for Connections and **Freeze prices**. After 10 seconds orders are refused. **Restore prices** brings them back.
7. Press `2` for Portfolio. **Trace** on any order shows each step it went through.

8. Press `/`, type `bitcoin`, press Enter for a live chart. The **Real markets** watchlist also has the Nasdaq 100, Nasdaq Composite and Dow Jones. These need an internet connection and cannot be traded.

Keys: `/` or `Cmd+K` find, `1`–`5` screens, `B` buy ticket, `S` sell ticket. No key places an order by itself.

## Test

| Command | What it runs | Needs |
|---|---|---|
| `scripts/test.sh` | Python lint, format, types and import rules, then backend tests on real Postgres. Fails below 98% coverage or if any function has no test | Docker |
| `scripts/test.sh tests/test_orders.py` | The same checks with one test file, no coverage check | Docker |
| `scripts/e2e.sh` | Web lint, type check and Jest, then browser tests and an endpoint check against a throwaway copy of the app | Docker, Node 22, Google Chrome |
| `npm test` in `web/` | Jest only, in seconds. Same 98% floor, and every function must be tested | Node 22 |
| `scripts/lint-workflows.sh` | GitHub workflows, shell scripts and the git hook | Docker |

None of these touches your own paper account: the test scripts use their own databases and remove them afterwards. None calls a real price source either: `backend/tests/fake_feeds.py` stands in for them.

### Every function gets a test

This is a rule for all new code, checked on every pull request:

- **Each function has its own tests**, for what it returns and how it refuses. Jest for `web/`, pytest for `backend/`.
- **Functions that work together are tested together**, with only the network, the clock and the canvas faked. Backend tests use real Postgres.
- **Each endpoint is tested** for a good answer and for each refusal, and is listed in `web/monitor/check.ts`.
- **Coverage stays at 98% or more, and no function is left out.** Do not lower the floor or exclude a file to pass. Write the test.

| Tests | Where |
|---|---|
| Web functions, alone and together | `web/tests/unit/`, `web/tests/integration/` |
| Python functions, order rules, worker | `backend/tests/` |
| Every API endpoint | `backend/tests/test_endpoints.py` |
| Whole app in a browser | `web/e2e/` |

## Is it up?

`scripts/check-endpoints.sh` checks every screen, every API endpoint and the background worker, and exits with an error if anything is down. It needs Node 22.18 or later.

| To | Run |
|---|---|
| Check once | `scripts/check-endpoints.sh` |
| Keep checking, with a Mac notification on each change | `scripts/check-endpoints.sh --watch` |
| Check another address every 60 seconds | `scripts/check-endpoints.sh http://localhost:3199 --watch 60` |

It never places an order or changes anything. Endpoints that write are only asked whether they exist, so it cannot tell if a write would fail. It runs only while you leave it running, on a computer that is awake.

## Before each commit and on GitHub

**Before each commit.** Run `git config core.hooksPath .githooks` once per computer. Lint and format then run on what you are committing. If Docker or `web/node_modules` is missing you get a warning and the commit goes through, because GitHub checks it again.

**On GitHub.** Every pull request runs `scripts/test.sh`, `scripts/e2e.sh` and `scripts/lint-workflows.sh` as `Backend`, `Web and browser` and `Workflows`. A weekly audit looks for known vulnerabilities, and Dependabot proposes updates monthly. These settings live on GitHub, not in the code:

1. Settings → Advanced Security: CodeQL default setup, Dependabot alerts, secret scanning and push protection on.
2. Settings → Rules: a ruleset for `main` that requires a pull request (0 approvals), the three checks above and CodeQL results, and blocks force pushes and deletion.

Renaming a job in `ci.yml` means updating the ruleset too, or pull requests wait forever.

## Find your way around

| Path | What is there |
|---|---|
| [docs/project-status.md](docs/project-status.md) | Current milestone, decisions, what is next |
| [docs/feature-matrix.md](docs/feature-matrix.md) | Every planned feature, its source, data needs, phase and status |
| [docs/architecture.md](docs/architecture.md) | How the parts fit, and the rules the order workflow keeps |
| [docs/api-setup.md](docs/api-setup.md) | Each integration: who issues the key, where it goes, how to test it |
| [docs/ig-api-map.md](docs/ig-api-map.md) | IG endpoints and streams mapped to planned adapter methods |
| `backend/southerly/` | Python: `execution/` orders and risk, `marketdata/`, `backtest/`, `ai/`, `api/`, `worker.py` |
| `web/` | Next.js: `app/` screens, `components/`, `lib/`. `monitor/` is the endpoint checker |

## Safety

The app has no login, so it only listens on this computer. Do not change the `127.0.0.1` in `compose.yaml`. Requests from other websites are refused. This is software for your own use, not financial advice.
