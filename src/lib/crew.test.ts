import { describe, expect, it } from "vitest";
import { bestDays, groupTab, offerActive, offerWhen, upiLink, UPI_RE } from "./crew";
import { emptyBill, type Bill, type BillPerson } from "./billSplit";

const person = (id: string, uid: string | null, extra: Partial<BillPerson> = {}): BillPerson => ({ id, name: id, uid, roles: ["veg"], paid: 0, fixed: null, ...extra });
const bill = (people: BillPerson[], amount: number): Bill => ({ ...emptyBill(), people, lines: [{ id: "l", label: "Veg", amount, kind: "veg" }] });

describe("who's free", () => {
  it("ranks days by how many people are free", () => {
    const r = bestDays({ a: ["2026-12-12", "2026-12-13"], b: ["2026-12-13"], c: ["2026-12-13", "2026-12-14"] }, ["2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15"]);
    expect(r.map((d) => [d.day, d.uids.length])).toEqual([
      ["2026-12-13", 3],
      ["2026-12-12", 1],
      ["2026-12-14", 1],
    ]);
  });
});

describe("group tab", () => {
  it("nets balances across bills and recorded settlements", () => {
    // Bill 1: A paid 3000 for A, B, C → B and C owe A 1000 each.
    const b1 = bill([person("a", "A", { paid: 3000 }), person("b", "B"), person("c", "C")], 3000);
    // Bill 2: B paid 1200 for A and B → A owes B 600.
    const b2 = bill([person("a", "A"), person("b", "B", { paid: 1200 })], 1200);
    // C already paid A 1000.
    const { balances, transfers } = groupTab([b1, b2], [{ from: "C", to: "A", amount: 1000 }]);
    expect(Object.fromEntries(balances)).toEqual({ A: 400, B: -400 });
    expect(transfers).toEqual([{ from: "B", to: "A", amount: 400 }]);
  });

  it("ignores bills nobody paid yet and people without accounts", () => {
    const unpaid = bill([person("a", "A"), person("b", "B")], 1000);
    const guest = bill([person("a", "A", { paid: 1000 }), person("g", null)], 1000);
    expect(Object.fromEntries(groupTab([unpaid, guest], []).balances)).toEqual({ A: 500 });
  });
});

describe("upi", () => {
  it("validates ids and builds a pay link", () => {
    expect(UPI_RE.test("jay.singh@okhdfcbank")).toBe(true);
    expect(UPI_RE.test("9876543210@ybl")).toBe(true);
    expect(UPI_RE.test("not an id")).toBe(false);
    const link = upiLink("jay@okaxis", "Jay Singh", 1240.4, "BarHudking · Toit");
    expect(link.startsWith("upi://pay?")).toBe(true);
    const q = new URLSearchParams(link.split("?")[1]);
    expect([q.get("pa"), q.get("am"), q.get("cu"), q.get("pn")]).toEqual(["jay@okaxis", "1240", "INR", "Jay Singh"]);
  });
});

describe("happy hours", () => {
  const at = (day: number, h: number, m = 0) => {
    // 2026-12-13 is a Sunday.
    return new Date(2026, 11, 13 + day, h, m);
  };
  it("checks days and time windows, including ones past midnight", () => {
    const weekdays = { days: [1, 2, 3, 4, 5], from: "16:00", to: "20:00" };
    expect(offerActive(weekdays, at(1, 17))).toBe(true); // Monday 5pm
    expect(offerActive(weekdays, at(1, 20))).toBe(false); // ends at 8
    expect(offerActive(weekdays, at(0, 17))).toBe(false); // Sunday
    const late = { days: [5], from: "22:00", to: "02:00" }; // Friday night
    expect(offerActive(late, at(5, 23))).toBe(true);
    expect(offerActive(late, at(6, 1))).toBe(true); // early Saturday counts as Friday night
    expect(offerActive(late, at(6, 23))).toBe(false);
    expect(offerActive({ days: [], from: null, to: null }, at(3, 9))).toBe(true);
    expect(offerWhen(weekdays)).toBe("Mon, Tue, Wed, Thu, Fri · 4pm–8pm");
    expect(offerWhen({ days: [], from: null, to: null })).toBe("Every day");
  });
});
