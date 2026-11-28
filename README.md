# FreeTrading

A free, open-source charting platform in the style of TradingView's `/chart` page. All the code is written from scratch, and the chart engine uses only Canvas 2D with no charting library.

**Live demo:** https://esmail0karimi.github.io/FreeTrading/

## Features

- **Realtime market data:** history comes from Binance's public REST API and updates arrive over its WebSocket streams. No API key is needed. If Binance can't be reached, the app switches to offline demo data automatically.
- **Chart types:** Candles, Hollow candles, Bars, Line, Area and Heikin Ashi.
- **Intervals:** from 1m up to 1M. You can pick favorite intervals.
- **Navigation:**
  - mouse wheel to zoom, drag to pan
  - drag the price axis or time axis to scale it; double-click an axis to reset
  - log scale and auto scale
  - older history loads automatically when you scroll left
- **Indicators:** MA, EMA, Bollinger Bands, VWAP, RSI, MACD, Stochastic and ATR. Overlay indicators draw on the price chart, and oscillators get their own pane, which you can resize. Each indicator has editable inputs and colors.
- **Drawing tools:** Trend line, Ray, Extended line, Arrow, Horizontal line and ray, Vertical line, Cross line, Rectangle, Fib retracement, Brush, Text, Long/Short position (shows the risk:reward ratio) and Measure. They support magnet snapping, color and width settings, locking, and undo/redo.
- **Watchlist** with live prices, plus a symbol search dialog that opens when you type any letter.
- **Price alerts:** you get a browser notification and a sound. Alerts are only checked while the page is open.
- **Layouts:**
  - your work is saved automatically per symbol in localStorage
  - you can save named layouts, export/import them as JSON, and share links (`?symbol=ETHUSDT&interval=4h`)
- **Other:** dark and light themes, PNG snapshots, fullscreen, keyboard shortcuts (press `?` to list them), and a layout that adapts to small screens.

## Development

```bash
npm install
npm run dev      # http://localhost:5173/FreeTrading/
npm run build    # output goes to dist/
npm test         # indicator math tests (Node 22.6+ with --experimental-strip-types, or Node 23+)
```

## Architecture

```
src/
  data/feed.ts          market data: Binance REST + WebSocket, reconnect, demo fallback
  engine/chart.ts       canvas chart engine: panes, price/time scales, renderers, crosshair, interaction, undo
  engine/indicators.ts  indicator math + indicator registry
  engine/drawings.ts    drawing tools: data model, rendering, hit-testing
  ui/                   DOM helpers, icons, menus, dialogs
  app.ts                app shell: header, toolbars, watchlist, alerts, layouts, hotkeys
```

The design follows the reverse-engineering notes in `docs/` (layout areas, theme tokens, how the engine is split into layers). No TradingView code, assets or data are used.

## License

MIT. Market data comes from Binance's public API and is subject to Binance's terms.
