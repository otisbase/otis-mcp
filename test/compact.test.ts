import { env } from "cloudflare:workers";
import { createExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import worker from "../src/index";
import { compactInput, compactSchema } from "../src/compact";
import { listedOperations, offeredOperations, schemas, type Operation } from "../src/models";

type Node = { [key: string]: unknown };
/** Every field, choice, fixed value and required field, by its path. Limits and notes are left out. */
function contract(node: unknown, path = "", found: string[] = []): string[] {
  if (Array.isArray(node)) node.forEach((item, i) => contract(item, `${path}[${i}]`, found));
  else if (node && typeof node === "object") for (const [key, value] of Object.entries(node as Node)) {
    if (key === "properties") for (const [name, field] of Object.entries(value as Node)) { found.push(`${path}.${name}`); contract(field, `${path}.${name}`, found); }
    else if (["required", "enum", "const"].includes(key)) found.push(`${path} ${key} ${JSON.stringify(value)}`);
    else if (["items", "oneOf", "anyOf", "allOf", "additionalProperties", "propertyNames"].includes(key)) contract(value, `${path}/${key}`, found);
  }
  return found.sort();
}
const operations = Object.keys(schemas) as Operation[];

describe("the small tool list", () => {
  it.each(operations)("%s keeps every field, choice, approval flag and required field", operation => {
    expect(contract(compactSchema(schemas[operation]))).toEqual(contract(z.toJSONSchema(schemas[operation], { io: "input" })));
  });

  it("still checks calls against the full schema", async () => {
    const check = (operation: Operation, input: unknown) => compactInput(schemas[operation])["~standard"].validate(input);
    const issue = { request_id: "issue-0001", invoice_id: "i1", expected_total_minor: 100 };
    expect(await check("invoice_issue", issue)).toHaveProperty("issues");
    expect(await check("invoice_issue", { ...issue, confirmed: false })).toHaveProperty("issues");
    expect(await check("invoice_issue", { ...issue, confirmed: true })).not.toHaveProperty("issues");
    expect(await check("clients_list", { limit: 101 })).toHaveProperty("issues");
    expect(await check("client_notes_add", { request_id: "short", client_id: "c", text: "x" })).toHaveProperty("issues");
  });

  it("lists the everyday tools first and leaves none out", () => {
    for (const team of [true, false]) {
      expect([...listedOperations(team)].sort()).toEqual([...offeredOperations(team)].sort());
      expect(listedOperations(team).slice(0, 3)).toEqual(["invoice_draft", "timer_start", "billable_record"]);
    }
  });

  it("is what a connected assistant receives", async () => {
    const client = new Client({ name: "compact-test", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL("https://otis.test/demo/mcp"), {
      fetch: async (input, init) => {
        const request = new Request(input as RequestInfo, init as RequestInit);
        request.headers.set("Host", "otis.test");
        return worker.fetch!(request as never, env as Env, createExecutionContext());
      }
    }));
    const tools = (await client.listTools()).tools;
    expect(tools[0]!.name).toBe("receivables_summary");
    expect(tools.find(tool => tool.name === "clients_list")!.inputSchema).toEqual(compactSchema(schemas.clients_list));
    await client.close();
  });
});
