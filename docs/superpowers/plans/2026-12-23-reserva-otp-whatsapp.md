# Verificación por WhatsApp en la reserva online: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ninguna cita se crea desde la reserva pública sin un código de 6 dígitos enviado por WhatsApp desde el número de la clínica; sin plantilla aprobada, la reserva queda en pausa con enlace a WhatsApp.

**Architecture:** Un módulo nuevo `lib/public-booking/otp.ts` concentra la decisión «¿puede verificar?», la emisión y comprobación del código (tabla `OtpCode` con `shopId` y `purpose`) y el justificante HMAC. Dos endpoints públicos lo exponen; `book` exige el justificante. La plantilla AUTHENTICATION se siembra y se envía a Meta con el flujo de plantillas existente; el envío usa una función nueva del emisor.

**Tech Stack:** Next.js 16 (App Router), Prisma 7.4, Postgres, Vitest (unit + integración con Postgres real), Meta WhatsApp Cloud API.

**Spec:** `docs/superpowers/specs/2026-12-23-reserva-otp-whatsapp-design.md`

## Global Constraints

- Código de 6 dígitos; caduca a los **10 minutos**; como mucho **5 intentos** por código.
- Justificante válido **30 minutos**, firmado con HMAC-SHA256 sobre `shopId + teléfono + caducidad`.
- Límite de envío: **3 códigos por teléfono y clínica cada 10 minutos**, más `checkRateLimit(ip, 'bookingWrite')`.
- Secreto: `process.env.BOOKING_OTP_SECRET`, **sin valor por defecto**. Si falta, `canVerifyBookings` es falso (falla cerrado). No reutilizar `OTP_PEPPER`.
- `canVerifyBookings`: `whatsappProvider === 'META'`, `whatsappEnabled`, `metaPhoneNumberId` no nulo, plantilla `purpose = 'booking_otp'` en `APPROVED`, y secreto definido.
- Errores de `book`: 409 `{ error: 'booking_paused' }`; 403 `{ error: 'verification_required' }`.
- Plantilla: nombre `codigo_reserva_<slug>`, categoría `AUTHENTICATION`, `purpose: 'booking_otp'`, `code_expiration_minutes: 10`, `add_security_recommendation: true`, botón `OTP` / `COPY_CODE`.
- Mensaje inicial del enlace de pausa: «Hola, quiero pedir una cita».
- Copy al paciente: tuteo; «horario», nunca «hueco»; la recepción nunca «descansa».
- Los códigos se guardan como HMAC, nunca en claro. Nada de secretos en respuestas ni en logs.
- El inicio de sesión por código (Twilio, `lib/auth/whatsapp-otp.ts`) no cambia de comportamiento.
- Commits sin líneas de atribución.

## Review Focus

- **Un código de reserva no debe servir para iniciar sesión ni tapar un código de login**: `verifyWhatsAppOtp` busca el último `OtpCode` por teléfono; debe filtrar `purpose: 'login'`. Test en Task 1.
- **El mismo teléfono escrito de dos formas** («612 345 678» al pedir el código y «+34612345678» al reservar) debe contar como el mismo: los tres endpoints normalizan con `normalizePhone(phone, shop.country)`. Test en Task 4 y Task 5.
- **Intentos simultáneos** no pueden superar 5 comprobaciones de un código: el incremento es atómico (`updateMany ... attempts < 5`). Test con `Promise.all` en Task 3.
- **Justificante de otra clínica u otro teléfono** se rechaza. Test en Task 3 y Task 5.
- **Reenviar invalida el código anterior**: solo vale el último código emitido y sin verificar. Test en Task 3.

---

### Task 1: `OtpCode` con clínica y finalidad

**Files:**
- Modify: `prisma/schema.prisma:1300-1310` (modelo `OtpCode`; relación inversa en `Shop`)
- Create: `prisma/migrations/20261223000001_otp_code_booking/migration.sql`
- Modify: `lib/auth/whatsapp-otp.ts` (consultas de login filtran `purpose: 'login'`)
- Test: `tests/integration/otp-brute-force.test.ts` (ampliar)

**Interfaces:**
- Produces: `OtpCode.shopId String?` (FK a `Shop.id`, `ON DELETE CASCADE`), `OtpCode.purpose String @default("login")`, índice `@@index([shopId, phoneNumber, purpose, createdAt])`.

- [ ] **Step 1: Write the failing test** — en `otp-brute-force.test.ts`, `it('ignora códigos de reserva al verificar el login')`: crea un código de login válido para `+34612345678` (como ya hace el fichero) y después una fila más reciente `{ phoneNumber: '+34612345678', purpose: 'booking', shopId, code: 'x', expiresAt: +10 min }`. `verifyWhatsAppOtp('+34612345678', <código de login>)` devuelve `success: true`, y la fila `booking` sigue con `attempts === 0`.
- [ ] **Step 2: Run** `INTEGRATION_DATABASE_URL=postgresql://postgres@localhost:54329/postgres npx vitest run --config vitest.integration.config.ts tests/integration/otp-brute-force.test.ts` — Expected: FAIL (columna `purpose` no existe).
- [ ] **Step 3: Schema + migración** — `ALTER TABLE "OtpCode" ADD COLUMN "shopId" TEXT, ADD COLUMN "purpose" TEXT NOT NULL DEFAULT 'login'`; FK `OtpCode_shopId_fkey` → `"Shop"("id") ON DELETE CASCADE`; índice. La tabla ya tiene RLS (migración `20261222000001_rls_lockdown`).
- [ ] **Step 4: Filtrar login** — toda consulta a `db.otpCode` por teléfono en `lib/auth/whatsapp-otp.ts` (envío, límite, verificación) añade `purpose: 'login'`; `create` lo pone explícito.
- [ ] **Step 5: Run** el mismo comando — Expected: PASS, y el resto del fichero sigue en verde.
- [ ] **Step 6: Commit** `feat(otp): OtpCode guarda clínica y finalidad; el login ignora códigos de reserva`

### Task 2: Plantilla de autenticación (sembrado, alta en Meta y envío)

**Files:**
- Modify: `lib/whatsapp/template-manager.ts` (`CreateTemplateInput`, `metaCreateTemplate` ~línea 192)
- Modify: `lib/whatsapp/template-seeder.ts` (nueva definición)
- Modify: `lib/whatsapp/sender.ts` (función nueva junto a `sendWhatsAppTemplate`, línea 282)
- Test: `tests/unit/template-auth-otp.test.ts` (nuevo)

**Interfaces:**
- Produces:
  - `CreateTemplateInput.codeExpirationMinutes?: number`
  - `export function buildAuthTemplateComponents(codeExpirationMinutes: number): object[]` en `template-manager.ts`
  - Sembrado: `{ name: \`codigo_reserva_${slug}\`, category: 'AUTHENTICATION', purpose: 'booking_otp', bodyText: '*{{1}}* es tu código de verificación.', variables: { '1': '123456' } }` (el texto es solo referencia local; Meta genera el cuerpo)
  - `export async function sendWhatsAppAuthCode(params: { shopId: string; to: string; templateName: string; code: string; language?: string }): Promise<{ success: boolean; messageId?: string; error?: string }>` en `sender.ts`

- [ ] **Step 1: Write the failing tests**
  - `buildAuthTemplateComponents(10)` es exactamente `[{ type: 'BODY', add_security_recommendation: true }, { type: 'FOOTER', code_expiration_minutes: 10 }, { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE' }] }]`.
  - Crear en Meta una plantilla `category: 'AUTHENTICATION'` (por el punto de entrada exportado que ya usan `template-manager-secrets.test.ts`, con `fetch` simulado) envía esos componentes y ningún `text` en BODY.
  - El sembrado para el slug `demo` incluye `codigo_reserva_demo` con `purpose: 'booking_otp'` y `category: 'AUTHENTICATION'`.
  - `sendWhatsAppAuthCode({ shopId, to: '+34612345678', templateName: 'codigo_reserva_demo', code: '482913' })`, con una clínica META simulada, hace POST a `…/<metaPhoneNumberId>/messages` con `to: '34612345678'` y `template.components` = `[{ type: 'body', parameters: [{ type: 'text', text: '482913' }] }, { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: '482913' }] }]`.
  - Con una clínica TWILIO devuelve `{ success: false, error: 'provider_not_supported' }` sin llamar a `fetch`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/template-auth-otp.test.ts` — Expected: FAIL (funciones no existen).
- [ ] **Step 3: Implement** — `metaCreateTemplate` usa `buildAuthTemplateComponents(input.codeExpirationMinutes ?? 10)` cuando la categoría es AUTHENTICATION. `sendWhatsAppAuthCode` carga la clínica y descifra con `decryptShopSecrets` como `sendWhatsAppTemplate`; solo admite META.
- [ ] **Step 4: Run** el test y `npx vitest run tests/unit/template-blueprints.test.ts tests/unit/template-manager-secrets.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(whatsapp): plantilla de autenticación codigo_reserva y envío del código`

### Task 3: Núcleo de verificación `lib/public-booking/otp.ts`

**Files:**
- Create: `lib/public-booking/otp.ts`
- Test: `tests/unit/booking-otp-proof.test.ts` (nuevo), `tests/integration/booking-otp.test.ts` (nuevo)

**Interfaces:**
- Consumes: `OtpCode.shopId/purpose` (Task 1); `getApprovedTemplate(shopId, 'booking_otp')` de `template-manager.ts`.
- Produces:
  ```ts
  export const BOOKING_OTP_TTL_MS = 10 * 60_000;
  export const BOOKING_OTP_MAX_ATTEMPTS = 5;
  export const BOOKING_OTP_MAX_SENDS = 3;           // por teléfono y clínica en BOOKING_OTP_TTL_MS
  export const BOOKING_PROOF_TTL_MS = 30 * 60_000;
  export function bookingOtpSecret(): string | null;
  export interface VerifiableShop { id: string; whatsappProvider: string | null; whatsappEnabled: boolean; metaPhoneNumberId: string | null }
  export async function canVerifyBookings(db: PrismaLike, shop: VerifiableShop): Promise<boolean>;
  export async function issueBookingOtp(db: PrismaLike, args: { shopId: string; phone: string /* E.164 */ },
    send: (code: string) => Promise<{ success: boolean }>): Promise<{ ok: true } | { ok: false; reason: 'rate_limited' | 'send_failed' }>;
  export async function verifyBookingOtp(db: PrismaLike, args: { shopId: string; phone: string; code: string }, now?: Date):
    Promise<{ ok: true; proof: string; expiresAt: Date } | { ok: false; reason: 'invalid' | 'expired' | 'too_many_attempts' }>;
  export function signBookingProof(p: { shopId: string; phone: string; exp: number }, secret: string): string;
  export function verifyBookingProof(proof: string, expected: { shopId: string; phone: string }, secret: string, now?: number): boolean;
  ```
  `PrismaLike` = el tipo de cliente que ya usa `lib/public-booking/book.ts`.

- [ ] **Step 1: Write the failing unit tests** (`booking-otp-proof.test.ts`)
  - firmar y verificar con el mismo `shopId`/`phone` antes de `exp` → `true`.
  - otro `shopId` → `false`; otro `phone` → `false`; `now > exp` → `false`; firma alterada en un carácter → `false`; cadena sin punto o basura → `false` (sin lanzar).
  - `bookingOtpSecret()` con `vi.stubEnv('BOOKING_OTP_SECRET', '')` → `null`.
- [ ] **Step 2: Write the failing integration tests** (`booking-otp.test.ts`, con `vi.stubEnv('BOOKING_OTP_SECRET', 'test-secret')`)
  - `canVerifyBookings`: `true` con clínica META completa y plantilla APPROVED; `false` si la plantilla está PENDING, si `metaPhoneNumberId` es null, si el proveedor es TWILIO y si falta el secreto.
  - `issueBookingOtp` guarda una fila `purpose: 'booking'` cuyo `code` no es el código enviado (HMAC) y `expiresAt ≈ now + 10 min`; `send` recibe 6 dígitos.
  - el cuarto envío en 10 minutos para el mismo teléfono y clínica → `rate_limited` y `send` no se llama; otra clínica con el mismo teléfono no está limitada.
  - `send` devuelve `{ success: false }` → `send_failed` y la fila se borra.
  - `verifyBookingOtp` con el código correcto → `ok`, `verifyBookingProof(proof, …)` es `true` y la fila queda con `verifiedAt`.
  - código incorrecto → `invalid`; tras 5 incorrectos, el correcto → `too_many_attempts`.
  - 10 intentos incorrectos simultáneos (`Promise.all`) dejan `attempts <= 5`.
  - código caducado (`now` + 11 min) → `expired`.
  - tras reenviar, el primer código → `invalid` y el segundo → `ok`.
  - un código ya verificado no vale una segunda vez → `invalid`.
- [ ] **Step 3: Run** ambos ficheros — Expected: FAIL (módulo no existe).
- [ ] **Step 4: Implement** `lib/public-booking/otp.ts`. Código: `crypto.randomInt(0, 1_000_000)` con relleno a 6. Guardado: `HMAC(secret, \`${shopId}:${phone}:${code}\`)` en hex. Verificación: la última fila `{ shopId, phoneNumber, purpose: 'booking', verifiedAt: null }` por `createdAt desc`; incremento con `updateMany({ where: { id, attempts: { lt: 5 } }, data: { attempts: { increment: 1 } } })`, y `count === 0` → `too_many_attempts`; comparación con `timingSafeEqual`. Justificante: `base64url(JSON.stringify({ s, p, e })) + '.' + base64url(HMAC(secret, payload))`.
- [ ] **Step 5: Run** ambos ficheros — Expected: PASS.
- [ ] **Step 6: Commit** `feat(reserva): emisión y verificación del código y justificante firmado`

### Task 4: Endpoints `otp/send` y `otp/verify`, y bandera en `PublicShop`

**Files:**
- Modify: `lib/public-booking/shop.ts` (`PublicShop` + `loadPublicShop`)
- Create: `app/api/public/booking/[slug]/otp/send/route.ts`, `app/api/public/booking/[slug]/otp/verify/route.ts`
- Modify: el inventario de rutas (`ROUTE-INVENTORY`) con las dos rutas
- Test: `tests/unit/booking-otp-routes.test.ts` (nuevo)

**Interfaces:**
- Consumes: Task 3 completo; `sendWhatsAppAuthCode` (Task 2).
- Produces: `PublicShop.verificationEnabled: boolean` (calculado con `canVerifyBookings`); `loadPublicShop` selecciona además `whatsappProvider` y `metaPhoneNumberId` sin exponerlos en `PublicShop`.
  - `POST /otp/send` body `{ phone: string }` → 200 `{ ok: true }` | 400 `{ error: 'invalid_phone' }` | 404 | 409 `{ error: 'booking_paused' }` | 429 `{ error: 'rate_limited' }` | 502 `{ error: 'send_failed' }`.
  - `POST /otp/verify` body `{ phone: string; code: string }` → 200 `{ proof: string; expiresAt: string }` | 400 `{ error: 'invalid_code' | 'expired' | 'too_many_attempts' | 'invalid_phone' }` | 404 | 409 `booking_paused` | 429.

- [ ] **Step 1: Write the failing tests** (estilo de los tests de rutas públicas existentes, con `db` y `sendWhatsAppAuthCode` simulados)
  - `send` sin `verificationEnabled` → 409 `booking_paused` y no envía.
  - `send` con teléfono inválido → 400 `invalid_phone`.
  - `send` con «612 345 678» en una clínica `ES` → emite con `phone: '+34612345678'` y envía con la plantilla aprobada `codigo_reserva_<slug>`.
  - `send` con `checkRateLimit` en falso → 429.
  - `verify` correcto → 200 con `proof`; incorrecto → 400 `invalid_code`.
  - ninguna respuesta incluye el código.
- [ ] **Step 2: Run** `npx vitest run tests/unit/booking-otp-routes.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** — ambas rutas: `checkRateLimit(extractIP(req), 'bookingWrite')`, `loadPublicShop`, `normalizePhone(body.phone, shop.country)`. `send` obtiene `getApprovedTemplate(shop.id, 'booking_otp')` y pasa a `issueBookingOtp` un `send` que llama a `sendWhatsAppAuthCode`.
- [ ] **Step 4: Run** el test y `npx vitest run tests/unit/public-booking.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(reserva): endpoints para pedir y comprobar el código`

### Task 5: `book` exige el justificante

**Files:**
- Modify: `app/api/public/booking/[slug]/book/route.ts`, `lib/public-booking/book.ts` (`parseBookRequest` acepta `verificationProof?: string`)
- Test: `tests/unit/booking-otp-routes.test.ts` (ampliar)

**Interfaces:**
- Consumes: `verifyBookingProof`, `bookingOtpSecret` (Task 3); `PublicShop.verificationEnabled` (Task 4).

- [ ] **Step 1: Write the failing tests**
  - clínica sin `verificationEnabled` → 409 `booking_paused` y `bookPublicAppointment` no se llama.
  - sin `verificationProof` → 403 `verification_required`.
  - justificante firmado para `+34612345678` y reserva con `phone: '612 345 678'` (clínica `ES`) → llega a `bookPublicAppointment`.
  - justificante de otra clínica o caducado → 403.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** — las comprobaciones van tras la trampa de bots y `parseBookRequest`, antes del límite por teléfono y de `bookPublicAppointment`; se compara con el teléfono ya normalizado.
- [ ] **Step 4: Run** el fichero, `tests/unit/public-booking.test.ts` y `tests/unit/booking-errors.test.ts` — Expected: PASS (donde esos tests prueban reservas correctas, la clínica simulada pasa a tener `verificationEnabled` y un justificante válido).
- [ ] **Step 5: Commit** `feat(reserva): sin código verificado no se crea la cita`

### Task 6: Interfaz — paso del código y reserva en pausa

**Files:**
- Modify: `components/booking/BookingFlow.tsx` (paso final: nombre, WhatsApp, notas)
- Create: `components/booking/BookingPaused.tsx`
- Modify: `app/c/[slug]/page.tsx` (muestra `BookingPaused` si `!shop.verificationEnabled`)
- Test: `tests/unit/booking-paused.test.ts` (nuevo)

**Interfaces:**
- Consumes: endpoints de Task 4; `verificationProof` en el body de `book` (Task 5).
- Produces: `export function pausedWhatsAppLink(whatsapp: string | null): string | null` en `BookingPaused.tsx` → `https://wa.me/<dígitos>?text=Hola%2C%20quiero%20pedir%20una%20cita` o `null`.

- [ ] **Step 1: Write the failing test** — `pausedWhatsAppLink('34612345678')` es la URL anterior con `34612345678`; `pausedWhatsAppLink(null)` es `null`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement `BookingPaused`** — título «Reserva por WhatsApp», una frase en tuteo para escribir a la clínica y botón al enlace; sin número, solo los datos de contacto que ya muestra la página.
- [ ] **Step 4: Implement el paso del código en `BookingFlow`** — «Enviarme el código» en lugar de «Confirmar cita» hasta tener justificante; después, campo de 6 dígitos (`inputMode="numeric"`, `autoComplete="one-time-code"`), texto «Te hemos enviado un código por WhatsApp desde <Clínica>», «Reenviar» activo a los 60 s y «Cambiar número». Al verificar se guarda `{ proof, phone, expiresAt }`; si el teléfono cambia o el justificante caduca, se descarta. «Confirmar cita» envía `verificationProof`. Mensajes propios para `rate_limited`, `send_failed`, `invalid_code`, `expired` y `too_many_attempts`; si `book` responde 403, vuelve a pedir el código.
- [ ] **Step 5: Run** el test, `NODE_OPTIONS=--max-old-space-size=6144 npx tsc --noEmit -p .` y `NODE_OPTIONS=--max-old-space-size=6144 pnpm build` — Expected: PASS, tsc limpio, compilación correcta.
- [ ] **Step 6: Commit** `feat(reserva): paso del código por WhatsApp y reserva en pausa sin plantilla`

### Task 7: Verificación final

- [ ] **Step 1:** unit completa (`npx vitest run`) e integración completa — Expected: todo en verde salvo los omitidos de siempre.
- [ ] **Step 2:** `grep -rn "hueco\|descansa" components/booking app/c` — Expected: sin coincidencias nuevas.
- [ ] **Step 3:** dejar anotado para el despliegue (requiere aprobación; no forma parte de este plan): crear `BOOKING_OTP_SECRET` en Vercel, aplicar la migración con `DIRECT_URL`, sembrar `codigo_reserva_<slug>` y enviarla a Meta para las clínicas activas.
