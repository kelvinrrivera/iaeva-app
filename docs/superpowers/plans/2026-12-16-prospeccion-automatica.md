# Prospección automática de clínicas — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un motor que encuentra clínicas en Latinoamérica, les escribe por email, contesta con IA, guía la prueba de 14 días y mide cuántas acaban pagando, sin intervención humana.

**Architecture:** Lógica pura en `lib/prospecting/*` (políticas, puntuación, composición, bandido), con E/S aislada en clientes pequeños (DataForSEO, rastreo web, Resend, OpenAI). Cuatro rutas de cron (`/api/cron/prospect-discover`, `prospect-send`, `trial-activation`) más dos rutas públicas (baja e inbound de Resend), programadas en `supabase/cron.sql`. Estado en tablas Prisma nuevas.

**Tech Stack:** Next.js 16 (App Router), Prisma 7 + Postgres (Supabase), pg_cron, Resend 6, AI SDK (`ai` + `@ai-sdk/openai`), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-16-prospeccion-automatica-design.md`

## Global Constraints

- Países con email en frío: `MX, CO, CL, AR, PE` al arrancar; el resto de D-16 menos `ES` por interruptor. **`ES` nunca recibe email en frío** (LSSI art. 21).
- Nunca WhatsApp en frío. El motor no importa nada de `lib/whatsapp` salvo `lib/localization` para el vocabulario.
- Solo direcciones genéricas publicadas: local-part en `info, contacto, contact, citas, cita, turnos, recepcion, recepción, administracion, hola, consultas, reservas, agenda`. Cualquier otra se descarta.
- Remitente `Equipo IAEVA <hola@getiaeva.com>`; respuestas a `respuestas@getiaeva.com`. Pie: titular «Rivera Digital Media S.R.L.», Santo Domingo, República Dominicana; origen del dato («tu web pública»); enlace de baja de un clic.
- Secuencia: 3 emails en días 0, 3 y 10; se detiene con clic en la prueba, respuesta, baja o rebote.
- Calentamiento: tope diario = `min(150, 20 + 5 × díasDesdeArranque)`.
- Pausa automática: rebotes > 3 % o quejas > 0,1 % sobre los envíos de las últimas 24 h (mínimo 50 envíos para evaluar).
- Tope de gasto: 100 USD/mes entre DataForSEO y OpenAI (`PROSPECTING_MONTHLY_BUDGET_USD=100`).
- Interruptores: `PROSPECTING_ENABLED` (general, por defecto `false`) y `PROSPECTING_COUNTRIES` (lista).
- Copy: tuteo; «cita/turno/hora» según país (`lib/localization`); sin cifras sin fuente; la única cifra permitida es «34 % de media en 29 estudios (Hasvold y Wootton, 2011)»; nunca «hueco» hacia pacientes; sin urgencia inventada; sin clientes inventados.
- El agente de respuestas se identifica como IA en cada respuesta y no ofrece descuentos distintos del 50 % de fundador mensual.
- Commits terminan con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Una clínica que se da de baja y luego aparece con otro place_id o desde otra ciudad → sigue suprimida (supresión por dominio de email y por dominio web, no por id).
2. Una web con el email en una imagen, en `mailto:` con mayúsculas o con `[at]` → se extrae el `mailto:` normalizado; los ofuscados se ignoran sin romper.
3. Respuesta automática de vacaciones o rebote suave que contiene «no» o «baja» en la firma → se clasifica como respuesta automática, no como baja ni interés.
4. Doble ejecución del cron de envío (pg_cron solapado) → ningún email sale dos veces (reserva atómica del mensaje antes de enviar).
5. Mes nuevo con el tope gastado el mes anterior → el motor se reanuda solo el día 1 (gasto agregado por mes UTC).

---

### Task 1: Modelo de datos y atribución en el alta

**Files:**
- Modify: `prisma/schema.prisma` (modelos nuevos + `Shop.acquisitionRef String?`)
- Create: `prisma/migrations/20261219000001_prospecting/migration.sql`
- Modify: `app/signup/page.tsx`, `app/api/auth/profile/route.ts`
- Create: `lib/prospecting/attribution.ts`
- Test: `tests/unit/prospecting-attribution.test.ts`

**Interfaces:**
- Produces (Prisma):
  - `ProspectClinic { id, placeId @unique, name, country, city, category, website?, webDomain?, phone?, rating?, reviewCount?, hasWhatsappLink Boolean, hasOnlineBooking Boolean, email?, emailDomain?, score Int, status ProspectStatus, sequenceStep Int @default(0), nextSendAt DateTime?, variantId?, shopId?, discoveredAt, updatedAt }`
  - `enum ProspectStatus { NEW, INELIGIBLE, QUEUED, IN_SEQUENCE, REPLIED, TRIAL, PAYING, DONE, SUPPRESSED }`
  - `ProspectMessage { id, clinicId, direction (OUT|IN), step Int?, variantId?, subject, body, resendId? @unique, status (RESERVED|SENT|BOUNCED|COMPLAINED|FAILED|RECEIVED), classification?, createdAt, sentAt? }`
  - `ProspectSuppression { id, kind (EMAIL_DOMAIN|WEB_DOMAIN|EMAIL), value, reason, createdAt; @@unique([kind, value]) }`
  - `ProspectVariant { id, key @unique, angle, subjectTemplate, active Boolean, sends Int, trials Int, paid Int }`
  - `ProspectSpend { id, month String /* YYYY-MM UTC */, provider (DATAFORSEO|OPENAI), usd Decimal, @@unique([month, provider]) }`
- Produces (TS): `parseRef(searchParam: string | null): string | null` (acepta solo cuid), `REF_COOKIE = 'iaeva_ref'` (30 días).

- [ ] **Step 1: Write the failing test** — `parseRef('ckx…valid')` devuelve el id; `parseRef('../x')`, `parseRef('')`, `parseRef(null)` devuelven `null`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/prospecting-attribution.test.ts` → FAIL (módulo no existe).
- [ ] **Step 3: Implement** `lib/prospecting/attribution.ts`; el alta lee `?ref=` y lo guarda en cookie; `POST /api/auth/profile` lo copia a `Shop.acquisitionRef` y pone `ProspectClinic.status = TRIAL` y `shopId`.
- [ ] **Step 4: Schema + migración** con `npx prisma migrate dev --name prospecting --create-only`; revisar SQL; `npx prisma generate`.
- [ ] **Step 5: Run** test → PASS; `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit --skipLibCheck` sin errores nuevos.
- [ ] **Step 6: Commit** `feat(prospecting): modelo de datos y atribución del alta`.

### Task 2: Políticas puras (elegibilidad, puntuación, cuotas, pausas, gasto)

**Files:**
- Create: `lib/prospecting/policy.ts`
- Test: `tests/unit/prospecting-policy.test.ts`

**Interfaces:**
- Consumes: tipos Prisma de Task 1.
- Produces:
  - `GENERIC_LOCAL_PARTS: ReadonlySet<string>`
  - `isGenericBusinessEmail(email: string): boolean`
  - `isColdEmailCountry(country: string, enabled: readonly string[]): boolean` — `false` siempre para `ES`.
  - `scoreClinic(c: { hasWhatsappLink: boolean; hasOnlineBooking: boolean; reviewCount: number | null; rating: number | null; painSignals: number }): number` — WhatsApp sin reserva +30; reseñas ≥ 50 +20, ≥ 150 +10 más; `painSignals × 10` hasta +30; rating < 3 −20.
  - `MIN_SCORE = 30`
  - `isSuppressed(c: { email?: string; webDomain?: string }, s: { emails: Set<string>; emailDomains: Set<string>; webDomains: Set<string> }): boolean`
  - `dailySendCap(daysSinceStart: number): number` — `min(150, 20 + 5 × d)`.
  - `shouldAutoPause(last24h: { sent: number; bounced: number; complained: number }): { pause: boolean; reason?: 'bounces' | 'complaints' }` — evalúa solo con `sent ≥ 50`.
  - `SEQUENCE_DAYS = [0, 3, 10] as const`; `nextSendAt(step: number, from: Date): Date | null`.
  - `budgetExhausted(spentUsd: number, capUsd: number): boolean`.

- [ ] **Step 1: Write the failing tests** con estos casos: `isGenericBusinessEmail('Info@Clinica.mx') === true`, `('dr.perez@clinica.mx') === false`; `isColdEmailCountry('ES', ['ES','MX']) === false`, `('MX', ['MX']) === true`; `scoreClinic({hasWhatsappLink:true,hasOnlineBooking:false,reviewCount:200,rating:4.6,painSignals:2}) === 80`; `dailySendCap(0) === 20`, `dailySendCap(40) === 150`; `shouldAutoPause({sent:49,bounced:10,complained:0}).pause === false`, `({sent:100,bounced:4,complained:0})` → `{pause:true,reason:'bounces'}`, `({sent:2000,bounced:0,complained:3})` → `reason:'complaints'`; supresión por dominio web aunque cambie el email (Review Focus 1); `nextSendAt(3, d) === null`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/prospecting-policy.test.ts` → FAIL.
- [ ] **Step 3: Implement** `lib/prospecting/policy.ts`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(prospecting): políticas de elegibilidad, cuotas y pausas`.

### Task 3: Descubrimiento (DataForSEO + lectura de la web)

**Files:**
- Create: `lib/prospecting/dataforseo.ts`, `lib/prospecting/site-scan.ts`, `lib/prospecting/discover.ts`, `lib/prospecting/spend.ts`
- Create: `app/api/cron/prospect-discover/route.ts`
- Test: `tests/unit/prospecting-site-scan.test.ts`, `tests/unit/prospecting-discover.test.ts`, fixtures en `tests/fixtures/prospecting/*.html`

**Interfaces:**
- Consumes: `scoreClinic`, `isGenericBusinessEmail`, `isSuppressed`, `MIN_SCORE`, `budgetExhausted` (Task 2).
- Produces:
  - `searchBusinessListings(q: { country: string; city: string; category: string; limit: number }): Promise<{ items: Listing[]; costUsd: number }>` — endpoint `business_data/business_listings/search/live`, credenciales `DATAFORSEO_LOGIN`/`DATAFORSEO_PASSWORD`.
  - `type Listing = { placeId: string; name: string; website?: string; phone?: string; rating?: number; reviewCount?: number; category: string; city: string; country: string }`
  - `scanSite(html: string, baseUrl: string): { emails: string[]; hasWhatsappLink: boolean; hasOnlineBooking: boolean }` — emails solo de `mailto:` y texto plano normalizados a minúscula; WhatsApp = enlaces `wa.me`/`api.whatsapp.com`; reserva = enlaces o iframes de Doctoralia, Calendly, Agenda Pro, SimplyBook, Setmore, Google Calendar appointments o textos «reservar cita online».
  - `fetchSite(url: string): Promise<string | null>` — respeta robots.txt, 8 s de tiempo máximo, 1 MB máximo, User-Agent `IAEVA-bot/1.0 (+https://iaeva.com/bot)`.
  - `countPainSignals(reviews: string[], llm): Promise<number>` — 0–3 menciones de «no contestan», «imposible conseguir cita», «no responden el WhatsApp»; reseñas de `business_data/google/reviews/task_post` (las 20 más recientes) solo para clínicas con email genérico y `scoreClinic(... painSignals: 0) ≥ 10`, para no gastar en las que no pueden ser elegibles.
  - `recordSpend(provider: 'DATAFORSEO' | 'OPENAI', usd: number, now: Date): Promise<void>`; `monthSpend(now: Date): Promise<number>`.
  - `runDiscoveryCycle(now: Date, deps): Promise<{ added: number; eligible: number; skippedBudget: boolean }>` — rota país × ciudad × categoría (8 categorías del spec; 5 ciudades más pobladas por país en `lib/prospecting/cities.ts`), crea `ProspectClinic` por `placeId` y deja `QUEUED` las elegibles con `nextSendAt = now`.

- [ ] **Step 1: Write the failing tests** — `scanSite` con fixtures: `mailto:INFO@Clinica.com.mx?subject=x` → `['info@clinica.com.mx']`; `info [at] clinica.mx` → `[]` sin lanzar (Review Focus 2); `wa.me/52155…` → `hasWhatsappLink`; iframe de Doctoralia → `hasOnlineBooking`. `runDiscoveryCycle` con deps falsas: `placeId` repetido no duplica; email no genérico → `INELIGIBLE`; `ES` nunca queda `QUEUED`; con gasto ≥ tope → `skippedBudget: true` y ninguna llamada a DataForSEO; mes nuevo reanuda (Review Focus 5).
- [ ] **Step 2: Run** `npx vitest run tests/unit/prospecting-site-scan.test.ts tests/unit/prospecting-discover.test.ts` → FAIL.
- [ ] **Step 3: Implement** los cuatro módulos y la ruta con el patrón de `app/api/cron/recall/route.ts` (`verifyCronSecret`, `startCronRun`/`finishCronRun`), saliendo sin hacer nada si `PROSPECTING_ENABLED !== 'true'`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(prospecting): descubrimiento de clínicas`.

### Task 4: Variantes y composición del email

**Files:**
- Create: `lib/prospecting/variants.ts`, `lib/prospecting/compose.ts`, `lib/prospecting/claims-guard.ts`
- Test: `tests/unit/prospecting-compose.test.ts`, `tests/unit/prospecting-variants.test.ts`

**Interfaces:**
- Consumes: `ProspectClinic`, `ProspectVariant` (Task 1); vocabulario de cita por país de `lib/localization`.
- Produces:
  - `pickVariant(variants: Array<{ id: string; trials: number; paid: number; sends: number }>, rand: () => number): string` — Thompson sampling sobre Beta(1 + recompensa, 1 + sends − recompensa) con recompensa = `trials + 3 × paid`; 10 % de exploración uniforme.
  - `SEED_VARIANTS` — tres ángulos: `fuera-de-horario`, `recordatorios`, `lista-de-espera`, cada uno con asunto base.
  - `composeEmail(input: { clinic: ProspectClinic; step: 1 | 2 | 3; variant: { angle: string; subjectTemplate: string }; signupUrl: string; unsubscribeUrl: string }, llm: (prompt: string) => Promise<string>): Promise<{ subject: string; text: string }>` — el LLM redacta solo el párrafo central a partir de hechos de la clínica; apertura, enlace y pie son fijos.
  - `violatesClaims(text: string): string | null` — rechaza porcentajes distintos de «34 %», «clientes», «casos de éxito», «garantizado», «hueco», «usted», menciones de SMS/llamadas, y urgencias («solo hoy», «últimas plazas» salvo «plazas de fundador» con el número real).
  - Pie fijo: `—\nEquipo IAEVA · Rivera Digital Media S.R.L., Santo Domingo, República Dominicana.\nTe escribimos porque tu clínica publica este email en su web. Si no quieres recibir más mensajes: {unsubscribeUrl}`.

- [ ] **Step 1: Write the failing tests** — `composeEmail` con un `llm` falso que devuelve un párrafo con «reduce un 60 %» → reintenta y, si persiste, usa la plantilla fija sin LLM; el texto final contiene el pie exacto, un solo enlace de alta con `?ref=<clinic.id>` y «turno» para `AR`, «hora» para `CL`, «cita» para `MX`; `violatesClaims('tenemos 200 clientes')` no es `null`. `pickVariant` con `rand` fijo es determinista y con muchos envíos favorece la variante con más pagos.
- [ ] **Step 2: Run** `npx vitest run tests/unit/prospecting-compose.test.ts tests/unit/prospecting-variants.test.ts` → FAIL.
- [ ] **Step 3: Implement**; el LLM es `gpt-4.1-mini` vía `createOpenAI` (mismo patrón que `lib/whatsapp/agent/run.ts`), coste registrado con `recordSpend('OPENAI', …)`.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(prospecting): composición de emails y variantes`.

### Task 5: Envío, baja y salud del dominio

**Files:**
- Create: `lib/prospecting/send.ts`, `lib/prospecting/unsubscribe-token.ts`
- Create: `app/api/cron/prospect-send/route.ts`, `app/api/prospect/unsubscribe/route.ts`, `app/api/prospect/resend-events/route.ts`
- Test: `tests/unit/prospecting-send.test.ts`, `tests/unit/prospecting-unsubscribe.test.ts`

**Interfaces:**
- Consumes: `dailySendCap`, `shouldAutoPause`, `nextSendAt`, `isSuppressed`, `isColdEmailCountry` (Task 2); `composeEmail`, `pickVariant` (Task 4).
- Produces:
  - `signUnsubscribe(clinicId: string): string` / `verifyUnsubscribe(token: string): string | null` — HMAC-SHA256 con `PROSPECTING_SECRET`.
  - `runSendCycle(now: Date, deps: { resend; llm; db }): Promise<{ sent: number; paused?: 'bounces' | 'complaints' | 'budget' | 'disabled' }>` — reserva cada mensaje con `UPDATE … WHERE status = 'QUEUED' AND nextSendAt <= now RETURNING` (o `ProspectMessage` `RESERVED` con índice único `(clinicId, step)`) antes de enviar; tras el paso 3, `DONE`.
  - `GET /api/cron/prospect-send?dryRun=1` → compone hasta 5 emails para las primeras clínicas en cola y los devuelve en JSON sin enviar ni cambiar estados.
  - `GET /api/prospect/unsubscribe?t=` → suprime `EMAIL`, `EMAIL_DOMAIN` y `WEB_DOMAIN`, `status = SUPPRESSED`, página de confirmación en texto plano; también `POST` (List-Unsubscribe-Post de un clic).
  - Cabeceras: `List-Unsubscribe: <https://app.iaeva.com/api/prospect/unsubscribe?t=…>`, `List-Unsubscribe-Post: List-Unsubscribe=One-Click`.
  - `POST /api/prospect/resend-events` (webhook de Resend, firma svix con `RESEND_WEBHOOK_SECRET`): `email.bounced` → `BOUNCED` + supresión `EMAIL`; `email.complained` → `COMPLAINED` + supresión de los tres tipos.

- [ ] **Step 1: Write the failing tests** — dos `runSendCycle` simultáneos sobre la misma clínica envían una sola vez (Review Focus 4); día 0 de arranque con 30 elegibles envía 20; con `shouldAutoPause` verdadero no envía nada; clínica suprimida tras ser encolada no recibe nada; `verifyUnsubscribe` rechaza un token alterado; queja suprime el dominio web.
- [ ] **Step 2: Run** `npx vitest run tests/unit/prospecting-send.test.ts tests/unit/prospecting-unsubscribe.test.ts` → FAIL.
- [ ] **Step 3: Implement**; enviar con `resend.emails.send({ from: 'Equipo IAEVA <hola@getiaeva.com>', replyTo: 'respuestas@getiaeva.com', … , text })`, solo texto plano.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(prospecting): envío con calentamiento, baja de un clic y eventos de Resend`.

### Task 6: Agente de respuestas

**Files:**
- Create: `lib/prospecting/reply-agent.ts`, `lib/prospecting/knowledge.ts`
- Create: `app/api/prospect/inbound/route.ts`
- Test: `tests/unit/prospecting-reply-agent.test.ts`

**Interfaces:**
- Consumes: `ProspectMessage`, supresión (Task 5), `PLAN_CATALOG` y `TRIAL_DAYS` de `lib/billing/plans.ts`, `getAnnualPrice` de `lib/billing/pricing.ts`.
- Produces:
  - `type ReplyClass = 'interested' | 'question' | 'not_now' | 'unsubscribe' | 'wrong_person' | 'auto_reply'`
  - `classifyReply(text: string, llm): Promise<ReplyClass>` — reglas primero: cabeceras `Auto-Submitted`, asuntos «Respuesta automática/Out of office/Fuera de la oficina» → `auto_reply` antes de leer el cuerpo (Review Focus 3); se analiza solo el texto por encima de la cita del mensaje anterior.
  - `draftReply(input: { cls: ReplyClass; text: string; clinic: ProspectClinic; signupUrl: string }, llm): Promise<string | null>` — `null` para `unsubscribe` y `auto_reply`; empieza con «Te responde el asistente con IA de IAEVA.»; termina con el enlace; pasa `violatesClaims`.
  - `KNOWLEDGE` — texto cerrado con precios (39/79/149 USD; anual 390/790/1.490), prueba de 14 días con tarjeta y cobro automático, 15 países, qué hace y qué no hace IAEVA, cumplimiento (aviso de IA, datos en la UE, sin historia clínica), fundador 50 % mensual.
  - `POST /api/prospect/inbound` (webhook inbound de Resend, firma svix): guarda `ProspectMessage IN`, para la secuencia (`REPLIED`), `unsubscribe` → supresión, otras clases → responde en el mismo hilo (`In-Reply-To`).

- [ ] **Step 1: Write the failing tests** — «Estoy de vacaciones hasta el 5, no responderé. Para darse de baja…» con cabecera `Auto-Submitted: auto-replied` → `auto_reply`; «no me interesa, bórrenme» → `unsubscribe` y no se envía respuesta; pregunta de precio → respuesta con «39 USD», aviso de IA y enlace; respuesta del LLM con «descuento del 70 %» → se descarta y se usa respuesta fija.
- [ ] **Step 2: Run** `npx vitest run tests/unit/prospecting-reply-agent.test.ts` → FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(prospecting): agente de respuestas con IA`.

### Task 7: Activación de la prueba y señal de pago

**Files:**
- Create: `lib/trial/activation.ts`, `app/api/cron/trial-activation/route.ts`
- Modify: `lib/email.ts` (función `sendTrialActivationEmail`), `app/api/stripe/webhook/route.ts` (en `invoice.paid` con `billing_reason = subscription_cycle` o primer cobro tras prueba: `ProspectClinic.status = PAYING`, `ProspectVariant.paid += 1`; en alta atribuida: `trials += 1`)
- Test: `tests/unit/trial-activation.test.ts`

**Interfaces:**
- Consumes: `hasServiceAccess` de `lib/billing/access.ts`; `Shop.trialEnd`, `whatsappEnabled`, servicios y citas.
- Produces:
  - `type ActivationStep = 'welcome' | 'connect_whatsapp' | 'add_services' | 'first_booking' | 'renewal_notice'`
  - `nextActivationStep(s: { trialStartedAt: Date; trialEnd: Date; whatsappEnabled: boolean; serviceCount: number; aiBookings: number; sent: ReadonlySet<ActivationStep> }, now: Date): ActivationStep | null` — `welcome` al empezar; `connect_whatsapp` a partir de 24 h sin WhatsApp; `add_services` a partir de 24 h con 0 servicios; `first_booking` al primer `aiBookings > 0`; `renewal_notice` entre 48 h y 24 h antes de `trialEnd` (aviso de renovación obligatorio). Cada paso, una vez.
  - Registro de envíos en `ShopActivationEmail { shopId, step, sentAt; @@unique([shopId, step]) }` (añadir a la migración de Task 1 si se hace junto, si no, migración propia `20261219000002_trial_activation`).

- [ ] **Step 1: Write the failing tests** — día 0 → `welcome`; 30 h sin WhatsApp y `welcome` enviado → `connect_whatsapp`; 36 h antes del fin → `renewal_notice` aunque falten otros pasos; nunca repite un paso; sin `trialEnd` → `null`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/trial-activation.test.ts` → FAIL.
- [ ] **Step 3: Implement**; emails desde `IAEVA <no-reply@iaeva.com>`, tuteo, el de renovación indica importe, fecha de cobro y enlace al portal para cancelar.
- [ ] **Step 4: Run** → PASS; `npx vitest run` completo sin regresiones.
- [ ] **Step 5: Commit** `feat(trial): emails de activación y señal de pago para el motor`.

### Task 8: Panel de administración y programación

**Files:**
- Create: `app/admin/prospeccion/page.tsx`, `lib/prospecting/funnel.ts`
- Modify: `supabase/cron.sql` (tres trabajos nuevos), `docs/production/DECISIONS.md` (D-18: motor de prospección), `.env.example` (variables nuevas sin valores)
- Test: `tests/unit/prospecting-funnel.test.ts`

**Interfaces:**
- Consumes: tablas de Task 1, `shouldAutoPause`, `monthSpend`.
- Produces:
  - `buildFunnel(rows): Array<{ key: string; discovered: number; eligible: number; sent: number; replied: number; trials: number; whatsappConnected: number; paying: number }>` agrupado por país, categoría y variante.
  - Página de solo lectura (acceso `SUPER_ADMIN`, mismo guardia que `app/admin/metricas`): embudo, envíos y tope de hoy, rebotes y quejas de 24 h, gasto del mes frente al tope, estado de los interruptores, últimas 20 respuestas con su clasificación.
  - pg_cron: `iaeva-prospect-discover` `15 6 * * *`; `iaeva-prospect-send` `*/10 13-23 * * 1-5` (horario laboral de Latinoamérica en UTC); `iaeva-trial-activation` `20 * * * *`.

- [ ] **Step 1: Write the failing test** — `buildFunnel` con filas de ejemplo suma por clave y no cuenta dos veces una clínica con varios mensajes.
- [ ] **Step 2: Run** `npx vitest run tests/unit/prospecting-funnel.test.ts` → FAIL.
- [ ] **Step 3: Implement**.
- [ ] **Step 4: Run** → PASS; `npx tsc` limpio; `NODE_OPTIONS=--max-old-space-size=8192 npx next build` compila.
- [ ] **Step 5: Commit** `feat(prospecting): panel y programación`.

### Task 9: Puesta en marcha (operaciones; cada acción externa con permiso de Kelvin)

**Files:** ninguno de código; actualizar `docs/production/DECISIONS.md` con fechas.

- [ ] **Step 1:** Comprar `getiaeva.com` (o alternativa) — **pide permiso** (cobro).
- [ ] **Step 2:** En Resend, añadir el dominio; en Cloudflare, registros SPF, DKIM, DMARC (`p=none` las dos primeras semanas, luego `quarantine`) y MX de recepción de Resend — **pide permiso** (DNS).
- [ ] **Step 3:** Webhooks de Resend: eventos → `/api/prospect/resend-events`; inbound de `respuestas@getiaeva.com` → `/api/prospect/inbound`.
- [ ] **Step 4:** Variables en Vercel producción (`PROSPECTING_SECRET`, `RESEND_WEBHOOK_SECRET`, `DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD`, `PROSPECTING_MONTHLY_BUDGET_USD=100`, `PROSPECTING_COUNTRIES=MX,CO,CL,AR,PE`, `PROSPECTING_ENABLED=false`), sin imprimir valores.
- [ ] **Step 5:** `npx prisma migrate deploy` (filtrando `postgres://`) — **pide permiso** (migración de producción); `npx vercel deploy --prod --yes`; health con la versión nueva.
- [ ] **Step 6:** Ejecutar `supabase/cron.sql` actualizado en Supabase.
- [ ] **Step 7:** Ensayo: lanzar `prospect-discover` a mano con `PROSPECTING_ENABLED=true` y `PROSPECTING_COUNTRIES=MX` limitado a una ciudad; revisar en el panel 5 emails compuestos **sin enviar** (modo `?dryRun=1` de `prospect-send`, que devuelve los textos).
- [ ] **Step 8:** Activar el envío real — **pide permiso explícito** (primer mensaje a personas reales); a partir de ahí el motor corre solo.
