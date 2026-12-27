import type {
  Account,
  Alert,
  Backtest,
  BarRow,
  Connection,
  Draft,
  Fill,
  Instrument,
  Layout,
  Order,
  Position,
  Preview,
  Quote,
  ReferenceMarket,
  ReferenceQuote,
  RiskLimits,
  Status,
  Strategy,
  Watchlist,
} from '@/lib/types'

const market = (id: string, name: string, change: Partial<Instrument> = {}): Instrument => ({
  id: `SYN:${id}`,
  name,
  asset_class: 'Indices',
  product_type: 'Index CFD',
  currency: 'AUD',
  decimals: 1,
  tick: '0.1',
  contract_size: '1',
  min_size: '0.1',
  size_step: '0.1',
  margin_rate: '0.05',
  has_volume: true,
  ...change,
})
export const instruments: Instrument[] = [
  market('AUX200', 'Austral 200'),
  market('GOLD', 'Synthetic Gold', { asset_class: 'Commodities', decimals: 2, tick: '0.01' }),
  market('AUDUSD', 'Synthetic AUD/USD', { decimals: 5, tick: '0.00001', has_volume: false }),
  market('NOVA', 'Nova Circuits', {
    asset_class: 'Shares',
    product_type: 'Share CFD',
    currency: 'USD',
    decimals: 2,
    tick: '0.01',
    min_size: '1',
    size_step: '1',
  }),
]

export const bitcoin: ReferenceMarket = {
  id: 'REF:BTCUSD',
  name: 'Bitcoin',
  asset_class: 'Crypto',
  currency: 'USD',
  source: 'Coinbase',
  freshness: 'live',
  timeframes: ['1m', '5m', '15m', '1h', '4h', '1D'],
  has_volume: true,
  decimals: 2,
  tick: '0.01',
  keywords: 'btc',
}
export const nasdaq: ReferenceMarket = {
  ...bitcoin,
  id: 'REF:NDX',
  name: 'Nasdaq 100',
  asset_class: 'Indices',
  source: 'Nasdaq via FRED',
  freshness: 'end_of_day',
  timeframes: ['1D'],
  has_volume: false,
  keywords: 'tech',
}
export const bitcoinQuote: ReferenceQuote = {
  instrument_id: 'REF:BTCUSD',
  state: 'live',
  message: null,
  price: '49177.7',
  bid: '49177.69',
  ask: '49177.71',
  as_of: '2026-01-05T00:00:00Z',
  age_s: 0.4,
  change_pct: -1.25,
  change_since: '24 hours',
}
export const nasdaqQuote: ReferenceQuote = {
  ...bitcoinQuote,
  instrument_id: 'REF:NDX',
  state: 'end_of_day',
  price: '28003.51',
  bid: null,
  ask: null,
  as_of: '2026-01-02T00:00:00Z',
  age_s: 259200,
  change_pct: 0.5,
  change_since: 'previous close',
}

export const quote: Quote = {
  instrument_id: 'SYN:AUX200',
  bid: '8000',
  ask: '8001',
  as_of: '2026-01-05T00:00:00Z',
  age_s: 0.4,
  stale: false,
  source: 'Synthetic fixture',
  market_status: 'open',
  day_change_pct: 0.5,
}

/** 60 hourly bars that rise by 10 a bar from 8,000. */
export const START = Date.UTC(2026, 0, 5) / 1000
export const bars: BarRow[] = Array.from({ length: 60 }, (_, i) => {
  const close = 8000 + i * 10
  return [START + i * 3600, close - 5, close + 5, close - 10, close, 1000 + i]
})

export const layout: Layout = {
  instrument_id: 'SYN:AUX200',
  timeframe: '1h',
  indicators: ['sma20', 'volume'],
  watchlist_id: null,
  drawings: {},
}

export const position: Position = {
  id: 'pos-1',
  instrument_id: 'SYN:AUX200',
  side: 'buy',
  size: '2',
  average_price: '7990',
  mark: '8000',
  stop: '7900',
  target: '8200',
  pnl: '20',
  realised_pnl: '0',
  notional: '16000',
  margin: '800',
  opened_at: '2026-01-05T00:00:00Z',
}

export const account: Account = {
  id: 'paper',
  environment: 'paper',
  name: 'Paper',
  currency: 'AUD',
  cash: '100000',
  equity: '100020',
  unrealised: '20',
  margin_used: '800',
  available: '99220',
  realised_total: '-12.5',
  costs_total: '-3',
  day_pnl: '-5',
  gross_exposure: '16000',
  as_of: '2026-01-05T00:00:00Z',
  positions: [],
}

export const order: Order = {
  id: 'ord-1',
  instrument_id: 'SYN:AUX200',
  side: 'buy',
  order_type: 'limit',
  size: '1',
  price: '7950',
  attached_stop: null,
  attached_target: '8100',
  reduce_only: false,
  source: 'manual',
  draft_id: null,
  status: 'working',
  reason_code: null,
  reason: null,
  created_at: '2026-01-05T01:00:00Z',
  updated_at: '2026-01-05T01:00:00Z',
}

export const fill: Fill = {
  id: 'fill-1',
  order_id: 'ord-1',
  position_id: 'pos-1',
  instrument_id: 'SYN:AUX200',
  side: 'buy',
  size: '2',
  closed_size: '0',
  price: '7990',
  fx_rate: '1',
  commission: '1.5',
  realised_pnl: '0',
  at: '2026-01-05T02:30:00Z',
}

export const preview: Preview = {
  ok: true,
  checks: [{ code: 'size', ok: true, message: 'Size fits the dealing rules' }],
  estimate: {
    entry_price: '8001',
    spread_cost: '0.5',
    commission: '0',
    notional: '8001',
    margin: '400.05',
    fx_rate: '1',
    risk_at_stop: null,
    exposure_after: '8001',
    available_after: '99599.95',
  },
  quote_as_of: '2026-01-05T00:00:00Z',
}
export const refusedPreview: Preview = {
  ...preview,
  ok: false,
  checks: [{ code: 'max_order', ok: false, message: 'Order value is over the A$50,000 limit' }],
}

export const limits: RiskLimits = {
  max_order_notional: '50000',
  max_instrument_exposure: '100000',
  max_gross_exposure: '250000',
  max_daily_loss: '2000',
  max_orders_per_minute: 10,
  permitted_instruments: [],
  trading_start: null,
  trading_end: null,
}

export const watchlists: Watchlist[] = [
  { id: 'wl-1', name: 'Markets', instruments: ['SYN:AUX200', 'SYN:GOLD'] },
  { id: 'wl-2', name: 'Empty', instruments: [] },
]

export const alert: Alert = {
  id: 'al-1',
  instrument_id: 'SYN:AUX200',
  condition: 'above',
  level: '8100',
  created_at: '2026-01-05T00:00:00Z',
  triggered_at: null,
  triggered_price: null,
  acknowledged: false,
}

export const draft: Draft = {
  id: 'dr-1',
  instrument_id: 'SYN:AUX200',
  provider: 'fixture',
  model_id: 'fixture-rules-1',
  request: 'sell 2',
  data_refs: { quote_as_of: '2026-01-05T00:00:00Z' },
  decision: {
    action: 'propose',
    side: 'sell',
    order_type: 'limit',
    size: '2',
    price: '8050',
    attached_stop: '8100',
    attached_target: '7900',
    rationale: 'You asked to sell.',
  },
  status: 'proposed',
  verdict: [],
  expires_at: '2026-01-05T00:10:00Z',
  order_id: null,
  created_at: '2026-01-05T00:00:00Z',
}

export const status: Status = {
  server_time: '2026-01-05T00:00:00Z',
  accounts: [{ id: 'paper', name: 'Paper', environment: 'paper', currency: 'AUD' }],
  worker: { ok: true, last_seen_s: 1 },
  feed: { name: 'Synthetic fixture', ok: true, outage_since: null, max_age_s: 10 },
}

const connection = (id: string, group: string, change: Partial<Connection> = {}): Connection => ({
  id,
  name: id,
  group,
  powers: 'Does things',
  state: 'ready',
  note: 'A note',
  variables: '',
  testable: true,
  ...change,
})
export const connections: Connection[] = [
  connection('synthetic', 'Market data'),
  connection('ig_demo', 'Broker', { state: 'not_configured', testable: false, variables: 'IG_DEMO_API_KEY' }),
  connection('anthropic', 'Models', { state: 'waiting', testable: false }),
]

export const strategies: Strategy[] = [
  {
    id: 'ma_cross',
    name: 'Moving average cross',
    summary: 'Follows the trend.',
    revision: 'abc123',
    source: 'class MovingAverageCross: ...',
    params: [
      { name: 'fast', label: 'Fast average', kind: 'int', default: 20, minimum: 2, maximum: 200, help: '' },
      {
        name: 'stop_pct',
        label: 'Stop distance',
        kind: 'float',
        default: 0,
        minimum: null,
        maximum: null,
        help: '0 turns the stop off',
      },
      {
        name: 'allow_short',
        label: 'Allow short',
        kind: 'bool',
        default: false,
        minimum: null,
        maximum: null,
        help: '',
      },
    ],
  },
  {
    id: 'channel_breakout',
    name: 'Channel breakout',
    summary: 'Buys new highs.',
    revision: 'def456',
    source: 'class ChannelBreakout: ...',
    params: [],
  },
]

export const backtest: Backtest = {
  id: 'bt-1',
  strategy_id: 'ma_cross',
  strategy_revision: 'abc123',
  engine_version: '1',
  config: {
    strategy_id: 'ma_cross',
    params: { fast: 20, allow_short: true, stop_pct: 0 },
    instrument_id: 'SYN:AUX200',
    timeframe: '4h',
    start: '2025-01-01',
    end: '2026-01-01',
    size: '2',
    starting_cash: '100000',
    slippage_bps: '1',
    financing_rate_pct: '7',
  },
  status: 'succeeded',
  dataset: {
    source: 'Synthetic fixture',
    bars: 2196,
    first: START,
    last: START + 86400,
    sha256: 'f'.repeat(64),
    missing_bars: 0,
  },
  metrics: {
    final_equity: 110_000,
    total_return: 0.1,
    annualised_return: 0.1,
    benchmark_return: -0.05,
    max_drawdown: 0.08,
    benchmark_max_drawdown: 0.2,
    sharpe: 1.234,
    trade_count: 2,
    win_rate: 0.5,
    profit_factor: 1.5,
    exposure_time: 0.6,
    turnover: 3.21,
    costs: { spread: 100, slippage: 50, commission: 0, financing: 25 },
    stopped_out: false,
  },
  error: null,
  created_at: '2026-01-05T00:00:00Z',
  finished_at: '2026-01-05T00:00:05Z',
  equity: [
    [START, 100_000, 100_000],
    [START + 86400, 120_000, 95_000],
    [START + 2 * 86400, 110_000, 95_000],
  ],
  trades: [
    {
      side: 'buy',
      size: '2',
      entry_time: START,
      exit_time: START + 86400,
      entry_price: '8000.000000',
      exit_price: '8100.000000',
      exit_reason: 'signal',
      gross: '200.00',
      costs: '10.00',
      net: '190.00',
    },
    {
      side: 'sell',
      size: '2',
      entry_time: START + 86400,
      exit_time: START + 2 * 86400,
      entry_price: '8100.000000',
      exit_price: '8150.000000',
      exit_reason: 'stop',
      gross: '-100.00',
      costs: '10.00',
      net: '-110.00',
    },
  ],
}
