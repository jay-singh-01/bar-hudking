import { describe, expect, it } from "vitest";
import { cleanDescription, isHijacked, isHotelSite, ownSite, parseSite, robotsAllows, schemaHours, siteMatches } from "../../scripts/lib/site";

describe("ownSite", () => {
  it("keeps a venue's own site and drops tracking", () => {
    expect(ownSite("www.toit.in")).toBe("https://www.toit.in/");
    expect(ownSite("https://cafe.example.in/home?utm_source=FB&id=2#top")).toBe("https://cafe.example.in/home?id=2");
  });
  it("refuses platforms, social networks and short links", () => {
    for (const u of ["https://www.zomato.com/x", "https://zomato.onelink.me/a", "http://swiggy.com/r", "https://www.instagram.com/x", "https://maps.app.goo.gl/x", "https://share.google/x", "https://linktr.ee/x", "https://m.facebook.com/x"])
      expect(ownSite(u), u).toBeNull();
  });
  it("refuses anything that could reach a private network", () => {
    for (const u of ["http://127.0.0.1/", "http://localhost/", "http://10.0.0.4/a", "http://[::1]/", "http://intranet/", "http://box.local/", "https://a.com:8080/", "ftp://a.com/", "file:///etc/passwd", "http://u:p@a.com/", "http://2130706433/"])
      expect(ownSite(u), u).toBeNull();
  });
  it("doesn't confuse similar names with a platform", () => {
    expect(ownSite("https://facebookcafe.in")).toBe("https://facebookcafe.in/");
    expect(ownSite("https://box8.co.in")).toBe("https://box8.co.in/");
  });
});

describe("robotsAllows", () => {
  it("follows the most specific rule, for our agent or everyone", () => {
    const txt = "User-agent: *\nDisallow: /private\nAllow: /private/menu\n\nUser-agent: BarHudking\nDisallow: /only-us";
    expect(robotsAllows(txt, "/private")).toBe(true); // our own group replaces *
    expect(robotsAllows(txt, "/only-us/x")).toBe(false);
    expect(robotsAllows(txt, "/private/x", "otherbot")).toBe(false);
    expect(robotsAllows(txt, "/private/menu", "otherbot")).toBe(true);
  });
  it("handles block-all, empty rules, wildcards and stacked agents", () => {
    expect(robotsAllows("User-agent: *\nDisallow: /", "/")).toBe(false);
    expect(robotsAllows("User-agent: *\nDisallow:", "/")).toBe(true);
    expect(robotsAllows("User-agent: a\nUser-agent: *\nDisallow: /*.pdf$", "/menu.pdf")).toBe(false);
    expect(robotsAllows("User-agent: a\nUser-agent: *\nDisallow: /*.pdf$", "/menu.pdf.html")).toBe(true);
    expect(robotsAllows("", "/")).toBe(true);
  });
});

describe("parseSite", () => {
  const html = `<html><head><title>Toit | Brewpub in Indiranagar</title>
    <meta property="og:image" content="/img/hero.jpg?a=1&amp;b=2">
    <meta content='A three-storey brewpub pouring its own beer since 2010 &amp; wood-fired pizza.' name='description'>
    <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebSite","name":"x"},
      {"@type":["Restaurant"],"name":"Toit","image":{"url":"https://cdn.toit.in/a.jpg"},"servesCuisine":["Italian","North Indian"],
       "telephone":"+91 90197 13388","priceRange":"₹₹₹","openingHours":"Mo-Su 12:00-23:30"}]}</script></head>
    <body><img src="/logo.png"><img src="/thumb.jpg" width="80"><img data-src="/inside.jpg"></body></html>`;
  const s = parseSite(html, "https://www.toit.in/");
  it("reads structured data and meta tags", () => {
    expect(s.names).toContain("Toit");
    expect(s.images).toEqual(["https://cdn.toit.in/a.jpg", "https://www.toit.in/img/hero.jpg?a=1&b=2", "https://www.toit.in/inside.jpg"]);
    expect(s.description).toBe("A three-storey brewpub pouring its own beer since 2010 & wood-fired pizza.");
    expect(s.cuisine).toEqual(["Italian", "North Indian"]);
    expect(s.priceLevel).toBe(3);
    expect(s.hours?.[0]).toEqual([[720, 1410]]);
  });
  it("only takes a price that says it's for two", () => {
    expect(parseSite("<p>Average cost ₹1,500 for two people</p>", "https://a.in/").priceForTwo).toEqual([1500, 1500]);
    expect(parseSite("<p>Pizza ₹450</p>", "https://a.in/").priceForTwo).toBeUndefined();
  });
  it("survives broken markup", () => {
    expect(() => parseSite('<script type="application/ld+json">{oops</script><meta property=og:image content=//[bad>', "https://a.in/")).not.toThrow();
  });
});

describe("schemaHours", () => {
  it("reads specifications that run past midnight", () => {
    const week = schemaHours({ openingHoursSpecification: [{ dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "https://schema.org/Friday", "Saturday", "Sunday"], opens: "18:00", closes: "01:00" }] });
    expect(week?.[4]).toEqual([[1080, 1500]]);
  });
  it("ignores half-filled weeks", () => {
    expect(schemaHours({ openingHoursSpecification: [{ dayOfWeek: "Monday", opens: "09:00", closes: "17:00" }] })).toBeUndefined();
  });
});

describe("cleanDescription", () => {
  it("rejects filler and keyword lists, shortens long text at a sentence", () => {
    expect(cleanDescription("Just another WordPress site with a nice long description here")).toBeUndefined();
    expect(cleanDescription("best cafe, cafe bangalore, coffee, cafe indiranagar, top cafe, latte, espresso bar")).toBeUndefined();
    expect(cleanDescription("Welcome")).toBeUndefined();
    expect(cleanDescription("#OrderDirect from Kerbside Bistro. Powered by AirMenus.")).toBeUndefined();
    expect(cleanDescription("Find our milkshake and ice cream cafes near you across India, with timings.")).toBeUndefined();
    const long = "Coastal cooking from Mangalore, served on a leafy terrace in the heart of the city. " + "More words about the food here. ".repeat(10);
    const d = cleanDescription(long)!;
    expect(d.length).toBeLessThanOrEqual(241);
    expect(d.endsWith(".")).toBe(true);
  });
  it("cuts repeated lines and calls to action", () => {
    const line = "Truly exotic and appetizing cuisine for the special moments in life.";
    expect(cleanDescription([line, line, line].join(" "))).toBe(line);
    expect(cleanDescription("Fresh single estate coffee, roasted with care in the city. Order yours online now!")).toBe("Fresh single estate coffee, roasted with care in the city.");
  });
});

describe("isHotelSite", () => {
  it("knows a hotel from a restaurant called Hotel", () => {
    expect(isHotelSite({ url: "https://waverly.in/", names: ["The Waverly Hotel & Residences"], description: "" })).toBe(true);
    expect(isHotelSite({ url: "https://www.hotelempire.in/", names: ["Hotel Empire | Kebabs, Biryani"], description: "Late-night kebabs and ghee rice since 1966." })).toBe(false);
  });
});

describe("isHijacked", () => {
  it("spots gambling pages on expired venue domains, not real venues", () => {
    expect(isHijacked({ names: ["SLOT88 | Website Slot Gacor"] })).toBe(true);
    expect(isHijacked({ names: ["68WIN – Siêu Nhà Cái"] })).toBe(true);
    expect(isHijacked({ names: ["Toit"], description: "Book a slot at our Indiranagar brewpub." })).toBe(false);
  });
});

describe("siteMatches", () => {
  it("needs more than the address when the page calls itself something else", () => {
    expect(siteMatches("Bangaliana", { url: "http://bangaliana.co.in/", names: ["68WIN Trang"] })).toBe(false);
  });
  it("accepts the venue's page and refuses someone else's", () => {
    expect(siteMatches("Eden Park", { url: "http://www.edenparkrestaurant.in/", names: [] })).toBe(true);
    expect(siteMatches("The Punjabi Rasoi", { url: "https://x.in/", names: ["Punjabi Rasoi | Home"] })).toBe(true);
    expect(siteMatches("Hotel Sagar", { url: "http://www.karkalagommateshwara.com/", names: ["Karkala Gommateshwara"] })).toBe(false);
    expect(siteMatches("Blue Tokai Coffee Roasters", { url: "https://www.hunkalestatecoffee.com/", names: ["Hunkal Estate Coffee"] })).toBe(false);
  });
});
