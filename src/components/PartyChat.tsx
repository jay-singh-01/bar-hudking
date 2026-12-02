import ChatBox from "./ChatBox";

const QUICK = ["Running 10 min late", "I'm here!", "Grabbing a table", "Who's in for after?"];

/** Live chat on a party, visible to its audience. */
export default function PartyChat({ partyId, uid, hostUid }: { partyId: string; uid: string; hostUid: string }) {
  return (
    <section className="mt-6">
      <h2 className="eyebrow mb-2">Chat</h2>
      <ChatBox
        uid={uid}
        seenKey={partyId}
        subscribe={(m, cb) => m.listenComments(partyId, cb)}
        send={(m, text) => m.addComment(partyId, text)}
        remove={(m, id) => m.deleteComment(partyId, id)}
        canDelete={(c) => c.uid === uid || uid === hostUid}
        quick={QUICK}
        empty="No messages yet. Say hi, sort out timings, share the plan."
      />
    </section>
  );
}
