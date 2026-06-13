// lite-studio demo -- a small reactive model that lite-studio inspects live.
// Imports resolve through the import map in index.html (CDN or ./vendor).
import { signal, computed, effect, dispose } from "@zakkster/lite-signal";
import { mount } from "@zakkster/lite-studio";

/* ----------------------------------------------------------------------------
 * The reactive model. This is the graph lite-studio will visualise:
 *   3 source signals -> 3 computeds -> 2 base effects, plus dynamic probes.
 * -------------------------------------------------------------------------- */
const freq = signal(440);    // Hz
const gain = signal(0.6);    // 0..1
const voices = signal(2);    // 1..6

const clipping = computed(() => gain() > 0.9);                       // boolean -> flips
const power = computed(() => Math.round(gain() * voices() * 100));   // number
const bandwidth = computed(() => freq() * voices());                 // number

const $ = (id) => document.getElementById(id);

// base effect 1: drive the derived readout cards
const rClip = $("r-clip"), rPower = $("r-power"), rBw = $("r-bw");
effect(() => {
    const clip = clipping();
    rClip.textContent = clip ? "CLIPPING" : "clean";
    rClip.className = "rv " + (clip ? "warn" : "ok");
    rPower.textContent = power();
    rBw.textContent = bandwidth().toLocaleString() + " Hz";
});

// base effect 2: mirror the source values + meters back into the controls
const fVal = $("freq-val"), gVal = $("gain-val"), vVal = $("voices-val");
const fBar = $("freq-bar"), gBar = $("gain-bar"), vBar = $("voices-bar");
const pct = (v, lo, hi) => Math.round(((v - lo) / (hi - lo)) * 100) + "%";
effect(() => {
    fVal.textContent = freq() + " Hz"; fBar.style.width = pct(freq(), 60, 2000);
    gVal.textContent = gain().toFixed(2); gBar.style.width = pct(gain(), 0, 1);
    vVal.textContent = voices(); vBar.style.width = pct(voices(), 1, 6);
});

/* ----------------------------------------------------------------------------
 * Dynamic probes -- each is a computed + an effect. Adding/removing them is a
 * STRUCTURAL change, so lite-studio re-flows the layout and logs the lifecycle.
 * -------------------------------------------------------------------------- */
const probes = [];
let probeSeq = 0;

function addProbe() {
    const k = ++probeSeq;
    const c = computed(() => bandwidth() + freq() + k);   // reads two upstream nodes
    const stop = effect(() => { c(); });                  // keeps c observed/alive
    probes.push({ c, stop });
    $("probe-count").textContent = probes.length;
}

function removeProbe() {
    const p = probes.pop();
    if (p) { p.stop(); dispose(p.c); }   // drop the effect node AND the computed node
    $("probe-count").textContent = probes.length;
}

/* ----------------------------------------------------------------------------
 * Controls. Plain click handlers that mutate the source signals.
 * -------------------------------------------------------------------------- */
const clampSet = (sig, v, lo, hi) => sig.set(Math.min(hi, Math.max(lo, v)));
const on = (id, fn) => $(id).addEventListener("click", fn);

on("freq-dn", () => clampSet(freq, freq() - 20, 60, 2000));
on("freq-up", () => clampSet(freq, freq() + 20, 60, 2000));
on("gain-dn", () => clampSet(gain, +(gain() - 0.1).toFixed(2), 0, 1));
on("gain-up", () => clampSet(gain, +(gain() + 0.1).toFixed(2), 0, 1));
on("voices-dn", () => clampSet(voices, voices() - 1, 1, 6));
on("voices-up", () => clampSet(voices, voices() + 1, 1, 6));
on("add-probe", addProbe);
on("remove-probe", removeProbe);

// pulse: ramp frequency a few times so values flash through the whole chain
on("pulse", () => {
    let n = 0;
    const id = setInterval(() => {
        clampSet(freq, 220 + Math.round(Math.random() * 660), 60, 2000);
        if (++n >= 8) clearInterval(id);
    }, 130);
});

/* ----------------------------------------------------------------------------
 * Mount lite-studio on the source signals. BFS from these discovers the whole
 * downstream graph (computeds, effects, every probe).
 * -------------------------------------------------------------------------- */
// Mount lite-studio on the source signals, with a reopen path. The panel's own
// Close button fully unmounts it (a dev tool should); "Show graph" brings it back.
// The app's reactive model keeps running regardless -- closing the inspector does
// not pause anything, and reopening walks the CURRENT graph (probes added while it
// was closed are all there).
let studio = null;
const graphMounted = () => !!document.querySelector(".lite-studio");
function showGraph() {
    if (graphMounted()) return;   // already open; nothing to do
    studio = mount([freq, gain, voices], { title: "lite-studio", cadenceMs: 300 });
}
on("show-graph", showGraph);

showGraph();   // open it on load

// seed two probes so the first frame already shows some structure
addProbe();
addProbe();

window.__studioDemoBooted = true;
