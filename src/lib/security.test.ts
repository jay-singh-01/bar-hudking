import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { limited } from "../../server/notify";

const read = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");

function vercelCsp() {
  const v = JSON.parse(read("vercel.json")) as { headers: { source: string; headers: { key: string; value: string }[] }[] };
  return v.headers.find((h) => h.source === "/(.*)")!.headers.find((h) => h.key === "Content-Security-Policy")!.value;
}

function netlifyCsp() {
  return read("netlify.toml").match(/Content-Security-Policy = "([^"]*)"/)![1];
}

const directive = (csp: string, name: string) => csp.split(";").map((d) => d.trim()).find((d) => d.startsWith(`${name} `)) ?? "";

describe("Content-Security-Policy", () => {
  it("is the same on Vercel and Netlify", () => {
    expect(netlifyCsp()).toBe(vercelCsp());
  });

  it("allows every inline script in index.html by hash (edit one → update the hash)", () => {
    const html = read("index.html");
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(scripts.length).toBeGreaterThan(0);
    for (const s of scripts) {
      const hash = `'sha256-${createHash("sha256").update(s).digest("base64")}'`;
      expect(directive(vercelCsp(), "script-src")).toContain(hash);
    }
  });

  it("never allows inline or eval'd script, plugins, framing or a foreign <base>", () => {
    const csp = vercelCsp();
    expect(directive(csp, "script-src")).not.toMatch(/unsafe-inline|unsafe-eval|\*|https:(?!\/\/)/);
    expect(directive(csp, "object-src")).toBe("object-src 'none'");
    expect(directive(csp, "frame-ancestors")).toBe("frame-ancestors 'none'");
    expect(directive(csp, "base-uri")).toBe("base-uri 'self'");
  });
});

describe("firestore.rules", () => {
  const rules = read("firestore.rules");

  it("only opens what is public on purpose", () => {
    const open = [...rules.matchAll(/allow ([\w, ]+): if true;/g)].map((m) => m[1]);
    // bills by link (get only), community offers and events (read only)
    expect(open.sort()).toEqual(["get", "read", "read"]);
    expect(rules).not.toMatch(/allow (write|create|update|delete)[^;]*: if true/);
  });

  it("keeps chat permanent", () => {
    const deletes = [...rules.matchAll(/match \/(comments|messages)\/\{\w+\} \{[\s\S]*?allow delete: if (\w+)/g)].map((m) => m[2]);
    expect(deletes.length).toBeGreaterThanOrEqual(3);
    expect(deletes.every((d) => d === "false")).toBe(true);
  });

  it("caps the size of every free-text field it checks", () => {
    for (const field of ["title", "note", "text", "name", "question", "json", "lastText"]) {
      expect(rules).toMatch(new RegExp(`data\\.${field}\\.size\\(\\) <= \\d+`));
    }
  });
});

describe("notify rate limit", () => {
  it("allows a burst up to the limit, then blocks until the minute passes", () => {
    const key = `test:${Math.random()}`;
    const t = 1_000_000;
    for (let i = 0; i < 5; i++) expect(limited(key, 5, t + i)).toBe(false);
    expect(limited(key, 5, t + 10)).toBe(true);
    expect(limited(key, 5, t + 61_000)).toBe(false);
  });
});
