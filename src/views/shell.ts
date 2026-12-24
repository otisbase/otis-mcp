/*
 * The frame every Otis view shares: theme-aware CSS and a small MCP Apps bridge.
 *
 * A view is one self-contained HTML document (no external scripts, styles or fonts, so it needs no CSP entries).
 * The host renders it in a sandboxed frame and talks to it over postMessage with JSON-RPC 2.0, as the MCP Apps
 * extension (io.modelcontextprotocol/ui, protocol 2026-01-26) defines: ui/initialize, then tool input and result
 * notifications, host context changes, and requests from the view (tools/call, ui/message, ui/request-display-mode).
 * The bridge is written by hand instead of inlining @modelcontextprotocol/ext-apps' 260 KB bundle.
 *
 * Colors come from the host's style variables (--color-*) with Otis fallbacks for light and dark, so the card
 * matches Claude, ChatGPT or any other host in either theme. A host's theme wins over the system preference.
 * The type, corners and hairlines are the agreed mockups' own, not the host's: Claude names a
 * font a card cannot load without a CSP entry (it fell back to Helvetica), rounds cards less, and its secondary
 * border is twice as strong as the hairlines agreed; its tertiary border is the matching one.
 */

/** Protocol revision of the MCP Apps extension this bridge speaks. */
export const APPS_PROTOCOL = "2026-01-26";

const css = String.raw`
:root{color-scheme:light dark;
--o-bg:var(--color-background-primary,light-dark(#ffffff,#1f1e1d));
--o-bg2:var(--color-background-secondary,light-dark(#f5f4ed,#262624));
--o-text:var(--color-text-primary,light-dark(#141413,#f5f4ed));
--o-text2:var(--color-text-secondary,light-dark(#5e5d59,#b7b5a9));
--o-text3:var(--color-text-tertiary,light-dark(#87867f,#8a8880));
--o-border:var(--color-border-primary,light-dark(rgba(31,30,29,.15),rgba(245,244,237,.16)));
--o-border2:var(--color-border-tertiary,light-dark(rgba(31,30,29,.08),rgba(245,244,237,.09)));
--o-success:var(--color-text-success,light-dark(#1f7a3a,#6fcf8a));
--o-warning:var(--color-text-warning,light-dark(#9a5b00,#f0b45a));
--o-danger:var(--color-text-danger,light-dark(#b42318,#f28b82));
--o-info:var(--color-text-info,light-dark(#1d4ed8,#8ab4f8));
--o-btn:var(--color-background-inverse,light-dark(#141413,#f5f4ed));
--o-btn-text:var(--color-text-inverse,light-dark(#ffffff,#141413));
--o-radius:12px;--o-radius-sm:8px;
--o-font:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
--o-mono:var(--font-mono,ui-monospace,"SF Mono",Menlo,monospace)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
html,body{margin:0;background:transparent;color:var(--o-text);font:14px/1.45 var(--o-font);-webkit-font-smoothing:antialiased}
body{padding:0}
.card{background:var(--o-bg);border:.5px solid var(--o-border);border-radius:var(--o-radius);padding:16px 18px}
.eyebrow{font-size:12px;color:var(--o-text2);font-weight:var(--font-weight-medium,500)}
/* Columns of figures keep equal digits so they line up. */
.num{font-variant-numeric:tabular-nums;white-space:nowrap;letter-spacing:-.01em}
/* Figures that stand alone keep each digit's own width and sit close: equal-width digits leave a gap beside every 1. */
.big,.tile .value,.tot,.grand{letter-spacing:-.02em;word-spacing:.06em}
.tot .num,.grand .num{font-variant-numeric:normal;letter-spacing:inherit}
.big{font-size:28px;line-height:1.15;font-weight:var(--font-weight-semibold,600);margin:2px 0 2px}
.sub{color:var(--o-text2);font-size:13px}
.muted{color:var(--o-text3);font-size:12px}
.row{display:flex;align-items:center;gap:12px}
.grow{flex:1}
.list{margin:14px 0 0;padding:0;list-style:none;border-top:.5px solid var(--o-border2)}
.list li{display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:.5px solid var(--o-border2)}
.list li:last-child{border-bottom:0;padding-bottom:0}
.name{font-weight:var(--font-weight-medium,500);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
button{font:inherit;font-size:13px;font-weight:var(--font-weight-medium,500);border-radius:var(--o-radius-sm);padding:6px 12px;cursor:pointer;border:.5px solid var(--o-border);background:var(--o-bg);color:var(--o-text);white-space:nowrap}
button:hover{background:var(--o-bg2)}
button.primary{background:var(--o-btn);color:var(--o-btn-text);border-color:transparent}
button.primary:hover{opacity:.88;background:var(--o-btn)}
button:disabled{opacity:.5;cursor:default}
button:focus-visible{outline:2px solid var(--color-ring-primary,var(--o-info));outline-offset:2px}
.pill{display:inline-block;font-size:12px;font-weight:var(--font-weight-medium,500);padding:1px 8px;border-radius:999px;border:.5px solid currentColor;white-space:nowrap}
.ok{color:var(--o-success)}.warn{color:var(--o-warning)}.bad{color:var(--o-danger)}.info{color:var(--o-info)}.plain{color:var(--o-text2)}
.note{margin-top:12px;font-size:12px;color:var(--o-text3)}
.error{color:var(--o-danger)}
.loading{color:var(--o-text3);font-size:13px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(132px,1fr));gap:8px;margin-top:12px}
.tile{background:var(--o-bg2);border-radius:var(--o-radius-sm);padding:10px 12px}
.tile .label{font-size:12px;color:var(--o-text2)}
.tile .value{font-size:18px;font-weight:var(--font-weight-semibold,600);margin-top:2px}
.actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
table{width:100%;border-collapse:collapse;font-size:13px}
th{font-weight:var(--font-weight-medium,500);color:var(--o-text2);text-align:left;font-size:12px}
th,td{padding:7px 0;border-bottom:.5px solid var(--o-border2)}
th+th,td+td{padding-left:12px}
tr:last-child td{border-bottom:0}
@media (max-width:400px){th+th,td+td{padding-left:8px}}
@media (max-width:300px){table{font-size:11.5px}th{font-size:11px}th+th,td+td{padding-left:5px}}
.r{text-align:right}
`;

/*
 * The bridge, as plain browser JavaScript. Globals it defines for the view's own script:
 *   h(tag, attrs, ...children)   build an element; strings become text, never HTML
 *   money(minor, currency)       format minor units in the host's locale
 *   day(iso)                     format a date or timestamp, such as 1 Oct 2026
 *   otis.onResult(fn)            fn(payload, result) for every tool result; payload is the Otis JSON body
 *   otis.call(name, args)        call an Otis tool through the host; resolves to the Otis JSON body
 *   otis.args                    the arguments the tool was called with, when the host sends them (business_id)
 *   askButton(label, text, attrs) a button that sends text to the chat with otis.say
 *   otis.say(text)               send a message into the chat as the user, when the host allows it
 *   otis.fullscreen(on)          ask for fullscreen or inline; resolves to the mode the host chose
 *   otis.context                 the host context (theme, displayMode, availableDisplayModes, locale)
 *   otis.onContext(fn)           fn(context) whenever the host context changes
 * A page opened outside a host can call window.otisRender(payload) to draw a result directly.
 */
const bridge = String.raw`
(() => {
  const listeners = { result: [], context: [] };
  const pending = new Map();
  let nextId = 0, lastPayload = null;
  const inHost = window.parent && window.parent !== window;
  const post = message => { if (inHost) window.parent.postMessage(Object.assign({ jsonrpc: "2.0" }, message), "*"); };
  const request = (method, params) => new Promise((resolve, reject) => {
    if (!inHost) return reject(new Error("No host"));
    const id = ++nextId; pending.set(id, { resolve, reject }); post({ id, method, params });
    setTimeout(() => { if (pending.delete(id)) reject(new Error("Timed out")); }, 30000);
  });
  const notify = (method, params) => post({ method, params });
  const otis = window.otis = { context: {}, args: {} };

  function applyContext(context) {
    Object.assign(otis.context, context || {});
    const root = document.documentElement, c = otis.context;
    if (c.theme === "light" || c.theme === "dark") root.dataset.theme = c.theme;
    const vars = c.styles && c.styles.variables;
    if (vars) for (const key of Object.keys(vars)) if (vars[key]) root.style.setProperty(key, vars[key]);
    root.dataset.mode = c.displayMode || "inline";
    for (const fn of listeners.context) fn(otis.context);
  }
  function payloadOf(result) {
    if (!result) return null;
    if (result.structuredContent) return result.structuredContent;
    const text = (result.content || []).find(block => block.type === "text");
    try { return text ? JSON.parse(text.text) : null; } catch { return { ok: false, message: text.text }; }
  }
  function deliver(result) {
    lastPayload = payloadOf(result);
    for (const fn of listeners.result) fn(lastPayload, result);
  }

  window.addEventListener("message", event => {
    if (event.source !== window.parent) return;
    const m = event.data;
    if (!m || m.jsonrpc !== "2.0") return;
    if (m.method === undefined && m.id !== undefined) {
      const p = pending.get(m.id); if (!p) return; pending.delete(m.id);
      return m.error ? p.reject(m.error) : p.resolve(m.result);
    }
    if (m.id !== undefined) {
      // Requests from the host: answer the ones the spec expects, refuse the rest.
      if (m.method === "ping" || m.method === "ui/resource-teardown") post({ id: m.id, result: {} });
      else post({ id: m.id, error: { code: -32601, message: "Method not found" } });
      return;
    }
    if (m.method === "ui/notifications/tool-input") otis.args = (m.params && m.params.arguments) || {};
    else if (m.method === "ui/notifications/tool-result") deliver(m.params);
    else if (m.method === "ui/notifications/host-context-changed") applyContext(m.params);
  });

  otis.onResult = fn => { listeners.result.push(fn); if (lastPayload) fn(lastPayload); };
  otis.onContext = fn => listeners.context.push(fn);
  otis.call = async (name, args) => payloadOf(await request("tools/call", { name, arguments: args || {} }));
  otis.say = text => request("ui/message", { role: "user", content: [{ type: "text", text }] });
  otis.canFullscreen = () => (otis.context.availableDisplayModes || []).includes("fullscreen");
  otis.fullscreen = async on => {
    const r = await request("ui/request-display-mode", { mode: on ? "fullscreen" : "inline" });
    if (r && r.mode && r.mode !== otis.context.displayMode) applyContext({ displayMode: r.mode });
    return r && r.mode;
  };
  window.otisRender = payload => deliver({ structuredContent: payload });
  // A button that asks the assistant in the chat; it never writes a record itself.
  window.askButton = (label, text, attrs) => {
    const button = h("button", Object.assign({ type: "button" }, attrs || {}, { onclick: async () => {
      button.disabled = true;
      try { await otis.say(text); button.textContent = "Asked"; } catch { button.disabled = false; button.textContent = "Ask in chat"; }
    } }), label);
    return button;
  };

  window.h = (tag, attrs, ...children) => {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value === undefined || value === null || value === false) continue;
      if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
      else if (key === "class") el.className = value;
      else el.setAttribute(key, value === true ? "" : String(value));
    }
    for (const child of children.flat(Infinity)) if (child !== undefined && child !== null && child !== false) el.append(child instanceof Node ? child : String(child));
    return el;
  };
  const locale = () => otis.context.locale || navigator.language || "en-US";
  window.money = (minor, currency) => {
    try {
      const f = new Intl.NumberFormat(locale(), { style: "currency", currency });
      const digits = f.resolvedOptions().maximumFractionDigits;
      const value = minor / 10 ** digits;
      return (Number.isInteger(value) && digits ? new Intl.NumberFormat(locale(), { style: "currency", currency, minimumFractionDigits: 0 }) : f).format(value);
    } catch { return (minor / 100).toFixed(2) + " " + currency; }
  };
  window.day = iso => {
    if (!iso) return "";
    const d = new Date(iso.length === 10 ? iso + "T00:00:00Z" : iso);
    return d.toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric", timeZone: iso.length === 10 ? "UTC" : otis.context.timeZone || undefined });
  };

  // Tell the host the content height, so inline cards fit without inner scrolling.
  let lastHeight = 0;
  const measure = () => {
    const height = Math.ceil(document.documentElement.getBoundingClientRect().height);
    if (height !== lastHeight) { lastHeight = height; notify("ui/notifications/size-changed", { height }); }
  };
  new ResizeObserver(measure).observe(document.documentElement);

  if (inHost) request("ui/initialize", {
    appInfo: { name: "Otis", version: document.documentElement.dataset.version || "1" },
    appCapabilities: { availableDisplayModes: ["inline", "fullscreen"] },
    protocolVersion: "${APPS_PROTOCOL}"
  }).then(result => { applyContext(result && result.hostContext); notify("ui/notifications/initialized", {}); measure(); })
    .catch(() => notify("ui/notifications/initialized", {}));
})();
`;

/** One complete view document. `script` runs after the bridge and draws into #app. */
export function viewDocument(title: string, version: string, styles: string, script: string): string {
  return `<!DOCTYPE html>
<html lang="en" data-version="${version}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><style>${css}${styles}</style></head>
<body><div id="app"><p class="loading">Loading…</p></div>
<script>${bridge}</script>
<script>${script}</script>
</body></html>`;
}
