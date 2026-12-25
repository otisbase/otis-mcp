import { recordView } from "./records";

/*
 * Business setup: an inline card for business_get, business_set and tax_profile_set. What invoices carry, one row
 * each, and what is still open. Only what stops an invoice from being issued counts as a step left: the tax facts
 * taxBlockers (src/billing.ts) asks for. Address and payment details are optional and say so.
 */
const script = String.raw`
const numbered = (prefs, n) => (prefs.prefix || "") + String(n).padStart(prefs.number_padding || 1, "0");
const currencyName = code => { try { return new Intl.NumberFormat(otis.context.locale || undefined, { style: "currency", currency: code, currencyDisplay: "name" }).formatToParts(2).find(p => p.type === "currency").value; } catch { return code; } };
// What a tax profile still lacks before an invoice can be issued, and what to ask for it.
function taxStep(t) {
  if (!t || t.registration_status === "unknown") return ["Not set up yet", "Set up tax", "Help me set up tax for my business in Otis."];
  if (R.needsRegion(t)) return [t.country === "CA" ? "Your province is missing" : "Your state is missing", "Add", "Add my " + (t.country === "CA" ? "province" : "state") + " to my tax profile in Otis."];
  if (t.registration_status === "registered" && !(t.registrations || []).length) return ["Your registration number is missing", "Add", "Add my tax registration number in Otis."];
  return null;
}
// "Pacific Time": the zone as people call it, or its city where the language has no name for it.
const zoneLabel = zone => { if (zone === "UTC") return zone; try { return new Intl.DateTimeFormat(otis.context.locale || undefined, { timeZone: zone, timeZoneName: "longGeneric" }).formatToParts(new Date()).find(p => p.type === "timeZoneName").value; } catch { return zone.split("/").pop().replace(/_/g, " "); } };
// Before tax is set up the step for it is enough: the state or country brings the time zone along.
function zoneRow(c, tax) {
  if (!c || (c.source === "utc" && !tax)) return null;
  if (c.source === "set") return ["Time zone", zoneLabel(c.time_zone)];
  if (c.source === "tax_profile") return ["Time zone", zoneLabel(c.time_zone) + ", from your tax profile"];
  return ["Time zone", "Not set. Dates follow " + zoneLabel(c.time_zone) + " for now.", "optional", ["Set", "Set my time zone in Otis."]];
}
R.show("Otis could not load your business.", (d, extra) => {
  if (d.setup_required) return [R.head("Your business", ["Not set up yet", "warn"]), R.big("Set up your business"),
    R.sub("Otis needs your business name and currency first. The rest can wait."), R.actions(askButton("Set up", "Help me set up my business in Otis.", { class: "primary" }))];
  const args = R.args(), prefs = d.invoice_preferences || {}, tax = d.tax_profile, step = taxStep(tax), issued = extra.last > 0;
  const next = extra.last !== undefined ? "Next is " + numbered(prefs, issued ? extra.last + 1 : prefs.starting_number || 1) : prefs.starting_number ? "Start at " + numbered(prefs, prefs.starting_number) : prefs.prefix ? "Start with " + prefs.prefix : "Counted up from 1";
  const taxLabel = tax ? ["US", "CA"].includes(tax.country) ? "Sales tax" : "Tax" : ["USD", "CAD"].includes(d.currency) ? "Sales tax" : "Tax";
  const numbers = tax && (tax.registrations || []).map(r => r.number + (tax.registrations.length > 1 ? " (" + r.jurisdiction + ")" : "")).join(", ");
  const series = (given, stored, label, fallback) => { if (!given) return null; const p = stored || {}, prefix = p.prefix === undefined ? fallback : p.prefix;
    return [label, p.starting_number ? "From " + numbered({ prefix, number_padding: p.number_padding }, p.starting_number) : "Start with " + (prefix || "1")]; };
  return [R.head(R.saved() ? "Business saved" : "Your business", step ? ["One step left", "warn"] : ["Ready to invoice", "ok"]), R.big(d.name),
    R.sub("Invoices in " + currencyName(d.currency) + (step ? ". Set up tax before you issue the " + (issued ? "next" : "first") + " one." : ".")),
    R.rows([
      d.billing_address ? ["Address", d.billing_address] : ["Address", "Not added. It goes on every invoice.", "optional", ["Add", "Add my business address in Otis."]],
      ["Invoice numbers", next],
      zoneRow(d.calendar, tax),
      series(args.estimate_preferences, d.estimate_preferences, "Estimate numbers", "EST-"),
      series(args.credit_note_preferences, d.credit_note_preferences, "Credit notes", "CN-"),
      args.invoice_preferences && args.invoice_preferences.default_note ? ["Invoice note", prefs.default_note] : null,
      prefs.payment_instructions ? ["How to pay", prefs.payment_instructions] : ["How to pay", "Not added. It goes on every invoice.", "optional", ["Add", "Add payment instructions to my invoices in Otis."]],
      step ? [taxLabel, step[0], "needed", [step[1], step[2]]]
        : [taxLabel, (tax.registration_status === "registered" ? "Registered in " + R.place(tax) + (numbers ? ", " + numbers : "") : "Not registered in " + R.place(tax)) + ", checked " + day(tax.reviewed_on)]])];
}, async d => {
  if (d.setup_required) return null;
  const invoices = await R.list("invoices_list");
  return invoices && !invoices.partial ? { last: invoices.reduce((n, i) => Math.max(n, i.number || 0), 0) } : null;
});
`;

export const setupView = recordView("Business setup", "", script);
