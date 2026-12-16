# Incident response

A short runbook for when something goes wrong. It's adapted for a one-person,
free-tier app from the incident-response plans used by larger companies:
**detect → contain → fix → tell people → learn**.

## Severity

| Level | Example | Act within |
| --- | --- | --- |
| Critical | Personal data readable by the wrong people; a leaked service-account key | Immediately |
| High | Push spam to many users; someone can write data they shouldn't | Same day |
| Medium | A rate limit bypassed; an outdated dependency with a known exploit | 7 days |
| Low | A missing header; a cosmetic data leak, like an id in a URL | Next release |

## 1. Contain (first hour)

| What leaked or broke | Do this |
| --- | --- |
| `FIREBASE_SERVICE_ACCOUNT` key | Google Cloud console → IAM → Service accounts → delete the key, create a new one, and update it in Vercel → Settings → Environment Variables. Redeploy. |
| VAPID private key | Run `npx web-push generate-vapid-keys`, update both keys in Vercel, and redeploy. Every device has to turn notifications on again. |
| SearchApi key | Rotate it in the SearchApi dashboard and update `.env.local`. It's only used by the local data scripts. |
| Firestore rules too open | Publish a locked-down version straight away (deny the affected collection), then fix it properly. |
| A user spamming | In Firebase console → Authentication, disable the account. Delete their posts from Firestore. |
| Bad deploy | Vercel → Deployments → the last good one → *Promote to production* (instant rollback). |

Never paste a secret into an issue, a chat or a commit. If one lands in git,
rotate it first; rewriting history comes after and isn't enough on its own.

## 2. Investigate

- Vercel → Logs (function logs for `/api/notify` and `/api/og`).
- Firebase console → Firestore → Usage. Watch for spikes in reads, writes or
  denied requests.
- Firebase console → Authentication → Users (sign-ins).
- `/admin` in the app: last sign-in time and method per account.
- `git log` and the GitHub Actions history for what changed, and when.

Write down a timeline as you go: what happened, when, who was affected, and
what you did.

## 3. Fix and verify

Fix on a branch, then run the full checks (`npm run typecheck && npm run lint &&
npm test && npm run build`, plus e2e) before merging. If the fix is in
`firestore.rules`, publish the new rules and test from a second account.

## 4. Tell people

If personal data of other people was exposed, India's DPDP Act 2023 expects
you to inform the affected users and the Data Protection Board of India without
delay. Say what happened, what data was involved, what you've done, and what
they should do (for example, change a reused password).

## 5. Learn

Within a week, add a short note below with the cause and what changed. Add a
test or rule check so the same thing can't come back quietly.

## Log

| Date | What happened | Severity | Fix |
| --- | --- | --- | --- |
| — | — | — | — |
