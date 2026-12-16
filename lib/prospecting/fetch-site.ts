/**
 * Descarga de la web pública de una clínica, con modales: respeta robots.txt, 8 s por
 * petición, 1 MB máximo y un User-Agent que dice quiénes somos.
 */

export const USER_AGENT = 'IAEVA-bot/1.0 (+https://iaeva.com/bot)';
const AGENT_TOKEN = 'iaeva-bot';
const MAX_BYTES = 1_000_000;
const TIMEOUT_MS = 8_000;

/** Interpretación mínima de robots.txt: grupos de User-agent y reglas Disallow por prefijo. */
export function isAllowedByRobots(robots: string, path: string): boolean {
  const groups: Array<{ agents: string[]; disallow: string[] }> = [];
  let current: { agents: string[]; disallow: string[] } | null = null;
  let lastWasAgent = false;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === 'user-agent') {
      if (!current || !lastWasAgent) groups.push((current = { agents: [], disallow: [] }));
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (key === 'disallow' && current && value) current.disallow.push(value);
    }
  }
  const own = groups.find((g) => g.agents.some((a) => a.includes(AGENT_TOKEN)));
  const group = own ?? groups.find((g) => g.agents.includes('*'));
  return !group || !group.disallow.some((rule) => path.startsWith(rule));
}

async function get(url: string): Promise<string | null> {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,text/plain' },
    redirect: 'follow',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok || !res.body) return null;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
  }
  await reader.cancel().catch(() => {});
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, MAX_BYTES));
}

/** Página principal más la de contacto si existe. `null` si robots lo prohíbe o falla. */
export async function fetchSite(url: string): Promise<string | null> {
  let base: URL;
  try {
    base = new URL(url);
  } catch {
    return null;
  }
  const robots = (await get(`${base.origin}/robots.txt`).catch(() => null)) ?? '';
  const pages: string[] = [];
  for (const path of [base.pathname || '/', '/contacto', '/contact']) {
    if (!isAllowedByRobots(robots, path)) continue;
    const html = await get(`${base.origin}${path}`).catch(() => null);
    if (html) pages.push(html);
    if (pages.length && /mailto:/i.test(html ?? '')) break;
  }
  return pages.length ? pages.join('\n') : null;
}
