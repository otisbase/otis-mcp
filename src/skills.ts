import { SkillCatalog, memorySkillFiles } from "@modelcontextprotocol/server/ext/skills";
import { skillDocuments } from "./workflows";

/*
 * Skills served by the MCP server itself (beta): the MCP Skills extension (SEP-2640,
 * io.modelcontextprotocol/skills) lists the same SKILL.md files the plugins carry, at skill://otis/<name>/SKILL.md.
 * Claude and Claude Code load them from the connector, so a person needs no plugin to get the workflows; other
 * assistants keep using the plugins. Only the private connection serves them: they guide work on real records.
 * Changing a skill's text makes Claude ask the person to approve it again, so batch skill changes into releases.
 */
const catalogs = new Map<string, Promise<SkillCatalog>>();

export function skillCatalog(origin: string): Promise<SkillCatalog> {
  let catalog = catalogs.get(origin);
  if (!catalog) {
    const files: Record<string, string> = {};
    for (const [name, text] of skillDocuments(origin)) files[`${name}/SKILL.md`] = text;
    catalog = SkillCatalog.load(memorySkillFiles(files), { prefix: "otis" });
    catalogs.set(origin, catalog);
  }
  return catalog;
}
