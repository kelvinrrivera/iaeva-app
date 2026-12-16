/**
 * Atribución del alta al motor de prospección.
 *
 * Los emails del motor enlazan a la prueba con `?ref=<id de ProspectClinic>`. El alta guarda
 * ese id en una cookie y, al crear la clínica, se copia a `Shop.acquisitionRef` para medir
 * qué clínicas acaban pagando (spec: «la métrica que manda es clínicas de pago atribuidas»).
 */

export const REF_COOKIE = 'iaeva_ref';
export const REF_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

// cuid v1: 'c' + 24 caracteres en minúscula y dígitos.
const CUID = /^c[a-z0-9]{24}$/;

export function parseRef(value: string | null | undefined): string | null {
  if (!value) return null;
  return CUID.test(value) ? value : null;
}

type AttributionDb = {
  shop: { update(args: { where: { id: string }; data: { acquisitionRef: string } }): Promise<unknown> };
  prospectClinic: {
    updateMany(args: {
      where: { id: string; shopId: null };
      data: { shopId: string; status: 'TRIAL' };
    }): Promise<{ count: number }>;
    findUnique(args: { where: { id: string }; select: { variantId: true } }): Promise<{ variantId: string | null } | null>;
  };
  prospectVariant: { update(args: { where: { id: string }; data: { trials: { increment: 1 } } }): Promise<unknown> };
};

/** Marca la clínica nueva como venida del motor. Un ref desconocido no rompe el alta. */
export async function attributeShop(db: AttributionDb, shopId: string, ref: string | null): Promise<boolean> {
  if (!ref) return false;
  const { count } = await db.prospectClinic.updateMany({
    where: { id: ref, shopId: null },
    data: { shopId, status: 'TRIAL' },
  });
  if (count === 0) return false;
  await db.shop.update({ where: { id: shopId }, data: { acquisitionRef: ref } });
  // Recompensa de la variante que la trajo (Thompson en variants.ts).
  const clinic = await db.prospectClinic.findUnique({ where: { id: ref }, select: { variantId: true } });
  if (clinic?.variantId) {
    await db.prospectVariant.update({ where: { id: clinic.variantId }, data: { trials: { increment: 1 } } });
  }
  return true;
}

type ClickDb = {
  prospectClinic: {
    updateMany(args: {
      where: { id: string; status: { in: ['QUEUED', 'IN_SEQUENCE'] } };
      data: { nextSendAt: null };
    }): Promise<{ count: number }>;
  };
};

/** Clic en el enlace de la prueba: la secuencia se para (spec §3), haya alta o no. */
export async function stopSequenceOnClick(db: ClickDb, ref: string | null | undefined): Promise<boolean> {
  const id = parseRef(ref);
  if (!id) return false;
  const { count } = await db.prospectClinic.updateMany({
    where: { id, status: { in: ['QUEUED', 'IN_SEQUENCE'] } },
    data: { nextSendAt: null },
  });
  return count > 0;
}
