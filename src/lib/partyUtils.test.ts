import { describe, expect, it } from "vitest";
import { buildFriendIndex, friendLine, friendScore, searchPeople, summariseActivity } from "./partyUtils";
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
    lastCommentAt: null,
    lastCommentBy: null,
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

describe("friends' activity", () => {
  it("summarises visits and indexes friends by place", () => {
    const mine = summariseActivity(
      [{ placeId: "toit" }, { placeId: "toit" }],
      [
        { placeId: "toit", date: "2026-03-01", rating: 4 },
        { placeId: "toit", date: "2026-05-01", rating: null },
        { placeId: "cta", date: "2026-04-01", rating: 5 },
      ],
    );
    expect(mine.favorites).toEqual(["toit"]);
    expect(mine.visits.toit).toEqual({ n: 2, last: "2026-05-01", rating: 4 });

    const idx = buildFriendIndex([
      { uid: "asha", ...mine, tips: { toit: { text: "Get the Tintin toit", at: 2 } } },
      { uid: "ravi", favorites: ["toit"], visits: {}, tips: {} },
      { uid: "meera", favorites: [], visits: { cta: { n: 1, last: "2026-01-01", rating: 3 } }, tips: {} },
    ]);
    const toit = idx.get("toit")!;
    expect(toit.saved).toEqual(["asha", "ravi"]);
    expect(toit.tips[0].text).toContain("Tintin");
    expect(idx.get("cta")!.been.map((b) => b.uid)).toEqual(["asha", "meera"]);
    expect(friendScore(toit)).toBeGreaterThan(friendScore(idx.get("cta")!) - 1);

    const names: Record<string, string> = { asha: "Asha Rao", ravi: "Ravi K", meera: "Meera" };
    expect(friendLine(toit, (u) => names[u])).toBe("Asha has been");
    expect(friendLine({ saved: ["ravi"], been: [], tips: [] }, (u) => names[u])).toBe("Ravi saved this");
  });
});

describe("people search", () => {
  const people = [
    { uid: "1", name: "Aditya Kaligotla", handle: "aditya" },
    { uid: "2", name: "Sanjay K. S.", handle: "sanjay" },
    { uid: "3", name: "Jay Raj", handle: "jay_raj_01" },
    { uid: "4", name: "Ádi Shankar", handle: "shanks" },
    { uid: "5", name: "Kavya", handle: "kavya_k" },
  ];
  const ids = (q: string, me?: string) => searchPeople(people, q, me).map((p) => p.uid);

  it("matches as you type on handle, name words and anywhere", () => {
    expect(ids("")).toEqual([]);
    expect(ids("adi")[0]).toBe("1"); // @aditya beats a name match
    expect(ids("adi")).toContain("4"); // accents folded: Ádi
    expect(ids("@jay")).toEqual(["3", "2"]); // handles only: @jay_raj_01, then @sanjay
    expect(ids("@kali")).toEqual([]); // "@" ignores names
    expect(ids("jay")).toEqual(["3", "2"]);
    expect(ids("kali")).toEqual(["1"]); // surname
    expect(ids("aditya kal")).toEqual(["1"]); // every word must match
    expect(ids("zzz")).toEqual([]);
  });

  it("skips me and ranks an exact handle first", () => {
    expect(ids("jay", "3")).toEqual(["2"]);
    expect(ids("kavya_k")[0]).toBe("5");
  });
});
