# @zakkster/lite-studio

[![npm version](https://img.shields.io/npm/v/@zakkster/lite-studio.svg?style=for-the-badge&color=latest)](https://www.npmjs.com/package/@zakkster/lite-studio)
![Zero-GC](https://img.shields.io/badge/Zero--GC-Hot%20path-00C853?style=for-the-badge&logo=leaf&logoColor=white)
[![sponsor](https://img.shields.io/badge/sponsor-PeshoVurtoleta-ea4aaa.svg?logo=github)](https://github.com/sponsors/PeshoVurtoleta)
[![npm bundle size](https://img.shields.io/bundlephobia/minzip/@zakkster/lite-studio?style=for-the-badge)](https://bundlephobia.com/result?p=@zakkster/lite-studio)
[![npm downloads](https://img.shields.io/npm/dm/@zakkster/lite-studio?style=for-the-badge&color=blue)](https://www.npmjs.com/package/@zakkster/lite-studio)
[![npm total downloads](https://img.shields.io/npm/dt/@zakkster/lite-studio?style=for-the-badge&color=blue)](https://www.npmjs.com/package/@zakkster/lite-studio)
[![types](https://img.shields.io/badge/types-included-blue.svg)](./Studio.d.ts)
![Dependencies](https://img.shields.io/badge/runtime%20deps-0-brightgreen?style=flat-square)
[![license](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)

An **in-page visual debugger** for [`@zakkster/lite-signal`](https://www.npmjs.com/package/@zakkster/lite-signal) reactive graphs. Mount it with a root handle and get a live, layered graph view, a node inspector, engine stats, a lifecycle log, and one-click DOT export -- rendered as an SVG overlay you drag around your running app.

```js
import { signal, computed, effect } from "@zakkster/lite-signal";
import { mount } from "@zakkster/lite-studio";

const price = signal(100);
const qty = signal(2);
const total = computed(() => price() * qty());
effect(() => console.log("total:", total()));

const studio = mount([price, qty]);   // a panel appears; the graph is live
// ... later
studio.unmount();
```

## It is a consumer, and it is a ghost

lite-studio computes nothing about the graph itself. It is a pure **consumer of [`@zakkster/lite-devtools`](https://www.npmjs.com/package/@zakkster/lite-devtools)** -- devtools walks and inspects the graph (the mechanism), studio renders and lets you interact with it (the UI). Layers:

```mermaid
flowchart LR
  SIG["@zakkster/lite-signal<br/>(reactive engine + introspection)"] --> DT["@zakkster/lite-devtools<br/>(graph / inspect / monitor / track / toDot)"]
  DT --> ST["@zakkster/lite-studio<br/>(SVG panel: graph view, inspector, stats, log)"]
  TIME["@zakkster/lite-time<br/>(every -> poll cadence)"] --> ST
```

And it is **non-self-instrumenting**: studio holds all of its own state in plain variables and updates the DOM imperatively. It never creates a `signal`, `computed`, or `effect`, so it adds **zero** nodes and zero observers to the very graph it is inspecting. (A debugger that instrumented itself would inflate `activeNodes` and trip `leakWatch`.) Every read goes through devtools' non-perturbing, `peek`-based descriptor APIs.

## Install

studio has **no runtime dependencies of its own**; it has peers:

```sh
npm install @zakkster/lite-studio @zakkster/lite-devtools @zakkster/lite-time @zakkster/lite-signal
```

ESM only. Browser-only at runtime (it renders into the DOM); the data layer is tested headless with happy-dom.

## What you see

- **Graph view** -- a layered DAG, sources on the left flowing to observers on the right. Signals are ellipses, computeds boxes, effects diamonds, colour-coded by kind, each showing its live value. Each node group also carries `data-id` and `data-kind` attributes (e.g. `.ls-node[data-id="7"][data-kind="computed"]`), so downstream tooling -- screenshot diffs, custom CSS, integration tests -- can target a specific node by its stable engine id. The layout is **stable**: it is recomputed only when the node/edge set changes; a value flipping from `true` to `false` updates the label in place and flashes the node, so the graph never jumps under you. Newly-added nodes flash too: each tick diffs the previous graph via devtools' `diff()` (1.1), so a fresh computed or effect appearing pulses just like a value change. Large graphs scroll (`overflow: auto`).
- **Inspector** -- click any node for its kind / id / value / observed flag, plus its dependencies and observers as chips you can click to walk the graph.
- **Engine stats** -- the live `monitor()` readout: signals, computeds, effects, active links, active nodes, pooled links.
- **Lifecycle log** -- nodes appearing and disappearing as your app mounts and unmounts scopes, plus connect/disconnect transitions on the roots (via `track`).
- **Copy DOT** -- exports the current graph as Graphviz DOT (`toDot`) to your clipboard.

## API

```js
const studio = mount(roots, options?);
```

`roots` is a handle or array of handles to walk from. `options`: `cadenceMs` (structural poll interval, default 300) and `title`. Returns a controller:

- `studio.refresh()` -- re-read the graph immediately (relayout only if the structure changed).
- `studio.select(id)` -- select a node by its stable id, or `null` to clear.
- `studio.unmount()` -- remove the panel, stop the cadence, and dispose listeners. Idempotent.

## How updates work

studio polls `monitor()`/`graph()` on a `lite-time` cadence (~300ms by default -- the same drift-corrected authority devtools uses, which stays out of the graph it measures). On each tick it compares the discovered node/edge set to the last one: only a **structural** change triggers a relayout and redraw; otherwise values are refreshed in place with a flash. As of 1.1 the tick also runs devtools' `diff()` against the previous snapshot, so freshly-added nodes flash on entry -- and the same `diff` surfaces owner-cascade disposals on the lite-signal 1.2 owner-tree engine. No synchronous hooks are attached to your application's links.

## Scope

v1: the live layered graph view, inspector, stats, lifecycle log, Copy DOT, drag-to-move. Deliberately out of v1 (keeping it simple and bulletproof): pan/zoom (the graph scrolls instead) and force-directed layout. A Chrome DevTools extension panel is a possible future track that would reuse this exact renderer, fed bridged snapshots instead of live handles.

## License

MIT (c) Zahary Shinikchiev
