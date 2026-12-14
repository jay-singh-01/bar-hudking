import { afterEach, describe, expect, it, vi } from "vitest";
import { handleOg, injectMeta, resolveMeta, type OgData, type OgSources } from "../../server/og";

const og: OgData = {
  p: {
    "osm:n1": ["Toit", "Brewery in Indiranagar · ★ 4.6 (23K)", "/photos/g/toit.webp"],
    "g:2": ["Truffles", "Restaurant in Koramangala · ★ 4.4 (40K)"],
  },
  c: { rooftops: ["Rooftops", "Drinks with a view. 42 places in Bangalore.", "/photos/g/sky.webp"] },
  a: { "g:old": "osm:n1" },
};
const sources: OgSources = {
  og: async () => og,
  bill: async (id) => (id === "abcdef1234567890" ? { title: "Friday at Toit", total: 4250, people: 5, placeName: "Toit" } : null),
};
const meta = (path: string) => resolveMeta(new URL(path, "https://bar-hudking.vercel.app"), sources);

const HTML = `<html><head><meta name="description" content="Default" />
<!-- og:start -->
<meta property="og:title" content="Default" />
<!-- og:end -->
<title>BarHudking</title></head><body></body></html>`;

describe("link previews", () => {
  it("describes places, including ones under an old id", async () => {
    const m = (await meta("/place/osm%3An1"))!;
    expect(m.title).toBe("Toit");
    expect(m.image).toBe("https://bar-hudking.vercel.app/photos/g/toit.webp");
    expect((await meta("/place/g%3Aold"))!.title).toBe("Toit");
    expect((await meta("/place/g%3A2"))!.image).toBe("https://bar-hudking.vercel.app/og.png");
    expect(await meta("/place/nope")).toBeNull();
  });

  it("describes collections, bills, invites and shared lists", async () => {
    expect((await meta("/collection/rooftops"))!.title).toBe("Rooftops · Bangalore");
    expect((await meta("/bill/abcdef1234567890"))!.description).toContain("₹4,250 split between 5 at Toit");
    expect(await meta("/bill/missing-bill-id")).toBeNull();
    expect((await meta("/add/asha_k"))!.title).toBe("Add @asha_k on BarHudking");
    expect(await meta("/add/<script>")).toBeNull();
    const list = (await meta("/shared?n=Weekend&e=x&p=osm%3An1,g%3A2&f=Asha"))!;
    expect(list.title).toBe("Weekend · 2 places");
    expect(list.description).toBe("Asha shared a list. Toit, Truffles.");
    expect(list.image).toContain("toit.webp");
    expect((await meta("/vote?id=1&t=Dinner&r=osm%3An1&from=Ravi"))!.description).toContain("Ravi voted for Toit");
    expect(await meta("/me")).toBeNull();
  });

  it("swaps the default card and escapes what users typed", () => {
    const out = injectMeta(HTML, { title: 'Tom & "Jerry" <b>', description: "Fun", image: "https://x/og.png", url: "https://x/shared" });
    expect(out).toContain('<meta property="og:title" content="Tom &amp; &quot;Jerry&quot; &lt;b&gt;" />');
    expect(out).toContain("<title>Tom &amp; &quot;Jerry&quot; &lt;b&gt; · BarHudking</title>");
    expect(out).toContain('<meta name="description" content="Fun"');
    expect(out).not.toContain('content="Default"');
    expect(out.match(/og:title/g)).toHaveLength(1);
  });

  describe("handler", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("fills the card for preview bots and leaves the page alone for people", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => new Response(HTML)));
      const url = new URL("https://bar-hudking.vercel.app/place/osm%3An1");
      const bot = await (await handleOg(url, "WhatsApp/2.23.20.0", sources)).text();
      expect(bot).toContain('content="Toit"');
      const person = await (await handleOg(url, "Mozilla/5.0 (iPhone)", sources)).text();
      expect(person).toBe(HTML);
    });
  });
});
