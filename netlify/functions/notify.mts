// Netlify Function: POST /api/notify (see server/notify.ts).
import { handleNotify } from "../../server/notify.js";

export default (request: Request) => handleNotify(request);

export const config = { path: "/api/notify" };
