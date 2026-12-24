/*
 * What the report cards share, drawn with the grid's own squares, colours and legend:
 *   window.otisPeriods.days(...)   one square a day, with each month's, quarter's or year's amount above its weeks
 *   window.otisPeriods.squares(...) a block of squares per period, each square a fixed amount, stacked by client
 * The amounts above both always come from the tool's result, never from adding up what the card read. Runs after
 * gridScript.
 */
export const periodStyles = String.raw`
.pwrap{container-type:inline-size;margin-top:12px}
.pplot{--side:26px;display:grid;grid-template-columns:var(--side) minmax(0,1fr)}
.pcols{display:grid;gap:2px;justify-content:start;grid-template-columns:repeat(var(--weeks),minmax(0,16px))}
.phead{font-size:11px;line-height:15px;color:var(--o-text3);margin-bottom:6px}
.phead span{grid-row:1;white-space:nowrap;width:0;overflow:visible}
.phead .end{justify-self:end;display:flex;flex-direction:column;align-items:flex-end}
.phead b,.mcol b{display:block;color:var(--o-text);font-weight:var(--font-weight-medium,500);letter-spacing:-.02em;white-space:nowrap}
.phead b.nil,.mcol b.nil{color:var(--o-text3);font-weight:400}
/* The day names take the squares' height and never set it, so each stays on its row at every width. */
.dows.pd{contain:size;display:grid;grid-template-rows:repeat(7,minmax(0,1fr));gap:2px;font-size:clamp(7px,calc((100cqw - var(--side)) / var(--weeks) * .8),10px);color:var(--o-text3)}
.dows.pd span{display:flex;align-items:center;line-height:1}
.dows.pd .we{opacity:.75}
.pgrid{grid-template-rows:repeat(7,auto)}
.pc{display:block;aspect-ratio:1;border-radius:2px;background:var(--g-empty)}
.pc.out{background:transparent}
.pc.line{background:transparent;box-shadow:inset 0 0 0 1.5px var(--line)}
.pc.ahead{background:transparent;box-shadow:inset 0 0 0 1px var(--o-border2)}
.pc:not(.out):hover,.pc.hl{box-shadow:0 0 0 1.5px var(--o-bg),0 0 0 3px var(--o-text);position:relative;z-index:1}
.sw.line{background:transparent;box-shadow:inset 0 0 0 1.5px var(--o-text2)}
.pwrap+.readout{margin-top:8px}
.mwall{display:flex;gap:10px}
.mcol{flex:1}
.mcol b{font-size:12px;margin-bottom:5px}
.mcol em{display:block;font-style:normal;font-size:11px;color:var(--o-text3);margin-top:5px;white-space:nowrap}
.mblock{display:grid;gap:2px}
.mblock i{aspect-ratio:1;border-radius:2px;background:var(--g-empty)}
.mblock i.line{background:transparent;box-shadow:inset 0 0 0 1.5px var(--o-text2)}
.mwall.dim i:not(.lit){opacity:.35}
.narrow .pplot{--side:14px}
.narrow .phead{font-size:10px;line-height:13px}
.narrow .mwall{gap:5px}.narrow .mcol b,.narrow .mcol em{font-size:10px}.narrow .mblock{gap:1px}.narrow .mblock i{border-radius:1px}
.narrow .pwrap+.readout{white-space:normal;min-height:34px}
.narrow .tiles{grid-template-columns:repeat(3,1fr);gap:6px}.narrow .tile{padding:8px 9px}.narrow .tile .value{font-size:15px}
table.lines.rep th{white-space:nowrap}
table.lines.rep td:first-child{white-space:normal;overflow-wrap:anywhere;min-width:84px}
table.lines.rep .money{white-space:nowrap}
.narrow .tiles.tight .value{font-size:12.5px}
table.lines.rep.tight{font-size:11.5px}
table.lines.rep.tight th{font-size:11px}
table.lines.rep.tight th+th,table.lines.rep.tight td+td{padding-left:5px}
table.lines.rep.tight td:first-child{min-width:64px}
.card .legend .k{white-space:normal;overflow-wrap:anywhere;min-width:0}
.card .legend .k .sw{flex:none}
table.lines.rep.dots td:first-child{padding-left:16px;text-indent:-16px}
table.lines.rep .gsq{text-indent:0}
.slim,.narrow .wide{display:none}.narrow .slim{display:table-cell}
`;

export const periodScript = String.raw`
(() => {
  const G = window.otisGrid;
  const width = () => document.documentElement.clientWidth || window.innerWidth;
  const narrow = () => width() < 480;
  const sum = (list, f) => list.reduce((a, x) => a + f(x), 0);
  const loc = () => otis.context.locale || undefined;
  const digits = cur => { try { return new Intl.NumberFormat("en", { style: "currency", currency: cur }).resolvedOptions().maximumFractionDigits; } catch { return 2; } };
  const nf = (o, v) => { try { return new Intl.NumberFormat(loc(), o).format(v); } catch { return String(Math.round(v)); } };
  // An amount in full without cents, shortened ($19.6K), and shortened without its currency, for the narrowest places.
  // Below ten, cents are most of the amount, so they stay.
  const tiny = (v, cur) => v !== 0 && Math.abs(v / 10 ** digits(cur)) < 10;
  const whole = (v, cur) => tiny(v, cur) ? money(v, cur) : nf({ style: "currency", currency: cur, maximumFractionDigits: 0, minimumFractionDigits: 0 }, v / 10 ** digits(cur));
  const short = (v, cur) => tiny(v, cur) ? money(v, cur) : nf({ style: "currency", currency: cur, notation: "compact", maximumFractionDigits: 1, minimumFractionDigits: 0 }, v / 10 ** digits(cur));
  const bare = (v, cur) => { const n = v / 10 ** digits(cur); return tiny(v, cur) ? nf({ maximumFractionDigits: digits(cur) }, n) : nf({ notation: "compact", maximumFractionDigits: Math.abs(n) >= 9950 || Math.abs(n) < 1000 ? 0 : 1 }, n); };
  // How wide a label really is, in the card's own font.
  const pen = document.createElement("canvas").getContext("2d");
  const wide = (s, size) => { if (!pen) return s.length * size * .6; pen.font = "500 " + size + "px " + getComputedStyle(document.body).fontFamily; return pen.measureText(s).width * .99; };
  // The longest form of these amounts that fits the room each has.
  function fit(values, cur, px, size) { return [whole, short, bare].find(f => Math.max(...values.map(v => wide(f(v, cur), size))) + 3 <= px) || bare; }
  // Where even the shortest form is too long, neighbours make way: the latest amounts stay, an empty period's dash goes
  // first. labels: { el, text, at (its left edge), nil } from left to right.
  function thin(labels, size) {
    const kept = [];
    const clear = l => kept.every(k => l.at < k.at ? l.at + wide(l.text, size) + 3 <= k.at : k.at + wide(k.text, size) + 3 <= l.at);
    for (const nil of [false, true]) for (const l of labels.slice().reverse()) if (!!l.nil === nil) { if (clear(l)) kept.push(l); else l.el.style.visibility = "hidden"; }
  }

  // An amount in full, which settle() shortens where it does not fit.
  const amount = (v, cur) => { const e = h("span", { class: "money" }, money(v, cur)); const n = Math.abs(v / 10 ** digits(cur)), full = money(v, cur), round = n >= 1000 ? whole(v, cur) : full; e.forms = [full, round, n >= 10000 ? short(v, cur) : round, nf({ maximumFractionDigits: n >= 1000 ? 0 : digits(cur) }, v / 10 ** digits(cur))]; return e; };
  /*
   * Shortens amounts that do not fit, once the card is on the page: in full, then without cents, then $19.8B, the same
   * way for a whole table, for all the tiles and for the headline. Amounts below a thousand always keep their cents. Pointing at a shortened amount gives it in full.
   */
  function settle(root) {
    const set = (list, f) => { for (const e of list) { e.textContent = e.forms[f]; if (e.forms[f] !== e.forms[0]) e.title = e.forms[0]; else e.removeAttribute("title"); } };
    const until = (list, fits, forms = 3) => { for (let f = 0; list.length && f < forms; f++) { set(list, f); if (fits()) return true; } return !list.length; };
    const inside = (e, box) => e.getBoundingClientRect().width <= box.clientWidth - parseFloat(getComputedStyle(box).paddingLeft) - parseFloat(getComputedStyle(box).paddingRight) + .5;
    for (const box of root.querySelectorAll(".big, .tiles, table")) {
      const list = [...box.querySelectorAll(".money")];
      const row = () => inside(box, box.parentNode) && list.every(e => e.getClientRects().length < 2);
      // A phone's table that is still too wide is set smaller, and at the very last without the currency, which the
      // headline names.
      if (box.matches("table")) { box.classList.remove("tight"); if (!until(list, row)) { box.classList.add("tight"); until(list, row, 4); } }
      // Tiles that still cannot hold their amounts, such as three decimals after a long currency code, are set smaller.
      else { const all = () => list.every(e => inside(e, box.matches(".big") ? box.parentNode : e.closest(".tile")) && e.getClientRects().length < 2); box.classList.remove("tight"); if (!until(list, all)) { box.classList.add("tight"); until(list, all, 4); } }
    }
  }

  // A period's short name and first day: 2026-03, 2026-Q1 or 2026. A new year says which.
  const name = (p, i) => /^\d{4}$/.test(p) ? p : (/Q/.test(p) ? p.slice(5) : G.MONTHS[Number(p.slice(5)) - 1]) + (i > 0 && /-(01|Q1)$/.test(p) ? " " + p.slice(2, 4) : "");
  const start = p => /^\d{4}$/.test(p) ? p + "-01-01" : /Q/.test(p) ? p.slice(0, 5) + String((Number(p.slice(6)) - 1) * 3 + 1).padStart(2, "0") + "-01" : p + "-01";

  /*
   * One square a day. r: { title, from, to, currency, periods }. events: { d, v, c (colour), out (money going back or
   * out: an outline), say }. A day shows its events as bands in proportion, stronger for a larger amount.
   * o: { amount(period) or null for names only, link, readout, idle, zone(day) a background, today }.
   */
  function days(r, events, o) {
    // At most a year; about nine months on a phone, from the first of a month, so the squares stay large enough to tap.
    const small = narrow(), from = small && r.from < G.add(r.to, -290) ? G.add(G.add(r.to, -290).slice(0, 7) + "-28", 7).slice(0, 7) + "-01" : r.from > G.add(r.to, -370) ? r.from : G.add(r.to, -364);
    const shown = r.periods.filter((p, i) => start(p.period) >= from || (i === 0 && r.from === from));
    const at = p => start(p.period) < from ? from : start(p.period);
    // The last period keeps four weeks of room for its amount, even on its first day.
    const last = shown.length ? G.add(at(shown[shown.length - 1]), 21) : r.to, list = G.days(from, last > r.to ? last : r.to), weeks = list.length / 7;
    const col = d => Math.floor(list.indexOf(d) / 7), cell = Math.min(18, (width() - 37 - (small ? 14 : 26)) / weeks);
    const head = h("div", { class: "pcols phead" });
    const labels = [], size = small ? 10 : 11, coarse = shown.length > 0 && /Q|^\d{4}$/.test(shown[0].period);
    const form = o.amount && shown.length ? fit(shown.map(o.amount), r.currency, cell * (coarse ? 12 : 4) + 2, size) : null;
    shown.forEach((p, i) => {
      // A first period cut to a few days has no room for a label of its own.
      if (shown[i + 1] && col(at(shown[i + 1])) - col(at(p)) < 4) return;
      const v = o.amount && o.amount(p), s = h("span", {}, name(p.period, cell * (coarse ? 12 : 4) < 40 ? 0 : i), o.amount ? h("b", { class: v ? "" : "nil" }, v ? form(v, r.currency) : "–") : null);
      s.style.gridColumn = String(col(at(p)) + 1);
      // A quarter or year that has just begun writes its amount towards the left, where there is room.
      if (coarse && i && (weeks - col(at(p))) * cell < 46) { s.className = "end"; s.style.gridColumn = String(weeks); }
      if (o.amount) labels.push({ el: s.querySelector("b"), text: v ? form(v, r.currency) : "–", nil: !v, at: s.className ? weeks * cell - wide(form ? form(v, r.currency) : "", size) : col(at(p)) * cell });
      head.append(s);
    });
    thin(labels, size);
    const map = new Map(); for (const e of events) if (e.d >= from && e.d <= r.to) { if (!map.has(e.d)) map.set(e.d, []); map.get(e.d).push(e); }
    const sizes = [...map.values()].map(x => sum(x.filter(e => !e.out), e => e.v)).filter(v => v > 0).sort((a, b) => a - b), full = sizes[Math.floor(sizes.length * .9)] || 1;
    const grid = h("div", { class: "pcols pgrid", role: "img", "aria-label": r.title + ", one square a day" + (o.amount ? ". " + shown.map((p, i) => name(p.period, i) + " " + whole(o.amount(p), r.currency)).join(", ") : "") });
    list.forEach((d, i) => {
      const out = d < from || d > r.to, x = map.get(d) || [], fill = x.filter(e => !e.out), t = sum(fill, e => e.v);
      const c = h("i", { class: "pc" + (out ? " out" : !fill.length && x.length ? " line" : !x.length && o.today && d > o.today ? " ahead" : ""), "data-d": out ? null : d });
      c.style.gridColumn = String(Math.floor(i / 7) + 1); c.style.gridRow = String(i % 7 + 1);
      if (fill.length) {
        const a = 55 + Math.round(Math.min(1, t / full) * 45), by = new Map(); let acc = 0;
        for (const e of fill) by.set(e.c, (by.get(e.c) || 0) + e.v);
        c.style.background = by.size === 1 || !t ? G.tint(fill[0].c, a) : "linear-gradient(to right," + [...by].map(([k, v]) => { const f = acc / t * 100; acc += v; return G.tint(k, a) + " " + f + "% " + acc / t * 100 + "%"; }).join(",") + ")";
      } else if (x.length) c.style.setProperty("--line", x[0].c);
      else if (!out && o.zone && o.zone(d)) c.style.background = o.zone(d);
      if (!out) {
        c.addEventListener("pointerenter", () => { o.link(d, true); o.readout.replaceChildren(h("b", {}, G.longDay(d)), " · " + (x.length ? x.map(e => e.say).join(", ") : "nothing")); });
        c.addEventListener("pointerleave", () => o.link(d, false));
      }
      grid.append(c);
    });
    const idle = () => o.readout.replaceChildren(...[].concat(o.idle));
    grid.addEventListener("pointerleave", idle); idle();
    return h("div", { class: "pwrap", "data-from": from > r.from ? from : null }, h("div", { class: "pplot", style: "--weeks:" + weeks }, h("span"), head,
      h("div", { class: "dows pd", "aria-hidden": "true" }, (small ? G.LETTERS : G.DOW).map((l, i) => h("span", { class: i > 4 ? "we" : "" }, l))), grid));
  }

  // The amount one square stands for: 1, 2 or 5 and zeros, the smallest that keeps the largest period to 42 squares.
  function unitFor(peak) { for (let p = 1; ; p *= 10) for (const n of [1, 2, 5]) if (peak / (n * p) <= 42) return n * p; }
  // n squares shared over weights, largest remainder first, so they add up to n.
  function share(n, weights) {
    const all = sum(weights, x => x) || 1, exact = weights.map(w => n * w / all), out = exact.map(Math.floor);
    let left = n - sum(out, x => x);
    for (const i of exact.map((x, k) => k).sort((a, b) => (exact[b] - out[b]) - (exact[a] - out[a]))) { if (!left) break; out[i]++; left--; }
    return out;
  }
  /*
   * A block of squares per period, filled from the bottom. periods: { period, total, parts: [{ id, v, c, label }] }.
   * o: { fmt(value), form(values, px, size) the label's format, readout, title }. A period with any money has at least
   * one square; one below zero (credit notes above invoices) is outlined. At most the latest 12 periods are drawn.
   */
  function squares(all, o) {
    const small = narrow(), periods = all.slice(-12), n = periods.length;
    const cols = n === 1 ? 14 : n === 2 ? 12 : n <= 4 ? (small ? 6 : 8) : small ? (n > 8 ? 3 : 4) : n <= 6 ? 6 : 4;
    const peak = Math.max(...periods.map(p => Math.abs(p.total))), unit = unitFor(peak || 1), rows = Math.max(1, Math.ceil(Math.round(peak / unit) / cols));
    const gap = small ? 5 : 10, room = Math.min(cols * 19, (width() - 37 - gap * (n - 1)) / n) + gap - 4, form = o.form(periods.map(p => p.total), room, small ? 10 : 12);
    const idle = () => o.readout.replaceChildren("One square is " + o.fmt(unit) + "." + (periods.some(p => p.total < 0) ? " Outlined is money credited back." : ""));
    const wall = h("div", { class: "mwall", role: "img", "aria-label": o.title + ": " + periods.map((p, i) => name(p.period, i) + " " + o.fmt(p.total)).join(", ") }, periods.map((p, i) => {
      const count = p.total ? Math.max(1, Math.round(Math.abs(p.total) / unit)) : 0, parts = p.parts.filter(x => x.v > 0), fill = [];
      if (p.total > 0) share(count, parts.map(x => x.v)).forEach((k, j) => { for (; k > 0; k--) fill.push(parts[j]); });
      const block = h("div", { class: "mblock", style: "grid-template-columns:repeat(" + cols + ",minmax(0,1fr))" });
      for (let y = rows - 1; y >= 0; y--) for (let x = 0; x < cols; x++) {
        const k = y * cols + x, part = fill[k];
        block.append(h("i", { class: p.total < 0 && k < count ? "line" : null, "data-c": part ? part.id : null, style: part ? "background:" + part.c : null }));
      }
      const col = h("div", { class: "mcol", style: "max-width:" + cols * 19 + "px" }, h("b", { class: p.total ? "" : "nil" }, p.total ? form(p.total) : "–"), block, h("em", {}, name(p.period, room < 38 ? 0 : i)));
      col.addEventListener("pointerenter", () => o.readout.replaceChildren(h("b", {}, name(p.period, i) + " · " + o.fmt(p.total)), p.parts.length && p.parts[0].label ? " · " + p.parts.filter(x => x.v).map(x => x.label + " " + o.fmt(x.v)).join(", ") : ""));
      return col;
    }));
    const pitch = (Math.min(cols * 19, (width() - 37 - gap * (n - 1)) / n)) + gap;
    thin([...wall.children].map((c, i) => ({ el: c.firstChild, text: c.firstChild.textContent, nil: !periods[i].total, at: i * pitch })), small ? 10 : 12);
    wall.addEventListener("pointerleave", idle); idle();
    return h("div", { class: "pwrap" }, wall);
  }
  // Pointing at a client's row lights its own squares and dims the rest.
  function lightSquares(tr, wall, id) {
    const on = v => { tr.classList.toggle("hl", v); wall.firstChild.classList.toggle("dim", v); for (const i of wall.querySelectorAll("[data-c]")) if (i.getAttribute("data-c") === id) i.classList.toggle("lit", v); };
    tr.addEventListener("pointerenter", () => on(true)); tr.addEventListener("pointerleave", () => on(false)); return tr;
  }
  // Pointing at a row lights that row and its own days only; a day lights every row it belongs to.
  function lightDays(root, tr, dates) {
    const mine = new Set(dates); tr.setAttribute("data-d", [...mine].join(" "));
    const on = v => { tr.classList.toggle("hl", v); for (const c of root.querySelectorAll(".pc[data-d]")) if (mine.has(c.getAttribute("data-d"))) c.classList.toggle("hl", v); };
    tr.addEventListener("pointerenter", () => on(true)); tr.addEventListener("pointerleave", () => on(false)); return tr;
  }
  // heads: [label, class]; the first column reads from the left, the figures from the right.
  const table = (heads, rows, dots) => h("table", { class: "lines rep" + (dots ? " dots" : "") }, h("thead", {}, h("tr", {}, heads.map(([t, c], i) => h("th", { class: (i ? "r " : "") + (c || "") }, t)))), h("tbody", {}, rows));
  const cell = (v, c) => h("td", { class: "r num " + (c || "") }, v);
  const dot = c => h("i", { class: "gsq inl", style: "background:" + c });
  const none = () => h("span", { class: "muted" }, "none");
  // Draws again when the width really changes, because what fits changes with it.
  function onWidth(draw) { let was = width(); window.addEventListener("resize", () => { if (Math.abs(width() - was) > 24 || (width() < 480) !== (was < 480)) { was = width(); draw(); } }); }

  window.otisPeriods = { narrow, sum, whole, short, bare, amount, settle, fit, name, days, squares, lightSquares, lightDays, table, cell, dot, none, onWidth };
})();
`;
