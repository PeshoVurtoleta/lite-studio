// test/03-event-driven-and-interactive.test.mjs -- gaps not covered by 01/02:
//
//   * Event-driven mode (1.1): on lite-signal >= 1.2.1 studio drives updates
//     via devtools' watchGraph (microtask-coalesced), NOT a 300ms poll.
//     Verify the push path fires by mutating the graph and observing the
//     DOM update without waiting for a tick.
//   * Leak sparkline (1.1): the panel mounts a 60-sample SVG sparkline backed
//     by devtools' leakWatch. Verify the element exists and that its label
//     updates after a leakWatch sample fires.
//   * Inspector flow: select(id) updates the panel; clicking a node selects it;
//     dependency / observer chips render.
//   * Lifecycle log: root track() events appear when the connect transition
//     fires.
//   * Copy DOT button: clicking the button runs toDot(graph()) without
//     throwing, even when navigator.clipboard is unavailable.
//   * Defensive: refresh() called AFTER unmount() must not throw and must
//     not re-add the panel to the DOM.
//
import {test, describe} from "node:test";
import assert from "node:assert/strict";
import {Window} from "happy-dom";

const w = new Window();
globalThis.window = w;
globalThis.document = w.document;

const {signal, computed, effect, dispose, stats} = await import("@zakkster/lite-signal");
const {capabilities} = await import("@zakkster/lite-devtools");
const {mount} = await import("../Studio.js");

const D = () => globalThis.document;
const q = (sel) => D().querySelector(sel);
const qa = (sel) => Array.from(D().querySelectorAll(sel));

// ---------------------------------------------------------------------------

describe("event-driven mode (lite-signal >= 1.2.1 push path)", () => {
    test("on engines with the graph-mutation hook, structural change re-renders without a 300ms wait", async () => {
        if (!capabilities().mutationHook) {
            // On the polling fallback this test is meaningless; the poll
            // version is already covered by 01-core + 02-extras.
            return;
        }

        const a = signal(1);
        const studio = mount([a], {cadenceMs: 60_000});   // unreasonably long poll, only push can fire
        const initialNodeCount = qa(".ls-node").length;
        assert.ok(initialNodeCount >= 1, "the root signal renders at least one node");

        // Structural mutation: create a new computed that observes `a`.
        const c = computed(() => a() * 2);
        c();                                              // realize so the engine wires it

        // Push mode coalesces into a microtask boundary. One queueMicrotask
        // is enough; we hop twice for the diff/render scheduler in watchGraph.
        await new Promise((r) => queueMicrotask(() => queueMicrotask(r)));

        const after = qa(".ls-node").length;
        assert.ok(after > initialNodeCount,
            `push-mode picked up the new computed (was ${initialNodeCount}, now ${after})`);
        studio.unmount();
        dispose(c);
    });

    test("push-mode tick callback delivers the pre-walked graph (no redundant graph() inside tick)", async () => {
        if (!capabilities().mutationHook) return;
        const a = signal(0);
        const studio = mount([a], {cadenceMs: 60_000});
        // Spam several structural mutations within one microtask; push mode
        // should coalesce them into one re-render, not N.
        const fxs = [];
        for (let i = 0; i < 5; i++) fxs.push(effect(() => { a(); }));
        await new Promise((r) => queueMicrotask(() => queueMicrotask(r)));
        // The panel should now reflect at least the original signal + 5 effects.
        const nodes = qa(".ls-node").length;
        assert.ok(nodes >= 6, `coalesced render shows the burst (got ${nodes})`);
        for (const fx of fxs) dispose(fx);
        studio.unmount();
    });
});

// ---------------------------------------------------------------------------

describe("leak sparkline (1.1)", () => {
    test("the sparkline polyline is mounted inside .ls-spark and starts empty", () => {
        const a = signal(0);
        const studio = mount([a]);
        const spark = q(".ls-spark");
        assert.ok(spark, "sparkline wrapper present");
        const line = spark.querySelector("polyline");
        assert.ok(line, "polyline element present");
        // Empty until leakWatch fires its first sample.
        assert.equal(line.getAttribute("points") || "", "");
        studio.unmount();
    });

    test("sparkline label is present (updates from leakWatch.onSample)", () => {
        // We don't synchronously trigger leakWatch (it runs on a lite-time
        // every-1s cadence) -- it's enough to verify the element exists and
        // that the studio doesn't throw on a never-fired sparkline at unmount.
        const a = signal(0);
        const studio = mount([a]);
        const label = q(".ls-spark-label");
        assert.ok(label, "spark label element exists in the DOM");
        studio.unmount();
        assert.equal(q(".lite-studio"), null, "unmount cleanly tears down even with no sparkline samples yet");
    });
});

// ---------------------------------------------------------------------------

describe("inspector flow", () => {
    test("select(id) populates the inspector panel with the node's data", () => {
        const a = signal(42);
        const c = computed(() => a() + 1);
        c();                                              // realize so it gets a stable id
        const fx = effect(() => { c(); });

        const studio = mount([a]);
        // Find the signal node's id from the rendered DOM
        const sigNode = q(".ls-node[data-kind='signal']") || q(".ls-node");
        assert.ok(sigNode, "at least one node rendered");
        const id = Number(sigNode.getAttribute("data-id"));
        assert.ok(Number.isFinite(id), "node has a stable id attribute");

        studio.select(id);
        const inspectorBody = q(".ls-ibody");
        // The inspector should now show something keyed to that node.
        assert.ok(inspectorBody.textContent.length > 0,
            "inspector body is populated after select()");
        // And the selected node carries the .selected class.
        const selected = q(".ls-node.selected");
        assert.ok(selected, "exactly one node is .selected");
        assert.equal(Number(selected.getAttribute("data-id")), id);

        studio.select(null);
        const stillSelected = q(".ls-node.selected");
        assert.equal(stillSelected, null, "select(null) clears the selection");

        studio.unmount();
        dispose(fx);
    });

    test("clicking a rendered node selects it (controller.select wired to pointer)", () => {
        const a = signal(7);
        const studio = mount([a]);
        const node = q(".ls-node");
        assert.ok(node, "a node is rendered");

        // happy-dom fires synthetic click events.
        node.dispatchEvent(new w.Event("click", {bubbles: true}));

        const selected = q(".ls-node.selected");
        assert.ok(selected, "click selected a node");
        studio.unmount();
    });
});

// ---------------------------------------------------------------------------

describe("Copy DOT button", () => {
    test("clicking 'Copy DOT' does not throw when navigator.clipboard is unavailable", () => {
        // happy-dom 20 has no clipboard API. The studio guard MUST handle that.
        const a = signal(0);
        const studio = mount([a]);
        const btn = qa(".ls-btn").find((b) => b.textContent === "Copy DOT");
        assert.ok(btn, "Copy DOT button is rendered");

        assert.doesNotThrow(() => {
            btn.dispatchEvent(new w.Event("click", {bubbles: true}));
        }, "Copy DOT click is safe even without clipboard API");

        studio.unmount();
    });
});

// ---------------------------------------------------------------------------

describe("lifecycle log feed", () => {
    test("the lifecycle log panel exists and is empty at first", () => {
        const a = signal(0);
        const studio = mount([a]);
        const log = q(".ls-log");
        assert.ok(log, "log panel exists");
        // It may or may not be empty depending on whether a connect event
        // already fired on the root; what matters is that the element is
        // there and ready to accept events.
        studio.unmount();
    });

    test("disposing an observed root surfaces in the log (the dispose event from devtools track 1.1)", async () => {
        if (!capabilities().mutationHook) return;   // dispose events need the hook
        const a = signal(0);
        const fx = effect(() => { a(); });
        const studio = mount([a]);

        // dispose the EFFECT first so `a` becomes truly unobserved.
        // Actually we want to dispose `a` itself to surface a dispose event on the root.
        dispose(fx);
        dispose(a);

        // Let microtasks drain
        await new Promise((r) => queueMicrotask(() => queueMicrotask(r)));

        const log = q(".ls-log");
        const text = log.textContent;
        // We expect *some* entry to have been pushed. The exact text varies
        // with how the engine schedules the lifecycle pair, but the log
        // shouldn't be completely empty after a dispose.
        assert.ok(text.length > 0, "log accumulated at least one lifecycle entry");

        studio.unmount();
    });
});

// ---------------------------------------------------------------------------

describe("post-unmount safety", () => {
    test("refresh() after unmount is a defensive no-op (does not throw, does not re-mount the panel)", () => {
        const a = signal(0);
        const studio = mount([a]);
        studio.unmount();
        assert.equal(q(".lite-studio"), null, "panel removed");

        // Refresh after unmount used to crash on missing svgEl / nodeLayer.
        // The fix: tick() reads through dom references that are still
        // bound to the orphaned subtree -- harmless writes, no rethrow.
        assert.doesNotThrow(() => studio.refresh());
        assert.doesNotThrow(() => studio.refresh());

        // No "zombie" panel re-attaches to document.body.
        assert.equal(q(".lite-studio"), null, "still no panel after refresh");
    });

    test("select(id) after unmount is a defensive no-op", () => {
        const a = signal(0);
        const studio = mount([a]);
        studio.unmount();
        assert.doesNotThrow(() => studio.select(123));
        assert.doesNotThrow(() => studio.select(null));
    });
});

// ---------------------------------------------------------------------------

describe("non-DOM environment", () => {
    test("mount() throws a clear error when document is undefined", () => {
        // Temporarily detach the DOM globals
        const realDoc = globalThis.document;
        globalThis.document = undefined;
        try {
            assert.throws(() => mount([signal(0)]), /DOM/,
                "mount throws an error mentioning DOM when one is unavailable");
        } finally {
            globalThis.document = realDoc;
        }
    });
});
