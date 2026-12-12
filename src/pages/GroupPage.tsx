import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import EmptyState from "../components/EmptyState";
import Icon from "../components/Icon";
import { occasionNow } from "../lib/occasion";
import { AvatarStack } from "../components/Avatar";
import ChatBox from "../components/ChatBox";
import ChatScreen from "../components/ChatScreen";
import CreatePartySheet from "../components/CreatePartySheet";
import { PickPlaceSheet } from "../components/PlaceSheets";
import { GroupInfoSheet } from "../components/GroupSheets";
import { CreatePollSheet, PollCard } from "../components/Polls";
import { GroupPicksSheet, GroupTabSheet, WhosFreeSheet } from "../components/GroupTools";
import { social, useSocial } from "../lib/socialState";
import type { Profile } from "../lib/partyUtils";
import { toast } from "../lib/toast";

/** /group/:id — group chat with places, bills and plans. */
export default function GroupPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const status = useSocial((s) => s.status);
  const me = useSocial((s) => s.me);
  const group = useSocial((s) => s.groups.find((g) => g.id === id) ?? null);
  const [people, setPeople] = useState<Map<string, Profile>>(new Map());
  const [sheet, setSheet] = useState<"info" | "place" | "plan" | "poll" | "free" | "picks" | "tab" | null>(null);
  const [planDay, setPlanDay] = useState<string | null>(null);
  const memberKey = group?.members.join(",") ?? "";

  useEffect(() => {
    if (!memberKey) return;
    social()
      .then((m) => m.getProfiles(memberKey.split(",")))
      .then(setPeople, () => {});
  }, [memberKey]);

  if (status === "loading" || (status === "signed-in" && !me)) return <div className="skeleton mx-4 mt-20 h-64 rounded-2xl" />;
  if (!group || !me) {
    return (
      <div className="pb-nav">
        <PageHeader title="Group" back />
        <EmptyState icon="users" title="Group not found" message="You may have left it, or it was deleted." action={{ label: "Your groups", onClick: () => navigate("/parties?tab=groups") }} />
      </div>
    );
  }

  const members = group.members.map((u) => people.get(u)).filter((p): p is Profile => !!p);
  const chip = "chip shrink-0 gap-1.5 text-xs";

  return (
    <ChatScreen>
      <PageHeader
        title={group.name}
        subtitle={`${group.members.length} people · tap for info`}
        back
        right={
          <button className="mr-1 flex items-center rounded-full p-1.5 active:bg-surface-2" onClick={() => setSheet("info")} aria-label="Group info">
            <AvatarStack people={members} max={3} size={26} />
          </button>
        }
      />
      <ChatBox
          uid={me.uid}
          seenKey={`grp:${group.id}`}
          subscribe={(m, cb) => m.listenGroupMessages(group.id, cb)}
          send={(m, text) => m.sendGroupMessage(group.id, text)}
          billHref={(bid) => `/bill/${bid}`}
          renderAttachment={(c) => (c.kind === "poll" && c.pollId ? <PollCard groupId={group.id} pollId={c.pollId} uid={me.uid} people={people} fallback={c.text} /> : null)}
          full
          empty={`Say hi to ${group.name}. Share a place, plan a night, split the bill.`}
          toolbar={
            <>
              <button className={chip} onClick={() => setSheet("place")}>
                <Icon name="pin" className="h-3.5 w-3.5" /> Share a place
              </button>
              <button className={chip} onClick={() => setSheet("free")}>
                <Icon name="calendar" className="h-3.5 w-3.5" /> Who's free?
              </button>
              <button className={chip} onClick={() => setSheet("picks")}>
                <Icon name="sparkles" className="h-3.5 w-3.5" /> Where to?
              </button>
              <button className={chip} onClick={() => setSheet("poll")}>
                <Icon name="vote" className="h-3.5 w-3.5" /> Poll
              </button>
              <button className={chip} onClick={() => { setPlanDay(null); setSheet("plan"); }}>
                <Icon name="glass" className="h-3.5 w-3.5" /> {occasionNow().short}
              </button>
              <button className={chip} onClick={() => navigate(`/split/${group.id}/new`)}>
                <Icon name="wallet" className="h-3.5 w-3.5" /> Split a bill
              </button>
              <button className={chip} onClick={() => setSheet("tab")}>
                <Icon name="wallet" className="h-3.5 w-3.5" /> Tab
              </button>
            </>
          }
      />
      {sheet === "poll" && <CreatePollSheet groupId={group.id} onClose={() => setSheet(null)} />}
      {sheet === "info" && <GroupInfoSheet group={group} people={people} onClose={() => setSheet(null)} />}
      {sheet === "place" && (
        <PickPlaceSheet
          title={`Share with ${group.name}`}
          onClose={() => setSheet(null)}
          onPick={(p) => {
            setSheet(null);
            social()
              .then((m) => m.sharePlace({ groupId: group.id }, p).catch((e) => toast(m.friendlyError(e))))
              .catch(() => {});
          }}
        />
      )}
      {sheet === "plan" && <CreatePartySheet onClose={() => setSheet(null)} day={planDay} defaultInvitees={group.members.filter((u) => u !== me.uid)} />}
      {sheet === "free" && (
        <WhosFreeSheet
          group={group}
          people={people}
          onClose={() => setSheet(null)}
          onPlan={(day) => {
            setPlanDay(day);
            setSheet("plan");
          }}
        />
      )}
      {sheet === "picks" && (
        <GroupPicksSheet
          group={group}
          people={people}
          onClose={() => setSheet(null)}
          onPoll={(picks) => {
            setSheet(null);
            social()
              .then((m) => m.createPoll(group.id, "Where should we go?", picks.map((p) => ({ text: p.place.name, placeId: p.place.id })), false).catch((e) => toast(m.friendlyError(e))))
              .catch(() => {});
          }}
        />
      )}
      {sheet === "tab" && <GroupTabSheet group={group} people={people} onClose={() => setSheet(null)} />}
    </ChatScreen>
  );
}
