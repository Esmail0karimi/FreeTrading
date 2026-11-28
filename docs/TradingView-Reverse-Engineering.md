# TradingView `/chart/` — Reverse-Engineering Report

Target: `https://www.tradingview.com/chart/` (public, unauthenticated page; build `BUILD_TIME=2026-11-27T19:46:09`)
Method: REA skill `reverse-engineer-anything` (F:\TradingView\rea-main\.agents\skills) → static JavaScript application analysis
(`rea analyze-javascript-application`, REA 6.10.1 on Node 24.22.3) + targeted manual inspection of minified bundles.

Legend: **[O]** observed in captured files · **[I]** inferred · **[U]** unknown / not captured

Artifacts:
- `F:\TradingView\capture\chart.html` – page shell
- `F:\TradingView\capture\bundles\` – 47 JS + 17 CSS initial bundles (4.5 MB)
- `F:\TradingView\capture\rea-analysis.json` – REA Evidence `ev_06a775cddbf36beb942ca0fbb1b1310775f16e41ce0f871a7b5c47de2729da26`
- `F:\TradingView\report\rea-summary.json` – extracted statistics / routes / endpoints / workers

> Scope note: this is a study of architecture and protocol for building an *own* compatible charting app.
> Do not copy TradingView's proprietary code, assets or logos; implement a clean-room version (see §7).
> Using TradingView data feeds outside their terms is not permitted — use your own / licensed data.

---

## 1. REA static analysis result [O]

| Metric | Value |
|---|---|
| JS files parsed | 45 (0 parse failures) |
| AST nodes visited | 1,003,902 |
| Webpack modules | 3,056 |
| Graph nodes / edges | 3,202 / 5,931 |
| `require` references | 2,331 |
| `dynamic-import` (lazy chunk) references | 1,728 |
| Lazy chunks referenced | 519 |
| Workers | `Timer worker` (chunk 84206, in 2958), `Async gzip worker` (chunk 59630, in 19787) |
| Storage | `sessionStorage.get/setItem` (2958) |
| Route strings | 69 site routes (`/chart/`, `/screener/`, `/pricing/`, …) – navigation links, not SPA routes |
| Fetch literal | `/api/v1/user/profile/${username}/?avatars_fallback=true&by=username` |

Limitations reported by REA: semantic graphs of large chunks (14041, 32712, 35063, 38704, 4187, 42986, 45885, 47339, 52842, 59818, 61635, 62155, 64515, 69540 …) exceeded the result budget – static/module facts kept, semantic relationships partial. Lazy chunks (519) were not captured.

Module density: `2958.*.js` (1.45 MB) holds ~3,600 module observations → the **charting core**.

---

## 2. Page shell [O]

- `<html data-theme="light|dark">` from cookie `theme`; `<body class="chart-page unselectable">`.
- Body contains only a loader (`div.loading-indicator > .tv-space-loader`) + aria-live regions. **All UI is built by JS.**
- Load order: 17 CSS → `runtime.js` (webpack) → `en.*.js` (i18n) → ~40 shared chunks → `main_chart.js` (entry).
- Global config on `window`: `WEBSOCKET_HOST`, `WEBSOCKET_PRO_HOST`, `PINE_URL`, `SS_HOST`, `TELEMETRY_HOSTS`, `initData{defSymbol, defInterval, chart_id, uid, theme, settings{…}}`, `user`, `is_authenticated`, `featureToggleState`, `__initialEnabledFeaturesets=['tv_production', …]`.

### Layout engine (`ChartAreaResizer`, 38704) [O]
Areas: `left, tradingpanel, right, top, bottom, center, topleft, extratop, analysis`, positioned absolutely in px.
Constants: `MinChartHeight=300`, `MinChartWidth=300`, `DefaultOffset=4` (gap), `ThinOffset=1`.
Small screen (≤567w or ≤445h) → only `center, top, left, topleft, extratop, analysis`.

| Area | Content | Size |
|---|---|---|
| top | header toolbar (symbol, interval, chart type, indicators, layout, save) | 38 px [O via `.topLeftButton{height:38px;width:52px}`] |
| left | drawing toolbar | 52 px |
| topleft | corner cell | 52×38 |
| right | widgetbar (watchlist, alerts, news, …) | [U] |
| bottom | Pine editor / screener / strategy tester / trading panel | resizable |
| center | chart (panes) | min 300×300 |

### Theme [O] (`31427.css`)
| Token | Light | Dark |
|---|---|---|
| page bg `--color-chart-page-bg` | `#ebebeb` | `#222` |
| pane bg `--color-pane-bg` | `#fff` | `#000` |
| up candle (minty-green-500) | `#089981` | `#089981` |
| down candle (ripe-red-500) | `#f23645` | `#f23645` |
| accent (tv-blue-500) | `#2962ff` | `#2962ff` |
| wick | `#737375` | — |
Font: `-apple-system, BlinkMacSystemFont, "Trebuchet MS", Roboto, Ubuntu, sans-serif`, `font-feature-settings: "tnum","lnum"`; UI 13–14 px.

---

## 3. Realtime protocol [O unless marked]

### 3.1 Transport
`wss://data.tradingview.com/socket.io/websocket?from=chart/&date=<BUILD_TIME>&type=chart&auth=sessionid`
(pro users → `prodata.tradingview.com`; reconnect every 5 s; HTTPS `/ping` latency probe; idle timeout → code 4000).

Framing (socket.io-like, inline in chart.html):
```
~m~<len>~m~<payload>       // several packets may be concatenated in one frame
payload = ~h~<n>           // heartbeat → echo back unchanged
        | ~j~<json>        // JSON
        | <raw string>
```
First packet = hello JSON (`studies_metadata_hash`, `timestampMs`, …) stored as `sessionid`.

### 3.2 Application messages
Envelope: `{"m":"<method>","p":[<sessionId>, ...args]}` (76108 `prepareEncodeMessage`).
Session ids: chart `cs_<rand12>`, quote `qs_<rand12>`, series `sds_N`, symbol `sds_sym_N`.

Startup sequence:
```
→ set_auth_token   [token]               (token from POST /quote_token/, guest = anonymous token)
→ set_locale       ["en","US"]
→ chart_create_session [cs, false]
→ switch_timezone  [cs, "Etc/UTC"]
→ resolve_symbol   [cs, "sds_sym_1", "={\"symbol\":\"NASDAQ:AAPL\",\"adjustment\":\"splits\"}"]
→ create_series    [cs, "sds_1", "s1", "sds_sym_1", "1D", 300, ""]
→ quote_create_session [qs]; quote_set_fields [qs, "lp","ch","chp",...]; quote_add_symbols [qs, "NASDAQ:AAPL"]
→ create_study     [cs, "st1", "st1", "sds_1", "Volume@tv-basicstudies-1", {inputs}]
```
Other client methods: `modify_series, remove_series, request_more_data[cs,sds,n], request_more_tickmarks, get_first_bar_time, modify_study, remove_study, create/modify/remove_pointset, quote_remove_symbols, quote_fast_symbols, quote_hibernate_all, depth_* , replay_* , set_data_quality, request_studies_metadata, chart_delete_session`.

Server → client:
| m | p | meaning |
|---|---|---|
| `symbol_resolved` | `[cs, sds_sym, {pro_name, ticker, full_name, pricescale, minmov, session, timezone, type, subsessions…}]` | symbol info |
| `timescale_update` | `[cs, {sds_1:{s:[{i,v:[t,o,h,l,c,v]}], t:"s1", lbs:{bar_close_time}}}, {index, zoffset, changes, marks:[[span,t,i]], index_diff}]` | history batch + time axis |
| `du` | `[cs, {sds_1:{s:[{i,v}], …}, st1:{st:[{i,v}], ns:{d,indexes}}}]` | realtime bar / study update |
| `series_loading` / `series_completed` | `[cs, sds_1, updateMode("streaming"…), turnaround]` | status |
| `study_loading` / `study_completed` / `study_error` | | |
| `qsd` | `[qs, {n:"EXCH:SYM", s:"ok", v:{lp, ch, chp, volume, bid, ask, …}}]` | quote |
| `quote_completed` | `[qs, symbol]` | |
| `series_error`, `symbol_error`, `critical_error`, `protocol_error` (`banned`, `slow client`…), `clear_data`, `series_timeframe` | | errors / control |
Values `|v| ≥ 1e100` = empty. Times = Unix seconds [I]. Non-series data can be pako-compressed (`dataCompressed`).

### 3.3 REST / services [O, from window.* + bundles]
| Purpose | Endpoint |
|---|---|
| WS auth token | `POST /quote_token/` |
| Layout storage | `charts-storage.tradingview.com/charts-storage` (+ SSE `/layout/{uid}/subscribe`) |
| Settings sync | `POST /savesettings/` (FormData `delta`) |
| Watchlists | `/api/v1/symbols_list/{custom,all,active}/…` |
| Symbol search | `symbol-search.tradingview.com` (lazy chunk 83775, path [U]) |
| Pine scripts | `pine-facade.tradingview.com/pine-facade` |
| Alerts | `pricealerts.tradingview.com` |
| Logos | `s3-symbol-logo.tradingview.com/{logoid}.svg` |
| Screener | `scanner.tradingview.com`, `scanner-backend…/enum/ordered` |
| News / calendar | `news-mediator…`, `economic-calendar…`, `notifications…/news/channel` |
| Telemetry | `telemetry.tradingview.com/{free,pro,…}` |

---

## 4. Front-end architecture

### 4.1 Webpack runtime (`runtime.b56d238530b430fb6cbe.js`) [O]
- Global chunk registry `self.webpackChunktradingview`. Script loader: `crossOrigin="anonymous"`, 120 s timeout, `ChunkLoadError`; retry wrapper (2 retries, backoff `c*c*1000` ms, waits for the `online` event).
- Public path: `WEBPACK_PUBLIC_PATH` or `currentScript.src` → `https://static.tradingview.com/static/bundles/`.
- Filenames: `({id:name}[id]||id) + "." + {id:hash}[id] + ".js"`; language chunks `__LANG__.<id>.<hash>.js` with `__LANG__` → `window.language`.
- Lazy chunks: ~1,700–1,800 JS [I, estimated] + ~800 language chunks + CSS chunks (`miniCssF`). REA counted 1,728 `dynamic-import` references and 519 distinct chunk nodes in the loaded code.
- Prefetch groups, e.g. widgetbar (56382) → `[84693,58254,21796,83073,50345,47278,71319]`.

Notable named lazy chunks [O]:
| Area | Chunks (id) |
|---|---|
| Line tools | `line-tool-trend-line`(74409), `line-tool-fib-retracement`(24137), `line-tool-rectangle`(33124), `line-tool-risk-reward`(25648), `line-tool-parallel-channel`(46250), `line-tool-elliott`(74570), `line-tool-text-note`(5917), `lt-pane-views`(81495) |
| Toolbars | `drawing-toolbar`(20889), `full-toolset`(23921), `widgetbar`(56382), `bottom-widgetbar`(23294), `top-left-button`(52944), `chart-bottom-toolbar`(55381) |
| Studies | `study-search-dialog`(53112), `study-market`(46439), `studies`(47538), `study-metainfo-repository`(33833), `study-pane-views`(91668), `volume-footprint-study`(12227), `svp-study`(15196), `series-pane-views`(88358) |
| Pine | `pine-editor-bottom`(7731), `pine-dialog`(13982), `pine.monarch.v3…v6`, `bootstrap-monaco`(38333), `lsp.worker`(84692) |
| Search / watchlist | `symbol-search-api`(83775), `global-search-dialog`(38456), `watchlist-dialog`(13321) |
| Alerts | `alerts-collection`(71319), `invoke-alert-editor`(70532), `chart-alerts-facade`(38442), `alerts-rest-api`(30946) |
| Layouts | `load-chart-dialog`(24453), `create-layout-dialog`(5199), `chart-export-dialog`(71753) |
| Other | `themes`(6425), `object-tree-panel`(78162), `data-window-widget`(34033), `replay`(54630), `trading`(55214), `chart-api-mock`(14293), `timer.worker`(84206) |

### 4.2 Startup sequence (`main_chart.*.js`) [O]
1. `addPerfMark("main_chart.ExecuteStart")`, `registerSiteSymbolListBackend(getChartApi())`.
2. `updateInitData()` → `getInitData()`; `readOnly`/`error` → `createChartPageDegradation`.
3. Layout scaffold: `new Root(window, !isAnyMobile)` → `allocate()` gives resizer bridges (top/left/right/bottom/chart) → split-panels grid → `WorkspacePageLayout` registered as `PAGE_LAYOUT_SERVICE`.
4. `new ChartWidgetCollection({resizerBridge, content, readOnly, widgetOptions:{defSymbol, defInterval, crossHair, timeScale, legendWidgetEnabled, addVolume:true}})`.
5. Services registered (`registerService`): alerts, Pine editor API, `StudySearchDialogRenderer` (`window.studyMarket`), symbol linking, `window._exposed_chartWidgetCollection`, `setTheme`/`restoreTheme`.
6. `new ChartSaver(collection, {saveLoad})`, then `new TradingViewApi({chartApiInstance, chartWidgetCollection, saveLoad, studyMarket})`.
7. Lazy bootloaders (`ChunkLoader` subclasses): top-left button, drawing toolbar, right widgetbar (width from `sessionThenTvSettings`), bottom widgetbar (Pine editor / trading / replay tabs), footer.
8. Once the first chart widget is initialized and `mainSeries().dataEvents().completed()` fires, `.loading-indicator` is removed.
9. `beforeunload` guard (`hasChanges()`), offline bar, `addPerfMark("main_chart.ExecuteEnd")`.

Object hierarchy: `ChartWidgetCollection` → `ChartWidget` → `ChartUndoModel` (`model()`) → `ChartModel` (`model().model()`). `ChartApi` comes from `getChartApi()`; it wraps `TVChartApi` (76108) over `WSBackendConnection`.

### 4.3 Charting core — `2958.*.js` (1.45 MB) [O]
- **ChartWidgetCollection** (module 285230): multi-chart layouts, `setChartLayoutWithUndo`, screenshots `images()`, interval/symbol sync, `lineToolsSynchronizer`.
- **ChartWidget** (module 104529): DOM `chart-container-border > chart-widget > tooltip-wrapper + table.chart-markup-table`; wheel and kinetic scroll; `ChartHotkeysListener`; study insertion.
- **PaneWidget**: table cell `.pane` with 2 canvases (main + top, `data-name="pane-canvas"`); paint loop with `InvalidationLevel.Cursor / Light / Full`; legend widget; pane controls.
- **PriceAxisWidget** (`.price-axis`, currency/unit labels, scale-mode buttons), **TimeAxisWidget** (`.time-axis`), pane separator (resizes the pane `stretchFactor`).
- **Model**: `ChartModel` (`movePane`, `crosshairSource`, `listUserStudies`), price-scale placement (`left` / `right` / `overlay`), `Series`, `TimeScaleVisibleRange`, `StudyStub`.
- **Line tools**: registry + lazy loader `setLineToolLoader`, `LineToolsSynchronizer`, clipboard support.
- **Undo**: `UndoStack`, `SetWatchedValueUndoCommand`, `MoveSourceUndoCommand`, `UnmergeUpUndoCommand`.
- **Workers**: `Timer worker` (84206); gzip worker (59630, from 19787). `sessionStorage` is used.
- **Telemetry**: FPS and draw-time aggregators.

### 4.4 Subsystems map [O]
| Subsystem | Bundles | Key evidence |
|---|---|---|
| Canvas binding | 21485, 98994 | `CanvasRenderingTarget2D`, `bindCanvasElementBitmapSizeTo`, `ResizeObserver({box:"device-pixel-content-box"})`, `getCanvasDevicePixelRatio`, `TextWidthCache` (fancy-canvas style [I]) |
| Panes / axes / crosshair | 2958 | `chart-markup-table`, `pane`, `price-axis`, `time-axis`, `crosshairSource()` |
| Drawing tools | 25597, 2958, `line-tool-*` | `LineToolTrendLine`, `LineToolFibRetracement`, `LineAnchorRenderer` |
| Studies | 4187, 2958, 25597, 19787 | `Volume@tv-basicstudies`, `STD;…`, `PivotPointsStandard@…` |
| Pine | 14969, 98994 + Monaco (lazy) | `getPineFacadeUrl()`, `translateScriptAsync`, `saveNew` |
| Symbol search | 61635, 38704 | `SymbolSearchKeyPressHandler` (opens on any keypress), `createChartSymbolSearchDialogOpener` |
| Watchlist | 61635, main_chart | `configureStore` + `symbolListRepositorySaga`, `SYMBOL_LIST_SERVICE` |
| Alerts | main_chart + lazy | `bindAlertsToChartWidgetCollection`, `getChartAlertsFacade`, `ALERT_EDITOR_SERVICE` |
| Header toolbar | main_chart | `header-toolbar-symbol-search / -intervals / -indicators / -save-load / -undo-redo` |
| Layout save/load | 2958, 19787, 38704 | `/charts-storage/layout/${uid}/subscribe`, `/chart/${url}/json/`, `/api/v1/study-templates/`, `/save-drawing-template/`, `LoadChartDialogRenderer` |
| Theme | 35063, main_chart, CSS | `getStdChartTheme`, `StdTheme.Light/Dark`, `THEMES_PROVIDER_SERVICE` |
| i18n | `en.*.js`, runtime | module maps of strings `e.exports=["…"]`, `_plural` rules |
| Hotkeys | 2958, main_chart | `ChartHotkeysListener`, `initWidgetBarHotkeyActions` |
| Undo/redo | 2958 | `UndoStack`, `ChartUndoModel` |

### 4.5 Framework and state [O]
- **React 18.2.0** (react-dom in 14041, react in 69540) renders only the UI shell: dialogs, toolbars, menus — mounted by lazy `Renderer` / `Bootloader` classes. **The chart is imperative TypeScript on Canvas 2D, not React** [I, strongly supported].
- State: custom observables `WatchedValue` (`subscribe`, `callWithLast`, `spawn`) + `Delegate` events; service locator `registerService` / `service`; Redux-style stores with sagas for watchlists and chats.
- CSS: CSS Modules with `name-<8-char hash>` class names (`container-XpK1dKBC`) + unhashed structural classes (`pane`, `price-axis`, `chart-markup-table`); theming through CSS variables + `[data-theme]` / `theme-dark`.

### 4.6 Data flow (summary)
```
WSBackendConnection (chart.html, ~m~ framing)
   └─ TVChartApi (76108: {m,p}, sessions cs_/qs_, dispatch)
        └─ ChartSession / SeriesSource (38704, 84989: create_series, du, timescale_update)
             └─ ChartModel (2958: Series, Studies, LineTools, PriceScales, TimeScale)
                  └─ ChartUndoModel → ChartWidget → PaneWidget canvases (rAF paint, invalidation levels)
React UI (header, toolbars, dialogs) ↔ services (registerService) ↔ ChartWidgetCollection
```

---

## 5. Default series styling [O, 35063]
```js
candleStyle: { upColor:"#089981", downColor:"#f23645", borderUpColor:"#089981", borderDownColor:"#f23645",
               wickUpColor:"#089981", wickDownColor:"#f23645", wickColor:"#737375", borderColor:"#378658" }
prevClosePriceLineColor:"#555555", sessBreaks:"#4985e7"
```

---

## 6. Open gaps
- 519 lazy chunks not captured (symbol-search API, alerts, Pine editor, screener, drawing-tool implementations, backtesting).
- No live WS capture → numeric field order and `create_series` argument meanings are inferred.
- Closing these: open the page in Chrome with `--remote-debugging-port=9222`, then REA `list_browser_targets` + `observe_web_session` / `capture_browser_scenario`, or save a HAR and run `inspect_web_network_capture`.

---

## 7. Reconstruction blueprint (clean-room "TradingView-like" app)

### Stack
- **Front-end**: TypeScript + Vite + React (UI shell, dialogs) — chart engine in plain TS on Canvas 2D (TradingView uses this split: framework UI + custom canvas engine).
- Chart engine options: (a) own engine following §7.2, or (b) `lightweight-charts` (Apache-2.0, by TradingView) as rendering base.
- **Backend**: Node.js (Fastify) + `ws` WebSocket server implementing the protocol of §3 with own data (Binance/Alpaca/Polygon/CSV feeds).
- **Storage**: SQLite/PostgreSQL for layouts, watchlists, alerts, settings.

### 7.1 Modules
```
/server
  ws/framing.ts          ~m~len~m~ encode/decode, ~h~ heartbeat
  ws/session.ts          chart sessions (cs_), quote sessions (qs_)
  ws/handlers/*.ts       resolve_symbol, create_series, modify_series, request_more_data, create_study, quote_*
  data/feeds/*.ts        exchange adapters → OHLCV bars, aggregation by resolution
  studies/*.ts           server-side indicators (Volume, MA, RSI, MACD, BB…)
  rest/                  /quote_token, /charts-storage, /savesettings, /symbols_list, /symbol_search
/web
  core/ws-connection.ts  WSBackendConnection clone (reconnect, queue, ping)
  core/chart-api.ts      TVChartApi clone (sessions, request ids, dispatch)
  engine/                model (panes, sources, price/time scales), renderers, crosshair, hit-test
  engine/series/         candles, bars, line, area, heikin-ashi, renko…
  engine/linetools/      trend line, ray, fib, rectangle, text…
  engine/studies/        client-side study renderers
  ui/layout/             ChartAreaResizer (areas, 4px gaps, min 300×300)
  ui/header/             symbol, interval, chart-type, indicators, undo/redo, save
  ui/left-toolbar/       drawing tools
  ui/widgetbar/          watchlist, details, alerts, news
  ui/bottom/             pine editor, strategy tester, screener
  theme/                 CSS variables of §2
  i18n/
```

### 7.2 Engine design (mirrors observed concepts)
- ChartModel → Panes[] → DataSources (MainSeries, Studies, LineTools) → PriceScale per side; one shared TimeScale (bar index ↔ time via `timescale_update` marks/index).
- Render loop on `requestAnimationFrame`, layered canvases (background / main / top-crosshair), `devicePixelRatio` scaling.
- Undo/redo command stack; hotkeys; layout autosave (feature flag `chart_autosave_5min`).

### 7.3 Phases
1. WS server + framing + one feed + `resolve_symbol`/`create_series`/`du` → candlestick chart with realtime updates.
2. Layout shell (header/left/right/bottom), themes, symbol search, intervals, chart types.
3. Indicators (create_study) + drawing tools + undo/redo.
4. Watchlist/quotes (`qs_`), alerts, layout save/load, multi-chart layouts.
5. Script language (Pine-like DSL) + strategy tester, replay (`replay_*`).
