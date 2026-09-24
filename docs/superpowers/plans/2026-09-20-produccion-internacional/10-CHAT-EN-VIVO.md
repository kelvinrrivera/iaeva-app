# Chat en vivo para recepción — Implementation Plan

**Goal:** Crear `/dashboard/inbox`, una bandeja de conversaciones en tiempo real donde recepción supervise mensajes del agente IA, acepte traspasos y responda desde IAEVA por WhatsApp oficial.

**Architecture:** UI nativa React/Next sobre los servicios, control humano y outbox existentes. Una fuente de mensajes persistida y eventos autenticados actualizan todos los puestos de recepción. Sin segundo CRM, sin transporte WhatsApp adicional.

**Tech Stack:** Stack fijado en T01, Prisma/PostgreSQL, tiempo real de Supabase con canales privados autorizados, Vitest y Playwright. Validar configuración de autorización y carga antes de habilitar; el filtrado del navegador no es seguridad.

**Spec:** Complementa documentos 01 y 09. T45–T49 son parte del alcance completo y prerrequisitos de T31. Esta ampliación es documentación, no una interfaz ya implementada.

## 1. Evidencia local y proyectos reutilizables

IAEVA ya tiene `WhatsAppConversation.controlMode`, `humanTakerId`, `botResumesAt`, `lib/whatsapp/bot-control.ts` y `app/api/whatsapp/conversations/[phone]/control/route.ts`. La página `app/dashboard/chatbot/page.tsx` configura el agente, FAQ y simulador; no es una bandeja de recepción. `ChatHistory` conserva texto/rol, pero su forma actual no constituye un registro completo de mensaje con identidad de proveedor, autor humano, adjuntos y estados de entrega.

| Proyecto | Evidencia y reutilización | Decisión |
|---|---|---|
| [DeskcommCRM](https://github.com/melgarafael/DeskcommCRM) | Componentes Next/React `components/inbox/{InboxLayout,ConversationList,ChatThread,MessageBubble,Composer,ReassignDialog,NoteCard}.tsx`, media y hooks de realtime; MIT en el commit revisado | Principal candidato para adaptar piezas de interfaz y pruebas |
| [Chatwoot](https://github.com/chatwoot/chatwoot) | Bandeja de agentes y [AgentBot/handoff](https://www.chatwoot.com/hc/user-guide/articles/1677497472-how-to-use-agent-bots). [package.json](https://raw.githubusercontent.com/chatwoot/chatwoot/develop/package.json) muestra Vue y herramientas Rails | Referencia funcional. Integrarlo entero puede ahorrar UI pero añade otro servicio, identidad, almacenamiento y sincronización; no se adopta en este plan |
| [Chatscope React](https://github.com/chatscope/chat-ui-kit-react) | Kit visual React, [licencia MIT](https://raw.githubusercontent.com/chatscope/chat-ui-kit-react/master/LICENSE) | Alternativa acotada de componentes; no aporta backend, WhatsApp, permisos ni handoff. Verificar compatibilidad React 19/accesibilidad antes de instalar |
| [Whaticket community, URL consultada](https://github.com/whaticket/whaticket-community) | Redirige a whatsninja; el README revisado usa whatsapp-web.js y declara prohibición de uso comercial | Descartar ese candidato: transporte fuera del alcance y restricciones/ambigüedad de licencia. No extrapolar a todos los forks |

La [licencia de Chatwoot](https://raw.githubusercontent.com/chatwoot/chatwoot/develop/LICENSE) distingue MIT fuera de las excepciones y [Enterprise](https://raw.githubusercontent.com/chatwoot/chatwoot/develop/enterprise/LICENSE) para `enterprise/`; no copiar características Enterprise como si fueran MIT. Revisar dependencias de cualquier archivo seleccionado. Mantener atribuciones, no copiar marcas de WhatsApp ni Chatwoot.

Deskcomm se revisó en `f55a8267366492fc56f07a72b34884377893037b`. Su [InboxLayout](https://github.com/melgarafael/DeskcommCRM/blob/f55a8267366492fc56f07a72b34884377893037b/components/inbox/InboxLayout.tsx) conecta muchos hooks, permisos, i18n y políticas propias: no es una página que pueda pegarse sin adaptación. Reutilizar presentación y comportamiento seleccionado, sustituyendo sus fuentes de datos por contratos IAEVA. No se ejecutaron esos proyectos ni se promete un porcentaje de código reutilizable.

## 2. Experiencia de recepción

Tres columnas en escritorio y navegación de una columna en móvil:

1. **Conversaciones:** búsqueda con permisos, no leídas, filtros «IA atendiendo», «Esperando recepción», «Mis conversaciones», «Equipo» y «Resueltas»; sede/número y responsable visibles.
2. **Conversación:** historial paginado, autor distinguible paciente/IA/recepcionista/sistema, hora local, adjuntos autorizados, enviado/entregado/leído/fallido cuando existan recibos reales. Notas privadas visualmente diferentes.
3. **Contexto:** datos administrativos mínimos, cita/próxima gestión, responsable, idioma preferido y resumen del traspaso; acceso directo a agenda y casos de T36.

Acciones: aceptar atención, transferir a compañero/equipo elegible, resolver/reabrir, devolver explícitamente a IA, responder, usar respuesta guardada, enviar plantilla oficial y escribir nota privada con mención interna. Borradores conservados durante navegación sin persistir contenido sanitario en localStorage por defecto.

Observar no cambia el responsable ni pausa la IA. «Aceptar atención» ejecuta T37 antes de permitir envío humano. Las notas nunca salen al paciente; respuestas sugeridas por IA son borradores que requieren revisión y envío humano. Indicador de IA procesando muestra estado operativo, no razonamiento interno ni texto no aprobado. No afirmar entrega o lectura sin evidencia del proveedor.

Ventana oficial cerrada: bloquear texto libre también para humanos y ofrecer plantilla aprobada adecuada. Las notas internas siguen disponibles. No existe un atajo manual que eluda permisos, finalidad o cuotas.

## T45 — Contrato de conversación y selección de código reutilizable

**Depende:** T04–T06, T15–T16, T36–T37. **Archivos:** schema/migración, crear `lib/inbox/{types,queries,permissions}.ts`, `app/api/inbox/conversations/route.ts`, `app/api/inbox/conversations/[id]/messages/route.ts`, `tests/integration/inbox-contract.test.ts`, actualizar THIRD_PARTY_NOTICES si corresponde.

- [ ] Inventariar componentes Deskcomm y sus imports; elegir un conjunto pequeño y fijar commit/licencias antes de portar. Registrar qué se adapta, reimplementa o descarta, y verificar build en React 19.
- [ ] Unificar con T15 una entidad de mensaje con conversationId, shopId obligatorio, actorKind/actorId, direction, providerMessageId, clientMessageId, body/mediaRef, timestamps y recibos. Clave única de proveedor por conexión/tenant y de envío por tenant.
- [ ] Migrar ChatHistory sin inventar autor ni recibos históricos; registros sin tenant demostrable quedan aislados de acceso público hasta resolución. Evitar duplicar transcript y ledger como fuentes de verdad independientes.
- [ ] Separar `ConversationNote` de mensajes externos. Paginación por cursor estable, búsqueda y read-cursor por agente/conversación; «leído por recepción» distinto de «leído en WhatsApp».
- [ ] Probar permisos por shop/sede/rol en lista, búsqueda, mensajes, notas y adjuntos. Un conversationId conocido no autoriza acceso.

## T46 — Tiempo real privado, reconexión y consistencia

**Depende:** T45, T15, T29. **Archivos:** crear `lib/inbox/events.ts`, `hooks/inbox/useConversationEvents.ts`, `tests/integration/inbox-realtime.test.ts`; configurar autorización Realtime con migración versionada.

- [ ] Emitir tras commit eventos mínimos `message.created`, `message.status_changed`, `conversation.updated`, `handoff.updated` con ID/revisión y cursor. No publicar texto sanitario en canales globales.
- [ ] Autorizar suscripción por sesión y scope; canales privados y políticas comprobadas. Nombre de canal aleatorio o filtro shopId no sustituyen autorización. Nunca enviar service-role al navegador.
- [ ] Recuperar historial y eventos desde cursor tras reconexión; deduplicar, ordenar y refrescar ante huecos. Si no hay conexión, mostrar «Actualización en pausa» y ofrecer refetch autorizado.
- [ ] Revocar acceso al expirar sesión/cambiar rol; limpiar caché en logout/cambio de clínica. Presencia de compañeros con TTL y mínimo dato no concede permiso de escritura.
- [ ] Probar dos navegadores, pérdida de conexión, eventos repetidos/fuera de orden y pérdida de membresía. Objetivo inicial medido: p95 ≤2 s desde persistencia hasta render en carga de T30; no es garantía de latencia de Meta.

## T47 — Página de chat y contexto clínico administrativo

**Depende:** T45–T46, T24–T25. **Archivos:** crear `app/dashboard/inbox/page.tsx`, `app/dashboard/inbox/[conversationId]/page.tsx`, `components/inbox/{InboxLayout,ConversationList,ConversationThread,MessageBubble,ContextPanel}.tsx`, `tests/inbox-navigation.spec.ts`; añadir navegación dashboard.

- [ ] Adaptar componentes seleccionados de Deskcomm a contratos, tokens visuales e i18n IAEVA; no arrastrar hooks CRM, auth o adaptadores WAHA.
- [ ] Implementar las tres columnas, filtros, contadores, selección por URL, historial paginado y estados de vacío/error/sin permiso. Virtualizar solo si volumen medido lo requiere y preservar posición al cargar mensajes antiguos.
- [ ] Distinguir autor y estado real; mostrar audios, imágenes/documentos seguros según capacidades existentes, con enlaces temporales y autorización de descarga. Sin previews HTML ejecutables ni enlaces internos de proveedor expuestos.
- [ ] Mostrar citas/casos/resumen con mínimo dato; acciones de agenda llaman servicios existentes. No exponer chain-of-thought, prompts privados ni credenciales como «actividad IA».
- [ ] Probar teclado, lector de pantalla, móvil y traducciones; los mensajes entrantes no roban foco ni desplazan al usuario que lee historial. Notificaciones opt-in sin contenido sensible.

## T48 — Respuesta humana, equipo y colaboración

**Depende:** T47, T37, T38, T43. **Archivos:** crear `components/inbox/{Composer,PrivateNoteComposer,AssignmentMenu}.tsx`, `app/api/inbox/conversations/[id]/{reply,notes,assignment}/route.ts`, `lib/inbox/commands.ts`, `tests/integration/inbox-commands.test.ts`.

- [ ] Aceptar/transferir/devolver control mediante servicios T37; proteger con revisión y permisos. El cron resume-bot no revierte una conversación aceptada activa.
- [ ] Enviar por la outbox oficial común con actor humano e idempotencia. Verificar propietario/revisión, ventana, plantilla, propósito y cuota en servidor, incluso si se llama directamente a la API.
- [ ] Distinguir estados pendiente/aceptado/fallido/incierto; reintentar sin duplicar. Conservar borrador ante fallo; no simular envío durante desconexión.
- [ ] Crear notas privadas y menciones mediante endpoint/tipo separado; ninguna nota entra al transporte ni al contexto del bot por defecto. Acceso según rol y política de retención.
- [ ] Añadir respuestas guardadas y borradores de IA opcionales con fuente; nunca envío automático del borrador. Adjuntos/audio sujetos a límites, autorización y protección T06/T26.
- [ ] Probar dos recepcionistas respondiendo y carrera con IA ya en ejecución; reclamar control invalida trabajos pendientes. Si un mensaje ya fue aceptado por Meta, mostrarlo y reconciliar, sin prometer cancelarlo.

## T49 — Prueba completa y operación de recepción

**Depende:** T45–T48, T41–T44. **Archivos:** crear `tests/live-inbox.spec.ts`, `docs/production/RECEPTION-RUNBOOK.md`; ampliar PILOT y matriz de evidencia.

- [ ] Ejecutar con dos contextos Playwright: paciente sintético → respuesta IA visible → solicitud humana → alerta → aceptación → mensaje humano oficial sandbox → recibo → transferencia → resolución → devolución explícita.
- [ ] Probar nota privada nunca enviada, canal/tenant ajeno inaccesible, sesión revocada, desconexión/reconexión sin pérdida, mensaje duplicado, ventana cerrada y permiso retirado con mensaje en cola.
- [ ] Probar borrado/retención de mensajes, notas, adjuntos, búsqueda, cachés y eventos. El worker no resucita datos borrados.
- [ ] Documentar quién recibe fuera de horario, cómo se acepta/releva y qué hacer ante fallos oficiales; formar recepción y verificar con escenarios. No basta un botón «Hablar con humano».
- [ ] Ejecutar tests focalizados, integración real de BD y `pnpm exec playwright test tests/live-inbox.spec.ts`; integrar con T31 y piloto T33. Guardar hashes, latencias y fallos, sin inventar resultados.

## Orden y límites

T45–T47 pueden avanzar junto a T38–T43 al cumplirse sus dependencias; T48 requiere T38/T43 y T49 cierra el módulo. T31 depende de T44 y T49. T33 valida su uso con recepción antes de T34. T00 reestima el alcance ampliado; no prometer un ahorro de tiempo porcentual sin completar T45.

No integrar Chatwoot como servicio, contratar licencias ni copiar Enterprise por defecto. Si posteriormente se decide usar Chatwoot completo, documentar otro ADR: servicio fuente de verdad, identidad/tenants, almacenamiento, retención, eventos, continuidad de la IA y un único emisor por mensaje. Esa alternativa no está seleccionada en este plan.
