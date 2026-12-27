/** Wire types. Money, prices and sizes are decimal strings and are only parsed for display. */

export type Side = 'buy' | 'sell'
export type OrderType = 'market' | 'limit' | 'stop'
export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h' | '1D'
export type Environment = 'paper' | 'ig_demo' | 'ig_live'

export interface Instrument {
  id: string
  name: string
  asset_class: string
  product_type: string
  currency: string
  decimals: number
  tick: string
  contract_size: string
  min_size: string
  size_step: string
  margin_rate: string
  has_volume: boolean
}

export interface Quote {
  instrument_id: string
  bid: string
  ask: string
  as_of: string
  age_s: number
  stale: boolean
  source: string
  market_status: string
  day_change_pct: number
}

/** Something the server sent, and when it arrived by this computer's clock. */
export type Received<T> = T & { received_at: number }

/** A real market that can be looked at but not dealt on. It has no dealing terms, so no ticket can use it. */
export interface ReferenceMarket {
  id: string
  name: string
  asset_class: string
  currency: string
  source: string
  freshness: 'live' | 'end_of_day'
  timeframes: Timeframe[]
  has_volume: boolean
  decimals: number
  tick: string
  keywords: string
}

/** Everything after `message` is null when `state` is unavailable. */
export interface ReferenceQuote {
  instrument_id: string
  state: 'live' | 'end_of_day' | 'stale' | 'unavailable'
  message: string | null
  price: string | null
  bid: string | null
  ask: string | null
  as_of: string | null
  age_s: number | null
  change_pct: number | null
  change_since: string | null
}

export type BarRow = [
  time: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number | null,
]

export interface Position {
  id: string
  instrument_id: string
  side: Side
  size: string
  average_price: string
  mark: string
  stop: string | null
  target: string | null
  pnl: string
  realised_pnl: string
  notional: string
  margin: string
  opened_at: string
}

export interface Account {
  id: string
  environment: Environment
  name: string
  currency: string
  cash: string
  equity: string
  unrealised: string
  margin_used: string
  available: string
  realised_total: string
  costs_total: string
  day_pnl: string
  gross_exposure: string
  as_of: string
  positions: Position[]
}

export interface OrderTerms {
  instrument_id: string
  side: Side
  order_type: OrderType
  size: string
  price: string | null
  attached_stop: string | null
  attached_target: string | null
}

export interface Order extends OrderTerms {
  id: string
  reduce_only: boolean
  source: string
  draft_id: string | null
  status: 'received' | 'submitted' | 'working' | 'filled' | 'cancelled' | 'rejected'
  reason_code: string | null
  reason: string | null
  created_at: string
  updated_at: string
}

export interface Fill {
  id: string
  order_id: string
  position_id: string
  instrument_id: string
  side: Side
  size: string
  closed_size: string
  price: string
  fx_rate: string
  commission: string
  realised_pnl: string
  at: string
}

export interface Check {
  code: string
  ok: boolean
  message: string
}

export interface Preview {
  ok: boolean
  checks: Check[]
  estimate: {
    entry_price: string
    spread_cost: string
    commission: string
    notional: string
    margin: string
    fx_rate: string
    risk_at_stop: string | null
    exposure_after: string
    available_after: string
  } | null
  quote_as_of: string | null
}

export interface RiskLimits {
  max_order_notional: string
  max_instrument_exposure: string
  max_gross_exposure: string
  max_daily_loss: string
  max_orders_per_minute: number
  permitted_instruments: string[]
  trading_start: string | null
  trading_end: string | null
}

export interface Watchlist {
  id: string
  name: string
  instruments: string[]
}

export interface Drawing {
  id: string
  kind: 'level' | 'trend'
  points: [time: number, price: string][]
}

export interface Layout {
  instrument_id: string
  timeframe: Timeframe
  indicators: string[]
  watchlist_id: string | null
  drawings: Record<string, Drawing[]>
}

export interface Alert {
  id: string
  instrument_id: string
  condition: 'above' | 'below'
  level: string
  created_at: string
  triggered_at: string | null
  triggered_price: string | null
  acknowledged: boolean
}

export interface Draft {
  id: string
  instrument_id: string
  provider: string
  model_id: string
  request: string
  data_refs: Record<string, string | number>
  decision: (Partial<OrderTerms> & { action: 'propose' | 'no_trade'; rationale: string }) | null
  status: 'proposed' | 'no_trade' | 'blocked' | 'accepted' | 'dismissed' | 'expired'
  verdict: Check[]
  expires_at: string | null
  order_id: string | null
  created_at: string
}

export interface AuditEvent {
  id: number
  at: string
  actor: string
  kind: string
  order_id: string | null
  detail: Record<string, unknown>
}

export interface StrategyParam {
  name: string
  label: string
  kind: 'int' | 'float' | 'bool'
  default: number | boolean
  minimum: number | null
  maximum: number | null
  help: string
}

export interface Strategy {
  id: string
  name: string
  summary: string
  revision: string
  source: string
  params: StrategyParam[]
}

export interface BacktestConfig {
  strategy_id: string
  params: Record<string, number | boolean>
  instrument_id: string
  timeframe: string
  start: string
  end: string
  size: string
  starting_cash: string
  slippage_bps: string
  financing_rate_pct: string
}

export interface BacktestMetrics {
  final_equity: number
  total_return: number
  annualised_return: number | null
  benchmark_return: number
  max_drawdown: number
  benchmark_max_drawdown: number
  sharpe: number | null
  trade_count: number
  win_rate: number | null
  profit_factor: number | null
  exposure_time: number
  turnover: number
  costs: Record<'spread' | 'slippage' | 'commission' | 'financing', number>
  stopped_out: boolean
}

export interface BacktestSummary {
  id: string
  strategy_id: string
  strategy_revision: string
  engine_version: string
  config: BacktestConfig
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'
  dataset: {
    source: string
    bars: number
    first: number
    last: number
    sha256: string
    missing_bars: number
  } | null
  metrics: BacktestMetrics | null
  error: string | null
  created_at: string
  finished_at: string | null
}

export interface BacktestTrade {
  side: Side
  size: string
  entry_time: number
  exit_time: number
  entry_price: string
  exit_price: string
  exit_reason: string
  gross: string
  costs: string
  net: string
}

export interface Backtest extends BacktestSummary {
  equity: [time: number, strategy: number, benchmark: number][] | null
  trades: BacktestTrade[] | null
}

export interface Status {
  server_time: string
  accounts: { id: string; name: string; environment: Environment; currency: string }[]
  worker: { ok: boolean; last_seen_s: number | null }
  feed: { name: string; ok: boolean; outage_since: string | null; max_age_s: number }
}

export interface Connection {
  id: string
  name: string
  group: string
  powers: string
  state: 'ready' | 'waiting' | 'not_configured'
  note: string
  variables: string
  testable: boolean
}
