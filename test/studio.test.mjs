// @zakkster/lite-studio -- test suite (node:test + happy-dom)
//
// Verifies the end-to-end chain on the 1.2 stack: studio 1.1 (this build) renders
// what devtools 1.1 reports off signal 1.2. Drives ticks manually via the returned
// controller (cadence set absurdly high so the auto-poll never fires), and always
// unmounts so the process exits promptly.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

// happy-dom globals must exist before Studio.js touches `document` at mount time.
const window = new Window();
globalThis.window = window;
globalThis.document = window.document;
if (!globalThis.performance) globalThis.performance = { now: () => Date.now() };

const { mount } = await import("../Studio.js");
const { signal, computed, effect, dispose, stats } = await import("@zakkster/lite-signal");

test("studio renders the DAG and reflects diff-driven structural churn", () => {
    const a = signal(1);
    const c = computed(() => a() * 2);
    const e = effect(() => c());          // graph: a -> c -> e

    const studio = mount([a], { cadenceMs: 1_000_000, title: "test" });
    try {
        studio.refresh();                 // deterministic tick (no auto-cadence)

        const root = document.querySelector(".lite-studio");
        assert.ok(root, "studio root element mounted");

        const before = document.querySelectorAll(".ls-node").length;
        assert.ok(before >= 3, "rendered a, c, e (>=3 nodes); got " + before);

        // structural change: a second computed/effect now observe `a`
        const c2 = computed(() => a() + 100);
        const e2 = effect(() => c2());
        studio.refresh();

        const after = document.querySelectorAll(".ls-node").length;
        assert.ok(after > before, "new nodes rendered after a structural change (" + before + " -> " + after + ")");

        // the 1.1 churn highlight: freshly-added nodes carry the flash class (set
        // synchronously by the diff-driven flash, before the 620ms removal timer).
        const flashed = document.querySelectorAll(".ls-node.flash").length;
        assert.ok(flashed >= 1, "added nodes flash via the diff-driven churn highlight; got " + flashed);

        dispose(e2);
    } finally {
        studio.unmount();                 // stops the cadence so the loop can drain
        try { window.happyDOM?.abort?.(); } catch (_) {}
    }
});

test("mount adds zero nodes to the graph it inspects (non-self-instrumenting)", () => {
    const a = signal(0);
    const before = stats().activeNodes;
    const studio = mount([a], { cadenceMs: 1_000_000 });
    try {
        studio.refresh();
        const after = stats().activeNodes;
        assert.equal(after, before, "studio must not create any signals/computeds/effects");
    } finally {
        studio.unmount();
        try { window.happyDOM?.abort?.(); } catch (_) {}
    }
});
