// Netlify Function: link previews (see server/og.ts). Netlify can't route by
// user agent, so these paths always come here; people get index.html as-is.
import { handleOg } from "../../server/og.js";

export default (request: Request) => handleOg(new URL(request.url), request.headers.get("user-agent") ?? "");

export const config = { path: ["/place/*", "/collection/*", "/bill/*", "/add/*", "/party/*", "/shared", "/vote"] };
