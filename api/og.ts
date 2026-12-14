// Vercel Function: link previews for bots (see server/og.ts). vercel.json
// rewrites /place/:id etc. here only for preview-bot user agents, passing the
// page as og_kind / og_id; the page's own query string comes along as-is.
import type { IncomingMessage, ServerResponse } from "node:http";

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const host = req.headers["x-forwarded-host"] ?? req.headers.host ?? "localhost";
  const incoming = new URL(req.url ?? "/", `https://${host}`);
  const kind = incoming.searchParams.get("og_kind") ?? "";
  const id = incoming.searchParams.get("og_id");
  incoming.searchParams.delete("og_kind");
  incoming.searchParams.delete("og_id");
  const search = incoming.searchParams.toString();
  const page = new URL(`/${kind}${id !== null ? `/${encodeURIComponent(id)}` : ""}${search ? `?${search}` : ""}`, incoming.origin);
  try {
    const { handleOg } = await import("../server/og.js");
    const response = await handleOg(page, String(req.headers["user-agent"] ?? ""));
    res.statusCode = response.status;
    response.headers.forEach((v, k) => res.setHeader(k, v));
    res.end(await response.text());
  } catch {
    // Never leave a shared link broken: fall back to the plain app.
    res.statusCode = 302;
    res.setHeader("location", "/");
    res.end();
  }
}
