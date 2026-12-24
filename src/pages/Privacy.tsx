import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import PageHeader from "../components/PageHeader";

const UPDATED = "24 December 2026";
const REPORT_URL = "https://github.com/jay-singh-01/bar-hudking/security/advisories/new";

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-7">
      <h2 className="font-display text-[21px] font-semibold">{title}</h2>
      <div className="mt-2 space-y-2 text-[15px] leading-relaxed text-ink/85">{children}</div>
    </section>
  );
}

/** /privacy — what BarHudking keeps, where, for how long, and your rights (DPDP Act 2023). */
export default function Privacy() {
  return (
    <div className="pb-nav">
      <PageHeader title="Privacy & data" subtitle={`Updated ${UPDATED}`} back />
      <article className="px-5 pb-10">
        <Block title="The short version">
          <p>
            Without an account, everything you save stays on your phone. With an account, it's stored in Google Firebase so it syncs between your
            devices and your friends can see what you choose to share. We don't sell data, show ads or use trackers.
          </p>
        </Block>

        <Block title="What we keep">
          <ul className="list-disc space-y-1.5 pl-5">
            <li>
              <strong>On this device</strong>: favourites, visits, notes, lists, spots, hidden places, plans and bills.
            </li>
            <li>
              <strong>Your account</strong>: name, @handle, photo, email, UPI ID if you add one, and a synced copy of the data above.
            </li>
            <li>
              <strong>Shared with friends</strong>: your favourites, a summary of your visits and your tips — only people you've accepted as friends see
              them.
            </li>
            <li>
              <strong>Social</strong>: friendships, plans, RSVPs, arrivals, ratings, photos, groups, polls, bills, chat messages, happy hours and events
              you post.
            </li>
            <li>
              <strong>Security log</strong>: when you signed up, last signed in and how (Google or email), last seen, device type and whether
              notifications are on. Only the app owner can see this, to spot abuse.
            </li>
            <li>
              <strong>Notifications</strong>: a push address for each device where you turn them on.
            </li>
          </ul>
          <p>Your location is used on your device to sort places by distance. It's never uploaded.</p>
        </Block>

        <Block title="Where it lives">
          <p>
            Google Firebase (sign-in and database) and Vercel (the website and the notification service). Both encrypt data in transit and at rest.
            Access is controlled by security rules: you only ever read your own data, your friends' shared data, and plans, groups and chats you're
            in.
          </p>
        </Block>

        <Block title="How long">
          <ul className="list-disc space-y-1.5 pl-5">
            <li>Account data: until you delete your account.</li>
            <li>Chat messages: kept as a record of the conversation, also for the other people in it.</li>
            <li>Notification addresses: removed automatically when your device stops accepting them.</li>
            <li>Bill links: anyone with a bill's link can view it, until its owner deletes it.</li>
          </ul>
        </Block>

        <Block title="Your rights">
          <p>Under India's Digital Personal Data Protection Act 2023 you can:</p>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>
              <strong>Get a copy</strong>: Me → Your data & privacy → Download my data.
            </li>
            <li>
              <strong>Correct it</strong>: edit your name, handle and UPI ID on Me at any time.
            </li>
            <li>
              <strong>Delete it</strong>: Me → Your data & privacy → Delete account removes your profile, friendships, plans you host, posts, bills and
              synced data straight away.
            </li>
            <li>
              <strong>Withdraw consent</strong>: sign out, turn off notifications in your browser settings, or delete your account.
            </li>
          </ul>
        </Block>

        <Block title="If you run a venue">
          <p>
            Place details come from OpenStreetMap, Overture Maps and Google. Some photos and descriptions come from venues' own websites, credited with
            a link on the place's page. Our crawler calls itself <strong>BarHudking</strong>, visits a site at most every few months and obeys
            robots.txt: add "User-agent: BarHudking" and "Disallow: /" and your photo and text are dropped at the next refresh.
          </p>
        </Block>

        <Block title="Security">
          <p>
            Found a security problem? Please report it privately on{" "}
            <a className="text-brand underline" href={REPORT_URL} target="_blank" rel="noreferrer">
              GitHub
            </a>{" "}
            rather than in public. We aim to reply within 3 days.
          </p>
        </Block>

        <p className="mt-8 text-sm text-muted">
          <Link to="/me#privacy" className="text-brand underline">
            Back to your data settings
          </Link>
        </p>
      </article>
    </div>
  );
}
