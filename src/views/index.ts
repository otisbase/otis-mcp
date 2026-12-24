import type { McpServer } from "@modelcontextprotocol/server";
import type { Operation } from "../models";
import { invoiceView } from "./invoice";
import { timerView } from "./timer";
import { unbilledView } from "./unbilled";
import { receivablesView } from "./receivables";
import { reportView } from "./report";
import { dashboardView } from "./dashboard";
import { documentsView } from "./documents";
import { projectView } from "./project";
import { importView } from "./import";
import { setupView } from "./setup";
import { clientView } from "./client";
import { workView } from "./work";
import { paymentView } from "./payment";
import { recurringView } from "./recurring";

/*
 * Otis views: interactive cards that MCP Apps hosts (Claude, ChatGPT, Cursor, VS Code, goose) draw for a tool's
 * result. A tool names its view in _meta.ui.resourceUri; the host reads that ui:// resource and renders it in a
 * sandboxed frame. Text-only hosts ignore it and keep using the tool's JSON, which is unchanged.
 * Views add no tools and change no tool's input or output (Stable Tool Contract).
 */
export const VIEW_MIME = "text/html;profile=mcp-app";

type View = { name: string; uri: string; title: string; description: string; tools: Operation[]; html: (version: string) => string };

export const views: View[] = [
  { name: "unbilled-work", uri: "ui://otis/unbilled-work.html", title: "Unbilled work",
    description: "What is ready to invoice per client, with a Draft invoice button for each.",
    tools: ["unbilled_summary"], html: unbilledView },
  { name: "invoice", uri: "ui://otis/invoice.html", title: "Invoice preview",
    description: "The standard Otis invoice: a summary card and the full invoice on request.",
    tools: ["invoice_get", "invoice_draft", "invoice_issue", "invoice_update_draft", "invoice_duplicate", "invoice_void", "estimate_to_invoice"], html: invoiceView },
  { name: "timer", uri: "ui://otis/timer.html", title: "Timer",
    description: "A timer with a live clock while it runs, its tracked time once stopped, and a button that asks in the chat.",
    tools: ["timer_start", "timer_get", "timer_update", "timer_resume", "timer_stop"], html: timerView },
  { name: "receivables", uri: "ui://otis/receivables.html", title: "Receivables",
    description: "What clients owe, how overdue it is, and the open invoices most overdue first, with buttons that ask in the chat.",
    tools: ["receivables_summary", "aging_report"], html: receivablesView },
  { name: "report", uri: "ui://otis/report.html", title: "Report",
    description: "A period report: its totals, a grid of squares by day or by amount, and the rows by client, category or tax.",
    tools: ["revenue_report", "cash_report", "expense_report", "time_report", "ai_usage_report", "profitability_report", "tax_report"], html: reportView },
  { name: "business", uri: "ui://otis/business.html", title: "Business at a glance",
    description: "Unbilled work, receivables, this month's figures and running timers on one card.",
    tools: ["dashboard_summary"], html: dashboardView },
  { name: "document", uri: "ui://otis/document.html", title: "Document",
    description: "Estimates, credit notes and client statements in the standard Otis design: a summary card and the full document on request.",
    tools: ["estimate_draft", "estimate_get", "estimate_issue", "estimate_accept_record", "estimate_cancel", "credit_note_issue", "credit_note_get", "client_statement"], html: documentsView },
  { name: "project", uri: "ui://otis/project.html", title: "Project budget",
    description: "A project's budget used and left in hours and money, and what is invoiced, on drafts and not yet invoiced.",
    tools: ["project_get", "project_save", "project_close"], html: projectView },
  { name: "import", uri: "ui://otis/import.html", title: "Import",
    description: "Before an import, the rows that are ready, likely duplicates and rows to fix. After it, what was saved. Also shown when several entries are saved at once.",
    tools: ["import_preview", "import_commit"], html: importView },
  { name: "setup", uri: "ui://otis/setup.html", title: "Business setup",
    description: "What your invoices carry (address, numbers, how to pay and tax) and what is still open, with a button for each.",
    tools: ["business_get", "business_set", "tax_profile_set"], html: setupView },
  { name: "client", uri: "ui://otis/client.html", title: "Client",
    description: "A client's details and what is still missing, or, once there is work, what they owe, what is ready to invoice and their year.",
    tools: ["client_get", "client_save", "client_terms_set"], html: clientView },
  { name: "work", uri: "ui://otis/work.html", title: "Work and expenses",
    description: "The hours, item or expense just saved, and everything now ready to invoice for that client.",
    tools: ["billable_record", "billable_get", "expense_record", "expense_get"], html: workView },
  { name: "payment", uri: "ui://otis/payment.html", title: "Payment",
    description: "A payment, every other payment on its invoice, and what is left to pay.",
    tools: ["payment_record", "payment_get", "payment_reverse"], html: paymentView },
  { name: "recurring", uri: "ui://otis/recurring.html", title: "Recurring invoice",
    description: "What a repeating invoice bills, its next draft and the drafts of the coming year.",
    tools: ["recurring_invoice_save", "recurring_invoice_pause"], html: recurringView },
];

/** The _meta a tool carries when it has a view: the current key and the older flat key some hosts still read. */
export function viewMeta(operation: Operation): Record<string, unknown> | undefined {
  const view = views.find(item => item.tools.includes(operation));
  return view ? { ui: { resourceUri: view.uri }, "ui/resourceUri": view.uri } : undefined;
}

export function registerViews(server: McpServer, version: string): void {
  for (const view of views) {
    // Everything is inline, so the view needs no CSP domains. prefersBorder: Otis draws its own card border.
    const meta = { ui: { prefersBorder: false } };
    server.registerResource(view.name, view.uri, { title: view.title, description: view.description, mimeType: VIEW_MIME, _meta: meta },
      async uri => ({ contents: [{ uri: uri.href, mimeType: VIEW_MIME, text: view.html(version), _meta: meta }] }));
  }
}
