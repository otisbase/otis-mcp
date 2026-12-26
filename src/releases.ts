import type { Operation } from "./models";

/**
 * The one source of release notes. Every surface reads these entries: the website changelog and
 * its feed, /docs, /llms.txt and /docs/changelog.md, the one-time What's New note in tool responses, otis_menu, and
 * `npm run release`, which writes CHANGELOG.md, README sections, GitHub release notes, server.json and listing text.
 *
 * Newest first. One Otis version for the server, the MCP Registry and every plugin. Add an entry before each release;
 * a test fails if an offered tool appears in no entry. Write for the people who use Otis: plain words, no code names.
 * Entries are public as soon as the site or service deploys. News of the website alone goes on its blog, not here.
 */
export interface Release {
  /** Semantic version, shared by the server, server.json and every plugin. */
  version: string;
  /** Release day, YYYY-MM-DD. */
  date: string;
  /** One short headline. */
  title: string;
  /** One or two sentences. */
  summary: string;
  /**
   * What the release looks like, shown on the changelog between the summary and What changed.
   * Every release after 1.1.0 needs at least one; a test fails without it. One is enough, more become a small gallery.
   */
  images?: ReleaseImage[];
  /** What changed, one plain sentence each. */
  changes: string[];
  /** Tools this release adds. A tool can be named only once, in the release that added it. */
  tools?: Operation[];
  /**
   * False while OpenAI has not approved this release's new tools: ChatGPT users do not hear about them yet. Set it to
   * true when OpenAI approves the plugin version that carries them.
   */
  chatgpt?: boolean;
}

/** A picture of a release. The website keeps the files, named by version and `name`. */
export interface ReleaseImage {
  name: string;
  /** What the picture shows, in a sentence or two, for people who can't see it. */
  alt: string;
}

export const releases: Release[] = [
  {
    version: "1.4.0",
    date: "2026-12-26",
    title: "Find and bill the work you forgot",
    summary: "Ask “what haven’t I billed?” and go from recorded hours to invoices you approve one by one. Otis also tells you who you paid, what you still owe and what the whole business made.",
    images: [
      { name: "unbilled", alt: "The question “What’s ready to invoice?” and the card Otis answers with: $1,512 and 10.5 hours not yet billed across four clients, each with its amount, its last 12 weeks of work and a button to draft the invoice." }
    ],
    changes: [
      "A new Bill unbilled work skill lists what you never invoiced by client, drafts what you choose, shows each draft in full and issues it only after your yes.",
      "Say how and when you paid a bill, or that you haven’t yet, what it was for, and whether you have the vendor’s W-9. Otis never stores a tax ID.",
      "Ask who you paid this year and see totals for each vendor. For a US business, see who may need a Form 1099-NEC or 1099-MISC, by the IRS lines of the year you paid them. It is a list to check with your accountant.",
      "Ask what the whole business made, on the day money moved or on the day you invoiced, with sales tax kept apart.",
      "See the bills you still owe, and expenses that look entered twice.",
      "Ask who owes you and also see how fast each client paid before, their email and the reminders you recorded.",
      "List invoices, payments and expenses between two days.",
      "Your assistant checks the year before you issue an invoice: when the due date has already passed or the date of the work is far off, it asks first.",
      "Otis points out time on a stopped timer that was never recorded, and the part of a fixed price that is not recorded yet, when you ask what is unbilled.",
      "Before you issue a draft that waited a few days, your assistant is told when its due date no longer fits the client’s payment terms.",
      "Your assistant hears when a vendor looks like one you already have under another spelling, when two clients are easy to mix up, and when work may be recorded twice.",
      "Time from a timer counts on the day you worked, also when you record it later.",
      "You can drop the rest of a partly invoiced job you won’t bill, and remove a payment method recorded by mistake.",
      "Your assistant is told to show you each version of an invoice before it becomes final, also when you said yes early.",
      "When you pay someone for services or rent, your assistant asks once for the facts your 1099 list needs.",
      "The business at a glance sets the expenses you paid beside the money you received.",
      "A new account that is not set up yet says so, instead of saying you have no access.",
      "An expense you bill on no longer says “1 expense” on the invoice.",
      "Otis takes less of your conversation: its list of tools is shorter, with the everyday ones first."
    ],
    chatgpt: false
  },
  {
    version: "1.3.2",
    date: "2026-12-26",
    title: "Invoice files hold only what they show",
    summary: "The invoice page your assistant gives you to save now holds only what is printed on it. Before, the file also held details that did not show on the page, among them your own cost of an expense you billed on.",
    images: [
      { name: "invoice", alt: "“Open invoice NS-1041.” The card Otis answers with: $1,000 to Fernhill Coffee, overdue with $600 left to pay, its line of work and a button that shows the full invoice." }
    ],
    changes: [
      "The saved invoice file no longer holds your costs, the notes in your tax profile, your notes on a client’s tax status or Otis’s own record numbers.",
      "Invoice files saved before today may still hold them. If you want to send one, save the invoice again, or send a PDF: a PDF holds only what you see."
    ]
  },
  {
    version: "1.3.1",
    date: "2026-12-25",
    title: "Invoice dates follow your time zone",
    summary: "An invoice you issue on the evening of December 31 is dated December 31, and counts in the right year. Otis used to take its dates from UTC, where the new year starts hours earlier than in the US.",
    images: [
      { name: "business", alt: "The question “What does Otis have for my business?” and the card Otis answers with: the business’s address, invoice numbers and payment details, and its time zone, Pacific Time, taken from its tax profile." }
    ],
    changes: [
      "Invoices, credit notes, estimates and the work you record are dated by the day it is where your business is.",
      "Reports, overdue balances and late fees use that day too.",
      "There is nothing to set up for most businesses: Otis takes the time zone from the state or country in your tax profile. To choose another, tell your assistant your city.",
      "Before you issue an invoice, your assistant can see the date it will get, and is told to ask you when the time zone is not certain.",
      "The date on a printed invoice is the date in your reports, wherever the page is opened.",
      "Invoices you already issued keep their dates in reports, and changing your time zone later moves nothing."
    ]
  },
  {
    version: "1.3.0",
    date: "2026-12-22",
    title: "Reports drawn in squares",
    summary: "Revenue, expenses, profit, AI usage, tax and overdue invoices by age now have the same squares and client colours as the other cards.",
    images: [
      { name: "revenue", alt: "The question “What did I invoice this year?” and the revenue card Otis answers with: $130,740 invoiced to four clients, each month from January to October as a block of squares in the clients’ colours, and a table of what each client was invoiced and paid." }
    ],
    changes: [
      "Ask what you invoiced and see each month as a block of squares, stacked by client, with its amount above. The card says what one square is worth, and a switch shows what you were paid instead.",
      "Expenses, profit, AI usage and tax show one square a day, with the amount for each month or quarter above its weeks.",
      "Ask how late everyone is and see each open invoice on the day it was due, with a column for each age.",
      "Point at a client to see their squares, and at a month or a day to see what is in it.",
      "Tax figures show only when you charge tax, and the revenue card says when payments were for older invoices.",
      "Clients you bill without hours now get their own colour on every card.",
      "Very large amounts, amounts under a dollar and long client names fit on small cards. A shortened amount shows in full when you point at it.",
      "Asking for a report whose first day is after its last day now says so, instead of answering with zeros."
    ]
  },
  {
    version: "1.2.0",
    date: "2026-12-22",
    title: "A card for everything you save",
    summary: "Saving a client, a payment, work, an expense or your business details now shows a card with what Otis holds and what is still open.",
    images: [
      { name: "client", alt: "“Add a client: Tidewater Books in Astoria, Oregon.” The card for the new client shows where invoices go and the address, and that payment terms and a rate are not set yet, each with a button." },
      { name: "work", alt: "“Log 3 hours of menu layout for Fernhill yesterday, at $120.” The card for the saved work shows 3 hours for $360, its day among the last four weeks, and the 8 hours now ready to invoice." },
      { name: "payment", alt: "“Fernhill paid the last $600.” The payment card shows the invoice paid in full, both payments on it, and nothing left to pay." }
    ],
    changes: [
      "Set up your business and see your address, invoice numbers, payment details and tax on one card, with a button for anything still missing.",
      "Save a client and see what is still needed before you invoice them. Open a client to see what they owe, what is ready to invoice, their terms and your year of work for them.",
      "Record a payment and see how much of the invoice is paid, every payment on it and what is left. A payment you reverse stays in the list, marked.",
      "Log hours and see everything now ready to invoice for that client. Expenses, AI usage and fees get a card too.",
      "Set up a repeating invoice and see its next draft and the drafts of the coming year, with a button to pause or resume it.",
      "Give several entries in one message and they are saved together, on one card.",
      "Saving or closing a project, correcting a timer, importing rows and turning an estimate into an invoice now show their cards too.",
      "Every card has clearer type and finer lines, and the names of the days line up with their rows at any width."
    ]
  },
  {
    version: "1.1.0",
    date: "2026-12-21",
    title: "Cards in the chat for unbilled work and invoices",
    summary: "Otis now shows interactive cards in assistants that support them, such as Claude and ChatGPT, in light and dark mode.",
    changes: [
      "Ask what is ready to invoice and see a card with the amount, hours and items per client, and a button to draft an invoice for each client.",
      "Drafted, issued and opened invoices appear as a card with the total, due date and status, and open as the full invoice, built from your own invoice settings.",
      "A running timer shows as a card with a live clock and buttons to stop and record it or pause it; stopped timers can be corrected or picked up again.",
      "Ask who owes you and see what is outstanding and overdue, aged by how late it is, with a button to draft a reminder.",
      "New reports for revenue, payments received, expenses, time, AI usage, profitability and tax, by month, quarter or year and by client, each shown as a card with a chart.",
      "A business-at-a-glance card, a statement of account for each client including any credit they hold (the last 30 days, or the whole history on request), and search across clients, work, expenses, invoices, payments and timers.",
      "Clients get contacts, their own rates, default payment terms, notes, and an archive that keeps their history.",
      "Import clients, work and expenses from another tool after a preview that flags duplicates; delete work and expenses no invoice holds; save tax rates to reuse; and see the history of any record.",
      "Change drafts in place, duplicate invoices, void an unpaid issued invoice, issue credit notes in their own number series, and get any invoice as a page that prints or saves as clean A4 pages.",
      "Record when you sent an invoice or a reminder, add late fees, reverse a payment that bounced, and keep prepayments, deposits and overpayments as client credit to apply or refund.",
      "Projects with budgets in hours or money that your work and timers count toward, a catalog of services with default rates, and estimates you issue, record a response to and turn into a draft invoice.",
      "Recurring invoices: set a schedule such as a monthly retainer, and Otis prepares the draft on each due date for you to review and issue.",
      "More cards: estimates, credit notes and client statements as documents, a project budget card, and an import preview that flags duplicates.",
      "Your hours as a grid, one square a day in the colour of each client: the time report shows the year, and the timer, unbilled work, invoice, payments, receivables, project, statement and business cards open their own days in one tap, linked to their lines.",
      "Record work on the day you did it: give hours from yesterday or a timesheet their own date, in a single record or an import, and reports and grids put them on that day.",
      "Otis serves its workflow guides as skills straight from the server (beta), so assistants that support skills know how to use the new tools without installing a plugin.",
      "Assistants without cards keep getting the same answers as before."
    ],
    tools: ["unbilled_summary", "timer_get", "timer_update", "timer_resume", "receivables_summary", "aging_report", "client_statement",
      "revenue_report", "cash_report", "expense_report", "time_report", "ai_usage_report", "profitability_report", "tax_report", "dashboard_summary", "records_search",
      "client_get", "client_archive", "client_contact_save", "client_contacts_list", "client_rate_set", "client_rates_list", "client_terms_set", "client_notes_add", "client_notes_list",
      "billable_get", "expense_get", "billable_delete", "expense_delete", "expense_categories_list", "tax_rate_save", "tax_rates_list", "record_history", "import_preview", "import_commit",
      "invoice_update_draft", "invoice_duplicate", "invoice_void", "credit_note_issue", "credit_notes_list", "credit_note_get", "invoice_mark_sent", "invoice_reminder_record", "late_fee_add", "invoice_document",
      "payment_get", "payment_reverse", "credit_record", "credit_apply", "credits_list", "deposit_request_record", "refund_record",
      "project_save", "projects_list", "project_get", "project_close", "service_save", "services_list", "service_archive",
      "estimate_draft", "estimate_get", "estimates_list", "estimate_issue", "estimate_accept_record", "estimate_to_invoice", "estimate_cancel",
      "recurring_invoice_save", "recurring_invoices_list", "recurring_invoice_pause"],
    chatgpt: false
  },
  {
    version: "1.0.0",
    date: "2026-12-21",
    title: "The first numbered release, with a changelog",
    summary: "The first numbered release of Otis: business records your AI assistant keeps for you. From now on, every change is listed here.",
    changes: [
      "Your assistant records clients, billable hours, timers, AI usage and expenses in Otis, and sees what is left to invoice.",
      "Invoices are drafted from unbilled work and issued only after you approve the exact total. An issued invoice is never rewritten.",
      "Payments are recorded against invoices, so balances stay right, and you can export every record at any time.",
      "Tax settings, with dated guidance and official sources for the US, Canada, the UK and Australia.",
      "A read-only demo account, Northstar Studio, to try before you connect your own business.",
      "Otis plugins with a menu and nine skills for Claude, ChatGPT and Codex, Grok and Cursor, and other agents.",
      "This changelog, and a one-time note in your assistant whenever Otis adds something new.",
      "One version number for the Otis server and every plugin, starting at 1.0."
    ],
    tools: ["otis_menu", "businesses_list", "business_get", "business_set", "tax_profile_set", "tax_guide", "clients_list", "client_save",
      "billable_record", "billables_list", "timer_start", "timer_stop", "timers_list", "expense_record", "expenses_list", "invoice_draft",
      "invoice_get", "invoice_check", "invoices_list", "invoice_issue", "invoice_cancel_draft", "payment_record", "payments_list",
      "records_export", "feedback_send"],
    chatgpt: true
  }
];

/** The current Otis version, reported by the server and used by every package. */
export const VERSION = releases[0].version;

/** Negative when a is older than b. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

/** Releases newer than the given version, newest first. */
export const releasesAfter = (version: string) => releases.filter(release => compareVersions(release.version, version) > 0);

/** "20 December 2026", the way the site writes dates. */
export function releaseDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/** Markdown for one release: CHANGELOG.md, GitHub release notes and /docs/changelog.md. */
export function releaseMarkdown(release: Release, heading = "##"): string {
  return [`${heading} ${release.version} · ${releaseDate(release.date)} · ${release.title}`, "", release.summary, "",
    ...release.changes.map(change => `- ${change}`), ""].join("\n");
}

/** The whole changelog as Markdown. */
export function changelogMarkdown(origin: string): string {
  return [`# Otis changelog`, "", `Every Otis release, newest first. Web page: ${origin}/changelog. Feed: ${origin}/changelog.xml.`, "",
    ...releases.map(release => releaseMarkdown(release))].join("\n");
}
