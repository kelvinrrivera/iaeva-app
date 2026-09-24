# Prompt para iniciar Claude Code

Copia el siguiente bloque como instrucción del proyecto. Arrancar desde `/Users/kelvin/Desktop/IAEVA-SAAS` permite ver los dos repositorios. El encargo de este paquete es implementación posterior; este documento no ejecuta ni publica nada.

```text
Quiero que lleves IAEVA a preparación de producción para Latinoamérica,
España y el Caribe siguiendo este paquete:

iaeva-app/docs/superpowers/plans/2026-09-20-produccion-internacional/

Lee en orden 00-PLAN-MAESTRO.md, 01-ESPECIFICACION.md,
03-CUMPLIMIENTO-Y-MERCADOS.md, 04-LOCALIZACION-CULTURAL.md,
05-VALIDACION-Y-OPERACION.md, 09-MEJORAS-DESKCOMM.md y
10-CHAT-EN-VIVO.md. Ejecuta T00–T49:
T00–T35 en 02-IMPLEMENTACION.md, T36–T44 en el documento 09 y
T45–T49 en el documento 10. Intercala
las mejoras tras sus prerrequisitos y antes de T31–T34; no son un anexo opcional. Usa 07-CASOS-ACEPTACION.jsonl como semilla de
regresión, sin confundirlo con un corpus de validación completo.

Lee AGENTS.md/CLAUDE.md y RTK.md si existen; si alguna referencia falta,
regístralo sin inventar instrucciones. Revalida hallazgos: el código puede
haber cambiado desde el análisis del 20 de septiembre de 2026.

La raíz no es un repo. iaeva-app y iaeva_landing son repos distintos.
Preserva todos los cambios locales previos. No hagas reset, clean,
reescritura de historia, push, migración de producción o cambio de DNS
sin la autorización que corresponda. Domicita queda fuera del alcance.

Empieza por T00 y continúa implementando las tareas independientes.
No te limites a devolver otro plan. Mantén docs/production/STATUS.md
con estados, pruebas, commits y dependencias. Trabaja en entregas
pequeñas verificables, con tests de regresión de los defectos relevantes.
No rebajes tests, permisos ni validaciones para conseguir una suite verde.

Mantén exclusivamente WhatsApp oficial con las integraciones existentes.
No añadas proveedores/API, WAHA, Evolution, Baileys ni experimentos de
sesiones Web/QR no oficiales, aunque el análisis histórico los proponga.
Implementa pendientes con responsable, handoff aceptado, tres seguimientos,
lista de espera, conocimiento revisado, localización, resultados medibles
y salud accionable según T36–T44. Reutiliza dominio, outbox y agenda;
registra licencia y origen de cualquier código copiado de Deskcomm.
Implementa la página /dashboard/inbox: historial IA en tiempo real, agentes
humanos, respuesta oficial, asignación, notas privadas, adjuntos y contexto.
Adapta componentes React seleccionados de Deskcomm; Chatwoot es referencia
funcional, no un servicio a instalar ni código Enterprise autorizado.

Mantén el propósito administrativo: agenda y recepción, sin diagnóstico,
prescripción ni triaje clínico. La política y las autorizaciones viven en
servidor; el LLM no decide permisos, plan, precio o disponibilidad.

Implementa perfiles por país/región/idioma y preferencias de persona:
tono, tú/usted/vos, formatos, vocabulario, comprensión de audio y voz
sintética con acento realmente validado. No impongas estereotipos ni
infieras identidad por acento. No confundas locale con jurisdicción.

Todos los mercados empiezan cerrados a activación comercial. Completa
los controles técnicos y prepara los dossiers nacionales usando fuentes
oficiales vigentes. No declares cumplimiento jurídico por haber redactado
un aviso ni firmes aprobaciones como si fueras asesor local. No uses una
ley propuesta como vigente y no supongas que todo el Caribe comparte
regulación. Documenta revisiones de salud, IA, privacidad, transferencias,
menores, marketing y requisitos de proveedores por alcance.

Si faltan decisiones comerciales, usa únicamente los defaults de staging
del plan maestro. Si faltan contratos, credenciales o validación jurídica,
termina el trabajo técnico independiente y deja cerrada la función
afectada. Pide solo el dato o intervención concretos que desbloqueen
la siguiente operación; no solicites autorización repetida para trabajo
local reversible ya dentro del alcance.

No uses datos reales de pacientes en tests, demos, evals o entrenamiento.
No envíes mensajes a personas ni realices cobros live como prueba.
Sandbox propio y destinatarios de prueba controlados para integraciones.
No imprimas secretos. Comprueba aislamiento antes de toda operación externa.

Al terminar cada entrega informa qué cambió, qué verificaste, resultados
exactos y limitaciones. Para declarar una versión preparada, cumple
G0–G6 incluyendo los criterios ampliados de T36–T49; para habilitar un mercado, además G7 con evidencias y aprobación
competente. No prometas que todos los países están listos si faltan dossiers.

Prepara release y rollback completos antes de solicitar la autorización
final de publicación. Devuelve matriz por mercado/idioma/función y lista
concreta de intervenciones externas restantes, sin ocultarlas como éxito.
```

## Prompt para reanudar una sesión

```text
Retoma el plan de producción internacional de IAEVA desde
docs/production/STATUS.md. Revisa los cambios desde el último commit
registrado y el paquete docs/superpowers/plans/2026-09-20-produccion-internacional/.
No repitas trabajo ya verificado salvo cambios relevantes. Ejecuta la
siguiente tarea desbloqueada, conserva las restricciones de aislamiento
y registra pruebas, evidencias y dependencias. No equipares pendiente
jurídico con aprobación ni amplíes mercados/funciones automáticamente.
```

## Prompt para revisión previa a release

```text
Actúa como revisor de la release IAEVA. Contrasta código, CI y evidencia
contra G0–G7 y la matriz de tests de 05-VALIDACION-Y-OPERACION.md.
Busca especialmente fallos entre tenants, bypass de planes/cuotas,
reservas concurrentes, falsos consentimientos/borrados, prompt injection,
retención/transferencias y países o voces activados sin aprobación.
No cambies alcance para cerrar hallazgos. Devuelve bloqueadores con
archivo, reproducción, impacto y evidencia necesaria para cerrarlos.
```
