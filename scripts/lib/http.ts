import "./env";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** fetch with a timeout and retries; the local proxy refuses connections in bursts. */
export async function fetchRetry(url: string, init: RequestInit = {}, { tries = 4, timeoutMs = 30_000 } = {}): Promise<Response> {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      if (res.status < 500 || i >= tries) return res;
      await res.body?.cancel();
    } catch (e) {
      if (i >= tries) throw e;
    }
    await sleep(400 * 2 ** i * (0.75 + Math.random() / 2));
  }
}

/** Runs `fn` over `items`, at most `limit` at a time. Results keep the input order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
