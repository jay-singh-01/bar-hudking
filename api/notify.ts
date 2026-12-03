// Vercel Function: /api/notify (see server/notify.ts).
// Classic Node (req, res) signature, which every Vercel Node runtime supports.
// The server module is loaded inside try/catch so a load failure is reported
// as JSON instead of a bare FUNCTION_INVOCATION_FAILED.
import type { IncomingMessage, ServerResponse } from "node:http";

type VercelRequest = IncomingMessage & { body?: unknown };

async function readBody(req: VercelRequest): Promise<string> {
  if (req.body !== undefined) return typeof req.body === "string" ? req.body : JSON.stringify(req.body);
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(typeof c === "string" ? Buffer.from(c) : c);
  return Buffer.concat(chunks).toString("utf8");
}

export default async function handler(req: VercelRequest, res: ServerResponse) {
  const send = (status: number, body: string) => {
    res.statusCode = status;
    res.setHeader("content-type", "application/json");
    res.setHeader("cache-control", "no-store");
    res.end(body);
  };
  try {
    const { handleNotify } = await import("../server/notify.js");
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const method = req.method ?? "GET";
    const request = new Request(`https://${req.headers.host ?? "localhost"}${req.url ?? "/api/notify"}`, {
      method,
      headers,
      body: method === "GET" || method === "HEAD" ? undefined : await readBody(req),
    });
    const response = await handleNotify(request);
    send(response.status, await response.text());
  } catch (e) {
    send(500, JSON.stringify({ error: "notify function failed to start", detail: String((e as Error)?.stack ?? e).slice(0, 800) }));
  }
}
