import { Link, useNavigate, useParams } from "react-router-dom";
import PageHeader from "../components/PageHeader";
import EmptyState from "../components/EmptyState";
import Avatar from "../components/Avatar";
import ChatBox from "../components/ChatBox";
import { useSocial } from "../lib/socialState";
import { pairId } from "../lib/partyUtils";

const QUICK = ["Free tonight?", "Drinks this weekend?", "Where are you?", "On my way"];

/** /chat/:uid — one-to-one chat with a friend. */
export default function FriendChat() {
  const { uid: other = "" } = useParams();
  const navigate = useNavigate();
  const status = useSocial((s) => s.status);
  const me = useSocial((s) => s.me);
  const friend = useSocial((s) => s.friends.find((f) => f.uid === other) ?? null);

  if (status === "loading" || (status === "signed-in" && !me)) return <div className="skeleton mx-4 mt-20 h-64 rounded-2xl" />;
  if (status !== "signed-in" || !me || !friend) {
    return (
      <div className="pb-nav">
        <PageHeader title="Chat" back />
        <EmptyState icon="users" title="Friends only" message="You can chat with people once you're friends on BarHudking." action={{ label: "Friends", onClick: () => navigate("/parties?tab=friends") }} />
      </div>
    );
  }

  return (
    <div className="pb-nav">
      <PageHeader
        title={friend.name}
        subtitle={friend.handle ? `@${friend.handle}` : undefined}
        back
        right={
          <Link to={`/friend/${friend.uid}`} className="mr-2" aria-label={`${friend.name}'s places`}>
            <Avatar profile={friend} size={34} />
          </Link>
        }
      />
      <div className="px-4 pt-4">
        <ChatBox
          uid={me.uid}
          seenKey={`dm:${pairId(me.uid, friend.uid)}`}
          subscribe={(m, cb) => m.listenDM(friend.uid, cb)}
          send={(m, text) => m.sendDM(friend.uid, text)}
          remove={(m, id) => m.deleteDM(friend.uid, id)}
          canDelete={(c) => c.uid === me.uid}
          quick={QUICK}
          names={false}
          full
          empty={`Say hi to ${friend.name.split(" ")[0]}. Plan something, share a place, sort out the night.`}
        />
      </div>
    </div>
  );
}
