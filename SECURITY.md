# Security

BarHudking is a free, hobby-run app. Security still matters: people sign in,
chat, share plans and split bills here. This page says how to report a problem
and what protects the app today.

## Reporting a vulnerability

Please report privately through GitHub:
**[Report a vulnerability](https://github.com/jay-singh-01/bar-hudking/security/advisories/new)**
(also linked from `/.well-known/security.txt` and the in-app Privacy page).

- Don't open a public issue for a security problem.
- Include the steps to reproduce and what someone could do with it.
- Test only with your own accounts. Don't read, change or delete other
  people's data, and don't run load or denial-of-service tests.
- You'll get a reply within 3 days. Fixes for anything that exposes personal
  data are aimed at within 7 days.

## What protects the app

| Area | Control |
| --- | --- |
| Access to data | Firestore security rules (`firestore.rules`). Identity always comes from the signed-in token (`request.auth.uid`), never from an id the app sends, so one user can't read or change another's data by changing an id (the IDOR / BOLA class of bug). Unit-checked in `src/lib/security.test.ts`. |
| Input limits | Every text field has a size cap in the rules. Community posts (offers, events) have a 30-second cooldown per person. |
| Spam | Party and group invites only send notifications to the inviter's accepted friends. A guest can leave any plan they were added to. |
| Push server (`/api/notify`) | Verifies the Firebase ID token, re-reads the data itself to choose recipients, and rate-limits per IP (60/min) and per user (30/min). Errors never echo internal details. |
| Browser | Strict Content-Security-Policy (no inline or eval'd script except one hashed theme script), `frame-ancestors 'none'`, `nosniff`, a strict referrer policy, Permissions-Policy, COOP. HTTPS with HSTS comes from the host. |
| Secrets | No secrets in the client. Server keys live only in the host's environment settings. TruffleHog scans every push and pull request (`.github/workflows/secret-scan.yml`). |
| Dependencies | `npm audit` fails CI on high-severity issues in shipped code; Dependabot opens weekly update pull requests. |
| Your data | Me → Your data & privacy: download everything or delete the account (DPDP Act 2023). Policy at `/privacy`. |
| Logging | Each account records its sign-up, last sign-in time and method, and last seen. Only the owner can view them, in `/admin`. |

## Owner checklist

- After changing `firestore.rules`, publish them in the Firebase console
  (Firestore → Rules). The app depends on the published version.
- In GitHub → Settings → Code security, turn on Dependabot alerts, Dependabot
  security updates, secret scanning and private vulnerability reporting
  (all free).
- If something goes wrong, follow [docs/incident-response.md](docs/incident-response.md).
