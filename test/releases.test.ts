import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import server from "../server.json";
import { digest } from "../src/auth";
import { offeredOperations } from "../src/models";
import { eu } from "../src/regions";
import { changelogMarkdown, compareVersions, releases, releasesAfter, VERSION } from "../src/releases";
import { latestRelease, newestTools, whatsNewNote } from "../src/whats-new";
import { connected, localFetch, origin, rid } from "./auth-fixture";

describe("release entries", () => {
  it("are newest first with unique versions and real dates", () => {
    for (const [index, release] of releases.entries()) {
      expect(release.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(new Date(`${release.date}T00:00:00Z`).toISOString().slice(0, 10)).toBe(release.date);
      expect(release.changes.length).toBeGreaterThan(0);
      if (index) expect(compareVersions(releases[index - 1].version, release.version)).toBeGreaterThan(0);
      if (index) expect(releases[index - 1].date >= release.date).toBe(true);
    }
  });

  it("show at least one described picture in every release after 1.1.0", () => {
    for (const release of releases) {
      if (compareVersions(release.version, "1.1.0") > 0) expect(release.images?.length, `${release.version} needs a picture for the changelog`).toBeGreaterThan(0);
      const names = (release.images ?? []).map(image => image.name);
      expect(new Set(names).size).toBe(names.length);
      for (const image of release.images ?? []) {
        expect(image.name).toMatch(/^[a-z][a-z-]*$/);
        expect(image.alt.length, `${release.version} ${image.name} needs a description`).toBeGreaterThan(40);
      }
    }
  });

  it("name every offered tool exactly once", () => {
    const named = releases.flatMap(release => release.tools ?? []);
    expect(new Set(named).size).toBe(named.length);
    for (const tool of offeredOperations(false)) expect(named, `${tool} needs a release entry`).toContain(tool);
  });

  it("set the version server.json publishes", () => {
    expect(server.version).toBe(VERSION);
  });

  it("compare versions numerically", () => {
    expect(compareVersions("1.10.0", "1.9.0")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(releasesAfter(VERSION)).toEqual([]);
    expect(releasesAfter("0.0.0")).toEqual(releases);
  });

  it("render a changelog with every release", () => {
    const markdown = changelogMarkdown("https://otisbase.com");
    for (const release of releases) expect(markdown).toContain(`## ${release.version}`);
  });
});

describe("what's new", () => {
  it("has no note for someone on the current version", () => {
    expect(whatsNewNote(VERSION, "https://otisbase.com")).toBeUndefined();
  });

  it("lists every newer release and its tools, with refresh guidance", () => {
    const note = whatsNewNote("0.0.0", "https://otisbase.com")!;
    expect(note.version).toBe(VERSION);
    expect(note.releases.map(release => release.version)).toEqual(releases.map(release => release.version));
    expect(note.changelog_url).toBe("https://otisbase.com/changelog");
    if (note.new_tools.length) expect(note.guidance.join(" ")).toContain("start a new chat");
  });

  it("never counts the launch baseline as new tools", () => {
    if (releases.length === 1) expect(newestTools()).toBeNull();
    expect(latestRelease("https://otisbase.com")).toMatchObject({ version: VERSION, title: releases[0].title });
  });

  it("the account remembers the version it was told about", async () => {
    const account = eu(env.ACCOUNTS).getByName(rid());
    expect(await account.seeRelease("1.0.0")).toBeNull();
    expect(await account.seeRelease("1.0.0")).toBe("1.0.0");
    expect(await account.seeRelease("1.1.0")).toBe("1.0.0");
  });

  it("a returning person gets the note once, on a successful call", async () => {
    const email = `${rid()}@example.com`;
    await eu(env.ACCOUNTS).getByName(await digest(`otis-user:${email}`)).seeRelease("0.9.0");
    const { client } = await connected(email);
    try {
      const first = await client.callTool({ name: "business_get", arguments: {} });
      expect((first.structuredContent as any).whats_new).toMatchObject({ version: VERSION, changelog_url: `${env.SITE_ORIGIN}/changelog` });
      expect((first.structuredContent as any).whats_new.releases.map((r: any) => r.version)).toContain(VERSION);
      const second = await client.callTool({ name: "business_get", arguments: {} });
      expect((second.structuredContent as any).whats_new).toBeUndefined();
    } finally { await client.close(); }
  });

  it("a new person gets no note", async () => {
    const { client } = await connected(`${rid()}@example.com`);
    try {
      const first = await client.callTool({ name: "business_get", arguments: {} });
      expect((first.structuredContent as any).whats_new).toBeUndefined();
    } finally { await client.close(); }
  });

  it("otis_menu always carries the latest release", async () => {
    const { client } = await connected(`${rid()}@example.com`);
    try {
      const menu = (await client.callTool({ name: "otis_menu", arguments: {} })).structuredContent as any;
      expect(menu.data.whats_new).toMatchObject({ version: VERSION, title: releases[0].title });
      expect(menu.data.text).toContain(`What's new in Otis ${VERSION}`);
    } finally { await client.close(); }
  });

  it("the server reports the release version, and the docs carry the changelog", async () => {
    const fetch = localFetch();
    expect(await (await fetch(`${origin}/health`)).json()).toMatchObject({ version: VERSION });
    const changelog = await (await fetch(`${origin}/docs/changelog.md`)).text();
    expect(changelog).toContain(`## ${VERSION}`);
    expect(await (await fetch(`${origin}/llms.txt`)).text()).toContain(`Current version: ${VERSION}.`);
  });
});
