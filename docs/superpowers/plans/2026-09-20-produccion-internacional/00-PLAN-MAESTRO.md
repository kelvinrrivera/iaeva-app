# IAEVA producción internacional — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Si la habilidad no está instalada en Claude Code, seguir el protocolo equivalente de este documento; no instalar dependencias de agente ni bloquear el trabajo por ello.

**Goal:** Llevar IAEVA a producción verificable como recepcionista administrativo con IA para salud y bienestar, habilitando países de Latinoamérica, España y el Caribe mediante pruebas técnicas, revisión cultural y evidencias jurídicas específicas.

**Architecture:** Mantener el monolito modular Next.js y separar reglas de negocio, políticas por mercado y proveedores. PostgreSQL es la fuente de verdad; una bandeja transaccional y trabajadores durables gestionan eventos y mensajes. Los perfiles de idioma no determinan la jurisdicción ni la región de datos.

**Tech Stack:** Next.js/React/TypeScript, Prisma/PostgreSQL/Supabase, Meta/Twilio, Stripe, Google Calendar, Vitest, Playwright y las integraciones existentes. Versiones finales fijadas y verificadas en T01; no conservar versiones vulnerables por fidelidad al stack actual.

**Spec:** [01-ESPECIFICACION.md](01-ESPECIFICACION.md). Base factual: [análisis local](../../../../../ANALISIS-PROYECTO-2026-09-20.md).

## Global Constraints

- Finalidad inicial: recepción, información administrativa y agenda; no diagnóstico, prescripción, triaje clínico ni decisiones de acceso a atención basadas en salud.
- País habilitado = evidencia técnica + jurídica + cultural + operativa; todos empiezan `research_required`, nunca aprobados por defecto.
- WhatsApp: mantener exclusivamente la integración oficial existente. No añadir APIs/proveedores ni experimentos WAHA/Evolution/Baileys o sesiones Web/QR no oficiales. La decisión prevalece sobre el informe exploratorio Deskcomm.
- Las mejoras de continuidad administrativa T36–T44 forman parte del alcance completo.
- No tocar Domicita; no leer ni imprimir secretos para demostrar aislamiento.
- Preservar los cambios locales existentes y separar cada repositorio Git.
- La IA no autoriza operaciones: permisos, suscripción, identidad, disponibilidad y consentimiento se validan en servidor.
- No habilitar entrenamiento con conversaciones de pacientes ni usar datos reales en tests o ejemplos.
- Un cambio de idioma, acento o IP no cambia las obligaciones del tratamiento.
- Los avisos legales redactados por Claude son borradores hasta revisión competente; no inventar firmas, registros, contratos ni certificaciones.
- Este encargo crea el plan; su ejecución posterior no autoriza por sí sola pagos a proveedores, envío a pacientes o publicación irreversible.

## 1. Lectura y ejecución

1. Leer especificación, matriz jurídica, localización y pruebas antes de implementar.
2. Ejecutar T00–T49: T00–T35 en [02-IMPLEMENTACION.md](02-IMPLEMENTACION.md) y T36–T44 en [09-MEJORAS-DESKCOMM.md](09-MEJORAS-DESKCOMM.md). Añadir T45–T49 de [10-CHAT-EN-VIVO.md](10-CHAT-EN-VIVO.md). Intercalar T36–T49 tras sus prerrequisitos y antes de T31–T34; no seguir el orden numérico ciegamente.
3. Registrar cada tarea con estado, commit por repo, comandos, resultado, evidencia y limitaciones.
4. Si falta una decisión comercial o revisión jurídica, continuar tareas independientes y mantener cerrada la función/país dependiente.
5. No declarar terminado el proyecto con tests omitidos, firmas simuladas o integración externa no verificada.

## 2. Supuestos de planificación

- No se recibió una lista cerrada de países prioritarios. Orden de trabajo propuesto: ES, DO, MX y CO primero; después resto hispanohablante; BR y Caribe multilingüe con sus paquetes propios. Es prioridad de desarrollo, no permiso para vender.
- Puerto Rico necesita una vía separada que evalúe HIPAA según cliente y tratamiento, no una copia del perfil dominicano.
- Texto y comprensión de notas de voz son núcleo. Respuesta de voz/acento forma parte del alcance completo, pero su activación puede ir en una entrega posterior por país. No anunciar acentos aún no validados.
- Conservar provisionalmente SOLO/TEAM/BUSINESS, precios actuales y trial de 14 días en staging. El propietario debe resolver la discrepancia con STARTER/CLINIC/CLINIC PRO antes de cargar precios de producción. La arquitectura no depende de los nombres comerciales.
- La finalidad administrativa es una decisión de diseño para reducir riesgo, no una conclusión automática de que el sistema esté fuera de la regulación sanitaria o de alto riesgo.

## 3. Fases y dependencias

| Fase | Tareas | Entregable | Condición de salida |
|---|---|---|---|
| A. Base reproducible | T00–T03 | Inventario, aislamiento, CI, migración limpia | G0 |
| B. Seguridad y políticas | T04–T08 | Identidad, aislamiento, secretos, países y privacidad | G1 |
| C. Flujos de negocio | T09–T14 | Alta, agenda, cobros y límites | G2 |
| D. Integraciones durables | T15–T18 | WhatsApp, cola, cron y calendarios | G3 |
| E. Privacidad y seguridad de IA | T19–T23 | Derechos, retención, bot seguro y trazable | G4 |
| F. Idiomas y cultura | T24–T27 | UI, texto, ASR y TTS evaluados por mercado | G5 |
| F2. Continuidad administrativa | T36–T44 | Pendientes, traspasos, seguimientos, huecos, conocimiento, resultados y salud oficial | Criterios ampliados G2–G6 del documento 09 |
| G. Venta y operación | T28–T31 | Landing, observabilidad, backups y pruebas completas | G6 |
| H. Habilitación y despliegue | T32–T35 | Dossiers, piloto, release y mantenimiento | G7 por mercado |

Camino crítico: A → B → C → D → E → F → F2 → G → H. T29–T30 pueden preparar infraestructura antes de F2; T31 exige T44 y T49. T32 incorpora el alcance nuevo y T33 su estudio piloto. Aplicar las extensiones de G2–G6 del documento 09. Investigación jurídica, inventario de proveedores y revisión de textos pueden avanzar mientras se programa. No desplegar una fase aislada sobre producción para aparentar progreso.

## 4. Puertas de aceptación

- **G0:** instalación limpia; tipos, lint y build pasan; migraciones nuevas y actualización de copia saneada funcionan; cuentas correctas demostradas por identificadores no secretos.
- **G1:** matriz de permisos aplicada; cero accesos cruzados en pruebas negativas; logs sin datos sensibles; país desconocido no se activa.
- **G2:** reserva concurrente sin solapes; onboarding idempotente; ninguna API cambia plan por petición del cliente; trial/cuotas reales; importes exactos.
- **G3:** recepción firmada y durable; reintentos, duplicados y orden alterado no duplican acciones; caída de proveedor produce estado visible y recuperación.
- **G4:** acceso/borrado probados; aviso de IA; canal humano real; evaluación de riesgos y clasificación revisadas; restricciones clínicas aplicadas fuera del prompt.
- **G5:** cada idioma/región/voz supera su dataset y revisión nativa; fallback seguro; monedas y husos correctos.
- **G6:** contratos y contenido comercial coherentes; restauración ensayada; alertas verificadas; carga, accesibilidad y recorrido de pago reales en test pasan.
- **G7:** responsable técnico, responsable de privacidad/jurídico y operador de soporte aceptan la evidencia del mercado. Piloto controlado, rollback probado y versión exacta identificada.

Dos estados finales diferentes: `TECHNICALLY_READY` para una versión; `MARKET_RELEASE_APPROVED` para esa versión, país, nicho, proveedor, idioma y funciones. Una aprobación no se propaga a otros países ni a voz.

## 5. Roles y decisiones externas

| Responsable | Debe aportar o decidir | Claude puede preparar |
|---|---|---|
| Propietario | Entidad vendedora, países, nichos, oferta, presupuesto, política comercial | Opciones, impacto y configuración de staging |
| Asesor jurídico local / privacidad | Aplicabilidad, bases, contratos, registros, DPO/representante, transferencias, clasificación IA/salud | Dossiers, inventario, borradores, pruebas de controles |
| Responsable clínico | Alcance de respuestas, instrucciones aprobadas y escalado | Casos de prueba y editor con aprobación/versionado |
| Operaciones | Guardias, incidentes, soporte local, proveedores, DNS y cuentas | Runbooks, infraestructura reproducible, simulacros |
| Revisores nativos | Naturalidad, inteligibilidad y adecuación regional | Corpus sintético y herramienta de evaluación |
| Claude Code | Implementación, pruebas, documentación, evidencias | No sustituye ninguna firma o aprobación humana |

Recabar la entidad legal y sede, inventario de subencargados/contratos, países reales de usuarios y clientes, tipos de clínica, tratamiento de menores, política de audio, facturación y residencia elegida. Si faltan, registrar `external_dependency`; no usar datos inventados en avisos publicados.

## 6. Estimación para dimensionar, no promesa

Con un ingeniero responsable y Claude Code: base y seguridad 2–4 semanas; flujos e integraciones 3–5; privacidad/IA/localización inicial 3–5; operación/piloto 2–3. Hay trabajo solapable, por lo que un primer conjunto pequeño de mercados puede requerir aproximadamente 10–16 semanas. La validación jurídica, contratos, aprobación Meta y disponibilidad de revisores pueden dominar el calendario. Todos los mercados y voces constituyen un programa de ampliación, no un único lanzamiento masivo.

La estimación anterior corresponde al núcleo previo: no incluye T36–T44. Antes de comprometer fecha, T00 reestima deuda y alcance ampliado del documento 09. Publicar semanalmente tareas completadas y bloqueadores, no un porcentaje subjetivo de cumplimiento.

## 7. Presupuesto y límites de consumo

En T14/T30 calcular coste por conversación, cita, clínica y país: tokens de entrada/salida/caché, ASR por minuto, TTS, mensajes Meta/Twilio, hosting, DB, cola, almacenamiento, email, observabilidad, soporte y obligaciones locales. Añadir IVA/impuestos solo según entidad y asesoramiento fiscal. Medir escenario normal y p95; establecer límite por tenant, coste máximo por turno y corte global. El plan no fija tarifas de terceros sin cotización vigente.

## 8. Evidencias a entregar

`docs/production/evidence/<release-id>/` contendrá resumen de CI, migraciones y restauración, pruebas entre tenants, flujos sandbox, evaluación IA/cultura, decisiones de mercado, contratos referenciados sin secretos, riesgos residuales aceptados, runbook y acta de release. Evidencias sensibles van en almacenamiento restringido; en Git solo referencias e identificadores.

`docs/production/STATUS.md` registrará: tarea, estado, responsable, dependencia, hash de commit, prueba, enlace a evidencia y siguiente acción. Estados: `not_started`, `in_progress`, `verified`, `external_dependency`, `failed`; nunca convertir bloqueo en éxito.

## Chat en vivo obligatorio

T45–T49 completan una bandeja operativa nativa para recepción: conversaciones IA en tiempo real, aceptación humana, respuestas oficiales, notas privadas, equipo y contexto de agenda. Extienden G1–G6 con aislamiento de suscripciones, sincronización, permisos y pruebas multioperador. WhatsApp oficial existente exclusivamente. La estimación del núcleo no incluye esta ampliación.
