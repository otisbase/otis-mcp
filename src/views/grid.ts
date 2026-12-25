/*
 * The hour grid: one square a day, weeks as columns from Monday, the seven days as rows. It
 * supports a card and never replaces its lines: the card's figures come first, then one sentence with a chevron
 * that opens the grid, its legend below it, then the card's own table. Pointing at a day lights up its rows in the
 * table and pointing at a row lights up its days. The year card (time_report) is its grid, with tabs and the legend
 * above it; payments, receivables and business at a glance start with theirs open, as in the agreed mockups, and the
 * other cards start closed.
 *
 * Colours: one colour per client on every card, ranked by hours in the last twelve months (the top four get the
 * four client colours, everyone else shares a fifth). Work not yet invoiced is in the client's colour, invoiced work
 * is grey. Shades scale to the person's own full day, read from their records (see dayScale), never a fixed 8 or 9 h.
 *
 * Data: a tool result carries no days, and views never change a tool's JSON, so the grid reads what it needs through
 * read tools (billables_list, clients_list, invoices_list, payments_list, timers_list), as views may. A work day is the
 * day the work was done (`worked_on`), or else the day it was recorded (`recorded_on`, or `recorded_at` in the host's time zone before 1.3.1). If the host refuses tool calls, the card is
 * drawn without its grid.
 */

export const gridStyles = String.raw`
:root{--c1:light-dark(#257de0,#338ced);--c2:light-dark(#f47230,#e76624);--c3:light-dark(#00b894,#00a888);--c4:light-dark(#4b5563,#d9d6ce);--c5:light-dark(#9b7fd1,#a993dc);
--g-empty:color-mix(in srgb,var(--o-text) 7%,transparent);--g-ink:var(--o-text)}
.head{display:flex;justify-content:space-between;align-items:baseline;gap:12px}
.legend{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:12px;color:var(--o-text2);margin-top:10px;align-items:center}
.legend .k{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.sw{display:inline-block;width:10px;height:10px;border-radius:2px;flex:none;position:relative}
.readout{font-size:12px;color:var(--o-text2);min-height:17px;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.readout b{color:var(--o-text);font-weight:var(--font-weight-medium,500)}
.tile .tsub{font-size:12px;color:var(--o-text2);margin-top:2px}
.mg{display:grid;grid-template-columns:14px auto;column-gap:6px;row-gap:4px;width:max-content;max-width:100%}
.mg.nolab{grid-template-columns:0 auto;column-gap:0}
.mmon{display:grid;gap:2px;font-size:10px;color:var(--o-text3)}
.mmon span{white-space:nowrap;overflow:visible;width:0}
/* The letters take the squares' height and never set it, so each stays on its row at every size. */
.mlab{contain:size;display:grid;grid-template-rows:repeat(7,minmax(0,1fr));gap:2px;font-size:clamp(7px,var(--cs,10px),9px);color:var(--o-text3);text-align:center}
.mlab span{display:flex;align-items:center;justify-content:center;line-height:1}
.mlab .we{opacity:.7}
.mgrid{display:grid;grid-template-rows:repeat(7,auto);gap:2px}
.mg.tight .mgrid{gap:1px}
.mg.tight .mc{border-radius:1px}
.mc{display:block;width:var(--cs,10px);height:var(--cs,10px);border-radius:2px;background:var(--g-empty);position:relative;font-style:normal}
.mc:hover{box-shadow:0 0 0 1.5px var(--o-text)}
.mc.future{background:transparent}
.mc.future:hover{box-shadow:none}
.mc.plan{background:transparent;box-shadow:inset 0 0 0 1px var(--o-border)}
.mc.plan.we{box-shadow:inset 0 0 0 1px var(--o-border2)}
.mc.live{box-shadow:0 0 0 1.5px var(--o-text);animation:gpulse 1.6s ease-in-out infinite}
@keyframes gpulse{50%{opacity:.45}}
@media (prefers-reduced-motion:reduce){.mc.live{animation:none}}
.mc.hl{box-shadow:0 0 0 1.5px var(--o-bg),0 0 0 3px var(--o-text);z-index:1}
.mc.late,.sw.late{background:var(--o-danger)}
.mc.duesoon{background:transparent;box-shadow:inset 0 0 0 1.5px var(--o-danger)}
.mc.owing,.sw.owing{background:color-mix(in srgb,var(--o-danger) 22%,transparent)}
.sw.issued{background:transparent;box-shadow:inset 0 0 0 1.5px var(--o-text)}
.mc.ring,.sw.ring{box-shadow:0 0 0 1.5px var(--o-text)}
.sw.ring{background:transparent}
.mc.paydot::after,.sw.paydot::after{content:"";position:absolute;inset:30%;border-radius:50%;background:var(--o-bg);box-shadow:0 0 0 1px var(--o-text)}
.sw.paydot{background:var(--g-empty)}
.sw.plan{background:transparent;box-shadow:inset 0 0 0 1px var(--o-border)}
details.more{margin-top:14px;border-top:.5px solid var(--o-border2);padding-top:10px}
details.more summary{list-style:none;cursor:pointer;display:flex;align-items:center;justify-content:flex-start;gap:9px;font-size:13px;color:var(--o-text2)}
details.more summary::-webkit-details-marker{display:none}
details.more summary:focus-visible{outline:2px solid var(--color-ring-primary,var(--o-info));outline-offset:2px;border-radius:4px}
details.more summary b{color:var(--o-text);font-weight:var(--font-weight-semibold,600)}
.chev{width:6px;height:6px;border:solid var(--o-text2);border-width:0 1.5px 1.5px 0;flex:none;transition:transform .15s;transform:rotate(-45deg);margin-left:1px}
details.more[open] .chev{transform:rotate(45deg) translate(-1px,-1px)}
.morebody{container-type:inline-size;display:flex;flex-direction:column;gap:8px;margin-top:10px}
.facts{display:grid;grid-template-columns:auto 1fr;gap:3px 14px;margin:8px 0 0;font-size:13px}
.facts dt{color:var(--o-text2)}
.facts dd{margin:0}
.dstrip{display:flex;align-items:flex-start;gap:3px;flex-wrap:wrap;row-gap:8px}
.dcol{display:flex;flex-direction:column;align-items:center;gap:3px;flex:1;min-width:10px;max-width:16px}
.dcol .mc{width:100%;height:auto;aspect-ratio:1}
.dcol em{font-style:normal;font-size:9px;color:var(--o-text3)}
.wkgap{width:6px;flex:none}
table.lines{margin-top:14px}
table.lines tr.hl td{background:var(--o-bg2)}
table.lines td:first-child{white-space:nowrap}
.list li.hl{background:var(--o-bg2)}
.gsq{width:10px;height:10px;border-radius:2px;flex:none;display:inline-block}
.gsq.inl{margin-right:6px;vertical-align:-1px}
.tot{display:flex;justify-content:space-between;font-weight:var(--font-weight-semibold,600);padding:8px 0 0;border-top:.5px solid var(--o-border)}
.tip{position:absolute;z-index:5;background:var(--o-btn);color:var(--o-btn-text);font-size:12px;padding:6px 9px;border-radius:6px;white-space:nowrap;pointer-events:none;box-shadow:0 4px 12px rgba(0,0,0,.15)}
.tip b{font-weight:var(--font-weight-semibold,600)}
.meter{height:6px;border-radius:3px;background:var(--g-empty);margin-top:10px;overflow:hidden}
.meter i{display:block;height:100%;background:var(--g-ink)}
.amt{font-weight:var(--font-weight-semibold,600);min-width:64px;text-align:right}
.trow{display:flex;align-items:center;gap:10px;font-size:13px;background:var(--o-bg2);border-radius:8px;padding:6px 6px 6px 12px;margin-top:6px}
.trow .dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:currentColor;flex:none}
.timers{margin-top:14px;padding-top:12px;border-top:.5px solid var(--o-border2)}
.timers .eyebrow{margin-bottom:8px}
`;

/*
 * The grid's browser script, run after the bridge: everything hangs off window.otisGrid.
 */
export const gridScript = String.raw`
(() => {
  const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const LETTERS = ["M","T","W","T","F","S","S"], DOW = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
  const loc = () => otis.context.locale || undefined;
  const iso = t => new Date(t).toISOString().slice(0, 10);
  const add = (d, n) => iso(Date.parse(d + "T00:00:00Z") + n * 864e5);
  const dow = d => (new Date(d + "T00:00:00Z").getUTCDay() + 6) % 7;
  const between = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);
  // A timestamp's day where the person is: the host's time zone, or the browser's.
  const localDay = ts => {
    try { return new Intl.DateTimeFormat("en-CA", { timeZone: otis.context.timeZone || undefined, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ts)); }
    catch { return String(ts).slice(0, 10); }
  };
  const today = payload => (payload && payload.demo_as_of) || localDay(Date.now());
  const round1 = n => Math.round(n * 10) / 10;
  const hrs = n => round1(n).toLocaleString(loc()) + " h";
  const hw = n => { const v = round1(n); return v.toLocaleString(loc()) + (v === 1 ? " hour" : " hours"); };
  // A short date; a day in another year than this one carries its year, so last December never reads as next.
  const sd = d => new Date(d + "T00:00:00Z").toLocaleDateString(loc(), Object.assign({ day: "numeric", month: "short", timeZone: "UTC" }, d.slice(0, 4) !== String(new Date().getFullYear()) ? { year: "numeric" } : {}));
  const ld = d => new Date(d + "T00:00:00Z").toLocaleDateString(loc(), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  const longDay = d => new Date(d + "T00:00:00Z").toLocaleDateString(loc(), { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const monthName = d => new Date(d + "T00:00:00Z").toLocaleDateString(loc(), { month: "long", timeZone: "UTC" });
  const tint = (c, p) => "color-mix(in srgb," + c + " " + Math.round(p) + "%,transparent)";
  const cc = slot => "var(--c" + slot + ")";
  const gray = v => tint("var(--g-ink)", v);
  const plural = (n, one, many) => n.toLocaleString(loc()) + " " + (n === 1 ? one : many);

  // Every day from the Monday on or before "from" to the Sunday on or after "to".
  function days(from, to) {
    const out = [];
    for (let d = add(from, -dow(from)), end = add(to, 6 - dow(to)); d <= end; d = add(d, 1)) out.push(d);
    return out;
  }
  // A day's shade: from 40% to full colour at the person's own full day.
  const alpha = (hours, scale) => 40 + Math.round(Math.min(1, hours / scale) * 60);

  /*
   * All pages of a list tool in the business the card's own tool was called for, four pages at a time. Lists come
   * oldest first, so a cut would drop the newest records: the cap (40 pages) is far above the plan's 1,000 records,
   * and reaching it marks the result partial (out.partial) instead of passing it off as complete.
   */
  async function pages(name, args, max) {
    const scope = otis.args && otis.args.business_id ? { business_id: otis.args.business_id } : {};
    const one = async offset => {
      const r = await otis.call(name, Object.assign({}, scope, args || {}, { limit: 100, offset }));
      if (!r || r.ok === false || !r.data) throw new Error((r && r.message) || "Otis could not read " + name);
      return r.data;
    };
    let out = [], next = 0;
    for (let page = 0; next !== null && page < (max || 40); page += 4) {
      const batch = await Promise.all([0, 1, 2, 3].map(i => one(next + i * 100)));
      for (const data of batch) { out = out.concat(data.records || []); if (data.next_offset === null || data.next_offset === undefined) { next = null; break; } }
      if (next !== null) next += 400;
    }
    if (next !== null) out.partial = true;
    return out;
  }
  const once = {};
  const cached = (key, fn) => once[key] || (once[key] = fn().catch(e => { delete once[key]; throw e; }));

  const hoursOf = b => b.kind === "time" && /^(hours?|hrs?|h)$/i.test(String(b.unit).trim()) ? Number(b.quantity) || 0 : 0;

  /*
   * The person's work: every time item recorded in hours with its day, client and the share not yet invoiced
   * (on a draft counts as not invoiced), and each client's colour slot.
   */
  function work(payload) {
    return cached("work", async () => {
      const [items, clients] = await Promise.all([pages("billables_list"), pages("clients_list", { include_archived: true })]);
      const t = today(payload), yearAgo = add(t, -364);
      const names = {}; for (const c of clients) names[c.id] = c.name;
      const rows = [];
      for (const b of items) {
        const hours = hoursOf(b);
        if (!hours || !(b.worked_on || b.recorded_at)) continue;
        const open = b.amount_minor > 0 ? (b.remaining_minor + (b.reserved_minor || 0)) / b.amount_minor : (b.state === "invoiced" ? 0 : 1);
        rows.push({ id: b.id, d: b.worked_on || b.recorded_on || localDay(b.recorded_at), c: b.client_id, h: hours, u: hours * Math.min(1, Math.max(0, open)), ready: b.amount_minor > 0 ? hours * b.remaining_minor / b.amount_minor : 0, left: b.remaining_minor, p: b.project_id || null, desc: b.description, amount: b.amount_minor, rate: b.rate_minor });
      }
      rows.sort((a, b) => a.d.localeCompare(b.d));
      const recent = {};
      for (const r of rows) if (r.d >= yearAgo && r.d <= t) recent[r.c] = (recent[r.c] || 0) + r.h;
      const ranked = Object.keys(recent).sort((a, b) => recent[b] - recent[a] || String(names[a]).localeCompare(String(names[b])));
      // A client billed without hours (fixed prices, expenses, AI usage) takes a colour that is still free, largest first.
      const other = {}; for (const b of items) if (!recent[b.client_id]) other[b.client_id] = (other[b.client_id] || 0) + (b.amount_minor || 0);
      const slots = {}; ranked.concat(Object.keys(other).sort((a, b) => other[b] - other[a] || String(names[a]).localeCompare(String(names[b])))).forEach((id, i) => { slots[id] = i < 4 ? i + 1 : 5; });
      const W = { rows, items, names, today: t, slot: id => slots[id] || 5, ranked, partial: !!items.partial };
      W.byDay = filter => {
        const map = new Map();
        for (const r of rows) {
          if (filter && !filter(r)) continue;
          const x = map.get(r.d) || { d: r.d, t: 0, u: 0, h: {}, o: {}, items: [] };
          x.t += r.h; x.u += r.u; x.h[r.c] = (x.h[r.c] || 0) + r.h; x.o[r.c] = (x.o[r.c] || 0) + r.u; x.items.push(r);
          map.set(r.d, x);
        }
        return map;
      };
      W.scale = dayScale(W.byDay(r => r.d >= yearAgo && r.d <= t));
      return W;
    });
  }
  /*
   * The person's full day, for shading: the 90th percentile of their working days over the last year, between 4 and
   * 12 hours, to the half hour. ⚠️ A daily target the person sets would replace this (not decided).
   */
  function dayScale(map) {
    const totals = [...map.values()].map(x => x.t).filter(v => v > 0).sort((a, b) => a - b);
    if (!totals.length) return 8;
    const p = totals[Math.min(totals.length - 1, Math.floor(totals.length * 0.9))];
    return Math.min(12, Math.max(4, Math.round(p * 2) / 2));
  }
  /*
   * A day in clients' colours, in proportion: one band per client. With "invoiced", invoiced work turns grey and
   * work not yet invoiced keeps the client's colour.
   */
  function dayFill(x, W, invoiced) {
    if (!x || !x.t) return "var(--g-empty)";
    const a = alpha(x.t, W.scale);
    const keys = Object.keys(x.h).sort((p, q) => W.slot(p) - W.slot(q) || p.localeCompare(q));
    const colour = k => invoiced && x.o[k] < 0.01 ? gray(Math.round(a * 0.38)) : tint(cc(W.slot(k)), a);
    if (keys.length === 1) return colour(keys[0]);
    let acc = 0;
    return "linear-gradient(to right," + keys.map(k => { const f0 = acc / x.t * 100; acc += x.h[k]; return colour(k) + " " + f0 + "% " + acc / x.t * 100 + "%"; }).join(",") + ")";
  }

  // The compact grid every card shares: months above, day letters at the left, one square a day.
  // paint(d) returns { bg, cls, say }; say is what the readout or tooltip shows for that day.
  function mini(all, paint, o) {
    o = Object.assign({ labels: true, months: true, size: 10 }, o || {});
    const wrap = h("div", { class: "mg" + (o.labels ? "" : " nolab") + (o.tight ? " tight" : "") });
    // Squares are 10px where they fit and shrink with the card (.morebody is the container), so a year fills its
    // width; when even 5px squares do not fit, the oldest weeks go and the newest stay (lists run Monday to Sunday,
    // oldest first). 37 is the card's padding and border, 20 the day letters and their gap.
    const side = o.labels ? 20 : 0, whole = Math.ceil(all.length / 7);
    const fits = () => o.tight ? whole : Math.min(whole, Math.max(1, Math.floor(((document.documentElement.clientWidth || window.innerWidth) - 37 - side + 2) / 7)));
    let weeks = fits();
    fill(wrap, all.slice(-weeks * 7), paint, o, side);
    window.addEventListener("resize", () => { if (wrap.isConnected && fits() !== weeks) { weeks = fits(); wrap.replaceChildren(); fill(wrap, all.slice(-weeks * 7), paint, o, side); } });
    return wrap;
  }
  function fill(wrap, list, paint, o, side) {
    const weeks = Math.ceil(list.length / 7);
    wrap.style.setProperty("--cs", o.tight ? o.size + "px" : "clamp(5px,calc((100cqw - " + (side - 2) + "px) / " + weeks + " - 2px)," + o.size + "px)");
    const cols = "repeat(" + weeks + ",var(--cs))";
    const grid = h("div", { class: "mgrid", role: "img", "aria-label": o.label || "One square a day" }); grid.style.gridTemplateColumns = cols;
    if (o.months) {
      const m = h("div", { class: "mmon", "aria-hidden": "true" }); m.style.gridTemplateColumns = cols;
      let last = "";
      for (let w = 0; w < weeks; w++) {
        const mm = list[w * 7].slice(5, 7);
        m.append(h("span", {}, mm !== last && (w > 0 || Number(list[0].slice(8)) < 8) ? MONTHS[Number(mm) - 1] : ""));
        last = mm;
      }
      wrap.append(h("span"), m);
    }
    if (o.labels) wrap.append(h("div", { class: "mlab", "aria-hidden": "true" }, LETTERS.map((l, i) => h("span", { class: i > 4 ? "we" : "" }, l))));
    else wrap.append(h("span"));
    list.forEach((d, i) => {
      const p = paint(d) || {};
      const c = h("i", { class: "mc " + (p.cls || ""), "data-d": d });
      c.style.gridColumn = String(Math.floor(i / 7) + 1); c.style.gridRow = String(i % 7 + 1);
      if (p.bg) c.style.background = p.bg;
      if (p.ring) c.style.boxShadow = "inset 0 0 0 1.5px " + p.ring;
      if (o.link) { c.addEventListener("pointerenter", () => o.link(d, true)); c.addEventListener("pointerleave", () => o.link(d, false)); }
      if (o.readout && p.say) c.addEventListener("pointerenter", () => o.readout.replaceChildren(...[].concat(p.say)));
      if (o.tip && p.say) {
        c.addEventListener("pointerenter", () => {
          const t = tip(); t.replaceChildren(...[].concat(p.say)); t.hidden = false;
          const r = c.getBoundingClientRect(), g = wrap.getBoundingClientRect();
          t.style.left = Math.max(4, Math.min(window.innerWidth - t.offsetWidth - 4, g.right + 12)) + "px";
          t.style.top = (r.top + r.height / 2 - t.offsetHeight / 2 + window.scrollY) + "px";
        });
        c.addEventListener("pointerleave", () => { tip().hidden = true; });
      }
      grid.append(c);
    });
    if (o.readout) grid.addEventListener("pointerleave", () => o.readout.replaceChildren(...[].concat(o.idle || "")));
    wrap.append(grid);
  }
  // One tooltip for the whole card, kept inside the frame (hosts clip anything outside it).
  function tip() { let t = document.getElementById("tip"); if (!t) { t = h("div", { id: "tip", class: "tip", hidden: true }); document.body.append(t); } return t; }
  // A short range as one wide row of days, a square per day with its weekday under it.
  function strip(list, paint, link) {
    const row = h("div", { class: "dstrip", role: "img", "aria-label": "One square a day" });
    list.forEach((d, i) => {
      if (i && dow(d) === 0) row.append(h("span", { class: "wkgap" }));
      const p = paint(d) || {};
      const c = h("i", { class: "mc " + (p.cls || ""), "data-d": d, style: p.bg ? "background:" + p.bg : null, title: p.say || null });
      if (link) { c.addEventListener("pointerenter", () => link(d, true)); c.addEventListener("pointerleave", () => link(d, false)); }
      row.append(h("span", { class: "dcol" }, c, h("em", { "aria-hidden": "true" }, LETTERS[dow(d)])));
    });
    return row;
  }
  // Two-way highlight between grid days and the card's rows, both carrying data-d (one or more days, space separated).
  function linker(root) {
    return (d, on) => { for (const el of root.querySelectorAll('[data-d~="' + d + '"]')) el.classList.toggle("hl", on); };
  }
  // A row that lights up its days, and lights up when one of them is pointed at.
  function linked(el, dates, link) {
    el.setAttribute("data-d", [].concat(dates).join(" "));
    el.addEventListener("pointerenter", () => { for (const d of [].concat(dates)) link(d, true); });
    el.addEventListener("pointerleave", () => { for (const d of [].concat(dates)) link(d, false); });
    return el;
  }
  // A sentence that opens the grid: the chevron first, pointing right when closed and down when open.
  function more(sentence, body, open) {
    const det = h("details", { class: "more" }); if (open) det.open = true;
    det.append(h("summary", {}, h("i", { class: "chev", "aria-hidden": "true" }), h("span", {}, ...[].concat(sentence))), h("div", { class: "morebody" }, ...[].concat(body)));
    return det;
  }
  const key = (bg, label, cls) => h("span", { class: "k" }, h("i", { class: "sw " + (cls || ""), style: bg ? "background:" + bg : null }), label);
  const legend = keys => h("div", { class: "legend" }, keys);
  // The client keys: the top four by name, the rest together.
  function clientKeys(W, ids) {
    const shown = ids.slice().sort((a, b) => W.slot(a) - W.slot(b));
    const top = shown.filter(id => W.slot(id) < 5), rest = shown.filter(id => W.slot(id) === 5);
    return top.map(id => key(cc(W.slot(id)), W.names[id] || "Client")).concat(rest.length ? [key(cc(5), rest.length === 1 ? W.names[rest[0]] || "Client" : "Other clients")] : []);
  }
  const tile = (label, value, sub) => h("div", { class: "tile" }, h("div", { class: "label" }, label), h("div", { class: "value" }, value), sub ? h("div", { class: "tsub" }, sub) : null);
  const facts = rows => h("dl", { class: "facts" }, rows.filter(Boolean).map(([l, v]) => [h("dt", {}, l), h("dd", {}, v)]));

  window.otisGrid = { MONTHS, LETTERS, DOW, add, dow, between, localDay, today, hrs, hw, sd, ld, longDay, monthName, tint, cc, gray, plural, alpha,
    days, pages, cached, work, dayFill, mini, strip, linker, linked, more, key, legend, clientKeys, tile, facts, hoursOf };
})();
`;
