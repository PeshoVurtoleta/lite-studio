// Type definitions for @zakkster/lite-studio v1.1
// Project: https://www.npmjs.com/package/@zakkster/lite-studio
// Definitions by: Zahary Shinikchiev
//
// In-page visual debugger for @zakkster/lite-signal reactive graphs.
// Pure consumer of @zakkster/lite-devtools: studio renders what devtools
// reports, and never instruments itself into the graph it observes.

import type {Signal, Computed} from "@zakkster/lite-signal";

/** Anything the engine returns: signal / computed handles, or an effect's dispose handle. */
export type Handle = Signal<unknown> | Computed<unknown> | (() => void);

/** Options for {@link mount}. */
export interface StudioOptions {
    /**
     * Poll interval in ms for detecting structural changes (default 300).
     *
     * On lite-signal >= 1.2.1 (engine exposes `onGraphMutation`) studio
     * switches to **event-driven** updates via devtools' `watchGraph`:
     * the panel re-renders exactly when the watched neighbourhood changed
     * (microtask-coalesced). In that mode this option still drives the
     * `monitor()` stats refresh -- but never below 1000ms, since stats
     * counters move on every recompute even when the graph shape is stable.
     *
     * On older engines (1.2.0) studio falls back to a `lite-time` polling
     * cadence at this interval. The behaviour is the same either way --
     * structural change relayouts, value change flashes in place.
     */
    cadenceMs?: number;
    /** Panel title shown in the header (default "lite-studio"). */
    title?: string;
}

/** Handle returned by {@link mount}. */
export interface StudioController {
    /** Remove the panel, stop the cadence + event listener, dispose lifecycle subscriptions. Idempotent. */
    unmount(): void;
    /** Force an immediate re-read of the graph (relayout only if the structure changed). */
    refresh(): void;
    /** Select a node by its stable id (or `null` to clear the selection). */
    select(id: number | null): void;
}

/**
 * Mount the in-page visual debugger. `roots` are lite-signal handles
 * (signal / computed / effect dispose handles) to walk the reactive graph
 * from. Renders a draggable SVG panel with:
 *   - layered DAG (sources left, observers right; signals = ellipse,
 *     computeds = box, effects = diamond)
 *   - inspector (click any node for kind / id / value / observed + chips)
 *   - engine stats (signals/computeds/effects/activeLinks/activeNodes/pooledLinks)
 *   - lifecycle log + leak sparkline (60 samples, red on suspected growth)
 *   - allocation panel (1.2): recompute / node-alloc / pool-growth sparklines,
 *     fed by devtools' watchAllocations at max(cadenceMs, 1000)ms
 *   - Copy DOT button (Graphviz export of the current graph)
 *
 * Requires a DOM at call time; throws otherwise.
 *
 * Non-self-instrumenting: studio creates zero signals/computeds/effects, so
 * mounting adds zero nodes and zero observers to the graph it inspects.
 * The cadence callback runs `monitor()` / `graph()` / `diff()` -- none of
 * those add edges to the engine.
 *
 * @example
 *   const studio = mount([rootSignal, anotherRoot]);
 *   // ... later
 *   studio.unmount();
 */
export function mount(
    roots: Handle | ReadonlyArray<Handle>,
    options?: StudioOptions,
): StudioController;
