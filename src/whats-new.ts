import type { Identity } from "./auth";
import { eu } from "./regions";
import { titles } from "./descriptions";
import { releases, releasesAfter, VERSION } from "./releases";

/**
 * The tools added by the newest release that added any. The first release is the launch baseline, whose tools were
 * never new to anyone, so it never counts.
 */
export function newestTools() {
  const release = releases.slice(0, -1).find(entry => entry.tools?.length);
  return release ? { version: release.version, tools: release.tools!.map(name => ({ name, title: titles[name] })) } : null;
}

/** The latest release, as otis_menu shows it at all times. */
export function latestRelease(siteOrigin: string) {
  const latest = releases[0];
  return { version: latest.version, date: latest.date, title: latest.title, summary: latest.summary, changes: latest.changes,
    newest_tools: newestTools(), changelog_url: `${siteOrigin}/changelog` };
}

/** The one-time note for someone who last saw `since`. Undefined when nothing is new. */
export function whatsNewNote(since: string, siteOrigin: string) {
  const fresh = releasesAfter(since);
  if (!fresh.length) return undefined;
  const tools = fresh.flatMap(release => release.tools ?? []);
  const held = fresh.filter(release => release.chatgpt === false).flatMap(release => release.tools ?? []);
  return {
    version: VERSION,
    releases: fresh.map(({ version, date, title, summary, changes }) => ({ version, date, title, summary, changes })),
    new_tools: tools.map(name => ({ name, title: titles[name] })),
    changelog_url: `${siteOrigin}/changelog`,
    guidance: [
      "Otis has changed since this person last used it. Finish their request first, then tell them once, in one or two plain sentences, what is new. Do not repeat this note later in the conversation.",
      ...(tools.length ? ["New tools may be missing from your tool list until the Otis connection is refreshed. If you cannot see them, ask the person to refresh or reconnect Otis in their assistant's connector settings, then start a new chat."] : []),
      ...(held.length ? [`If you are ChatGPT, do not mention ${held.join(", ")} yet: they reach ChatGPT after OpenAI approves them.`] : []),
      `The full list is at ${siteOrigin}/changelog.`
    ]
  };
}

// Per isolate: people who already have the current version on record, so repeat calls skip the AccountStore round trip.
const current = new Set<string>();

/**
 * The What's New note for this person's next successful tool call, at most once per release. Someone with no version on
 * record (new, or first seen since What's New shipped) starts at the current version and gets no note.
 */
export async function whatsNew(env: Env, identity: Identity) {
  if (current.has(identity.userId)) return undefined;
  const previous = await eu(env.ACCOUNTS).getByName(identity.userId).seeRelease(VERSION);
  current.add(identity.userId);
  return previous ? whatsNewNote(previous, env.SITE_ORIGIN) : undefined;
}
