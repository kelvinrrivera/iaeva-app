/** Llamada a las acciones del panel de prospección. Devuelve el JSON o lanza con el mensaje del servidor. */
export async function prospectingAction<T = Record<string, unknown>>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch('/api/admin/prospecting', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as T & { ok?: boolean; error?: string };
  if (!res.ok || json.ok === false) throw new Error(json.error ?? `Error ${res.status}`);
  return json;
}
