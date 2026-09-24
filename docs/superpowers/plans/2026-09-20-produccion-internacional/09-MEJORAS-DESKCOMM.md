# Continuidad administrativa y resultados — Implementation Plan

> **For agentic workers:** Usar superpowers:executing-plans para ejecutar las tareas y registrar evidencia. No ejecutar instaladores de Deskcomm.

**Goal:** Ampliar IAEVA con pendientes accionables, seguimiento, recuperación de huecos, conocimiento revisado y medición de resultados.

**Architecture:** Extender Shop, agenda, handoff, inbox/outbox y políticas existentes. PostgreSQL mantiene el estado; workflows versionados y workers ejecutan acciones autorizadas. No crear un segundo CRM paralelo.

**Tech Stack:** El fijado en T01; Prisma, PostgreSQL, Next.js, Vitest y Playwright. WhatsApp oficial existente exclusivamente.

**Spec:** Este documento amplía 01-ESPECIFICACION.md. Referencia de investigación: [análisis Deskcomm](../../../../../ANALISIS-DESKCOMM-OPORTUNIDADES-IAEVA-2026-09-20.md), commit `f55a8267366492fc56f07a72b34884377893037b`.

## Restricciones y decisión de alcance

- Decisión expresa del propietario: mantener WhatsApp oficial. No añadir proveedores/API de WhatsApp, WAHA, Evolution, Baileys, sesiones Web/QR experimentales ni pruebas de esas alternativas. No sustituir ni ampliar los proveedores oficiales existentes en T16.
- Esta decisión prevalece sobre la recomendación experimental del informe histórico. No confundir un QR de onboarding oficial, si corresponde, con una sesión no oficial.
- Las T36–T44 son alcance comprometido del plan, no sugerencias opcionales. Se ejecutan después de sus prerrequisitos y antes de T31–T34; su numeración no implica ejecutarlas después del lanzamiento.
- Mantener recepción administrativa: sin diagnóstico, clasificación de urgencia clínica, presión sobre decisiones médicas, seguimiento comercial de cirugía ni perfilado emocional para asignar atención.
- No incorporar MCP en esta ampliación. Aplicar sus escenarios de aislamiento a las herramientas existentes; no exponer una nueva interfaz solo por estar en Deskcomm.
- No aprender de historiales de pacientes ni compartir memoria entre clínicas. Finalidad, permisos, ventanas oficiales, horarios, presupuesto y estado actual se comprueban en servidor.
- Reutilizar patrones y funciones pequeñas; conservar copyright/licencia MIT cuando se copie una porción sustancial y revisar licencias de terceros. No importar el esquema completo ni el instalador.
- Rutas siguientes relativas a iaeva-app; son ubicaciones propuestas. Reutilizar módulos equivalentes de T00–T30 antes de crear duplicados.

## Contratos y datos comunes

Extender `prisma/schema.prisma` con migraciones expand compatibles. Cada entidad lleva `shopId`; identidad/rol se derivan de la sesión o job autorizado, nunca del payload del paciente.

| Entidad | Datos y garantía |
|---|---|
| AdministrativeCase | clientId, conversationId, appointmentId opcional, tipo, estado, responsable, próxima acción, dueAt, revision. Varios casos por paciente; etapa no global por teléfono |
| HandoffTask | caseId, responsable, requestedAt, acceptedAt, dueAt, resolvedAt, revision; aceptación por compare-and-swap |
| FollowupEnrollment | caseId, versión inmutable, propósito, permiso, nextEvalAt, revisión esperada, estado; único evento de origen por flujo |
| WaitlistEntry / SlotOffer | preferencias explícitas, compatibilidad, slot, expiresAt, estado; aceptación dentro del servicio de reserva atómico |
| KnowledgeProposal / KnowledgeVersion | fuente autorizada, alcance, caducidad, autor/revisor, evaluación, versión publicada; aplicar propuesta idempotentemente |
| OutcomeEvent | caseId, cita, tipo, fuente, occurredAt, clave única de origen; cobro confirmado distinto de importe previsto |

Reutilizar los equivalentes de MessageIntent/DeliveryReceipt en T15. No crear otra outbox. El servicio común de reserva de T10–T12 sigue siendo la única autoridad para crear/reprogramar.

Interfaces propuestas en `lib/cases/types.ts` y módulos propietarios:

```ts
type CaseRef = { shopId: string; caseId: string; expectedRevision: number };
type MutationResult = { kind: 'applied' | 'already_applied' | 'conflict'; revision: number };
type CommandContext = { shopId: string; actorId: string; idempotencyKey: string };
// Validar permisos además de estas formas; los tipos no autorizan operaciones.
// claimCase(ctx: CommandContext, ref: CaseRef): Promise<MutationResult>
// acceptHandoff(ctx: CommandContext, ref: CaseRef): Promise<MutationResult>
// evaluateFollowup(ref: CaseRef, now: Date): Promise<'queue'|'stop'|'wait'|'human'>
// acceptSlotOffer(ctx: CommandContext, offerId: string): Promise<MutationResult>
```

## T36 — Casos administrativos y bandeja de pendientes

**Depende:** T04–T06, T10–T12, T15, T23, T24. **Archivos:** schema y migración; crear `lib/cases/{types,service,priority}.ts`, `app/api/cases/route.ts`, `app/dashboard/pending/page.tsx`, `tests/integration/cases.test.ts`.

- [ ] Probar dos casos distintos del mismo paciente y accesos cruzados entre dos shops; comprobar lectura, actualización, búsqueda y exportación.
- [ ] Implementar transiciones abiertas/resueltas/canceladas con revisión e idempotencia; alta desde eventos de conversación o agenda, no desde inferencias del LLM sin validación.
- [ ] Calcular vencimientos por gestión y horario laboral. Mostrar motivo, responsable, próxima acción y tiempo pendiente; distinguir fallo de plantilla de silencio del paciente.
- [ ] Aceptar/asignar con control de concurrencia; filtrar candidatos por permisos, sede y disponibilidad. Round-robin transparente si está activado, sin puntuar salud o rentabilidad.
- [ ] Añadir paginación, filtros y navegación accesible al contexto de la gestión. Registrar cambios de responsable y resolución.
- [ ] Verificar 20 reclamaciones simultáneas: una gana, el resto recibe conflicto; ningún caso desaparece en el cambio de turno. Guardar evidencia y diff.

## T37 — Traspaso humano con aceptación y continuidad

**Depende:** T36, T23. **Archivos:** extender control BOT/HUMAN/BOT_PAUSED; crear `lib/handoff/{tasks,briefing}.ts`, `app/api/cases/[id]/handoff/route.ts`, `tests/integration/handoff-tasks.test.ts`.

- [ ] Probar solicitud, asignación, aceptación y resolución como estados distintos; una alerta emitida no cuenta como atención aceptada.
- [ ] Crear resumen mínimo con hechos confirmados, solicitud, pendientes e idioma preferido; restringir visibilidad por rol. No incluir diagnósticos inferidos.
- [ ] Detener automatización al asumir una persona; impedir que un temporizador devuelva control mientras existe una gestión humana activa. Devolución explícita, autorizada y auditada.
- [ ] Configurar escalado por vencimiento con destinatario disponible; fuera de horario, comunicar expectativa real sin prometer atención inmediata.
- [ ] Probar carrera entre aceptación humana y job preparado: revalidar revisión antes del envío; si el transporte ya aceptó, registrar estado y no repetir. Confirmar aislamiento y medir tiempo hasta aceptación.

## T38 — Tres seguimientos administrativos versionados

**Depende:** T36–T37, T08, T14–T17, T19–T22, T25. **Archivos:** crear `lib/followup/{types,enroll,evaluate,worker,templates}.ts`, `app/api/followups/route.ts`, `tests/integration/followup.test.ts`; extender worker T15.

- [ ] Crear recorridos acotados: reserva incompleta, reprogramación pendiente y contacto tras ausencia registrada. No construir un editor visual de flujos general en esta entrega.
- [ ] Versionar recorrido, textos y tiempos. Defaults de staging: máximo dos contactos por caso, separados al menos 48 horas y dentro del horario autorizado; ajuste por mercado revisado antes de activar.
- [ ] Comprobar propósito y base/permiso aplicable. Fuera de la ventana oficial usar únicamente plantilla aprobada adecuada; no convertir una solicitud de cita en permiso de marketing.
- [ ] Detener por respuesta, reserva, cancelación, retirada del permiso pertinente, borrado o cierre; pausar ante takeover. Releer caso/cita/permiso tras reclamar el job y antes del transporte.
- [ ] Usar lease, revisión y clave idempotente con la outbox común. Estado incierto requiere reconciliación; error final abre tarea humana. Nunca confirmar entrega por HTTP 200 únicamente.
- [ ] Probar jobs repetidos, caducados, fuera de orden y worker caído; respuesta a otro caso no debe cerrar por error toda gestión del paciente. Regla conservadora: pausar y derivar si no se puede asociar con seguridad.
- [ ] Validar textos administrativos discretos con revisión local; no copiar nombres de exámenes, promesas de disponibilidad ni contenido clínico de los ejemplos portugueses.

## T39 — Lista de espera y ofertas de huecos

**Depende:** T36, T38, T10–T12. **Archivos:** crear `lib/waitlist/{eligibility,offers}.ts`, `app/api/waitlist/route.ts`, `app/api/slot-offers/[id]/accept/route.ts`, `tests/integration/waitlist.test.ts`.

- [ ] Recoger solicitud explícita, antelación mínima, sede, profesional y franjas compatibles. Orden transparente: compatibilidad y antigüedad; no inferir prioridad clínica.
- [ ] Crear una oferta activa por hueco con caducidad de 15 minutos como default de staging configurable; no reducir la antelación solicitada. Una oferta vencida no autoriza reserva.
- [ ] Aceptar mediante el servicio atómico de agenda con bloqueo/restricción DB, revisión y clave idempotente. Cancelar ofertas cuando cambie el hueco o se cubra.
- [ ] Probar veinte aceptaciones simultáneas: una cita; otras respuestas ofrecen alternativas sin revelar pacientes. Probar cita creada manualmente mientras existe oferta.
- [ ] Si el estado del mensaje es incierto, reconciliar antes de escalar contactos; no inundar toda la lista. Medir minutos efectivamente recuperados y asistencia.

## T40 — Propuestas de conocimiento con evaluación y rollback

**Depende:** T19–T23, T36. **Archivos:** extender FAQ/simulador; crear `lib/knowledge/{proposals,publish,evaluate}.ts`, `app/api/knowledge/proposals/route.ts`, `tests/integration/knowledge-publication.test.ts`.

- [ ] Generar propuestas a partir de lagunas administrativas registradas sin contenido sensible, fuentes autorizadas y ejemplos sintéticos. No extraer ni entrenar automáticamente con conversaciones de pacientes.
- [ ] Exigir fuente, propietario, alcance shop/idioma, fecha de revisión y caducidad. Propuestas sin fuente no son publicables.
- [ ] Comparar versión candidata con publicada en la batería de seguridad y cultura. Bloquear si aumenta acciones prohibidas o publica contenido no autorizado.
- [ ] Aplicar aprobación/publicación/idempotencia en transacción; dos clics generan una sola versión. Auditoría de actor y rollback por puntero a versión compatible.
- [ ] Probar contaminación entre tenants, prompt injection en documentos, fuente caducada y retirada/borrado de fuente. No anexar texto no confiable directamente al system prompt.

## T41 — Localización del recorrido completo y comprensión de voz

**Depende:** T24–T27, T36–T40. **Archivos:** extender `lib/whatsapp/agent/cultural-context.ts`, catálogos T24, corpus `tests/evals/`, textos de bandeja y seguimiento.

- [ ] Aplicar preferencia personal sobre default de clínica sin cambiar jurisdicción. Revisar tú/usted/vos, moneda, sede y huso en cada nueva interacción.
- [ ] Probar «ahorita», «el viernes», «a las cuatro», cambios de idioma y pacientes internacionales; confirmar fecha/hora cuando sean ambiguas.
- [ ] Evaluar nombres, cantidades y fechas en audio con corpus autorizado por mercado; incertidumbre obliga a aclarar. TTS usa voces autorizadas y acentos validados, sin imitación personal ni inferencia de identidad.
- [ ] Validar con revisores nativos nuevas plantillas y resúmenes. No ampliar a Brasil o Caribe multilingüe solo traduciendo español; mantener flags de país/idioma/voz cerrados hasta cumplir G5/G7.

## T42 — Resultados, atribución y coste por atención resuelta

**Depende:** T13–T15, T29–T30, T36–T39. **Archivos:** crear `lib/outcomes/{events,metrics}.ts`, `app/api/analytics/outcomes/route.ts`, ampliar dashboard analítica y `tests/integration/outcomes.test.ts`.

- [ ] Registrar eventos únicos de solicitud, intervención, reserva, asistencia y cobro confirmado, con origen verificable y correcciones auditadas.
- [ ] Mostrar casos vencidos/100 solicitudes, tiempo humano hasta aceptación, citas atendidas/solicitudes elegibles, minutos recuperados, bajas, quejas y coste variable. Diferenciar atribución descriptiva de causalidad.
- [ ] No contar valor de presupuesto como ingreso ni reserva como asistencia. No duplicar resultados por mensajes repetidos; reembolsos y correcciones modifican la métrica correspondiente.
- [ ] Incluir mensajes oficiales, tokens, audio y soporte en coste. Coste desconocido se muestra incompleto y requiere reserva conservadora o bloqueo según política, nunca consumo cero silencioso.
- [ ] Exportar agregados con permisos; no mandar diagnósticos, procedimientos o listas de pacientes a publicidad. Probar numeradores/denominadores sobre fixtures con cancelación, ausencia y reembolso.

## T43 — Salud accionable y capacidades de WhatsApp oficial

**Depende:** T15–T16, T29, T36. **Archivos:** extender módulos WhatsApp existentes; crear `lib/whatsapp/connection-health.ts`, `tests/integration/official-channel-health.test.ts`; actualizar runbook T29.

- [ ] Mantener las conexiones oficiales existentes; separar reglas de envío y traducción de formato sin añadir adaptadores/proveedores.
- [ ] Comprobar salud con eventos y verificación activa acotada. El estado guardado no prueba conectividad; un canal oficial también puede sufrir restricciones.
- [ ] Abrir un aviso por incidente con número/sede, causa y acción; resolverlo solo con evidencia correspondiente. Distinguir token revocado, número restringido, plantilla rechazada y transporte caído.
- [ ] Si falta proveedor/configuración, bloquear y avisar. No fallback a texto libre fuera de ventana ni a transporte no oficial.
- [ ] Probar evento repetido, silencio del transporte y recuperación; el mismo mensaje incierto no vuelve a enviarse automáticamente. Documentar gestión manual o canales existentes ya autorizados durante interrupciones.

## T44 — Integración, licencia y evidencia de valor

**Depende:** T36–T43; termina antes de T31. **Archivos:** crear `THIRD_PARTY_NOTICES.md` si se copia código, `docs/production/CONTINUITY-ACCEPTANCE.md`, `tests/continuity.spec.ts`; extender PILOT.md de T33.

- [ ] Registrar origen, commit, licencia y cambios de cada porción copiada; verificar dependencias. Si solo se reimplementa la idea, documentar la referencia sin afirmar copia inexistente.
- [ ] Ejecutar recorrido sintético: solicitud → abandono → seguimiento → respuesta → aceptación humana → reprogramación → hueco ofrecido → asistencia → resultado. Incluir cancelación, opt-out y borrado con jobs en curso.
- [ ] Verificar que búsqueda, cachés, trabajos y propuestas no resucitan datos retirados; todos los módulos respetan aislamiento y política de mercado. No añadir skips críticos.
- [ ] Preparar estudio de 5–8 clínicas como propuesta ajustable, línea base y observación de 4–6 semanas según volumen. Ejecutar con T33 y aprobaciones pertinentes, no como prerrequisito circular de esta tarea técnica.
- [ ] Definir antes del piloto métricas, cohortes y umbral de beneficio práctico junto al responsable de clínica. No inventar ahorro ni mejora porcentual; si se reduce trabajo a costa de errores/quejas, no declarar éxito.
- [ ] Ejecutar pruebas focalizadas con los scripts fijados en T01, `pnpm test:integration` y `pnpm exec playwright test tests/continuity.spec.ts`; guardar resultado real, versión y límites. T31 hace la integración final del conjunto.
- [ ] Confirmar que ninguna pantalla/configuración/documentación comercial ofrece conectores WhatsApp adicionales. Entregar diffs, evidencia y rollback por flags sin pérdida de casos.

## Dependencias de release y validación comercial

G2 incorpora casos, asignación y ofertas concurrentes; G3 incorpora flujos durables y salud oficial; G4 incorpora takeover, conocimiento y borrado derivado; G5 cubre textos/audio nuevos; G6 incorpora T44, métricas y runbooks. T32 revisa finalidad, comunicaciones y nuevos datos. T33 ejecuta el estudio autorizado; T34 no publica funciones sin su evidencia por mercado.

El plazo original de 10–16 semanas se refería al núcleo previo. T00 debe reestimar este alcance adicional según capacidad real; no conservar esa cifra como promesa del conjunto ampliado. Se puede habilitar por cohortes, pero cualquier entrega parcial debe identificarse como tal y mantener el resto del alcance pendiente en STATUS.md.
