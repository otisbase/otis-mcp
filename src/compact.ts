import { z } from "zod";

/*
 * The tool list an assistant reads before it does anything, kept small. Each tool's input is described by the
 * same zod schema that checks it, minus what an assistant doesn't need in order to call the tool: length and
 * size limits, regular expressions where a format or a few words say the same, and repeated notes that the
 * server instructions already give. Nothing is removed or renamed: every field, required field, choice and
 * approval flag stays, and the full schema still checks every call and explains what is wrong.
 */
type Json = { [key: string]: unknown };

/** Limits left to the server's own check, which names the limit when a call breaks it. */
const LIMITS = ["$schema", "additionalProperties", "minLength", "maxLength", "minItems", "maxItems", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum"];
/** Notes on fields that many tools share, said once in the server instructions (sharedFields). */
const SHARED = new Set(["business_id", "request_id"]);
const DATE = "^\\d{4}-\\d{2}-\\d{2}$";

export const sharedFields = "On every tool: business_id is optional, omit it for the user's own business; request_id is an ID you make up for each action, reused only to retry that same action; *_minor is money in minor units (cents); rate_ppm is parts per million (20% = 200000); lists take limit up to 100 and offset.";

function shrink(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(shrink);
  if (node === null || typeof node !== "object") return node;
  const source = node as Json, out: Json = {};
  for (const [key, value] of Object.entries(source)) {
    if (LIMITS.includes(key)) continue;
    if (key === "properties") {
      out.properties = Object.fromEntries(Object.entries(value as Json).map(([name, field]) => {
        const small = shrink(field) as Json;
        if (SHARED.has(name)) delete small.description;
        // An ID too short is the likeliest slip on a first call, so this one limit stays in sight.
        if (name === "request_id") small.minLength = 8;
        return [name, small];
      }));
    } else if (key === "pattern") {
      if (value === DATE) out.format = "date";
      else if (!("format" in source)) out.pattern = value;
    } else if (key === "default" && (value === false || (Array.isArray(value) && value.length === 0))) continue;
    else if (key === "const" || key === "enum" || key === "required" || key === "default") out[key] = value;
    else out[key] = shrink(value);
  }
  // A const or an enum already says what type it is.
  if (("const" in out || "enum" in out) && out.type === "string") delete out.type;
  return out;
}

export function compactSchema(schema: z.ZodType): Json {
  return shrink(z.toJSONSchema(schema, { io: "input" })) as Json;
}

/** The same schema for the MCP SDK: checked in full, listed in its small form. */
export function compactInput<S extends z.ZodType>(schema: S) {
  let listed: Json | undefined;
  const input = () => listed ??= compactSchema(schema);
  return { "~standard": { ...schema["~standard"], jsonSchema: { input, output: input } } } as unknown as S;
}
