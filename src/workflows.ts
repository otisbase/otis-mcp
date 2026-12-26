import type { Operation } from "./models";

type Workflow = {
  name: string; label: string; description: string;
  tools: Operation[]; demoTools: Operation[];
  steps: string[]; demoSteps: string[];
};

// One catalog for menu choices, MCP prompts and optional distribution packages.
export const workflows: Workflow[] = [
  {
    name: "create-invoice", label: "Create invoice", description: "Prepare an Otis invoice from available work, review tax and discounts, and issue only after exact-draft approval.",
    tools: ["unbilled_summary", "clients_list", "client_save", "client_rates_list", "billables_list", "billable_record", "services_list", "project_get", "invoice_get", "invoice_draft", "invoice_update_draft",
      "invoice_duplicate", "invoice_check", "invoice_issue", "invoice_cancel_draft", "invoice_document", "estimate_draft", "estimate_get", "estimates_list", "estimate_issue", "estimate_accept_record",
      "estimate_to_invoice", "estimate_cancel", "recurring_invoice_save", "recurring_invoices_list", "recurring_invoice_pause"],
    demoTools: ["unbilled_summary", "invoices_list", "invoice_get", "invoice_check", "billables_list", "estimates_list", "estimate_get", "recurring_invoices_list"],
    steps: [
      "Identify the client and requested work or existing draft; unbilled_summary shows what is ready to invoice per client. Read saved client details and billables, following pagination and remaining_minor rather than only state=unbilled. Ask for missing client, price, dates, partial amounts, discounts and tax facts. Record new work only if the user requests it; never create duplicate source items.",
      "Use invoice_draft for a new draft, or invoice_get for an existing one. Change a draft in place with invoice_update_draft, which also refreshes the business and client details; invoice_duplicate repeats an earlier invoice as a new draft. Resolve invoice_check blockers. Do not silently cancel another draft or reallocate its work.",
      "Show the exact draft contents, tax treatment, discounts and total. A create-invoice command is not approval to issue, and neither is a yes given before the draft was shown or before a change to it. Once the user has said how sales tax is settled, use that and do not raise it again. Only after the user approves that specific draft and total, call invoice_issue with confirmed=true and expected_total_minor. Settle a terms_notice or date_notice first: a draft that waited keeps its old due date. invoice_document returns the print-ready page; issuance does not send it.",
      "For a quote, use estimate_draft, then estimate_issue after the user approves its exact total. Otis sends nothing: record the client's answer with estimate_accept_record, and turn an accepted estimate into a draft with estimate_to_invoice. Lines with a rate must multiply out, and AI usage lines need measurement.",
      "For a retainer or any repeating invoice, recurring_invoice_save sets a schedule. Otis prepares a draft at 06:00 UTC on each due date and never issues it; the user reviews and issues each one. recurring_invoices_list shows paused schedules with the reason (an archived client, a closed project, the plan limit); recurring_invoice_pause pauses, resumes or ends one."
    ],
    demoSteps: ["Show unbilled_summary, then list the demo invoices and available work. Read a selected demo invoice and invoice_check to explain the recorded lines, tax and readiness. Show the demo estimates and the recurring care plan. Do not draft, issue or claim to save anything."]
  },
  {
    name: "record-work", label: "Record work", description: "Record or correct Otis billable time, services or reported AI usage, or start and stop a timer that tracks work time.",
    tools: ["clients_list", "client_save", "client_rates_list", "billables_list", "billable_get", "billable_record", "billable_delete", "timer_start", "timer_stop", "timers_list", "timer_get", "timer_update", "timer_resume",
      "projects_list", "project_save", "project_get", "project_close", "services_list", "service_save", "service_archive", "time_report", "ai_usage_report", "import_preview", "import_commit"],
    demoTools: ["billables_list", "timers_list", "timer_get", "projects_list", "project_get", "services_list", "time_report", "ai_usage_report"],
    steps: ["When the user is starting work now, use timer_start for the client and task; when they say they stopped, use timers_list to find the running timer and timer_stop. Pass a reported time only if the user gives one. Ask for the hourly rate if it is not known, and pass rate_minor so the tracked hours are recorded as billable work. Several timers can run; never stop one the user did not mean. timer_update corrects a running or stopped timer; timer_resume picks the same work back up.", "Identify the client, description, kind, quantity/unit, supplied amount and optional rate/cost. AI usage must be explicitly measured or estimated; do not measure or price it automatically. When two clients have similar names, name the one you used and ask if the user said only the short name. A fixed-price job billed in parts is one work item for the full agreed price: invoice part of its remaining_minor each time, and never record the next part again. Before recording work for a client, look for it with billables_list: it may be there from an earlier chat. Inspect existing records when the request might be an edit or duplicate.", "Create with billable_record. When the user gives several entries at once, save them together with one import_commit call (kind work, each with its worked_on day) instead of one call each, so they see one card for all; ask first only if something is missing or looks like a duplicate. Preserve item_id when correcting an unreserved, uninvoiced item; billable_delete removes work no invoice holds. Do not edit linked expenses through this tool. Return the recorded facts and remaining billable amount; saving work does not invoice it.",
      "Pass project_id when the work belongs to a project, so it counts toward the budget; project_get shows hours and money used and left. A closed project and an archived client take no new work or timers. Use client_rates_list and services_list for agreed rates instead of guessing. To bring work over from another tool, show import_preview first and call import_commit only after the user approves. time_report and ai_usage_report summarise by period and client."],
    demoSteps: ["List the demo billables and explain cost versus price, measured versus estimated usage, and remaining/reserved/invoiced amounts. Do not collect real work to save."]
  },
  {
    name: "add-expense", label: "Add expense", description: "Record or correct an Otis expense, optionally billable to a client.",
    tools: ["clients_list", "expenses_list", "expense_get", "expense_record", "expense_delete", "expense_categories_list", "expense_report", "import_preview", "import_commit"], demoTools: ["expenses_list", "expense_get", "expense_categories_list", "expense_report"],
    steps: ["Collect vendor, category, description, date and cost. Ask whether the expense belongs to a client and whether it should be billable; cost and billable amount are separate facts. When the user mentions them, record when and how it was paid or that it is unpaid and when it is due, what it was for, and the vendor's entity and W-9 status in their own fields. Do not ask for all of these every time, and never record a tax ID. Inspect prior records if this might be an edit or duplicate.", "Use expense_record with expense_id for an edit. A billable_amount_minor creates or updates one linked billable atomically; do not call billable_record for it again. Keep one spelling per vendor; when similar_vendors is in the answer, ask if it is the same vendor. Preserve required existing values during replacement. expense_delete removes an expense whose billable no invoice holds. Use expense_categories_list to keep categories consistent. Save several expenses given at once together with one import_commit call (kind expenses) instead of one call each. Report what was saved; references are links, not uploaded attachments.", "To import expenses, show import_preview and call import_commit only after the user approves; duplicates are skipped unless the user asks. expense_report summarises costs by category or vendor and period, lists unpaid bills and possible duplicates, and with group_by vendor lists the payees a US business may owe a Form 1099. Those are candidates for the user's accountant; name what needs_a_fact is missing instead of guessing."],
    demoSteps: ["Read the demo expenses and explain their cost, client association and linked billables. Do not save expenses or claim to upload receipts."]
  },
  {
    name: "clients", label: "Clients", description: "Find Otis clients and maintain confirmed billing and tax details.",
    tools: ["clients_list", "client_save", "client_get", "client_archive", "client_statement", "records_search", "client_contact_save", "client_contacts_list", "client_rate_set", "client_rates_list", "client_terms_set", "client_notes_add", "client_notes_list"],
    demoTools: ["clients_list", "client_get", "client_contacts_list", "client_rates_list", "client_notes_list", "client_statement", "records_search"],
    steps: ["Clarify whether the user wants to find, add or edit a client. List and paginate first, or records_search by name, to identify existing matches; resolve ambiguity before writing.", "For a save, collect confirmed billing details, email, payment terms (client_terms_set) and country/region together, so the first invoice is not held up, and business/consumer status, tax IDs and evidence. Use client_id for an edit and retain existing fields: client_save replaces details. Never infer country or tax status from currency. Explain that edits do not rewrite issued invoices; invoice_update_draft refreshes a draft.",
      "client_get shows the client with balances, contacts, rates, terms and notes. Contacts, client-specific rates, default payment terms and notes each have their own tool. client_archive hides a client and stops new work, timers and drafts while keeping history; archived false restores them. client_statement is the full account for a period: invoices, payments, credit notes, credit received and refunds, so a negative balance is credit the client holds."],
    demoSteps: ["List fictional clients and explain their available billing and tax facts. Do not save real client details."]
  },
  {
    name: "invoices", label: "Invoices", description: "Review Otis drafts, issued invoices and recorded balances, or cancel a specifically requested draft.",
    tools: ["invoices_list", "invoice_get", "invoice_check", "invoice_cancel_draft", "invoice_void", "credit_note_issue", "credit_notes_list", "credit_note_get", "invoice_mark_sent", "invoice_reminder_record",
      "late_fee_add", "invoice_document", "receivables_summary", "aging_report", "dashboard_summary", "revenue_report", "profitability_report", "tax_report", "records_search", "record_history"],
    demoTools: ["invoices_list", "invoice_get", "invoice_check", "credit_notes_list", "credit_note_get", "receivables_summary", "aging_report", "dashboard_summary", "revenue_report", "profitability_report", "tax_report", "records_search", "record_history"],
    steps: ["Read and paginate invoices, then inspect the selected invoice or its readiness with invoice_get and invoice_check. Balances reflect reported payments, not verified bank activity. dashboard_summary gives the business at a glance; receivables_summary and aging_report show who owes what and how late; revenue_report, profitability_report (scope business for the whole business, basis cash or issued) and tax_report cover a period; record_history shows how a record changed.",
      "Cancel only a specifically requested unissued draft with its reason; explain released reservations. An issued invoice is never rewritten. Void it with invoice_void only while it has no payments, credit notes or applied credit; it keeps its number and its work becomes unbilled again. Otherwise correct it with credit_note_issue, after the user approves the exact amount; credit beyond the balance becomes client credit.",
      "Otis sends nothing; say so once, not with every invoice. invoice_mark_sent and invoice_reminder_record record what the user says they sent, so do not keep asking, and late_fee_add adds a fee as new work for the next invoice. Creating or issuing an invoice uses the create-invoice workflow with separate exact-draft approval. Reporting a payment uses the payments workflow."],
    demoSteps: ["Read the demo invoices and readiness, then show the recorded contents and balances. Do not cancel or issue anything, and never imply these fictional records are the user's."]
  },
  {
    name: "payments", label: "Payments", description: "Review or record reported partial/full payments for issued Otis invoices.",
    tools: ["invoices_list", "invoice_get", "payments_list", "payment_get", "payment_record", "payment_reverse", "credit_record", "credit_apply", "credits_list", "deposit_request_record", "refund_record", "cash_report"],
    demoTools: ["invoices_list", "invoice_get", "payments_list", "payment_get", "credits_list", "cash_report"],
    steps: ["Clarify whether the user wants to review payments or record one. Read the relevant invoice and payments; paginate results. These are reported facts, not verified bank activity.", "Before payment_record, establish the issued invoice, actual received amount/date and stable business-wide reference. Reuse that reference for the same payment. Resolve mismatches rather than splitting them to hide a conflict. Tell the user the new balance from invoice_after in the answer; do not work it out yourself.",
      "Money beyond an invoice's balance, a prepayment or a paid deposit is client credit: credit_record (with deposit_request_id for a requested deposit), then credit_apply to an issued invoice or refund_record to pay it back. A bounced or mistaken payment is reversed with payment_reverse, never deleted; if the client pays again, record it with the new bank reference. cash_report shows money received by period."],
    demoSteps: ["Read the demo payments and their invoices, then explain recorded paid and outstanding balances. Do not record a payment or imply bank verification."]
  },
  {
    name: "business-settings", label: "Business settings", description: "Review or set up Otis business identity, currency and invoice preferences; only owners can save changes.",
    tools: ["business_get", "business_set", "tax_rate_save", "tax_rates_list"], demoTools: ["business_get", "tax_rates_list"],
    steps: ["Read business_get and ask only for missing or explicitly changed facts: business name, currency, billing address and invoice preferences. Show the profile before saving with business_set. Omitted invoice, credit note and estimate preferences keep their stored values. Invoices, credit notes (CN- by default) and estimates (EST- by default) each have their own series; a series' starting number locks once anything in it has a number, voided invoices included. The currency locks once any money is recorded. Only owners can save changes.", "Keep tax registration and treatment in the separate tax-settings workflow. Do not infer tax facts from currency or imply business setup completes tax setup. tax_rate_save keeps a confirmed rate the user reuses, so it can be applied to lines without retyping."],
    demoSteps: ["Read the fictional business and explain identity, currency and invoice preferences. Do not save a real business profile."]
  },
  {
    name: "tax-settings", label: "Tax settings", description: "Review Otis tax guidance and confirmed registrations; only owners can save a tax profile.",
    tools: ["business_get", "tax_guide", "tax_profile_set"], demoTools: ["business_get", "tax_guide"],
    steps: ["Read the saved business tax profile and tax_guide for the confirmed country. Establish seller location, registrations, customer location/status, service and dates as relevant; do not infer these from currency.", "For a requested change, confirm registration details, effective/review dates and notes before tax_profile_set. Unknown remains unknown; never default to not registered or zero tax. Only owners can save tax settings. Country guidance and field validation do not certify legal liability or select an automatic rate."],
    demoSteps: ["Read the fictional tax profile and tax_guide for a selected country. Explain missing facts and dated guidance without saving a real profile or inferring tax liability."]
  },
  {
    name: "export", label: "Export", description: "Export Otis records or audit history as paginated JSON, or import clients, work and expenses from another tool after a preview.",
    tools: ["records_export", "import_preview", "import_commit"], demoTools: ["records_export", "import_preview"],
    steps: ["Ask which record kinds to export; records_export lists every kind it offers, including invoices, payments, credit notes, credits, estimates, projects, recurring schedules and the audit trail. Use records_export for each selected kind and follow next_offset until null; do not silently present one page as the whole export.", "Keep the selected business clear and preserve recorded values and currency. State which kinds were exported and any incomplete pages. Exports are not transactional backups, and Otis does not restore a business from one.",
      "To import from another tool, map its rows to clients, work or expenses (up to 200 rows a call) and show import_preview: new rows, likely duplicates and rows to fix. Call import_commit with the same rows only after the user approves; it saves valid rows, skips duplicates unless asked, and reports each row it could not save."],
    demoSteps: ["Export selected fictional record kinds with records_export and follow next_offset. Label the output as the fictional demo account; do not imply it is a backup of a real business."]
  },
  {
    name: "bill-unbilled-work", label: "Bill unbilled work", description: "Find work recorded in Otis that was never invoiced, show it by client, and turn it into invoices, each issued only after the user approves its exact draft.",
    tools: ["unbilled_summary", "billables_list", "invoices_list", "invoice_get", "client_get", "client_rates_list", "timers_list", "timer_stop", "tax_rates_list", "tax_guide", "invoice_draft", "invoice_update_draft", "invoice_cancel_draft", "invoice_check", "invoice_issue", "invoice_document"],
    demoTools: ["unbilled_summary", "billables_list", "invoices_list", "invoice_get", "invoice_check", "timers_list"],
    steps: [
      "Answer \"what haven't I billed?\" first. Call unbilled_summary: amount_minor is what no draft or invoice holds, reserved_minor is what open drafts already hold. Then read the items with billables_list for each client, following next_offset until it is null, and count remaining_minor, not amount_minor: a partly billed item has only its remainder left. Name what unbilled_summary leaves out: timers_not_recorded (time without a rate) and budgets_not_recorded (the part of a fixed price nobody recorded yet).",
      "Show a short list, largest amount first: client, hours still to bill (hours_to_bill), amount, and the oldest day of work. Give the total and, apart from it, what waits on open drafts. Do not add the two together. Ask which clients to bill, unless the user already said.",
      "For each chosen client, check what is there before drafting: an open draft for the same client (invoices_list with status draft), payment terms and email (client_get), and the tax treatment used on their last issued invoice. If a draft already holds work, offer to finish it. Ask for the tax treatment when nothing on record settles it; never assume none. Work that looks recorded twice, or at another rate than the client's, is a question for the user, not a correction to make.",
      "Draft one invoice per client with invoice_draft, one line per item for its remaining_minor. Item descriptions print on the invoice, so point out any that read like a private note before going on. Run invoice_check and resolve its blockers.",
      "Show each draft in full: client, every line with hours, rate and amount, discounts, tax, total and due date. Say that the lines add up to the unbilled amount shown before, or what was left out and why. Then ask whether to issue it. Finding the work, choosing a client or asking for a draft is not approval to issue; the approval names or clearly answers that draft and its total. One approval can cover several drafts only when the user saw each one.",
      "Only after that, call invoice_issue with confirmed true and expected_total_minor. If the user wants to wait or changes nothing, leave the draft and say it stays a draft. Finish with what was issued, what stays on drafts and what is still unbilled, read again from unbilled_summary. Otis does not send invoices: offer invoice_document or the user's own email."
    ],
    demoSteps: ["Show unbilled_summary, then the items behind the largest client with billables_list, and say what an invoice for them would contain. Do not draft or issue anything."]
  }
];

export function workflowText(workflow: Workflow, demo: boolean, origin: string): string {
  return [
    `Help me with Otis: ${workflow.label}.`, "",
    demo
      ? `This is the read-only demo account, Northstar Studio, with fictional records. Use only the listed demo tools. For real records and saving, the user must connect ${origin}/mcp. Do not collect real inputs to save here.`
      : `Use the connected Otis MCP at ${origin}/mcp. If its tools are unavailable, explain connection and email-code sign-in in the browser; never ask for codes in chat or simulate a successful action.`,
    ...(!demo ? ["First find the business with businesses_list and pass its business_id on scoped calls. Read business_get for missing setup."] : []),
    "Read otis://docs/workflows when available. Ask only for missing facts. Never invent prices, payments, tax treatment or consent. Monetary values use integer currency minor units. Reuse a stable request_id for identical write retries; follow structured blockers instead of guessing.",
    `Workflow tools: ${(demo ? workflow.demoTools : workflow.tools).join(", ") || "none — connection guidance only"}.`, "",
    ...(demo ? workflow.demoSteps : workflow.steps).map((step, index) => `${index + 1}. ${step}`),
    "", "Stay within the requested workflow. A command starts guided work; it does not approve unspecified writes or invoice issuance. Show the recorded result and any remaining steps."
  ].join("\n");
}

/** The menu skill's body: route a user to one of the workflows. */
const menuSkill = [
  "# Otis menu", "",
  "Use when the user asks for /otis, the Otis menu, or help choosing an Otis task. If a task is already explicit, use its workflow without a menu detour.", "",
  "Call the connected Otis otis_menu tool and show its numbered choices. Wait for a number, an action name or a natural-language task. Showing the menu does not authorize a write or invoice issuance.", "",
  "If Otis is not connected, label this as a navigation preview, show the choices below, and explain how to connect the bundled remote MCP. Sign-in uses an email code in the browser; never ask for the code in chat. Do not invent business records or imply the user is authenticated.", "",
  ...workflows.map((w, i) => `${i + 1}. ${w.label} — workflow: ${w.name}`), "",
  "After the user selects a task, use its matching workflow skill or the mapped steps returned by otis_menu. Discover the business and current permissions before accessing records. The public demo is fictional and read-only; these packaged workflow skills target the private connection.", "",
  "Use the host's actual skill picker or namespace. Do not promise that /otis or a hyphenated alias is installed universally."
].join("\n");

const skillFile = (name: string, description: string, body: string) => `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n${body}\n`;

/**
 * Every Otis skill as Agent Skills SKILL.md text, by skill name: the menu and one skill per workflow. One source for
 * the plugin repositories (scripts/build-plugins.mjs) and the skills the MCP server serves itself (src/skills.ts).
 */
export function skillDocuments(origin: string): Map<string, string> {
  const skills = new Map([["menu", skillFile("menu", "Show the Otis menu and route a user to an independent business workflow when they ask for /otis or need help choosing a task.", menuSkill)]]);
  for (const workflow of workflows) {
    const body = workflowText(workflow, false, origin).replace(`Help me with Otis: ${workflow.label}.`, `# ${workflow.label} with Otis`);
    skills.set(workflow.name, skillFile(workflow.name, workflow.description, body));
  }
  return skills;
}

/** The Team workflow, kept for a possible Pro plan; not in the menu or the plugins while teams are off (see TEAM_OPERATIONS). */
export const teamWorkflow: Workflow = {
    name: "team", label: "Team", description: "Review Otis invitations and team access; owners can invite or change editor/viewer membership.",
    tools: ["businesses_list", "team_list", "team_accept", "team_invite", "team_member_set"], demoTools: [],
    steps: ["Use businesses_list to distinguish pending invitations from active access. Ask which invitation to accept if needed, then use its business_id and invitation_id with team_accept only when the user requests acceptance.", "For an active business, read team_list. Only owners can invite or change membership. Confirm the exact person and editor/viewer role or removal before writing; the owner cannot be removed or downgraded.", "Invitations last seven days and are discovered through MCP. No invitation email is sent. Explain how the recipient connects using the invited email and accepts; do not claim delivery or accepted access before it occurs."],
    demoSteps: ["Explain owner/editor/viewer roles and invitation acceptance. Team records are not exposed in the demo account. Offer the private MCP connection without creating or sending an invitation."]
  };
