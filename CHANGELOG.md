# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.0] - 2026-06-29

### Added

- **Allocation panel.** A steady-state allocation oscilloscope that consumes
  devtools' `watchAllocations`: three sparklines -- op-5 recomputes, node
  allocations, pool growth -- plus a cumulative totals line. Flat at zero in
  steady state; the node-alloc trace spikes under create/dispose churn while the
  engine's free-list absorbs it (pool stays flat). Non-self-instrumenting like
  every other panel: it adds zero nodes to the graph it measures.

### Changed

- Peer dependency `@zakkster/lite-devtools` raised to `^1.2.0` (for
  `watchAllocations`). Through devtools 1.2's own peer this transitively requires
  `@zakkster/lite-signal >= 1.6.0-preview`.

### Notes

- Tests: 26 pass / 1 skipped under `node --test` (the skip is the `--expose-gc`
  heap-delta budget test; `npm run test:gc` runs it, 27/27). The allocation panel
  is covered by `test/04-allocation.test.mjs`, which drives sampling through a
  `lite-time` test double (records `every()` registrations, flushed via
  `__tickAll`) so the panel updates deterministically with no real timers.
- `mount()` is unchanged -- no new options or controller methods. The panel is
  always-on and samples at `max(cadenceMs, 1000)` ms.

## [1.1.0] - 2026-06-11

### Added

- **Diff-driven churn flash.** Each poll now diffs the previous `graph()` snapshot
  against the current one via devtools' new `diff()`, and freshly-added nodes flash
  the same way value changes already did -- so structural churn (a new computed/effect
  appearing) is as visible as a value update. Removals continue to be logged.
- **Event-driven update mode (lite-signal >= 1.2.1).** When the engine exposes
  `onGraphMutation`, studio drives structural updates via devtools' `watchGraph`
  (microtask-coalesced) instead of polling. The structural re-render happens exactly
  when the graph actually changed; the cadence is preserved at >= 1000ms for the
  `monitor()` stats refresh only. On 1.2.0 engines studio keeps the original poll
  behaviour (single code path for both consumers).
- **Leak sparkline.** A 60-sample SVG strip backed by devtools' `leakWatch`. Sampled
  once a second; line tints red on a suspected-growth sample. Plain SVG, imperative
  updates -- the panel stays out of the graph it measures.
- **`data-id` and `data-kind` attributes on rendered nodes.** Each SVG node group
  now carries `data-id="<engine id>"` and `data-kind="signal|computed|effect"`,
  making nodes queryable from downstream tooling (custom CSS, screenshot diffs,
  integration tests). Zero runtime cost; doesn't change the rendered shape.

### Fixed

- **`logRows` leak.** A plain `Array` was being pushed to on every structural-log
  entry but never read. Meanwhile the DOM evicted old log rows via `removeChild`
  (capped at 60), but `logRows` kept the references alive, so detached DOM nodes
  accumulated forever. Removed entirely. Regression test in
  `test/02-extras.test.mjs` greps the source to keep this from coming back silently.
- **`flashTimers` leak.** Timeout handle entries were never deleted from the Map
  when the `setTimeout` callback fired. Over a long session with many flashed
  nodes the Map kept dead handles indefinitely. Fix: the callback now calls
  `flashTimers.delete(id)` as its first line. Regression test bounds the Map's
  steady-state size.
- **`renderStats` rebuild churn.** The cadence tick was clearing `innerHTML` on
  the stats panel and rebuilding 12 DOM nodes per tick (~800 B). Pre-built the
  6 key/value rows once at mount time; the tick now updates `textContent` on
  cached value-span refs. Steady-state per-refresh allocation on a 21-node
  graph is now ~300-2000 B/tick (was ~3 KB/tick); pinned by
  `test/02-extras.test.mjs` at a 4 KB ceiling.

### Changed

- Peer dependency `@zakkster/lite-devtools` raised to `^1.1.0` (for `diff`,
  `watchGraph`, `leakWatch`, `capabilities`).
- Verified end-to-end against the `@zakkster/lite-signal` 1.2.1 engine via a
  happy-dom test (mount -> render -> structural change -> churn flash). lite-studio
  remains non-self-instrumenting: it still creates zero signals/computeds/effects, so
  it adds nothing to the graph it inspects (asserted in
  `test/02-extras.test.mjs: ghost contract`).

### Test suite

Restructured into three themed files:

| File | Tests | Coverage |
|---|---:|---|
| `01-core.test.mjs`                         |  2 | DAG render + diff-driven churn flash, non-self-instrumenting ghost contract |
| `02-extras.test.mjs`                       | 10 | logRows / flashTimers / renderStats regressions, ghost contract (stats unchanged), per-tick heap-delta budget, drag idempotency, empty-roots, unmount idempotency |
| `03-event-driven-and-interactive.test.mjs` | 12 | event-driven push mode (>= 1.2.1), leak sparkline DOM, `select(id)` + node-click flow, Copy DOT without clipboard, lifecycle log feed, post-unmount safety on refresh/select, non-DOM mount error |

`npm test` runs 23/24 (1 skip: `--expose-gc` heap test). `npm run test:gc`
engages the heap-delta test and runs the full 24/24.

## [1.0.0] - 2026-06-04

### Added

- `mount(roots, options?)` -- mount an in-page visual debugger for a lite-signal
  reactive graph and return a controller `{ refresh, select, unmount }`.
- Live **graph view**: a layered DAG (sources left, observers right) rendered as SVG.
  Signals are ellipses, computeds boxes, effects diamonds, colour-coded by kind, each
  showing its live value. Layout is recomputed only when the node/edge set changes;
  value changes update the label in place and flash the node, so the graph never jumps.
  Large graphs scroll via `overflow: auto`.
- **Inspector**: click a node for kind / id / value / observed, plus its dependencies
  and observers as clickable chips that navigate the graph.
- **Engine stats**: live `monitor()` readout (signals, computeds, effects, active links,
  active nodes, pooled links).
- **Lifecycle log**: nodes appearing/disappearing across ticks, plus connect/disconnect
  transitions on the roots via `track()`.
- **Copy DOT**: exports the current graph as Graphviz DOT (`toDot`) to the clipboard.
- Draggable panel; `select(id)` and `refresh()` on the controller; idempotent `unmount()`.

### Notes

- Pure consumer of `@zakkster/lite-devtools` -- it does not walk or inspect the graph
  itself, it renders what devtools reports.
- Non-self-instrumenting: studio holds all state in plain variables and updates the DOM
  imperatively. It never creates a signal/computed/effect, so it adds zero nodes and
  zero observers to the graph it inspects (no `activeNodes` inflation, no `leakWatch`
  false positives).
- Structure is polled on a `@zakkster/lite-time` `every` cadence (~300ms); relayout is
  gated on structural change only.
- Peer dependencies: `@zakkster/lite-devtools` `^1.0.0`, `@zakkster/lite-time` `^1.0.0`
  (lite-signal arrives transitively). No runtime dependencies of its own. ESM only.
- Out of v1 by design: pan/zoom (the graph scrolls) and force-directed layout.

[1.0.0]: https://github.com/PeshoVurtoleta/lite-studio/releases/tag/v1.0.0
