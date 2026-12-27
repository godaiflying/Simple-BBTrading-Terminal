# Architecture

```mermaid
flowchart LR
  B[Browser] -->|localhost:3100| W[web: Next.js]
  W -->|/api| A[api: FastAPI]
  A --> D[(Postgres)]
  K[worker] --> D
  subgraph Python package
    A
    K
  end
  A -. Phase 2 .-> O[OpenBB research data]
  A -. Phase 2 .-> I[IG demo]
  A -. Phase 3 .-> M[Model providers]
```

Only `web` is reachable from the computer, and only on loopback. Postgres and the API are on the internal Compose network. Provider keys are passed to `api` only.

| Module | Job |
|---|---|
| `marketdata/` | `base.py` is the boundary every price passes through. `synthetic.py` is the only implementation today |
| `execution/` | `orders.py` terms and state machine, `risk.py` checks, `service.py` workflow, `simulator.py` paper broker |
| `portfolio.py` | Valuation in AUD. Cash is always the sum of the `ledger` table |
| `backtest/` | `engine.py` fill policy and metrics, `strategies.py` interface and examples, `service.py` queue |
| `ai/` | `schema.py` the only answer shape accepted, `providers.py`, `service.py` turns answers into drafts |
| `worker.py` | Every second: reconcile, match orders and stops, check alerts. In a second thread: backtests |

Who may import whom is enforced by the import rules in `backend/pyproject.toml`: models cannot reach keys, account data or execution, and execution cannot reach a concrete price provider. Add each new provider to that list.

Add each new endpoint to `web/monitor/check.ts`. The checker compares its list with the API's own, so `scripts/e2e.sh` fails when one is missing.

## The life of an order

```mermaid
stateDiagram-v2
  [*] --> received: intent saved
  received --> submitted: every check passed
  received --> rejected: a check failed
  submitted --> filled
  submitted --> working
  submitted --> rejected
  working --> filled
  working --> cancelled
  working --> rejected
```

These rules hold for tickets, model drafts and close buttons alike. Each has a test in `backend/tests/`.

- **Saved before sent.** The intent and its id are committed before anything else happens.
- **One id, one order.** The browser makes an id when a review opens. Sending it again returns the same order. Reusing it with different terms is refused.
- **Checked under a lock.** Checks and fills on one account run one at a time. Orders still pending count toward the limits at their worst case.
- **Never blindly resent.** If the process dies mid-order, the reconciler settles it from broker state. The simulator commits a fill and its status together, so "still submitted" proves nothing was dealt. A remote broker will need a lookup by reference here.
- **Fails closed.** A quote over 10 seconds old, a missing feed or a breached limit blocks new exposure. Limits never block a reduce-only close, but a close still needs a fresh price.
- **Traceable.** Every status change writes an `audit_events` row in the same transaction.

`partial fill` and `pending reconciliation` are not states yet because the simulator cannot produce them. Phase 2 adds them with the IG adapter.

## Simulator and backtest rules

| | Paper simulator | Backtest engine |
|---|---|---|
| Fills | In full at the current ask or bid | Next bar's open, half the spread plus slippage |
| Stops | Fill at the first quote seen beyond the level | At the level, or at the open if the bar opens beyond it |
| Stop and target together | Stop wins | Stop wins |
| Costs | Spread, commission | Spread, commission, slippage, overnight financing |
| Currency | AUD at the rate when filled | Same |

The simulator does not charge overnight financing yet. It keeps one net position per market, like a net-off CFD account; IG reports each deal separately, so the IG adapter will not share that rule.

The synthetic market never closes and never gaps. A backtest on it shows the engine works. It says nothing about whether a strategy would make money.

## Known limits

- One worker. Running two would double nothing (work is locked), but it is not tested.
- The browser polls once a second. Streaming to the browser comes with real quotes in Phase 2.
- Stops and alerts trigger only while the worker is running.
- Strategies are built in. Your own code waits for the isolated runner in Phase 3; the current worker must not run untrusted code.
