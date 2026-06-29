import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";

// 1. DOM globals must exist before Studio.js mounts.
const win = new Window({url: "http://localhost/"});
globalThis.window = win;
globalThis.document = win.document;
if (!globalThis.performance) globalThis.performance = { now: () => Date.now() };

// 2. Enable native Node fake timers BEFORE importing time-dependent modules.
// This ensures lite-time binds to the mocked setTimeout and Date.now, and
// explicitly omits 'clearTimeout' to avoid the ERR_INVALID_ARG_VALUE error.
mock.timers.enable({ apis: ['setTimeout', 'Date'] });

const { signal, computed, effect, dispose } = await import("@zakkster/lite-signal");
const { mount } = await import("../Studio.js");

const num = (s) => parseInt(String(s).replace(/[^0-9-]/g, ""), 10);

function buildGraph() {
    const s = signal(0);
    const c = computed(() => s() + 1);
    let sink = 0;
    const stop = effect(() => {
        sink = c() * 2;
    });
    return {s, c, stop};
}

test("studio 1.2.0: allocation panel mounts and is fed by watchAllocations", async () => {
    const {s} = buildGraph();
    const ui = mount([s], {title: "alloc-test", cadenceMs: 1000});

    const panel = document.querySelector('[data-panel="allocation"]');
    assert.ok(panel, "allocation panel is mounted in the side stack");
    assert.ok(panel.querySelector('[data-series="alloc"]'), "svg chart exists");

    // 3. Advance the mocked clock past the 1000ms sample boundary
    mock.timers.tick(1100);

    // 4. Yield to the event loop so lite-signal can flush its DOM writes synchronously
    await new Promise((r) => setImmediate(r));

    const allocV = panel.querySelector('[data-k="alloc"]').textContent;
    const poolV = panel.querySelector('[data-k="pool"]').textContent;
    const recV = panel.querySelector('[data-k="rec"]').textContent;

    assert.ok(num(recV) >= 0, "recompute tracked (got " + recV + ")");
    assert.equal(allocV, "0", "steady: node-alloc delta is flat at 0");
    assert.equal(poolV, "0", "steady: pool-growth delta is flat at 0");
    assert.ok(
        panel.querySelector('[data-series="recompute"]').getAttribute("points").length > 0,
        "work trace drew points",
    );

    // ---- CHURN: create + dispose nodes -> alloc spikes, pool stays 0 ----
    for (let i = 0; i < 16; i++) {
        const z = computed(() => 0);
        dispose(z);
    }

    // Advance the clock again for the next sample
    mock.timers.tick(1100);

    // Yield again before reading the updated DOM
    await new Promise((r) => setImmediate(r));

    const allocV2 = panel.querySelector('[data-k="alloc"]').textContent;
    const poolV2 = panel.querySelector('[data-k="pool"]').textContent;
    assert.ok(num(allocV2) > 0, "churn: node-alloc delta spiked (was " + allocV2 + ")");
    assert.equal(poolV2, "0", "churn: pool-growth delta still 0 (pool absorbs the churn)");
    assert.ok(
        panel.querySelector('[data-series="alloc"]').getAttribute("points").length > 0,
        "alloc trace drew points",
    );
    assert.match(
        panel.querySelector('[data-k="totals"]').textContent,
        /alloc .* grow .* nodes/,
        "totals line shows cumulative alloc / grow / nodes",
    );

    // Flush any pending watchGraph microtasks before tearing down
    await new Promise((r) => setImmediate(r));

    ui.unmount();
    assert.equal(document.querySelector(".lite-studio"), null, "unmounts cleanly");
});