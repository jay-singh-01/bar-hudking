// Vercel Function: POST /api/notify (see server/notify.ts).
import { handleNotify } from "../server/notify.js";

export function POST(request: Request) {
  return handleNotify(request);
}

export function GET(request: Request) {
  return handleNotify(request);
}
