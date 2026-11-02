// JSON GET with a hard timeout. Every failure carries `.source` so the API can
// tell the browser which upstream broke.
export async function fetchJson(url, { fetch = globalThis.fetch, timeoutMs = 8000, headers = {}, source = 'upstream' } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) throw new Error(`${source} responded ${res.status}`);
    return await res.json();
  } catch (err) {
    err.source = source;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
