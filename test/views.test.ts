import { env } from "cloudflare:workers";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import { describe, expect, it } from "vitest";
import { demoResult } from "../src/demo";
import { descriptions } from "../src/descriptions";
import { summarizeUnbilled } from "../src/summaries";
import { VIEW_MIME, views } from "../src/views";
import type { Billable } from "../src/models";
import { skillDocuments } from "../src/workflows";
import { connected, localFetch, origin } from "./auth-fixture";

const item = (over: Partial<Billable>): Billable => ({ id: "x", client_id: "a", kind: "time", description: "Work", quantity: "1", unit: "hour",
  amount_minor: 1000, currency: "USD", state: "unbilled", reserved_minor: 0, invoiced_minor: 0, remaining_minor: 1000, ...over });

describe("unbilled work summary", () => {
  it("adds remaining amounts, reserved amounts and hours per client, largest first", () => {
    const summary = summarizeUnbilled([
      item({ id: "1", quantity: "1.5", amount_minor: 1500, remaining_minor: 1500 }),
      item({ id: "2", quantity: "0.25", unit: "Hours", amount_minor: 250, remaining_minor: 250 }),
      item({ id: "3", kind: "expense", quantity: "1", unit: "expense", amount_minor: 900, remaining_minor: 900 }),
      item({ id: "4", client_id: "b", amount_minor: 5000, remaining_minor: 0, reserved_minor: 5000, state: "reserved" }),
      item({ id: "5", client_id: "b", quantity: "3", amount_minor: 3000, remaining_minor: 3000 }),
      item({ id: "6", client_id: "c", amount_minor: 800, remaining_minor: 0, invoiced_minor: 800, state: "invoiced" }),
    ], [{ id: "a", name: "Alpha", customer_type: "business", tax_ids: [] }, { id: "b", name: "Beta", customer_type: "business", tax_ids: [] }], "USD");
    expect(summary).toEqual({ currency: "USD", total_minor: 5650, reserved_minor: 5000, hours: "4.75", hours_to_bill: 4.75, items: 4, clients: [
      { client_id: "b", name: "Beta", amount_minor: 3000, reserved_minor: 5000, hours: "3", hours_to_bill: 3, items: 1 },
      { client_id: "a", name: "Alpha", amount_minor: 2650, reserved_minor: 0, hours: "1.75", hours_to_bill: 1.75, items: 3 },
    ] });
  });

  it("matches the demo account's $687 for Fernhill Coffee", () => {
    const { data } = demoResult("unbilled_summary", {}) as { data: ReturnType<typeof summarizeUnbilled> };
    expect(data.clients.find(row => row.client_id === "fernhill-coffee")).toEqual({ client_id: "fernhill-coffee", name: "Fernhill Coffee", amount_minor: 68700, reserved_minor: 0, hours: "5", hours_to_bill: 5, items: 4 });
    expect(data.clients.find(row => row.client_id === "lumen-health")?.reserved_minor).toBe(72000);
    expect((demoResult("unbilled_summary", { client_id: "kestrel-labs" }) as { data: ReturnType<typeof summarizeUnbilled> }).data.clients.map(row => row.client_id)).toEqual(["kestrel-labs"]);
  });
});

describe("views", () => {
  it("are self-contained documents that load nothing from outside", () => {
    for (const view of views) {
      const html = view.html("1.1.0");
      expect(html.startsWith("<!DOCTYPE html>"), view.name).toBe(true);
      expect(html, view.name).not.toMatch(/<script[^>]+src=|<link[^>]+href=|@import|url\(https?:/);
      expect(html, view.name).toContain("ui/initialize");
      expect(html, view.name).toContain("light-dark(");
    }
  });

  it("carry scripts that parse, and the grid on every card that draws days", () => {
    for (const view of views) {
      const html = view.html("1.1.0");
      for (const [, code] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) expect(() => new Function(code), view.name).not.toThrow();
      if (view.name !== "import") expect(html, view.name).toContain("window.otisGrid");
    }
  });

  it("draw every period report in squares, with the periods library in the report and receivables cards", () => {
    for (const name of ["report", "receivables"]) expect(views.find(view => view.name === name)!.html("1.1.0"), name).toContain("window.otisPeriods");
    const report = views.find(view => view.name === "report")!.html("1.1.0");
    for (const text of ["One square is ", "Outlined is money credited back.", "expenses_list", "credit_notes_list"]) expect(report, text).toContain(text);
  });

  // The measured version of this is reports/card-match/tools/align.mjs, which needs a real browser.
  it("keep the day names on their rows at any width, and the agreed type, corners and hairlines in every host", () => {
    for (const view of views) {
      const html = view.html("1.1.0");
      for (const [, name, rule] of html.matchAll(/\.(dows|mlab)\{([^}]*)\}/g)) {
        expect(rule, `${view.name} .${name}`).toContain("contain:size");
        expect(rule, `${view.name} .${name}`).toContain("repeat(7,minmax(0,1fr))");
      }
      // Claude names a font a card cannot load, rounds cards less and draws stronger secondary borders.
      expect(html, view.name).not.toMatch(/var\(--font-sans|var\(--border-radius/);
      expect(html, view.name).toContain("--o-border2:var(--color-border-tertiary,");
      // Standalone figures sit close and never use equal-width digits, which leave a gap beside every 1.
      expect(html, view.name).toMatch(/\.big,\.tile \.value,\.tot,\.grand\{letter-spacing:-\.02em/);
      for (const [rule] of html.matchAll(/\.(?:big|tile \.value)\{[^}]*\}/g)) expect(rule, view.name).not.toContain("tabular");
    }
  });

  it("cover every tool that saves a record worth showing, one view each, and leave the rest as text", () => {
    const shown = views.flatMap(view => view.tools);
    expect(new Set(shown).size).toBe(shown.length);
    for (const tool of ["business_set", "tax_profile_set", "client_save", "client_terms_set", "billable_record", "expense_record", "payment_record", "payment_reverse", "recurring_invoice_save", "recurring_invoice_pause",
      "project_save", "project_close", "import_commit", "estimate_to_invoice", "timer_update"] as const) expect(shown, tool).toContain(tool);
    expect(shown).toHaveLength(51);
  });

  it("tell assistants to save several entries in one call, so they show one card", () => {
    expect(descriptions.billable_record).toContain("import_commit");
    expect(descriptions.expense_record).toContain("import_commit");
    for (const name of ["record-work", "add-expense"]) expect(skillDocuments(env.ORIGIN).get(name), name).toContain("one import_commit call");
  });

  it("are listed as resources and named by their tools on the demo connection", async () => {
    const client = new Client({ name: "views-test", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/demo/mcp`), { fetch: localFetch() }));
    try {
      const resources = (await client.listResources()).resources;
      const tools = (await client.listTools()).tools;
      for (const view of views) {
        expect(resources.find(resource => resource.uri === view.uri)?.mimeType, view.uri).toBe(VIEW_MIME);
        const read = await client.readResource({ uri: view.uri });
        expect(read.contents[0]).toMatchObject({ uri: view.uri, mimeType: VIEW_MIME });
        for (const name of view.tools) {
          const tool = tools.find(item => item.name === name);
          if (!tool) continue; // write tools are not offered on the demo
          expect(tool._meta, name).toMatchObject({ ui: { resourceUri: view.uri }, "ui/resourceUri": view.uri });
        }
      }
      expect(tools.find(tool => tool.name === "invoice_get")?._meta).toBeTruthy();
      expect(tools.find(tool => tool.name === "billables_list")?._meta?.ui).toBeUndefined();
      const result = await client.callTool({ name: "unbilled_summary", arguments: {} });
      expect(result.structuredContent).toMatchObject({ ok: true, demo: true, data: { currency: "USD" } });
    } finally { await client.close(); }
  });
});

describe("skills served by the MCP server", () => {
  it("lists every Otis skill on the private connection and none on the demo", async () => {
    const { client, tokens, fetcher } = await connected("skills@example.com");
    // Claude negotiates the 2026-07-28 revision with server/discover; skills must be there too.
    const modern = new Client({ name: "skills-modern", version: "1" }, { versionNegotiation: { mode: "auto" } });
    await modern.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { fetch: fetcher, requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } } }));
    try {
      expect(modern.getProtocolEra()).toBe("modern");
      expect((await new SkillsClient(modern).list()).skills).toHaveLength(skillDocuments(env.ORIGIN).size);
    } finally { await modern.close(); }
    try {
      const skills = new SkillsClient(client);
      expect(skills.supported).toBe(true);
      const listing = await skills.list();
      const expected = [...skillDocuments(env.ORIGIN).keys()];
      expect(listing.skills.map(skill => skill.uri).sort()).toEqual(expected.map(name => `skill://otis/${name}/SKILL.md`).sort());
      const createInvoice = listing.skills.find(skill => skill.uri === "skill://otis/create-invoice/SKILL.md")!;
      const file = await skills.read(createInvoice);
      expect(file.text).toBe(skillDocuments(env.ORIGIN).get("create-invoice"));
      expect(file.text).toContain("unbilled_summary");
      // Tools stay listed in full beside the skills.
      expect((await client.listTools()).tools.length).toBeGreaterThan(20);
    } finally { await client.close(); }

    const demo = new Client({ name: "skills-demo", version: "1" });
    await demo.connect(new StreamableHTTPClientTransport(new URL(`${origin}/demo/mcp`), { fetch: localFetch() }));
    try { expect(new SkillsClient(demo).supported).toBe(false); } finally { await demo.close(); }
  });
});
