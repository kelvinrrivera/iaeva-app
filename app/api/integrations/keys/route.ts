import { prisma } from '@/lib/db';
import { adminRoute } from '@/lib/public-api/admin';
import { json, readJson, optionalString, invalid } from '@/lib/public-api/http';
import { generateApiKey, normalizeScopes } from '@/lib/public-api/keys';

const MAX_KEYS = 10;

const view = (k: { id: string; name: string; prefix: string; scopes: string[]; createdAt: Date; lastUsedAt: Date | null; revokedAt: Date | null }) => ({
  id: k.id, name: k.name, prefix: k.prefix, scopes: k.scopes,
  createdAt: k.createdAt, lastUsedAt: k.lastUsedAt, revokedAt: k.revokedAt,
});

export const GET = adminRoute(async ({ user }) => {
  const keys = await prisma.apiKey.findMany({ where: { shopId: user.shopId }, orderBy: { createdAt: 'desc' } });
  return json({ keys: keys.map(view) });
});

/** Crea una clave. El valor completo solo viaja en esta respuesta. */
export const POST = adminRoute(async ({ req, user }) => {
  const body = await readJson(req);
  const name = optionalString(body, 'name', 80);
  if (!name) throw invalid('Ponle un nombre a la clave (p. ej. el de tu software de gestión).', { field: 'name' });
  const scopes = normalizeScopes(body.scopes);
  if (!scopes) throw invalid('Permisos no válidos.', { field: 'scopes' });
  const active = await prisma.apiKey.count({ where: { shopId: user.shopId, revokedAt: null } });
  if (active >= MAX_KEYS) throw invalid(`Máximo ${MAX_KEYS} claves activas. Revoca alguna antes de crear otra.`);

  const { key, prefix, hash } = generateApiKey();
  const row = await prisma.apiKey.create({
    data: { shopId: user.shopId, name, prefix, hash, scopes, createdById: user.id },
  });
  return json({ key: view(row), secret: key }, 201);
});
