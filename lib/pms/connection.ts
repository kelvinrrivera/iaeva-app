/** Conexión de una clínica con su programa: leerla, comprobarla, activarla y quitarla. */
import type { PmsConnection, PmsProfessional, PrismaClient } from '@prisma/client';
import { decryptSecret, encryptSecret, type SecretContext } from '@/lib/security/secret-box';
import { PmsClient, PmsError, type PmsErrorKind, type PmsProvider, type PmsState } from './client';

export const PMS_BLOCK_SOURCE = 'pms';
const secretContext = (shopId: string): SecretContext => ({ shopId, field: 'pmsToken' });

export const sealToken = (shopId: string, token: string): string => encryptSecret(token, secretContext(shopId));

export function clientFor(conn: Pick<PmsConnection, 'shopId' | 'provider' | 'token'>, deadline?: AbortSignal): PmsClient {
  return new PmsClient(conn.provider as PmsProvider, decryptSecret(conn.token, secretContext(conn.shopId)), deadline);
}

export const errorKind = (e: unknown): PmsErrorKind | 'internal' => (e instanceof PmsError ? e.kind : 'internal');

export type LinkedPro = PmsProfessional & { connection: PmsConnection & { shop: { timezone: string } } };

/** El profesional en el programa, si la clínica lo tiene conectado y activo. */
export async function linkedProfessional(db: PrismaClient, shopId: string, professionalId: string): Promise<LinkedPro | null> {
  return db.pmsProfessional.findFirst({
    where: { professionalId, connection: { shopId, status: 'active' } },
    include: { connection: { include: { shop: { select: { timezone: true } } } } },
  });
}

/** Estados que se usan para anular y confirmar. */
export function pickStates(states: PmsState[]) {
  const cancels = states.filter((s) => s.cancels);
  const confirms = states.filter((s) => s.confirms);
  const cancel = cancels.find((s) => s.reserved) ?? cancels[0];
  const confirm = confirms.find((s) => /whats/i.test(s.name)) ?? confirms.find((s) => s.reserved) ?? confirms[0];
  return {
    cancelStateIds: cancels.map((s) => s.id),
    confirmStateIds: confirms.map((s) => s.id),
    cancelStateId: cancel?.id ?? null,
    confirmStateId: confirm?.id ?? null,
  };
}

/** Quita la conexión. Las citas se quedan en los dos sitios; los bloqueos, no. */
export async function disconnectPms(db: PrismaClient, shopId: string): Promise<void> {
  await db.$transaction([
    db.pmsConnection.deleteMany({ where: { shopId } }),
    db.timeBlock.deleteMany({ where: { source: PMS_BLOCK_SOURCE, professional: { shopId } } }),
  ]);
}
