import { describe, expect, it } from "vitest";
import { billSummary, coerceBill, computeSplit, emptyBill, roundToTotal, settle, type Bill, type BillPerson, type Role } from "./billSplit";
import { guessKind, parseBillText } from "./billScan";

const person = (id: string, roles: Role[], extra: Partial<BillPerson> = {}): BillPerson => ({ id, name: id.toUpperCase(), roles, paid: 0, fixed: null, ...extra });

function bill(people: BillPerson[], lines: [Bill["lines"][number]["kind"], number, string[]?][], total: number | null = null): Bill {
  return {
    ...emptyBill(),
    people,
    lines: lines.map(([kind, amount, ids], i) => ({ id: `l${i}`, label: kind, amount, kind, people: ids })),
    total,
  };
}

const share = (b: Bill) => Object.fromEntries(computeSplit(b).people.map((p) => [p.id, p.share]));

describe("bill split", () => {
  it("splits each kind only among the people who had it", () => {
    // a: veg + drinks, b: non-veg + drinks, c: veg only
    const b = bill([person("a", ["veg", "drinks"]), person("b", ["nonveg", "drinks"]), person("c", ["veg"])], [
      ["veg", 1200],
      ["nonveg", 900],
      ["drinks", 2000],
    ]);
    expect(share(b)).toEqual({ a: 600 + 1000, b: 900 + 1000, c: 600 });
  });

  it("spreads taxes and service charge in proportion to what people had", () => {
    const b = bill([person("a", ["veg"]), person("b", ["drinks"])], [["veg", 1000], ["drinks", 3000]], 4400); // +10%
    expect(share(b)).toEqual({ a: 1100, b: 3300 });
    expect(computeSplit(b).extras).toBe(400);
  });

  it("handles a discount the same way", () => {
    const b = bill([person("a", ["veg"]), person("b", ["veg"])], [["veg", 2000]], 1800);
    expect(share(b)).toEqual({ a: 900, b: 900 });
  });

  it("10,000 bill: one person pays 5,000, the rest split among the others", () => {
    const people = [person("a", ["veg"], { fixed: 5000 }), person("b", ["veg"]), person("c", ["veg"]), person("d", ["veg"]), person("e", ["veg"])];
    const b = bill(people, [], 10000);
    expect(share(b)).toEqual({ a: 5000, b: 1250, c: 1250, d: 1250, e: 1250 });
  });

  it("fixed amount + roles: the remainder follows consumption", () => {
    const people = [person("a", ["veg"], { fixed: 2000 }), person("b", ["veg", "drinks"]), person("c", ["veg"])];
    const b = bill(people, [["veg", 3000], ["drinks", 3000]], 6000);
    // Remaining 4000 shared by b (1000 veg + 3000 drinks) and c (1000 veg): 4:1.
    expect(share(b)).toEqual({ a: 2000, b: 3200, c: 800 });
  });

  it("always adds up exactly to the total in whole rupees", () => {
    const b = bill([person("a", ["veg"]), person("b", ["veg"]), person("c", ["veg"])], [["veg", 1000]]);
    const s = share(b);
    expect(s.a + s.b + s.c).toBe(1000);
    expect(roundToTotal([333.33, 333.33, 333.34], 1000).reduce((x, y) => x + y)).toBe(1000);
  });

  it("custom lines go to chosen people; empty kinds fall back to everyone with a warning", () => {
    const b = bill([person("a", ["veg"]), person("b", ["veg"])], [["custom", 500, ["b"]], ["drinks", 1000]]);
    const r = computeSplit(b);
    expect(share(b)).toEqual({ a: 500, b: 1000 });
    expect(r.warnings.join(" ")).toMatch(/nobody is marked for alcohol/i);
  });

  it("works out who owes whom from what was paid", () => {
    const people = [person("a", ["veg"], { paid: 3000 }), person("b", ["veg"]), person("c", ["veg"])];
    const r = computeSplit(bill(people, [["veg", 3000]]));
    expect(r.transfers).toEqual([
      { from: "b", to: "a", amount: 1000 },
      { from: "c", to: "a", amount: 1000 },
    ]);
    expect(settle([{ id: "x", balance: 500 }, { id: "y", balance: -300 }, { id: "z", balance: -200 }])).toHaveLength(2);
  });

  it("warns when fixed amounts exceed the bill or payments don't add up", () => {
    const over = computeSplit(bill([person("a", [], { fixed: 900 }), person("b", [])], [], 500));
    expect(over.ok).toBe(false);
    const part = computeSplit(bill([person("a", ["veg"], { paid: 400 }), person("b", ["veg"])], [["veg", 1000]]));
    expect(part.warnings.join(" ")).toMatch(/600 of the bill isn't marked as paid/);
  });

  it("summarises and survives a storage round trip", () => {
    const b = bill([person("a", ["veg"], { paid: 1000 }), person("b", ["veg"])], [["veg", 1000]]);
    const text = billSummary(b, computeSplit(b));
    expect(text).toContain("A: ₹500");
    expect(text).toContain("B → A: ₹500");
    expect(coerceBill(JSON.parse(JSON.stringify(b)))?.people).toHaveLength(2);
    expect(coerceBill({ nope: true })).toBeNull();
  });
});

describe("bill scan", () => {
  it("guesses veg, non-veg, drinks and soft drinks", () => {
    expect(guessKind("Chicken Tikka")).toBe("nonveg");
    expect(guessKind("Veg Seekh Kebab")).toBe("veg");
    expect(guessKind("Paneer Butter Masala")).toBe("veg");
    expect(guessKind("Kingfisher Pint")).toBe("drinks");
    expect(guessKind("Virgin Mojito")).toBe("soft");
    expect(guessKind("Fresh Lime Soda")).toBe("soft");
    expect(guessKind("Small Fries")).toBe("veg");
    expect(guessKind("Butter Naan")).toBe("veg");
    expect(guessKind("Mutton Biryani")).toBe("nonveg");
    expect(guessKind("Old Monk 60ml")).toBe("drinks");
    expect(guessKind("Chef's Special")).toBe("shared");
  });

  it("reads items and the grand total, skipping taxes and headers", () => {
    const text = [
      "TOIT BREWPUB",
      "GSTIN: 29ABCDE1234F1Z5",
      "Date: 03/12/2026  Table 12",
      "Item               Qty  Rate   Amount",
      "Chicken Wings       1   420.00  420.00",
      "Paneer Tikka        2   350.00  700.00",
      "Toit Tintin Pint    3   395.00  1,185.00",
      "Fresh Lime Soda     1   150.00  150.00",
      "Sub Total                      2,455.00",
      "CGST 2.5%                         61.38",
      "SGST 2.5%                         61.38",
      "Service Charge 10%               245.50",
      "Round Off                          0.26",
      "Grand Total               Rs. 2,824.00",
      "Thank you, visit again!",
    ].join("\n");
    const r = parseBillText(text);
    expect(r.items.map((i) => [i.label, i.amount, i.kind])).toEqual([
      ["Chicken Wings", 420, "nonveg"],
      ["Paneer Tikka", 700, "veg"],
      ["Toit Tintin Pint", 1185, "drinks"],
      ["Fresh Lime Soda", 150, "soft"],
    ]);
    expect(r.itemsTotal).toBe(2455);
    expect(r.total).toBe(2824);
  });
});
