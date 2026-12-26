import type { Business } from "./models";

/*
 * The calendar day of a business. A date Otis sets itself (an invoice's issue day, "today" in reports and overdue
 * balances) is the day where the business is, not the day in UTC: at 8 pm on 31 December in New York it is already
 * 1 January in UTC. The zone is the one saved with business_set; without one it follows the country and state in the
 * tax profile, which every business has before it can issue; without either it is UTC.
 *
 * A day is saved with the record when it is made (`issued_on`, `recorded_on`, `voided_on`), so changing the zone later
 * never moves a record. Plan limits and the recurring alarm stay on UTC.
 */

/** set: saved by the owner. tax_profile: follows from the country and state. assumed: the country has several zones and
 * the tax profile does not say which, so its most populous one is used. utc: nothing is known yet. */
export type Calendar = { time_zone: string; source: "set" | "tax_profile" | "assumed" | "utc" };

/** An IANA zone as the runtime spells it, or null. Offsets and abbreviations such as EST are refused: they ignore summer time. */
export function zoneName(value: string): string | null {
  if (value !== "UTC" && !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)+$/.test(value)) return null;
  try { return new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone; } catch { return null; }
}

/** The calendar day at a moment in a zone, YYYY-MM-DD. */
export function dayIn(zone: string, at: number = Date.now()): string {
  if (zone === "UTC") return new Date(at).toISOString().slice(0, 10);
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, calendar: "gregory", numberingSystem: "latn", year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(at).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

type Region = [codes: string, zone: string];
// States and provinces by zone: "code name", separated by commas. One with two zones gets the zone most of its people live in.
const REGIONS: Record<string, Region[]> = {
  US: [
    ["CT connecticut, DE delaware, DC district of columbia, FL florida, GA georgia, IN indiana, KY kentucky, ME maine, MD maryland, MA massachusetts, MI michigan, NH new hampshire, NJ new jersey, NY new york, NC north carolina, OH ohio, PA pennsylvania, RI rhode island, SC south carolina, VT vermont, VA virginia, WV west virginia", "America/New_York"],
    ["AL alabama, AR arkansas, IL illinois, IA iowa, KS kansas, LA louisiana, MN minnesota, MS mississippi, MO missouri, NE nebraska, ND north dakota, OK oklahoma, SD south dakota, TN tennessee, TX texas, WI wisconsin", "America/Chicago"],
    ["CO colorado, ID idaho, MT montana, NM new mexico, UT utah, WY wyoming", "America/Denver"],
    ["AZ arizona", "America/Phoenix"], ["CA california, NV nevada, OR oregon, WA washington", "America/Los_Angeles"],
    ["AK alaska", "America/Anchorage"], ["HI hawaii", "Pacific/Honolulu"], ["PR puerto rico, VI virgin islands", "America/Puerto_Rico"], ["GU guam, MP northern mariana islands", "Pacific/Guam"], ["AS american samoa", "Pacific/Pago_Pago"],
  ],
  CA: [
    ["ON ontario, QC quebec", "America/Toronto"], ["MB manitoba", "America/Winnipeg"], ["SK saskatchewan", "America/Regina"], ["AB alberta, NT northwest territories", "America/Edmonton"],
    ["BC british columbia", "America/Vancouver"], ["YT yukon", "America/Whitehorse"], ["NS nova scotia, PE prince edward island", "America/Halifax"], ["NB new brunswick", "America/Moncton"],
    ["NL newfoundland", "America/St_Johns"], ["NU nunavut", "America/Iqaluit"],
  ],
  AU: [
    ["NSW new south wales, ACT australian capital territory", "Australia/Sydney"], ["VIC victoria", "Australia/Melbourne"], ["TAS tasmania", "Australia/Hobart"], ["QLD queensland", "Australia/Brisbane"],
    ["SA south australia", "Australia/Adelaide"], ["NT northern territory", "Australia/Darwin"], ["WA western australia", "Australia/Perth"],
  ],
};
const PLACES = Object.fromEntries(Object.entries(REGIONS).map(([country, regions]) => [country, regions.flatMap(([list, zone]) =>
  list.split(", ").map(entry => { const [code, ...name] = entry.split(" "); return { code, name: name.join(" ").toUpperCase(), zone }; }))
  // "West Virginia" before "Virginia".
  .sort((a, b) => b.name.length - a.name.length)]));
/** Where nearly everyone in a country with several zones lives, so its tax profile is enough. */
const MAINLAND: Record<string, string> = { AR: "America/Argentina/Buenos_Aires", CL: "America/Santiago", CN: "Asia/Shanghai", CY: "Asia/Nicosia", DE: "Europe/Berlin", ES: "Europe/Madrid",
  MY: "Asia/Kuala_Lumpur", NZ: "Pacific/Auckland", PT: "Europe/Lisbon", UA: "Europe/Kyiv" };
/** Its most populous zone, when a country is spread over several: closer than UTC, but the user should confirm. */
const MOST_PEOPLE: Record<string, string> = { AU: "Australia/Sydney", BR: "America/Sao_Paulo", CA: "America/Toronto", ID: "Asia/Jakarta", KZ: "Asia/Almaty", MX: "America/Mexico_City", RU: "Europe/Moscow", US: "America/New_York" };

/** The zone of a state or province written as people do: "NY", "New York", "US-NY", "Portland, OR". */
function regionZone(country: string, region: string): string | undefined {
  const words = region.normalize("NFD").replace(/\p{M}/gu, "").replace(/\./g, "").toUpperCase().replace(/[^A-Z]+/g, " ").trim(), places = PLACES[country] ?? [];
  const last = words.split(" ").pop();
  return (places.find(p => p.name === words) ?? places.find(p => p.code === last) ?? places.find(p => ` ${words} `.includes(` ${p.name} `)))?.zone;
}
/** The only zone of a country, from the runtime's own time zone data. */
function onlyZone(country: string): string | undefined {
  try {
    const locale = new Intl.Locale("und", { region: country }) as Intl.Locale & { getTimeZones?(): string[] | undefined; timeZones?: string[] };
    const zones = locale.getTimeZones?.() ?? locale.timeZones;
    return zones?.length === 1 ? zones[0] : undefined;
  } catch { return undefined; }
}

export function calendarOf(business: Pick<Business, "time_zone" | "tax_profile"> | null): Calendar {
  if (business?.time_zone) return { time_zone: business.time_zone, source: "set" };
  const country = business?.tax_profile?.country, region = business?.tax_profile?.region;
  if (country) {
    const sure = (region && regionZone(country, region)) || MAINLAND[country] || onlyZone(country);
    if (sure) return { time_zone: sure, source: "tax_profile" };
    if (MOST_PEOPLE[country]) return { time_zone: MOST_PEOPLE[country], source: "assumed" };
  }
  return { time_zone: "UTC", source: "utc" };
}

/** What business_get and the setup tools return: the business with the calendar its dates follow. */
export const withCalendar = <T extends Business>(business: T) => ({ ...business, calendar: calendarOf(business) });

/** The business facts a draft or an issued document keeps. The time zone is not on them, so setting it never makes a draft stale. */
export function businessFacts({ time_zone: _, ...facts }: Business): Business { return facts; }

/** For invoice_check: a draft whose dates look like a slip, most often last year's in place of this year's. Advice only: a late or backdated invoice can be right. */
export function dateNotice(dates: { supply_date: string; due_date: string }, issue_date: string) {
  const far = Math.abs(Date.parse(dates.supply_date) - Date.parse(issue_date)) > 200 * 86_400_000, late = dates.due_date < issue_date;
  if (!far && !late) return {};
  const what = [late && `it is already overdue the day it is issued (due ${dates.due_date})`, far && `its supply date, ${dates.supply_date}, is more than six months from today`].filter(Boolean).join(" and ");
  return { date_notice: `Issued on ${issue_date}, ${what}. Check the year against what the user said and the dates of the work, and correct the draft with invoice_update_draft or ask before issuing.` };
}

/** For invoice_check: a due date that no longer fits the client's saved terms, as when a draft waited a few days. Advice only: the user may have agreed another day. */
export function termsNotice(invoice: { due_date: string }, issue_date: string, payment_days?: number) {
  if (payment_days === undefined) return {};
  const days = Math.round((Date.parse(invoice.due_date) - Date.parse(issue_date)) / 86_400_000);
  if (days === payment_days) return {};
  const due = new Date(Date.parse(issue_date) + payment_days * 86_400_000).toISOString().slice(0, 10);
  return { terms_notice: `This client's saved terms are ${payment_days} days. Issued on ${issue_date}, the invoice is due on ${invoice.due_date}, ${days} days later. Unless the user agreed that day, set due_date ${due} with invoice_update_draft before issuing.` };
}

/** For invoice_check: the date a draft gets if it is issued now, and what to ask when the zone is not certain. */
export function issueDate(business: Business, at?: number) {
  const calendar = calendarOf(business), issue_date = dayIn(calendar.time_zone, at);
  return { issue_date, time_zone: calendar.time_zone, ...(calendar.source === "assumed" || calendar.source === "utc" ? {
    time_zone_notice: `If issued now, this invoice is dated ${issue_date}, the day in ${calendar.time_zone}. ${calendar.source === "utc" ? "No time zone is known for this business" : "That zone is a guess from the country alone"}. If it is another day where the user is, ask for their city and save time_zone with business_set, along with the current name, currency and billing address, before issuing.` } : {}) };
}
