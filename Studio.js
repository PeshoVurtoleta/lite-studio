/**
 * @zakkster/lite-studio v1.2.0 (event-driven + leak sparkline + allocation panel)
 * ----------------------------
 * An in-page, mountable visual debugger for @zakkster/lite-signal reactive graphs.
 * It is a pure CONSUMER of @zakkster/lite-devtools (the data layer): it never walks
 * the graph itself, it renders what devtools reports.
 *
 * The tool is a ghost. It holds ALL of its own state in plain variables and updates
 * the DOM imperatively -- it never creates a signal/computed/effect, so it adds zero
 * nodes and zero observers to the graph it inspects. (A debugger that instrumented
 * itself would inflate activeNodes and trip leakWatch.) Reads go through devtools'
 * non-perturbing, peek-based / descriptor-walking APIs.
 *
 * Layout is a stable layered DAG (sources left, observers right) recomputed ONLY when
 * the discovered node/edge set changes; value changes update text in place and flash,
 * so the graph never jumps under you. Structure is polled on a lite-time cadence. Each
 * tick also diffs the previous graph snapshot via devtools' diff() (1.1): freshly-added
 * nodes flash the same way value changes do, so structural churn is visible at a glance.
 * Peers @zakkster/lite-devtools ^1.2.0 (allocation panel consumes watchAllocations;
 * verified against the lite-signal 1.2 engine). The allocation panel charts the engine's
 * always-on alloc/pool counters and op-5 recomputes -- flat-at-0 allocation against a
 * climbing work line -- the same way the leak sparkline charts activeNodes.
 *
 * Single file; styles are injected once. Types ship in Studio.d.ts.
 *
 * MIT (c) Zahary Shinikchiev
 */
import {graph, subscribers, dependencies, monitor, track, toDot, diff, capabilities, watchGraph, leakWatch, watchAllocations} from "@zakkster/lite-devtools";
import {every} from "@zakkster/lite-time";

const SVGNS = "http://www.w3.org/2000/svg";
const STYLE_ID = "lite-studio-style";

// layout geometry
const NODE_W = 152, NODE_H = 48, COL_GAP = 88, ROW_GAP = 24, PAD = 30;

/* --- small DOM helpers ---------------------------------------------------- */
function dom(tag, cls, parent) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (parent) parent.appendChild(e);
    return e;
}

function svg(tag, attrs, parent) {
    const e = document.createElementNS(SVGNS, tag);
    if (attrs) for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
}

function fmtValue(d) {
    if (d.kind === "effect") return "";
    const v = d.value;
    if (v === undefined) return "undefined";
    if (v === null) return "null";
    let s = typeof v === "object" ? (Array.isArray(v) ? "[" + v.length + "]" : "{...}") : String(v);
    return s.length > 18 ? s.slice(0, 17) + "\u2026" : s; // ellipsis char
}

const shapeOf = (k) => (k === "signal" ? "ellipse" : k === "computed" ? "box" : k === "effect" ? "diamond" : "box");

/* --- styles (scoped under .lite-studio) ----------------------------------- */
const CSS = `
.lite-studio, .lite-studio * { box-sizing: border-box; margin: 0; padding: 0; }
.lite-studio {
  position: fixed; top: 16px; right: 16px; width: 720px; max-width: calc(100vw - 32px);
  height: 560px; max-height: calc(100vh - 32px); z-index: 2147483000;
  display: flex; flex-direction: column; background: #070b0a; color: #c9e8d8;
  font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px; line-height: 1.4; border: 1px solid #1d2d26; border-radius: 10px;
  box-shadow: 0 10px 40px rgba(0,0,0,0.6), 0 0 0 1px rgba(95,227,159,0.06);
  overflow: hidden; user-select: none;
}
.lite-studio .ls-head {
  display: flex; align-items: center; gap: 10px; padding: 9px 12px; cursor: grab;
  background: #0a1310; border-bottom: 1px solid #18241f; flex: 0 0 auto;
}
.lite-studio .ls-head.dragging { cursor: grabbing; }
.lite-studio .ls-title { font-weight: 700; color: #5fe39f; letter-spacing: 0.04em; text-shadow: 0 0 10px rgba(95,227,159,0.4); }
.lite-studio .ls-title .ls-dim { color: #5d7a6e; font-weight: 400; }
.lite-studio .ls-spacer { flex: 1; }
.lite-studio .ls-btn {
  background: #0a120f; color: #c9e8d8; border: 1px solid #1d2d26; border-radius: 5px;
  font: inherit; font-size: 11px; padding: 5px 10px; cursor: pointer;
}
.lite-studio .ls-btn:hover { border-color: #2f6b50; color: #5fe39f; }
.lite-studio .ls-body { display: flex; flex: 1; min-height: 0; }
.lite-studio .ls-graph {
  flex: 1; min-width: 0; overflow: auto; position: relative; background: #050807;
  background-image: linear-gradient(#0d1714 1px, transparent 1px), linear-gradient(90deg, #0d1714 1px, transparent 1px);
  background-size: 26px 26px;
}
.lite-studio .ls-side { flex: 0 0 232px; border-left: 1px solid #18241f; display: flex; flex-direction: column; min-height: 0; }
.lite-studio .ls-panel { border-bottom: 1px solid #18241f; padding: 10px 12px; }
.lite-studio .ls-panel.ls-grow { flex: 1; min-height: 0; overflow: auto; }
.lite-studio .ls-ptag { font-size: 10px; letter-spacing: 0.16em; text-transform: uppercase; color: #2f6b50; margin-bottom: 7px; }
.lite-studio .ls-kv { display: flex; justify-content: space-between; gap: 8px; padding: 2px 0; }
.lite-studio .ls-kv .k { color: #5d7a6e; }
.lite-studio .ls-kv .v { color: #c9e8d8; font-variant-numeric: tabular-nums; text-align: right; word-break: break-all; }
.lite-studio .ls-empty { color: #3d5249; font-style: italic; }
.lite-studio .ls-neighbors { margin-top: 8px; }
.lite-studio .ls-neighbors .ls-sub { font-size: 10px; color: #5d7a6e; margin: 7px 0 3px; }
.lite-studio .ls-chip {
  display: inline-flex; align-items: center; gap: 5px; margin: 2px 4px 2px 0; padding: 2px 7px;
  border: 1px solid #1d2d26; border-radius: 4px; cursor: pointer; font-size: 11px; color: #c9e8d8;
}
.lite-studio .ls-chip:hover { border-color: #2f6b50; color: #5fe39f; }
.lite-studio .ls-chip .d { width: 6px; height: 6px; border-radius: 50%; }
.lite-studio .ls-stat-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 5px 10px; }
.lite-studio .ls-log { font-size: 11px; }
.lite-studio .ls-log .row { padding: 2px 0; border-bottom: 1px dotted #122019; display: flex; gap: 7px; }
.lite-studio .ls-log .ts { color: #3d5249; font-variant-numeric: tabular-nums; flex: 0 0 auto; }
.lite-studio .ls-log .add { color: #5fe39f; } .lite-studio .ls-log .rm { color: #f5b942; }
.lite-studio .ls-log .conn { color: #5fe39f; } .lite-studio .ls-log .disc { color: #5d7a6e; }

/* graph node colours by kind */
.lite-studio .ls-node { cursor: pointer; }
.lite-studio .ls-node .shape { fill: #0a1812; stroke-width: 1.5; }
.lite-studio .ls-node.signal .shape { stroke: #5fe39f; }
.lite-studio .ls-node.computed .shape { stroke: #6fb6ff; }
.lite-studio .ls-node.effect .shape { stroke: #f5b942; }
.lite-studio .ls-node .lbl { fill: #c9e8d8; font: 600 11px "JetBrains Mono", monospace; text-anchor: middle; }
.lite-studio .ls-node .val { fill: #5d7a6e; font: 400 10px "JetBrains Mono", monospace; text-anchor: middle; }
.lite-studio .ls-node.signal .lbl { fill: #8ff0c2; }
.lite-studio .ls-node.computed .lbl { fill: #a9d4ff; }
.lite-studio .ls-node.effect .lbl { fill: #f7cf77; }
.lite-studio .ls-node:hover .shape { filter: drop-shadow(0 0 5px currentColor); }
.lite-studio .ls-node.selected .shape { stroke: #f5b942; stroke-width: 2.5; filter: drop-shadow(0 0 8px rgba(245,185,66,0.6)); }
.lite-studio .ls-spark { padding: 2px 6px 4px; border-top: 1px solid #1c2a24; }
.lite-studio .ls-spark-label { font-size: 9px; color: #6f8c7f; }
.lite-studio .ls-node.flash .shape { animation: ls-flash 0.6s ease-out; }
@keyframes ls-flash { 0% { fill: #1f4a36; filter: drop-shadow(0 0 12px #5fe39f); } 100% { fill: #0a1812; } }
.lite-studio .ls-edge { stroke: #2a4036; stroke-width: 1.4; fill: none; }
/* allocation panel (1.2): sparklines for the engine's alloc/pool/recompute feed */
.lite-studio .ls-alloc-spark { margin-top: 7px; }
.lite-studio .ls-alloc-spark svg { display: block; width: 100%; }
.lite-studio .ls-alloc-lbl { font-size: 9px; color: #6f8c7f; margin-bottom: 1px; }
.lite-studio .ls-alloc-tot { margin-top: 7px; font-size: 10px; color: #5d7a6e; font-variant-numeric: tabular-nums; }
.lite-studio .ls-kv .v.rec  { color: #5fe39f; } /* work line: phosphor */
.lite-studio .ls-kv .v.alloc { color: #f5b942; } /* node alloc: amber */
.lite-studio .ls-kv .v.pool { color: #6fb6ff; } /* pool growth: blue (flat at 0) */
`;

function injectStyles() {
    if (typeof document === "undefined" || document.getElementById(STYLE_ID)) return;
    const s = document.createElement("style");
    s.id = STYLE_ID;
    s.textContent = CSS;
    (document.head || document.documentElement).appendChild(s);
}

/* --- layered DAG layout (pure) -------------------------------------------- */
// depth = longest path along source->observer edges (Kahn topo order). Sources
// (indegree 0: signals) land at depth 0; effects (leaves) end up deepest.
function computeLayout(nodes, edges) {
    const ids = nodes.map((n) => n.id);
    const out = new Map(ids.map((id) => [id, []]));
    const indeg = new Map(ids.map((id) => [id, 0]));
    const present = new Set(ids);
    for (const e of edges) {
        if (!present.has(e.from) || !present.has(e.to)) continue;
        out.get(e.from).push(e.to);
        indeg.set(e.to, indeg.get(e.to) + 1);
    }
    const depth = new Map(ids.map((id) => [id, 0]));
    const work = new Map(indeg);
    const queue = [];
    for (const id of ids) if (work.get(id) === 0) queue.push(id);
    let qh = 0, processed = 0;
    const enqueued = new Set(queue);
    while (qh < queue.length) {
        const u = queue[qh++];
        processed++;
        for (const v of out.get(u)) {
            if (depth.get(v) < depth.get(u) + 1) depth.set(v, depth.get(u) + 1);
            work.set(v, work.get(v) - 1);
            if (work.get(v) === 0) {
                queue.push(v);
                enqueued.add(v);
            }
        }
    }
    // cycle guard: any node never reached (part of a cycle) parks one rank past the max
    if (processed < ids.length) {
        let maxD = 0;
        for (const d of depth.values()) if (d > maxD) maxD = d;
        for (const id of ids) if (!enqueued.has(id)) depth.set(id, maxD + 1);
    }
    const ranks = new Map();
    for (const id of ids) {
        const d = depth.get(id);
        (ranks.get(d) || ranks.set(d, []).get(d)).push(id);
    }
    const sortedDepths = [...ranks.keys()].sort((a, b) => a - b);
    const pos = new Map();
    let maxRows = 1;
    for (const d of sortedDepths) {
        const col = ranks.get(d).sort((a, b) => a - b);
        if (col.length > maxRows) maxRows = col.length;
        col.forEach((id, i) => pos.set(id, {x: PAD + d * (NODE_W + COL_GAP), y: PAD + i * (NODE_H + ROW_GAP)}));
    }
    const w = PAD * 2 + Math.max(1, sortedDepths.length) * (NODE_W + COL_GAP) - COL_GAP;
    const h = PAD * 2 + maxRows * (NODE_H + ROW_GAP) - ROW_GAP;
    return {pos, depth, width: Math.max(w, 240), height: Math.max(h, 140)};
}

// cheap, order-independent signature of graph STRUCTURE (ids + edges), not values
function structureSignature(g) {
    // devtools' graph() is a deterministic BFS and lite-signal's cursor re-tracking
    // reuses edges in place, so for an unchanged topology the node/edge order is stable
    // across ticks (verified). No need to sort -- and no need to allocate mapping arrays:
    // a raw scalar loop over the existing arrays builds the signature directly. Any add /
    // remove / dependency-swap changes the id or edge sequence and so changes the string.
    const nodes = g.nodes, edges = g.edges;
    let sig = nodes.length + "|" + edges.length + ":";
    for (let i = 0; i < nodes.length; i++) sig += nodes[i].id + ",";
    for (let i = 0; i < edges.length; i++) sig += edges[i].from + ">" + edges[i].to + ",";
    return sig;
}

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
const clockLabel = () => {
    const t = now() / 1000;
    return t.toFixed(1) + "s";
};

/* --- mount ---------------------------------------------------------------- */

/**
 * Mount the visual debugger into the page.
 * @param {object|Array<object>} roots  One or more lite-signal handles to walk from.
 * @param {{cadenceMs?:number, title?:string}} [options]
 * @returns {{unmount:()=>void, refresh:()=>void, select:(id:number|null)=>void}}
 */
export function mount(roots, options = {}) {
    if (typeof document === "undefined") throw new Error("lite-studio: mount() requires a DOM environment.");
    const rootList = Array.isArray(roots) ? roots : [roots];
    const cadenceMs = options.cadenceMs || 300;
    const title = options.title || "lite-studio";
    injectStyles();

    // ----- plain (non-reactive) state: the tool must not instrument itself -----
    let selectedId = null;
    let lastSig = null;
    let posById = new Map();          // id -> {x,y}
    let groupById = new Map();        // id -> <g>
    let descById = new Map();         // id -> descriptor {id,kind,value}
    let valueById = new Map();        // id -> last seen value
    let prevIds = new Set();          // node ids from the previous structural render
    let prevGraph = null;             // previous graph() snapshot, for devtools diff() (1.1)
    const flashTimers = new Map();    // id -> timeout handle
    let stopCadence = null;
    const trackDisposers = [];

    // ----- DOM shell -----
    const root = dom("div", "lite-studio");
    const head = dom("div", "ls-head", root);
    const titleEl = dom("div", "ls-title", head);
    titleEl.innerHTML = title + ' <span class="ls-dim">// signal graph</span>';
    dom("div", "ls-spacer", head);
    const dotBtn = dom("button", "ls-btn", head);
    dotBtn.textContent = "Copy DOT";
    const closeBtn = dom("button", "ls-btn", head);
    closeBtn.textContent = "Close";

    const body = dom("div", "ls-body", root);
    const graphWrap = dom("div", "ls-graph", body);
    const svgEl = svg("svg", {width: "240", height: "140"}, graphWrap);
    const defs = svg("defs", null, svgEl);
    const marker = svg("marker", {
        id: "ls-arrow",
        viewBox: "0 0 10 10",
        refX: "9",
        refY: "5",
        markerWidth: "7",
        markerHeight: "7",
        orient: "auto-start-reverse"
    }, defs);
    svg("path", {d: "M0,0 L10,5 L0,10 z", fill: "#2a4036"}, marker);
    const edgeLayer = svg("g", {class: "ls-edges"}, svgEl);
    const nodeLayer = svg("g", {class: "ls-nodes"}, svgEl);

    const side = dom("div", "ls-side", body);
    const inspectorPanel = dom("div", "ls-panel", side);
    dom("div", "ls-ptag", inspectorPanel).textContent = "Inspector";
    const inspectorBody = dom("div", "ls-ibody", inspectorPanel);
    const statsPanel = dom("div", "ls-panel", side);
    dom("div", "ls-ptag", statsPanel).textContent = "Engine stats";
    const statsBody = dom("div", "ls-stat-grid", statsPanel);
    // Pre-build the 6 stat rows ONCE; renderStats then only updates text on these
    // value spans. The cadence tick (300ms) used to clear innerHTML and rebuild
    // 12 DOM nodes per tick -- the biggest single allocator on the polling path.
    const STAT_KEYS = ["signals", "computeds", "effects", "active links", "active nodes", "pooled links"];
    const statValueEls = new Array(STAT_KEYS.length);
    for (let i = 0; i < STAT_KEYS.length; i++) {
        const r = dom("div", "ls-kv", statsBody);
        dom("span", "k", r).textContent = STAT_KEYS[i];
        statValueEls[i] = dom("span", "v", r);
        statValueEls[i].textContent = "-";
    }
    // ----- allocation panel (1.2): watchAllocations feed -----
    // Three delta readouts + two sparkline strips. The moat lines (node alloc, pool
    // growth) sit flat at 0 in steady state; under create/dispose churn node alloc
    // SPIKES while pool growth stays pinned at 0 (the pool absorbing it). The work
    // line (recomputes) climbs under load. Plain SVG, imperative redraw -- the
    // panel never instruments the graph it measures (same discipline as the leak
    // sparkline). data-* hooks mirror the node groups: zero cost, used by tests.
    const allocPanel = dom("div", "ls-panel ls-alloc", side);
    allocPanel.setAttribute("data-panel", "allocation");
    dom("div", "ls-ptag", allocPanel).textContent = "Allocation";
    const ALLOC_ROWS = [["recompute \u0394", "rec"], ["node alloc \u0394", "alloc"], ["pool growth \u0394", "pool"]];
    const allocValEls = new Array(3);
    for (let i = 0; i < 3; i++) {
        const r = dom("div", "ls-kv", allocPanel);
        dom("span", "k", r).textContent = ALLOC_ROWS[i][0];
        const v = dom("span", "v " + ALLOC_ROWS[i][1], r);
        v.setAttribute("data-k", ALLOC_ROWS[i][1]);
        v.textContent = "-";
        allocValEls[i] = v;
    }
    // work strip: recomputes/sample, auto-scaled (the climbing line)
    const workWrap = dom("div", "ls-alloc-spark", allocPanel);
    dom("div", "ls-alloc-lbl", workWrap).textContent = "recomputes / sample";
    const workSvg = svg("svg", {height: "26", viewBox: "0 0 208 26", preserveAspectRatio: "none"}, workWrap);
    const workLine = svg("polyline", {fill: "none", "stroke-width": "1.5", stroke: "#5fe39f", "data-series": "recompute"}, workSvg);
    // alloc/pool strip: node alloc (amber) over pool growth (blue), shared scale so
    // "alloc spikes / pool stays 0" reads true
    const allocWrap = dom("div", "ls-alloc-spark", allocPanel);
    dom("div", "ls-alloc-lbl", allocWrap).textContent = "node alloc + pool growth / sample";
    const allocSpkSvg = svg("svg", {height: "22", viewBox: "0 0 208 22", preserveAspectRatio: "none"}, allocWrap);
    const poolLine = svg("polyline", {fill: "none", "stroke-width": "1.5", stroke: "#6fb6ff", "data-series": "pool"}, allocSpkSvg);
    const allocLine = svg("polyline", {fill: "none", "stroke-width": "1.5", stroke: "#f5b942", "data-series": "alloc"}, allocSpkSvg);
    const allocTotals = dom("div", "ls-alloc-tot", allocPanel);
    allocTotals.setAttribute("data-k", "totals");
    allocTotals.textContent = capabilities().mutationHook ? "-" : "recompute needs the mutation hook (engine >= 1.2.1)";

    const logPanel = dom("div", "ls-panel ls-grow", side);
    dom("div", "ls-ptag", logPanel).textContent = "Lifecycle log";
    const logBody = dom("div", "ls-log", logPanel);

    document.body.appendChild(root);

    // ----- dragging via the header -----
    let drag = null;
    head.addEventListener("pointerdown", (e) => {
        if (e.target.classList.contains("ls-btn")) return;
        const r = root.getBoundingClientRect();
        drag = {dx: e.clientX - r.left, dy: e.clientY - r.top};
        head.classList.add("dragging");
        try {
            head.setPointerCapture(e.pointerId);
        } catch (_) {
        }
    });
    head.addEventListener("pointermove", (e) => {
        if (!drag) return;
        root.style.left = e.clientX - drag.dx + "px";
        // pointer capture keeps events firing off-screen, so clientY can go negative;
        // clamp the top edge to 0 so the header is always reachable for the next grab.
        root.style.top = Math.max(0, e.clientY - drag.dy) + "px";
        root.style.right = "auto";
    });
    const endDrag = () => {
        drag = null;
        head.classList.remove("dragging");
    };
    head.addEventListener("pointerup", endDrag);
    head.addEventListener("pointercancel", endDrag);

    // ----- rendering -----
    function nodeLabel(d) {
        return d.kind + "#" + d.id;
    }

    function drawNode(d) {
        const p = posById.get(d.id);
        // data-id / data-kind are observable on each node group: useful for
        // downstream tooling (CSS selectors, screenshot diffs, integration
        // tests) and zero runtime cost.
        const g = svg("g", {class: "ls-node " + d.kind, "data-id": String(d.id), "data-kind": d.kind, transform: `translate(${p.x},${p.y})`}, nodeLayer);
        const sh = shapeOf(d.kind);
        if (sh === "ellipse") svg("ellipse", {
            class: "shape",
            cx: NODE_W / 2,
            cy: NODE_H / 2,
            rx: NODE_W / 2,
            ry: NODE_H / 2
        }, g);
        else if (sh === "diamond") svg("polygon", {
            class: "shape",
            points: `${NODE_W / 2},0 ${NODE_W},${NODE_H / 2} ${NODE_W / 2},${NODE_H} 0,${NODE_H / 2}`
        }, g);
        else svg("rect", {class: "shape", x: 0, y: 0, width: NODE_W, height: NODE_H, rx: 7}, g);
        const hasVal = d.kind !== "effect";
        const lbl = svg("text", {class: "lbl", x: NODE_W / 2, y: NODE_H / 2 + (hasVal ? -3 : 4)}, g);
        lbl.textContent = nodeLabel(d);
        if (hasVal) {
            const val = svg("text", {class: "val", x: NODE_W / 2, y: NODE_H / 2 + 13}, g);
            val.textContent = fmtValue(d);
        }
        g.addEventListener("click", () => select(d.id));
        groupById.set(d.id, g);
    }

    function drawEdge(e) {
        const a = posById.get(e.from), b = posById.get(e.to);
        if (!a || !b) return;
        const x1 = a.x + NODE_W, y1 = a.y + NODE_H / 2, x2 = b.x, y2 = b.y + NODE_H / 2;
        svg("line", {class: "ls-edge", x1, y1, x2, y2, "marker-end": "url(#ls-arrow)"}, edgeLayer);
    }

    function renderStructure(g) {
        descById = new Map(g.nodes.map((n) => [n.id, n]));
        const lay = computeLayout(g.nodes, g.edges);
        posById = lay.pos;
        svgEl.setAttribute("width", String(lay.width));
        svgEl.setAttribute("height", String(lay.height));
        while (edgeLayer.firstChild) edgeLayer.removeChild(edgeLayer.firstChild);
        while (nodeLayer.firstChild) nodeLayer.removeChild(nodeLayer.firstChild);
        groupById = new Map();
        for (const e of g.edges) drawEdge(e);
        for (const n of g.nodes) drawNode(n);
        valueById = new Map(g.nodes.map((n) => [n.id, n.value]));
        if (selectedId != null && groupById.has(selectedId)) applySelection();
        else if (selectedId != null && !groupById.has(selectedId)) {
            selectedId = null;
            renderInspector();
        }
    }

    function flash(id) {
        const g = groupById.get(id);
        if (!g) return;
        g.classList.remove("flash");
        void g.getBBox; // reflow hint (no-op in happy-dom)
        g.classList.add("flash");
        clearTimeout(flashTimers.get(id));
        flashTimers.set(id, setTimeout(() => {
            flashTimers.delete(id);                          // do not leak the handle slot
            const gg = groupById.get(id);
            if (gg) gg.classList.remove("flash");
        }, 620));
    }

    function refreshValues(g) {
        for (const n of g.nodes) {
            descById.set(n.id, n);
            if (n.kind === "effect") continue;
            if (!Object.is(valueById.get(n.id), n.value)) {
                valueById.set(n.id, n.value);
                const grp = groupById.get(n.id);
                if (grp) {
                    const t = grp.querySelector(".val");
                    if (t) t.textContent = fmtValue(n);
                    flash(n.id);
                }
            }
        }
        if (selectedId != null) renderInspector();
    }

    // ----- inspector -----
    function chip(d, parent) {
        const c = dom("span", "ls-chip", parent);
        const dot = dom("span", "d", c);
        dot.style.background = d.kind === "signal" ? "#5fe39f" : d.kind === "computed" ? "#6fb6ff" : "#f5b942";
        dom("span", null, c).textContent = nodeLabel(d);
        c.addEventListener("click", () => select(d.id));
        return c;
    }

    function renderInspector() {
        inspectorBody.innerHTML = "";
        if (selectedId == null || !descById.has(selectedId)) {
            const e = dom("div", "ls-empty", inspectorBody);
            e.textContent = "click a node to inspect";
            return;
        }
        const d = descById.get(selectedId);
        const rows = [["kind", d.kind], ["id", "#" + d.id], ["observed", String(subscribers(d).length > 0)]];
        if (d.kind !== "effect") rows.splice(2, 0, ["value", fmtValue(d)]);
        for (const [k, v] of rows) {
            const r = dom("div", "ls-kv", inspectorBody);
            dom("span", "k", r).textContent = k;
            dom("span", "v", r).textContent = v;
        }
        const deps = dependencies(d), subs = subscribers(d);
        const nb = dom("div", "ls-neighbors", inspectorBody);
        dom("div", "ls-sub", nb).textContent = "depends on (" + deps.length + ")";
        if (deps.length) deps.forEach((x) => chip(x, nb)); else dom("span", "ls-empty", nb).textContent = "nothing";
        dom("div", "ls-sub", nb).textContent = "observed by (" + subs.length + ")";
        if (subs.length) subs.forEach((x) => chip(x, nb)); else dom("span", "ls-empty", nb).textContent = "nothing";
    }

    function applySelection() {
        for (const [id, g] of groupById) g.classList.toggle("selected", id === selectedId);
    }

    function select(id) {
        selectedId = id;
        applySelection();
        renderInspector();
    }

    // ----- stats + log -----
    function renderStats(m) {
        // Update the pre-built spans in place. Order must match STAT_KEYS.
        statValueEls[0].textContent = m.signals == null ? "-" : String(m.signals);
        statValueEls[1].textContent = m.computeds == null ? "-" : String(m.computeds);
        statValueEls[2].textContent = m.effects == null ? "-" : String(m.effects);
        statValueEls[3].textContent = m.activeLinks == null ? "-" : String(m.activeLinks);
        statValueEls[4].textContent = m.activeNodes == null ? "-" : String(m.activeNodes);
        statValueEls[5].textContent = m.pooledLinks == null ? "-" : String(m.pooledLinks);
    }

    function pushLog(cls, text) {
        const r = dom("div", "row", null);
        dom("span", "ts", r).textContent = clockLabel();
        dom("span", cls, r).textContent = text;
        logBody.insertBefore(r, logBody.firstChild);
        while (logBody.children.length > 60) logBody.removeChild(logBody.lastChild);
    }

    function logStructuralDiff(g) {
        const nextIds = new Set(g.nodes.map((n) => n.id));
        for (const n of g.nodes) if (!prevIds.has(n.id)) pushLog("add", "+ " + nodeLabel(n));
        for (const id of prevIds) if (!nextIds.has(id)) pushLog("rm", "- node#" + id);
        prevIds = nextIds;
    }

    // ----- the poll tick -----
    function tick(preWalked) {
        let g = preWalked;
        if (!g) {
            try {
                g = graph(rootList);
            } catch (_) {
                return;
            }
        }
        // devtools diff() against the previous snapshot (1.1): drives the churn flash
        // for structural additions and stays the single source of truth for the log.
        const d = prevGraph ? diff(prevGraph, g) : null;
        const sig = structureSignature(g);
        if (sig !== lastSig) {
            if (lastSig !== null) logStructuralDiff(g);
            else prevIds = new Set(g.nodes.map((n) => n.id));
            renderStructure(g);
            // flash freshly-added nodes so structural churn is as visible as value churn
            if (d) for (const n of d.addedNodes) flash(n.id);
            lastSig = sig;
        } else {
            refreshValues(g);
        }
        prevGraph = g;
        try {
            renderStats(monitor());
        } catch (_) {
        }
    }

    // ----- header actions -----
    dotBtn.addEventListener("click", () => {
        let text = "";
        try {
            text = toDot(graph(rootList));
        } catch (_) {
            return;
        }
        const ok = () => {
            const o = dotBtn.textContent;
            dotBtn.textContent = "Copied";
            setTimeout(() => {
                dotBtn.textContent = o;
            }, 1200);
        };
        if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(ok, () => {
            });
        } else {
            ok();
        }
    });
    closeBtn.addEventListener("click", () => controller.unmount());

    // ----- lifecycle feed on the roots (connect/disconnect) -----
    for (const h of rootList) {
        try {
            trackDisposers.push(track(h, (ev) => pushLog(
                ev.type === "connect" ? "conn" : ev.type === "dispose" ? "disp" : "disc",
                ev.type + " #" + ev.id)));
        } catch (_) {
        }
    }

    // ----- boot + cadence -----
    renderInspector();
    tick();
    // Event-driven updates (1.1): with the lite-signal 1.2.1 graph-mutation
    // hook the panel re-renders exactly when the watched neighbourhood changed
    // (microtask-coalesced) instead of on a timer. Poll stays as the fallback
    // so 1.2.0 engines keep working unchanged. Stats keep a slow cadence in
    // push mode: recompute-only churn moves the counters without moving the
    // graph diff.
    let stopWatch = null;
    if (capabilities().mutationHook) {
        try {
            stopWatch = watchGraph(rootList, (p) => tick(p.graph), {immediate: false}).stop;
            stopCadence = every(Math.max(cadenceMs, 1000), () => { try { renderStats(monitor()); } catch (_) {} });
        } catch (_) {
            stopWatch = null;
        }
    }
    if (stopWatch === null) {
        try {
            stopCadence = every(cadenceMs, tick);
        } catch (_) {
            stopCadence = null;
        }
    }

    // Leak sparkline (1.1): leakWatch samples activeNodes once a second into a
    // 60-sample strip; suspected-growth samples tint the stroke red. Plain SVG,
    // imperative updates -- the panel stays out of the graph it measures.
    const sparkWrap = dom("div", "ls-spark", body);
    const sparkSvg = svg("svg", {width: "236", height: "26", viewBox: "0 0 236 26"}, sparkWrap);
    const sparkLine = svg("polyline", {fill: "none", "stroke-width": "1.5"}, sparkSvg);
    const sparkLabel = dom("div", "ls-spark-label", sparkWrap);
    let leakStop = null;
    try {
        const lw = leakWatch({sampleMs: 1000, onSample: (rec) => {
            const win = lw.samples;
            if (win.length === 0) return;
            let min = Infinity, max = -Infinity;
            for (const s of win) { if (s.activeNodes < min) min = s.activeNodes; if (s.activeNodes > max) max = s.activeNodes; }
            const span = max - min || 1;
            const n = Math.min(win.length, 60);
            const first = win.length - n;
            let pts = "";
            for (let i = 0; i < n; i++) {
                const s = win[first + i];
                pts += (i * (236 / 59)).toFixed(1) + "," + (23 - ((s.activeNodes - min) / span) * 20).toFixed(1) + " ";
            }
            sparkLine.setAttribute("points", pts);
            sparkLine.setAttribute("stroke", rec.leakSuspected ? "#e35f5f" : "#5fe39f");
            sparkLabel.textContent = "nodes " + rec.activeNodes + (rec.leakSuspected ? "  (+ " + rec.delta + "/s !)" : "");
        }});
        leakStop = lw.stop;
    } catch (_) {
        leakStop = null;
    }

    // ----- allocation feed (1.2): watchAllocations -> sparklines -----
    const ALLOC_WIN = 60;
    const allocSamples = [];
    function allocWinMax(key) {
        let m = 0;
        for (let i = 0; i < allocSamples.length; i++) { const v = allocSamples[i][key]; if (v > m) m = v; }
        return m;
    }
    function allocSparkPoints(key, h, max) {
        const total = allocSamples.length;
        const n = total < ALLOC_WIN ? total : ALLOC_WIN;
        if (n === 0) return "";
        const first = total - n;
        const denom = n > 1 ? (n - 1) : 1;
        let pts = "";
        for (let i = 0; i < n; i++) {
            const v = allocSamples[first + i][key];
            const x = (i * (208 / denom)).toFixed(1);
            const y = ((h - 2) - (v / max) * (h - 4)).toFixed(1);
            pts += x + "," + y + " ";
        }
        return pts;
    }
    function onAllocSample(s) {
        allocSamples.push(s);
        if (allocSamples.length > ALLOC_WIN) allocSamples.shift();
        allocValEls[0].textContent = s.recomputeDelta.toLocaleString();
        allocValEls[1].textContent = s.allocDelta.toLocaleString();
        allocValEls[2].textContent = s.poolGrowthDelta.toLocaleString();
        const recMax = allocWinMax("recomputeDelta") || 1;
        workLine.setAttribute("points", allocSparkPoints("recomputeDelta", 26, recMax));
        // shared scale across alloc + pool so "alloc spikes, pool stays 0" reads true
        const allocMax = allocWinMax("allocDelta") || 1;
        poolLine.setAttribute("points", allocSparkPoints("poolGrowthDelta", 22, allocMax));
        allocLine.setAttribute("points", allocSparkPoints("allocDelta", 22, allocMax));
        allocTotals.textContent = "alloc " + s.totalAllocations.toLocaleString()
            + "  \u00b7  grow " + s.poolGrowths.toLocaleString()
            + "  \u00b7  nodes " + (s.activeNodes | 0).toLocaleString();
    }
    let allocStop = null;
    try {
        // 1s cadence matches the leak sparkline. watchAllocations samples off
        // lite-time's `every` (off-graph) and counts op-5 recomputes via the
        // mutation hub -- recompute stays 0 on engines without the hook.
        allocStop = watchAllocations(onAllocSample, {sampleMs: Math.max(cadenceMs, 1000)}).stop;
    } catch (_) {
        allocStop = null;
    }

    const controller = {
        refresh: tick,
        select,
        unmount() {
            if (stopWatch) {
                try { stopWatch(); } catch (_) {}
                stopWatch = null;
            }
            if (leakStop) {
                try { leakStop(); } catch (_) {}
                leakStop = null;
            }
            if (allocStop) {
                try { allocStop(); } catch (_) {}
                allocStop = null;
            }
            if (stopCadence) {
                try {
                    stopCadence();
                } catch (_) {
                }
                stopCadence = null;
            }
            for (const d of trackDisposers) {
                try {
                    d();
                } catch (_) {
                }
            }
            trackDisposers.length = 0;
            for (const t of flashTimers.values()) clearTimeout(t);
            flashTimers.clear();
            if (root.parentNode) root.parentNode.removeChild(root);
        },
    };
    return controller;
}
