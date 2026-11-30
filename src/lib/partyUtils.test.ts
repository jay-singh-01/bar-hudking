import { describe, expect, it } from "vitest";
import { dayKey, groupByDay, guestList, HANDLE_RE, needsReply, nextDays, normaliseHandle, pairId, rsvpCounts, suggestHandle, toICS, type Party } from "./partyUtils";

const at = (y: number, m: number, d: number, h = 20) => new Date(y, m - 1, d, h).getTime();

function party(over: Partial<Party> = {}): Party {
  return {
    id: "p1",
    hostUid: "h",
    hostName: "Host",
    title: "Drinks, then dinner",
    placeId: "x",
    placeName: "Toit",
    area: "Indiranagar",
    startsAt: at(2030, 1, 10),
    note: "",
    invitees: ["a", "b"],
    audience: ["h", "a", "b"],
    rsvps: { h: "going" },
    openToFriends: false,
    createdAt: 0,
    ...over,
  };
}

describe("party helpers", () => {
  it("pairs and handles", () => {
    expect(pairId("b", "a")).toBe("a_b");
    expect(pairId("a", "b")).toBe(pairId("b", "a"));
    expect(normaliseHandle(" @Jay_S ")).toBe("jay_s");
    expect(HANDLE_RE.test("ab")).toBe(false);
    expect(HANDLE_RE.test("jay_singh01")).toBe(true);
    expect(HANDLE_RE.test(suggestHandle("Jay Singh"))).toBe(true);
    expect(HANDLE_RE.test(suggestHandle("李"))).toBe(true);
  });

  it("groups upcoming parties by day", () => {
    const now = at(2030, 1, 10, 12);
    const list = [party({ id: "late", startsAt: at(2030, 1, 11, 22) }), party({ id: "old", startsAt: at(2030, 1, 9) }), party({ id: "early", startsAt: at(2030, 1, 11, 19) }), party()];
    const g = groupByDay(list, now);
    expect(g.map((x) => x.day)).toEqual([dayKey(at(2030, 1, 10)), dayKey(at(2030, 1, 11))]);
    expect(g[1].parties.map((p) => p.id)).toEqual(["early", "late"]);
    expect(nextDays(3, new Date(2030, 0, 31))).toEqual(["2030-01-31", "2030-02-01", "2030-02-02"]);
  });

  it("counts RSVPs including open-to-friends guests", () => {
    const p = party({ rsvps: { a: "maybe", z: "going" }, openToFriends: true });
    expect(guestList(p).get("h")).toBe("going");
    expect(rsvpCounts(p)).toEqual({ going: 2, maybe: 1, no: 0, pending: 1 });
    expect(needsReply(p, "b", at(2030, 1, 1))).toBe(true);
    expect(needsReply(p, "a", at(2030, 1, 1))).toBe(false);
    expect(needsReply(p, "b", at(2030, 2, 1))).toBe(false);
  });

  it("writes an escaped calendar event", () => {
    const ics = toICS(party({ note: "Table; 4" }), "https://x/party/p1");
    expect(ics).toContain("SUMMARY:Drinks\\, then dinner");
    expect(ics).toContain("Table\\; 4");
    expect(ics).toMatch(/DTSTART:\d{8}T\d{6}Z/);
    expect(ics.split("\r\n")[0]).toBe("BEGIN:VCALENDAR");
  });
});
