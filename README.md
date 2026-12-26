# Otis MCP

Invoicing app for freelancers, contractors and small agencies, free: create invoices and quotes, log hours and expenses, get paid on time, see unpaid and unbilled work.

This is the source code of [Otisbase](https://otisbase.com), an MCP server for Claude, ChatGPT and other AI assistants. There is no dashboard. Your AI assistant is the interface: it records clients, work, expenses and payments in Otis, and issues the invoices you approve. Otis stores the records and enforces the rules. It numbers invoices, calculates totals, requires your exact total before it issues an invoice, and never rewrites an issued invoice. Otis runs no AI model; every result comes from the records and the rules in this repository.

This repository is the complete service that runs at mcp.otisbase.com: the MCP server, email sign-in and the storage layer. It runs on Cloudflare Workers. The otisbase.com website is maintained separately.

<!-- whats-new:start -->
## What's new

### 1.4.0 · 26 December 2026 · Find and bill the work you forgot

Ask “what haven’t I billed?” and go from recorded hours to invoices you approve one by one. Otis also tells you who you paid, what you still owe and what the whole business made.

- A new Bill unbilled work skill lists what you never invoiced by client, drafts what you choose, shows each draft in full and issues it only after your yes.
- Say how and when you paid a bill, or that you haven’t yet, what it was for, and whether you have the vendor’s W-9. Otis never stores a tax ID.
- Ask who you paid this year and see totals for each vendor. For a US business, see who may need a Form 1099-NEC or 1099-MISC, by the IRS lines of the year you paid them. It is a list to check with your accountant.
- Ask what the whole business made, on the day money moved or on the day you invoiced, with sales tax kept apart.
- See the bills you still owe, and expenses that look entered twice.
- Ask who owes you and also see how fast each client paid before, their email and the reminders you recorded.
- List invoices, payments and expenses between two days.
- Your assistant checks the year before you issue an invoice: when the due date has already passed or the date of the work is far off, it asks first.
- Otis points out time on a stopped timer that was never recorded, and the part of a fixed price that is not recorded yet, when you ask what is unbilled.
- Before you issue a draft that waited a few days, your assistant is told when its due date no longer fits the client’s payment terms.
- Your assistant hears when a vendor looks like one you already have under another spelling, when two clients are easy to mix up, and when work may be recorded twice.
- Time from a timer counts on the day you worked, also when you record it later.
- You can drop the rest of a partly invoiced job you won’t bill, and remove a payment method recorded by mistake.
- Your assistant is told to show you each version of an invoice before it becomes final, also when you said yes early.
- When you pay someone for services or rent, your assistant asks once for the facts your 1099 list needs.
- The business at a glance sets the expenses you paid beside the money you received.
- A new account that is not set up yet says so, instead of saying you have no access.
- An expense you bill on no longer says “1 expense” on the invoice.
- Otis takes less of your conversation: its list of tools is shorter, with the everyday ones first.

Every release: [CHANGELOG.md](CHANGELOG.md) and [otisbase.com/changelog](https://otisbase.com/changelog). Watch this repository's releases to hear about new versions.
<!-- whats-new:end -->

## Use the hosted service

Add this URL as a remote MCP server in your assistant:

```
https://mcp.otisbase.com/mcp
```

Sign-in uses OAuth with an email code, so there is no API key. [How to install](https://otisbase.com/connect) has a guide for Claude, ChatGPT, Claude Code, Codex, Grok Build (formerly Cursor), OpenAI dots, Muse, Grok Bot and Mistral Vibe. The hosted service is free. Records are stored in the EU.

- [MCP docs](https://otisbase.com/docs): the endpoint, the rules and every tool.
- Otis plugins, a menu and nine workflow skills for each assistant: [Claude](https://github.com/otisbase/otis-claude-plugin), [ChatGPT and Codex](https://github.com/otisbase/otis-openai-plugin), [Grok Bot and Grok Build](https://github.com/otisbase/otis-grok-plugin) and [other agents](https://github.com/otisbase/otis-agent-plugin).
- [Skills](https://otisbase.com/skills): what each skill does.

## What Otis records

| Area | Records |
| --- | --- |
| Business | Business details, tax settings and invoice numbering, used by its owner |
| Clients | Clients and their billing details |
| Work | Billable time, services, reported AI usage and expenses |
| Invoices | Drafts, issued invoices with immutable contents, discounts and tax |
| Payments | Full and partial payments, with references that prevent duplicates |
| Export | A complete export of the business records |

## How it works

| Part | Implementation |
| --- | --- |
| Runtime | One Cloudflare Worker (`src/index.ts`) |
| MCP server | `@modelcontextprotocol/server` over Streamable HTTP at `/mcp` (`src/mcp.ts`) |
| Sign-in | `@cloudflare/workers-oauth-provider` with an email code (`src/auth.ts`) |
| Business records | SQLite in one Durable Object per business (`src/business-store.ts`) |
| Accounts and sign-ins | Durable Objects (`src/account-store.ts`, `src/sign-in-store.ts`) |
| OAuth state | Workers KV |
| Email | Cloudflare Email Sending, for sign-in codes and security notices |
| Data location | Durable Objects in the EU jurisdiction (`src/regions.ts`) |
| Sign-in pages | Server-rendered HTML with its own small stylesheet (`src/html.ts`, `src/shell.ts`) |

Every business operation checks the caller's current membership. Amounts are integers in minor units. Writes take a request ID, so a retried call does not record the same fact twice.

## Repository layout

| Path | Contents |
| --- | --- |
| `src/` | Worker, MCP tools, sign-in, storage, billing rules and public docs |
| `test/` | Integration tests in Cloudflare's local runtime |
| `scripts/` | Live endpoint checks and the plugin generator |

Read the [MCP docs](https://otisbase.com/docs) before you change behavior. The rules agents follow are in `src/docs.ts`, `src/descriptions.ts` and `src/workflows.ts`, and the tests in `test/` show the rules the server enforces.

## Develop

You need Node 24 or newer.

```bash
npm ci
npm run check
npm test
```

Tests run in Cloudflare's local runtime. Email delivery is simulated in tests.

To run the Worker locally:

```bash
npm run dev -- --local --ip 127.0.0.1 --port 8788
```

Then open http://127.0.0.1:8788/health. The local runtime uses local storage only.

The plugins for each assistant are generated from `src/workflows.ts` in the private project and published as their own repositories; [Skills](https://otisbase.com/skills) links them.

## Self-host

You can run your own copy on a Cloudflare account. Edit `wrangler.jsonc` before you deploy:

1. Set `account_id` to your Cloudflare account.
2. Create a KV namespace for OAuth state and put its ID in `kv_namespaces`. For EU storage, create it in the EU jurisdiction.
3. Replace the two `routes` with your own domains.
4. Set the `vars`:
   - `ORIGIN`: the URL of the MCP host.
   - `SITE_ORIGIN`: the URL of your website. Website pages opened on the MCP host redirect there, and the sign-in pages link to its Terms and Privacy Policy.
   - `EMAIL_FROM`: the sender for sign-in codes. The domain must be set up for Cloudflare Email Sending.
   - `FEEDBACK_TO`: the address that receives feedback sent through the `feedback_send` tool.
   - `DO_JURISDICTION`: `eu` keeps Durable Objects in the EU. Remove it to let Cloudflare choose.
   - `SIGN_IN_ENABLED`: `true` to allow sign-in.
5. Set `ratelimits.namespace_id` to an ID that is unique in your account.

Then deploy:

```bash
npx wrangler login
npm run deploy
```

The sign-in pages and emails name Otisbase. Change them in `src/html.ts`, `src/auth.ts` and `src/notify.ts`, and publish your own terms and privacy policy, before you offer your copy to other people.

## Contribute

Bug reports, fixes and ideas are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). To report a security problem, see [SECURITY.md](SECURITY.md). You can also send feedback from your assistant: ask it to send feedback to Otis.

## License

The code is released under the [MIT License](LICENSE).

These items are not covered by the MIT License:

- The Otisbase and Otis names and logos.
- The Geist fonts in `src/fonts/`, under the [SIL Open Font License](src/fonts/OFL.txt).

The copy and check icons in `src/html.ts` come from [Phosphor Icons](https://phosphoricons.com) (MIT).
