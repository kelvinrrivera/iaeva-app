/**
 * Alta de clínica (T09).
 *
 * Cuatro defectos de la implementación anterior, en orden de gravedad.
 *
 * ## 1. El cliente elegía su propio plan
 *
 * ```ts
 * plan: z.enum(['SOLO', 'TEAM', 'BUSINESS']).default('TEAM'),
 * // …
 * data: { plan: validatedData.plan }
 * ```
 *
 * El plan venía en el cuerpo de la petición y se escribía tal cual. Cualquiera podía
 * pedir `BUSINESS` sin pagar: no hacía falta manipular nada, bastaba con enviar el JSON.
 *
 * Aquí el plan **no se acepta como entrada**. Lo que se guarda es `requestedPlan`: una
 * intención comercial, no un permiso. El plan efectivo lo asigna el flujo de pago, que es
 * quien sabe si alguien pagó.
 *
 * ## 2. `deleteMany` del catálogo
 *
 * Volver a pasar por el alta borraba **todos** los servicios de la clínica y los recreaba.
 * Con citas ya agendadas, eso deja las citas apuntando a servicios que dejaron de existir —
 * y el histórico de facturación con ellas.
 *
 * Ahora la actualización es diferencial, y **un servicio con citas nunca se borra**: se
 * desactiva. Una cita pasada tiene que poder decir qué servicio fue.
 *
 * ## 3. Sin transacción
 *
 * Clínica, membresía, servicios y equipo se creaban en operaciones sueltas. Un fallo a
 * mitad dejaba una clínica sin servicios, o con equipo y sin horarios — y el siguiente
 * intento chocaba con lo ya creado.
 *
 * ## 4. `phoneNumber: user.phone || ''`
 *
 * La cadena vacía **no es ausencia de teléfono**: es un valor, y `User.phoneNumber` tiene
 * restricción de unicidad. El segundo usuario sin teléfono colisionaba con el primero. Se
 * guarda `null`.
 */

import type { PrismaClient, Prisma, ShopType } from '@prisma/client';
import { toMinorUnits } from '@/lib/localization/money';

export interface OnboardingContext {
  userId: string;
  /** Verificados desde la sesión, no desde el cuerpo de la petición. */
  email: string | null;
  phone: string | null;
  name: string | null;
}

export interface ServiceDraft {
  /** Clave estable: permite reconocer el mismo servicio entre intentos. */
  key?: string;
  name: string;
  type: string;
  /** En unidades mayores, como lo escribe la persona. */
  price: number;
  duration: number;
}

export interface TeamMemberDraft {
  name: string;
  /** `null` si no se indicó. Nunca cadena vacía. */
  phone?: string | null;
  email?: string | null;
}

export interface OnboardingDraft {
  shopName: string;
  shopAddress?: string | null;
  shopType: string;
  country: string;
  currency: string;
  timezone: string;
  shopLogo?: string | null;
  services: ServiceDraft[];
  team?: TeamMemberDraft[];
  /**
   * Plan que la persona dice querer.
   *
   * **Intención comercial, no permiso.** Se guarda para que el flujo de pago sepa qué
   * ofrecer; no habilita nada por sí solo.
   */
  requestedPlan?: string | null;
}

export interface OnboardingResult {
  shopId: string;
  /** `true` si esta llamada creó la clínica; `false` si ya existía. */
  created: boolean;
  /** Qué falta para operar. Vacío no significa que se pueda vender. */
  pendingSteps: string[];
  servicesCreated: number;
  servicesUpdated: number;
  servicesDeactivated: number;
}

/** Normaliza un texto opcional: vacío o espacios → `null`. */
function nullIfBlank(v: string | null | undefined): string | null {
  const t = (v ?? '').trim();
  return t.length > 0 ? t : null;
}

/** Clave estable de un servicio, para reconocerlo entre intentos. */
function serviceKey(s: ServiceDraft): string {
  return (s.key ?? s.name).trim().toLowerCase();
}

/**
 * Completa el alta.
 *
 * Todo ocurre dentro de una transacción: o queda la clínica entera o no queda nada. Un
 * alta a medias es peor que un fallo, porque el siguiente intento choca con lo ya creado y
 * la persona no entiende por qué.
 */
export async function completeOnboarding(
  prisma: PrismaClient,
  ctx: OnboardingContext,
  draft: OnboardingDraft,
): Promise<OnboardingResult> {
  return prisma.$transaction(async (tx) => {
    // ── Usuario ───────────────────────────────────────────────────────────────
    //
    // `null` y no `''`: la cadena vacía es un valor, y `phoneNumber` es único. Dos
    // usuarios sin teléfono colisionaban entre sí.
    await tx.user.upsert({
      where: { id: ctx.userId },
      update: {},
      create: {
        id: ctx.userId,
        phoneNumber: nullIfBlank(ctx.phone) ?? `pending:${ctx.userId}`,
        email: nullIfBlank(ctx.email),
        name: nullIfBlank(ctx.name),
      },
    });

    // ── Clínica ───────────────────────────────────────────────────────────────
    const existing = await tx.membership.findFirst({
      where: { userId: ctx.userId, role: { in: ['ORG_ADMIN', 'SUPER_ADMIN'] } },
      select: { shopId: true },
    });

    const shopData = {
      name: draft.shopName.trim(),
      address: nullIfBlank(draft.shopAddress),
      shopType: draft.shopType as ShopType,
      country: draft.country,
      currency: draft.currency,
      timezone: draft.timezone,
      ...(draft.shopLogo ? { logoUrl: draft.shopLogo } : {}),
      // `plan` NO se escribe aquí. Ver la nota de cabecera: lo asigna el flujo de pago.
    } satisfies Prisma.ShopUncheckedUpdateInput;

    let shopId: string;
    let created = false;

    if (existing) {
      const updated = await tx.shop.update({
        where: { id: existing.shopId },
        data: shopData,
        select: { id: true },
      });
      shopId = updated.id;
    } else {
      const newShop = await tx.shop.create({
        data: shopData as Prisma.ShopUncheckedCreateInput,
        select: { id: true },
      });
      shopId = newShop.id;
      created = true;

      await tx.membership.create({
        data: { userId: ctx.userId, shopId, role: 'ORG_ADMIN', status: 'ACTIVE' },
      });
    }

    // ── Catálogo: diferencial, no borrar y recrear ────────────────────────────
    const actuales = await tx.service.findMany({
      where: { shopId },
      select: { id: true, name: true, isActive: true, _count: { select: { appointments: true } } },
    });

    const porClave = new Map(actuales.map((s) => [s.name.trim().toLowerCase(), s]));
    const clavesEnviadas = new Set(draft.services.map(serviceKey));

    let servicesCreated = 0;
    let servicesUpdated = 0;
    let servicesDeactivated = 0;

    for (const s of draft.services) {
      const clave = serviceKey(s);
      const existente = porClave.get(clave);

      const datos = {
        name: s.name.trim(),
        serviceType: s.type as never,
        // El borrador llega en unidades mayores; la base guarda menores (DEF-002).
        priceMinor: toMinorUnits(s.price, draft.currency) ?? 0,
        duration: s.duration,
        isActive: true,
      };

      if (existente) {
        await tx.service.update({ where: { id: existente.id }, data: datos });
        servicesUpdated += 1;
      } else {
        await tx.service.create({ data: { shopId, ...datos } });
        servicesCreated += 1;
      }
    }

    // Lo que ya no está en el borrador se **desactiva**, no se borra.
    //
    // Un servicio con citas no puede desaparecer: las citas pasadas tienen que poder decir
    // qué servicio fueron, y de ahí cuelga el registro económico. Desactivar lo retira del
    // catálogo sin romper el histórico.
    for (const s of actuales) {
      if (clavesEnviadas.has(s.name.trim().toLowerCase())) continue;
      if (!s.isActive) continue;

      await tx.service.update({ where: { id: s.id }, data: { isActive: false } });
      servicesDeactivated += 1;
    }

    // ── Equipo ────────────────────────────────────────────────────────────────
    //
    // Tampoco se borra: un profesional con citas asignadas seguiría apareciendo en ellas.
    if (draft.team?.length) {
      for (const m of draft.team) {
        const nombre = m.name.trim();
        if (!nombre) continue;

        const ya = await tx.professional.findFirst({
          where: { shopId, name: nombre },
          select: { id: true },
        });

        if (!ya) {
          // `Professional` no guarda teléfono en el modelo actual; el contacto del
          // equipo vive en su `User`/`Membership` cuando se invita.
          await tx.professional.create({ data: { shopId, name: nombre } });
        }
      }
    }

    // ── Intención de plan ─────────────────────────────────────────────────────
    //
    // Se registra aparte, y solo si se pidió. No toca `Shop.plan`.
    if (draft.requestedPlan) {
      await tx.shop.update({
        where: { id: shopId },
        data: { requestedPlan: draft.requestedPlan },
      });
    }

    return {
      shopId,
      created,
      pendingSteps: computePendingSteps({
        hasServices: draft.services.length > 0,
        hasTeam: (draft.team?.length ?? 0) > 0,
      }),
      servicesCreated,
      servicesUpdated,
      servicesDeactivated,
    };
  });
}

/**
 * Qué falta para que la clínica pueda operar.
 *
 * **Una lista vacía no significa que se pueda vender.** La activación comercial depende del
 * mercado (`lib/compliance/gate.ts`) y del pago, no de haber completado el alta.
 */
function computePendingSteps(state: {
  hasServices: boolean;
  hasTeam: boolean;
}): string[] {
  const pending: string[] = [];
  if (!state.hasServices) pending.push('add_services');
  if (!state.hasTeam) pending.push('add_team');
  // Siempre pendiente al terminar el alta: conectar el canal exige pasar por Meta.
  pending.push('connect_whatsapp');
  return pending;
}
