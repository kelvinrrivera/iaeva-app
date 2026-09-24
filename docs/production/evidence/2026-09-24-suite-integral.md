# Evidencia de suite integral — 2026-09-24

**Versión:** iaeva-app 0.1.0
**Commit base:** `6887dde` (con cambios locales no confirmados — ver §6)
**Ejecutado por:** Claude Opus 5, sesión autónoma autorizada por K. Rivera
**Entorno:** macOS 24.6.0, Node + pnpm, PostgreSQL local con bases efímeras

> **Esto no es un informe firmado.** T31 pide «informe firmado por versión» y «revisor
> distinto al autor». Yo escribí el código que estas pruebas verifican, así que **no soy un
> revisor independiente**. Este documento registra qué se ejecutó y qué salió; la firma y la
> revisión por un tercero siguen pendientes y están anotadas como dependencia externa en
> §7.

---

## 1. Resultados exactos

| Suite | Comando | Resultado |
|---|---|---|
| Unitarios | `pnpm test:run` | **681 pasan**, 17 saltados, 0 fallan (46 ficheros) |
| Integración | `pnpm test:integration` | **633 pasan**, 0 fallan (38 ficheros) |
| E2E bandeja | `playwright test tests/live-inbox.spec.ts --project=chromium` | **9 pasan** |
| E2E continuidad | `playwright test tests/continuity.spec.ts --project=chromium` | **11 pasan** |
| Tipos | `pnpm typecheck` | **0 errores** |
| Build | `pnpm build` | **compila** (14,8 s) |

**Total: 1.334 pruebas pasando, 0 fallando, 17 saltadas.**

Los 17 saltados son anteriores a este trabajo y están documentados en `STATUS.md`. **Ninguno
es crítico** y ninguno se añadió para conseguir una suite verde.

### Base de datos de integración

Cada fichero crea su propia base efímera (`createEphemeralDatabase`), aplica las migraciones
con `prisma migrate deploy` y la destruye al terminar. **No se reutiliza `.env.local`**: la
suite falla explícitamente si no se le pasa `INTEGRATION_DATABASE_URL`, lo que impide
ejecutarla contra producción por descuido.

---

## 2. Seguridad ofensiva — `tests/integration/security-suite.test.ts`

**31 pruebas**, todas pasan. Entorno propio, base efímera, datos sintéticos. No se tocó
ningún sistema externo ni ningún dato real de paciente.

Escenario: dos clínicas. El atacante tiene **sesión legítima y rol `ORG_ADMIN`** en la suya;
lo que no tiene es acceso a la otra. Es el modelo de amenaza realista — no un anónimo, sino
un cliente del SaaS.

| Vector | Casos | Resultado |
|---|---|---|
| **IDOR** | 9 | Conocer un id no da acceso a mensajes, notas, conversaciones, eventos económicos, propuestas ni incidentes ajenos |
| **Replay** | 4 | Reenviar webhook, respuesta humana, evento de resultado o publicación no duplica |
| **Inyección de prompt** | 5 | El texto del paciente no tiene camino hacia el conocimiento publicado |
| **Roles** | 4 | `CUSTOMER`, sin rol y sin clínica quedan fuera; el aislamiento se evalúa antes que el rol |
| **Takeover** | 1 | 20 aceptaciones simultáneas: gana exactamente una |
| **Agotamiento** | 4 | Paginación acotada, mensaje desmesurado rechazado antes de encolar, cursor manipulado no rompe |
| **Fuga de datos** | 3 | Ni referencia de adjunto, ni id de paciente en agregados, ni token en incidentes |

### Lo que no se probó, y por qué

- **CSRF** — vive en la capa HTTP. Lo cubren la verificación de sesión de `withAuth` y la
  firma HMAC del webhook, ambas verificadas en los specs de Playwright (§3).
- **SSRF** — **no aplica**: ninguna ruta acepta una URL del usuario. Todas las salidas van a
  `graph.facebook.com` con rutas construidas en código.
- **RLS de PostgreSQL** — el aislamiento se aplica en la capa de aplicación (`shopId` en cada
  consulta), no con políticas de fila. Es una decisión arquitectónica anterior a este
  trabajo. Las 9 pruebas de IDOR verifican que esa capa funciona; **si alguien accediera a
  la base directamente, no habría segunda barrera**. Queda anotado como riesgo en §7.

### Defensa contra inyección de prompt

No se basa en filtrar frases —eso se evade—. Se basa en que **el texto del paciente no tiene
camino** hacia el conocimiento que el modelo consulta:

1. `containsPatientText` rechaza temas que parecen mensajes;
2. aunque uno pasara, la propuesta nace en `pending` **sin respuesta**;
3. publicar exige que una persona escriba respuesta **y fuente**;
4. la base lo impone con `KnowledgeProposal_approved_has_source`: un `UPDATE` directo
   tampoco puede saltárselo.

---

## 3. E2E contra servidor real

Servidor en `localhost:3000`, navegador Chromium 145.0.7632.6.

**`live-inbox.spec.ts` (9):** sin sesión no responden conversaciones, mensajes, notas,
respuesta, asignación ni contexto. Un id inventado y uno ajeno responden igual. El webhook
devuelve 401 sin firma HMAC válida.

**`continuity.spec.ts` (11):** cinco superficies nuevas exigen sesión en lectura, tres en
escritura, el cron exige su secreto (y uno incorrecto no pasa), y ninguna pantalla menciona
WAHA, Evolution API, Baileys ni whatsapp-web.js.

### Límite declarado

**No se probó el recorrido con dos sesiones autenticadas de clínicas distintas.** Exige
sembrar cuentas con OTP real y credenciales de Meta en sandbox, no disponibles en este
entorno.

El recorrido de dominio equivalente **sí está probado** contra base real en
`continuity-journey.test.ts` (9) e `inbox-commands.test.ts` (34): dos recepcionistas
compitiendo, nota que no sale, ventana cerrada, canal bloqueado, aislamiento entre clínicas.

Se declara así porque afirmar que el recorrido completo está verificado cuando solo lo está
su capa de dominio sería inventar un resultado.

---

## 4. Defectos encontrados durante esta suite

**DEF-046 (P1) — eventos de resultado perdidos en serverless.** Lo encontró el recorrido
completo de T44, no una revisión de código. Los tres emisores llamaban
`recordOutcome(...).catch(...)` **sin `await`**. En Vercel el runtime puede terminar la
invocación antes de que la promesa resuelva: el evento no se escribía y **nada fallaba** —
las métricas simplemente salían bajas. Corregido en `lib/{cases,booking,waitlist}`.

Es el argumento a favor de ejecutar el recorrido entero: ningún test unitario de
`recordOutcome` habría detectado esto, porque la función es correcta. Lo incorrecto era cómo
se llamaba.

---

## 5. Lo que esta suite NO cubre

**Accesibilidad (cuarto punto de T31).** No se ejecutó auditoría WCAG 2.2 AA. Los
componentes se escribieron con `role`, `aria-label`, `aria-selected`, `aria-live`, etiquetas
asociadas y navegación por teclado (Enter envía, Shift+Enter salta línea), y el autor de
cada mensaje se distingue **con etiqueta, no solo con color**. Pero **escribir atributos no
es haber auditado**: falta lector de pantalla real, contraste medido y pruebas de zoom y
ancho de banda bajo.

**Cobertura por mercado.** El segundo punto de T31 pide repetir el recorrido «por mercado
inicial y combinaciones relevantes». Solo hay un mercado abierto (RD), así que no hay
combinaciones que recorrer todavía.

**E2E de pago con Stripe en sandbox.** `tests/stripe-payment.spec.ts` es anterior y no se
reescribió: sigue aceptando respuestas de error como éxito, que es justo lo que el primer
punto de T31 pide corregir. **No se tocó** porque exige credenciales de sandbox de Stripe que
no están en el entorno. Queda como deuda en §7.

---

## 6. Reproducir esto

```bash
pnpm typecheck
pnpm test:run
INTEGRATION_DATABASE_URL="postgresql://<usuario>@localhost:5432/postgres" pnpm test:integration
pnpm dev &                       # servidor en :3000
npx playwright install chromium  # una vez
npx playwright test tests/live-inbox.spec.ts tests/continuity.spec.ts --project=chromium
pnpm build
```

**Los cambios de esta sesión no están confirmados en git.** El commit base es `6887dde`;
todo lo de T40–T49 vive como cambios locales. Un informe por versión exige un commit
estable: **hay que confirmarlos antes de que esta evidencia sea citable**.

---

## 7. Dependencias externas — bloquean el cierre de T31

1. **Revisor independiente.** T31 exige «revisor distinto al autor». Escribí el código que
   estas pruebas verifican. **Pendiente y no sustituible por más pruebas mías.**
2. **Firma por versión.** Requiere commit estable (§6).
3. **Auditoría de accesibilidad** con lector de pantalla y contraste medido (§5).
4. **Política de Realtime en Supabase** — `REALTIME-AUTHORIZATION.md`. Sin ella el tiempo
   real está apagado por diseño (falla cerrado).
5. **E2E de pago con Stripe sandbox** (§5).
6. **Sin RLS en base de datos** (§2): el aislamiento vive solo en la capa de aplicación. Es
   arquitectura previa, pero conviene decidirlo explícitamente antes de producción.

---

## 8. Resumen honesto

La parte de T31 que depende del código está hecha y verificada con resultados reales: 1.334
pruebas pasando, seguridad ofensiva sobre siete vectores, recorrido de continuidad completo
y un defecto P1 encontrado y corregido.

**T31 no está cerrada.** Le faltan la revisión independiente, la firma por versión y la
auditoría de accesibilidad. Ninguna de las tres la puedo hacer yo, y declararla cerrada sin
ellas sería exactamente lo que el plan prohíbe.
