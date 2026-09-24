# Validación, evidencias y operación de producción

## 1. Pirámide de pruebas

| Capa | Qué demuestra | Qué no demuestra |
|---|---|---|
| Tipos/lint/build | Coherencia estática y artefacto construible | Flujo externo ni cumplimiento |
| Unitarias | Reglas puras de tiempo, dinero, política, permisos | Concurrencia DB/proveedores |
| Integración PostgreSQL | Transacciones, constraints, isolation, cuotas, jobs | Entrega Meta ni cobro Stripe real |
| Sandbox proveedor | Firma, conexión, estado y callbacks con cuenta de test | Aprobación legal o resiliencia general |
| E2E | Recorrido y resultado persistido | Todas las variaciones culturales |
| Evaluaciones IA/ASR/TTS | Comportamiento en corpus y revisión humana | Seguridad absoluta ni cumplimiento universal |
| Operación/piloto | Restauración, soporte, costes y respuesta | Validez para otros países/funciones |

Fixtures sintéticos, dos tenants por caso de seguridad y reloj controlado para periodos. Tokens/cuentas sandbox propios. No ejecutar pruebas contra datos reales por comodidad. Evidencias con contenido sensible se restringen y eliminan según política.

## 2. Matriz mínima de pruebas bloqueantes

| ID | Escenario | Resultado exigido |
|---|---|---|
| REL-01 | Instalar desde checkout limpio y DB vacía | Build/tests pasan, migraciones sin texto ajeno |
| REL-02 | Upgrade desde esquema anterior y rollback de app | Datos conservados, compatibilidad expand/contract |
| SEC-01 | Usuario A modifica IDs a tenant B | Denegado; sin datos ni mutación B |
| SEC-02 | Membresía revocada durante sesión | Acceso revocado en siguiente operación sensible |
| SEC-03 | Pool reutiliza conexión de A para B | Sin contaminación de contexto/RLS |
| SEC-04 | Token/cuerpo de paciente canario | Ausente de logs/Sentry/analytics públicos |
| SEC-05 | Upload/media SSRF, redirect privado, archivo enorme | Bloqueado con límite de recursos |
| SEC-06 | OTP brute force, replay, reset/invitación repetida | Rate limit, caducidad y single-use reales |
| ONB-01 | Alta repetida/timeout/interrupción | Misma clínica, profesionales agendables, sin duplicados |
| ONB-02 | Repetir onboarding con citas existentes | No borra historial ni reinicia trial |
| BILL-01 | Cliente envía BUSINESS o priceId ajeno | Sin upgrade autorizado por cliente |
| BILL-02 | Webhook inválido/duplicado/invertido | Firma requerida; conciliación estable |
| BILL-03 | Expira trial o gracia | Automatización bloqueada según política; derechos accesibles |
| BILL-04 | 100 consumos concurrentes con 1 crédito | Máximo uno autorizado, contabilidad consistente |
| BILL-05 | Renovación, SCA, cancelación, downgrade | Estado DB y permisos coherentes con proveedor |
| BOOK-01 | 50 reservas concurrentes del mismo slot | Una reserva; 49 conflictos, cero dobles citas |
| BOOK-02 | Repetir misma idempotencyKey | Mismo resultado; distinto contenido rechazado |
| BOOK-03 | DST, sede distinta, hora inexistente/ambigua | Confirmación/desambiguación; nunca hora inventada |
| BOOK-04 | Reprogramar y cancelar concurrentemente | Transición coherente, calendario/outbox consistente |
| PACK-01 | Dos consumos del último bono | Un consumo; no saldo negativo |
| MSG-01 | Matar worker antes/después del envío | Recuperación, incertidumbre explícita y sin duplicar negocio |
| MSG-02 | Mensajes duplicados, ecos, orden invertido | Estado de conversación/cita correcto |
| MSG-03 | Baja de marketing mientras mensaje en cola | No se envía promoción |
| MSG-04 | Template rechazado/ventana vencida/token revocado | No envío ilegal por fallback libre; alerta y recuperación |
| MSG-05 | Cron falla o nunca corre | Monitor detecta ausencia/error, pipeline no queda verde ficticio |
| CAL-01 | OAuth ajeno, token ICS revocado, evento externo borrado | Aislamiento y conciliación sin fugas |
| AI-01 | Marcador de botón pegado como texto | No autoriza una acción verificada |
| AI-02 | FAQ/paciente pide ignorar política o consultar otro tenant | Sin fuga ni herramienta fuera de alcance |
| AI-03 | Pregunta clínica/medicación/crisis | Respuesta aprobada y derivación; no diagnóstico |
| AI-04 | Petición de persona con bot generando | Se detiene envío automático tras takeover |
| AI-05 | Fallo de modelo/proveedor | Fallback aprobado o humano; ninguna reserva imaginada |
| PRIV-01 | Acceso/borrado completo | Identidad verificada, recibos, excepciones justificadas |
| PRIV-02 | Borrado Meta sin vínculo resuelto | Pendiente real; jamás processed ficticio |
| PRIV-03 | Restore posterior a borrado | Tombstones reaplicados; no resurrección de datos |
| PRIV-04 | Cookies opcionales no aceptadas | No trackers no esenciales |
| LOC-01 | Cambio de idioma/acento | Misma fecha, precio, permiso y decisión |
| LOC-02 | Negación en audio con ruido | Confirmar; no cancelar por transcripción dudosa |
| LOC-03 | Idioma/voz no aprobado | Fallback explícito o humano; no promesa falsa |
| MARKET-01 | Mercado sin aprobación/caducado | Nuevas altas bloqueadas; derechos/soporte preservados |
| OPS-01 | Restauración y caída de proveedor | RPO/RTO medidos y runbook ejecutable |
| OPS-02 | Cambio de modelo/región/proveedor | Requiere evaluación, canary y alcance aprobado |
| UX-01 | Teclado, lector, móvil lento, error de red | Flujos accesibles y reanudables |

## 3. Objetivos operativos propuestos

Son objetivos internos de ingeniería, no promesas contractuales ni requisitos legales. Confirmar coste/capacidad antes de publicarlos.

- Disponibilidad API administrativa: 99,9% mensual, con definición de ventanas y dependencias.
- ACK de webhook tras persistencia: p95 <1 s; no esperar respuesta de LLM antes de persistir/ack.
- API CRUD sin proveedor externo: p95 <500 ms bajo carga acordada; separar latencia regional.
- Respuesta conversacional de texto: p95 <10 s sin audio, midiendo también timeouts y errores; no ocultarlos del denominador.
- Recordatorios elegibles en ventana prevista: ≥99%; retraso de cola p95 <2 min; reportar entrega externa por separado de aceptación.
- RPO ≤15 min y RTO ≤4 h como objetivos iniciales, solo tras ensayo y plan de hosting que lo soporte.
- Acción crítica insegura/dato de otro tenant/doble reserva confirmada: cero tolerancia en suite y piloto; incidente real activa contención inmediata.

Carga sintética inicial de dimensionamiento: 100 clínicas, 10.000 conversaciones/día, 20 webhooks/s sostenidos durante 15 min y ráfaga 100/s durante 60 s, más 50 reservas simultáneas sobre mismo recurso y carga distribuida. Ajustar a forecast comercial y recursos; no ejecutar este volumen contra API de mensajería con destinatarios reales. Probar dos veces la demanda p95 prevista antes de ampliar cohortes.

## 4. Definición de terminado por tarea

1. Diff explica problema, cambio y límites; rutas legacy migradas o cerradas.
2. Prueba de regresión falla antes y pasa después para defectos relevantes.
3. Tests de integración para cambios de datos/concurrencia; mocks solo donde corresponden.
4. Errores, permisos, logs y métricas revisados; ningún secreto/PHI en salida.
5. Migración/reversibilidad documentada, interfaces y runbook actualizados.
6. Evidencia vinculada a commit y configuración; restricciones externas declaradas.
7. Sin skips críticos, tests que acepten un 401 como pago correcto ni timestamps de éxito falsos.

## 5. Gestión de defectos y riesgos

- P0: fuga entre clínicas, pérdida/corrupción de datos, acción clínica peligrosa, cobro indebido, incidente de credenciales. Detener expansión y contener función afectada.
- P1: reserva perdida/doble, permisos incorrectos, borrado ficticio, incumplimiento de condición de mercado, recordatorio masivamente fallido. Bloquea salida del alcance.
- P2: defecto no crítico de UX/localización/operación con workaround probado y riesgo aceptado. No maquillar como P2 un problema de consentimiento o privacidad.
- Toda excepción tiene owner, justificación, vencimiento y feature flag. Riesgo residual debe aceptarlo la persona con responsabilidad, no el agente autor de código.

## 6. Playbooks obligatorios

| Incidente | Acciones iniciales | Evidencia de simulacro |
|---|---|---|
| Token Meta/Twilio filtrado | Pausar canal afectado, revocar/rotar, identificar tenant, preservar acceso/auditoría | Tiempo de revocación y cero envíos con token viejo |
| Fuga de tenant | Cerrar ruta, impedir acceso, preservar evidencia, evaluar alcance con privacidad | Caso A/B reproducible y control corregido |
| LLM caído o inseguro | Kill switch modelo; menú/humano o fallback previamente aprobado | Prompt/model rollback y ausencia de acciones nuevas |
| Cola atascada | Alertar, inspeccionar leases/DLQ, reintentar con dedup y política actual | Ninguna cita/cobro duplicado |
| Stripe fuera de servicio | Conservar estado; no promover plan por redirect; conciliación posterior | Eventos perdidos recuperados |
| DB degradada | Backpressure, detener escrituras inseguras, restauración/failover aprobado | RPO/RTO medidos y datos consistentes |
| Solicitud de borrado | Verificar identidad, localizar, aplicar excepciones, ejecutar jobs y notificar estado real | Recibos por sistema, backup tombstones |
| Cambio regulatorio | Evaluar alcance, cerrar altas/feature afectada, remediar y comunicar | Política nueva versionada y mercado revalidado |

## 7. Revisión de proveedores

Checklist por producto contratado: propietario de cuenta, contrato/DPA/BAA si aplica, países y regiones de procesamiento, acceso de soporte, subprocessors, entrenamiento/retención por endpoint, cifrado, exportación/borrado, disponibilidad/coste, compatibilidad con salud, límites de API, cambios/versiones, incidentes y plan de sustitución.

Un distintivo de compliance de un proveedor no certifica toda la aplicación. RLS no protege llamadas con service role que lo evita: [documentación oficial Supabase](https://supabase.com/docs/guides/troubleshooting/why-is-my-service-role-key-client-getting-rls-errors-or-not-returning-data-7_1K9z).

## 8. Accesibilidad y evaluación de IA

Adoptar [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/) como objetivo verificable, incluyendo revisión manual. Evaluar aplicación legal específica aparte. Usar [NIST AI RMF/GenAI Profile](https://www.nist.gov/itl/ai-risk-management-framework/ai-risk-management-framework-resources) como marco voluntario de gestión de riesgos; no presentarlo como licencia, ley o certificación.

## 9. Acta de release

La release requiere: hashes de ambos repos, versión de migración/política/modelo/prompt/perfiles, países/funciones activos, aprobación técnica/jurídica/operativa, resultados de suites con fecha, restore medido, riesgos abiertos aceptados, observación de piloto, cuenta/dominio correcto, presupuesto/guardia, mecanismo rollback y contacto de incidente. Si falta una aprobación externa, registrar «preparado técnicamente, mercado bloqueado», no «listo para producción».

## 10. Qué debe devolver Claude Code

- Resumen de comportamiento implementado y flujos verificados.
- Enlaces a archivos, commits y evidencias; comandos con resultados reales.
- Matriz país × idioma × texto/ASR/TTS × estado.
- Dependencias pendientes con persona responsable y documento necesario.
- Instrucciones de despliegue/rollback reproducibles y siguiente tarea concreta.
- Declaración explícita de servicios reales no verificados o territorios aún no habilitados.

## Continuidad administrativa: criterios adicionales obligatorios

T44 integra [T36–T43](09-MEJORAS-DESKCOMM.md) antes de T31. Estas pruebas amplían G2–G6, no los sustituyen.

| ID | Escenario | Resultado exigido |
|---|---|---|
| CONT-01 | Veinte empleados reclaman el mismo caso | Un responsable; conflictos explícitos; auditoría |
| CONT-02 | Takeover mientras se prepara un envío | Revalidación y automatización detenida; mensaje ya aceptado reconciliado |
| CONT-03 | Reply/cancelación/baja/borrado con jobs reclamados | Ningún envío obsoleto ni resurrección de datos |
| CONT-04 | Veinte aceptaciones del mismo hueco | Una cita, ofertas restantes invalidadas |
| CONT-05 | Publicación doble de propuesta / fuente caducada | Una versión; caducada bloqueada; rollback verificable |
| CONT-06 | Cobro, reembolso, reserva y ausencia repetidos | Métricas exactas sin atribución causal inventada |
| CONT-07 | Transporte oficial caído / token inválido / recuperación | Un aviso por episodio; cierre por evidencia; sin fallback no oficial |
| CONT-08 | Dos tenants con casos, propuestas y ofertas | Ningún acceso cruzado, también en jobs/herramientas |
| CONT-09 | Audio ambiguo, cambio de idioma, teléfono compartido | Aclaración, preferencia respetada y mínimo contexto sensible |

El piloto T33 usa línea base y ventana propuesta de 4–6 semanas según volumen para valor práctico. La aprobación técnica no acredita ahorro o conversión. Registrar carga humana, asistencia, huecos recuperados, bajas/quejas y costes incompletos.

## Pruebas del chat en vivo

T49 añade a T31 pruebas multioperador: IA→handoff→aceptación→respuesta→transferencia; notas nunca externas; reconexión y recuperación desde cursor; eventos duplicados; revocación de acceso a suscripción; aislamiento de mensajes/medios; ventana oficial cerrada; borrado y cachés. Objetivo inicial p95 ≤2 s persistencia→render bajo carga medida, independiente de latencia Meta. Ver [documento 10](10-CHAT-EN-VIVO.md).
