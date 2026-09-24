# Cumplimiento, IA y habilitación por jurisdicción

Fecha de investigación: **20 de septiembre de 2026**. Documento de preparación técnica y jurídica, no dictamen ni certificación. La revisión competente debe confirmar aplicabilidad, texto consolidado, vigencia, transitorios y hechos del negocio antes de usar datos reales. Una búsqueda sin resultados no demuestra que no exista regulación.

## 1. Cómo leer la matriz

- **Base localizada:** se encontró una fuente oficial relevante; no significa revisión exhaustiva ni aprobación del país.
- **Investigación local requerida:** faltan fuentes/alcance suficientes para concluir. País cerrado a alta comercial hasta completar dossier.
- **Transición:** norma publicada o índice oficial encontrado con vigencia/calendario que exige confirmación. No confundir sanción, publicación y aplicación.
- **Aprobado:** reservado al proceso T32/T34; ningún país recibe aquí ese estado.

Todos los países tienen `status=research_required` inicialmente. En la matriz, las pistas regulatorias son puntos de partida; cada dossier debe investigar además normas sanitarias, secreto profesional, menores, consumo, comunicaciones, seguridad, transferencias y obligaciones específicas de IA. Los proyectos de ley se registran como seguimiento, no como ley vigente.

## 2. Obligaciones comunes convertidas en controles

Los siguientes son requisitos propuestos de diseño; su fundamento y exigencia legal exacta se especifican en cada dossier.

| Control | Implementación | Evidencia |
|---|---|---|
| Transparencia IA | Aviso claro antes/al inicio de interacción; identidad de clínica; humano accesible | Capturas por idioma y prueba de primer contacto |
| Finalidad limitada | Solo recepción/agenda; herramientas no clínicas | Clasificación de producto y evals adversariales |
| Responsabilidades | Clínica/IAEVA/proveedor según actividad real, contratos y subencargados | ROPA y DPA revisados |
| Datos sensibles | Minimización, base aplicable y excepción/categoría específica para salud | Dossier y mapa de datos |
| Consentimientos | Separar bases legales, preferencias y opt-in por finalidad/canal | Historial versionado y prueba de revocación |
| Derechos | Identidad proporcionada, reloj legal, export/borrado y excepciones justificadas | Solicitudes completas end-to-end |
| Transferencias | Proveedor, región, acceso remoto, mecanismos aplicables y medidas | Registro de transferencias, contratos y configuración |
| Seguridad | Aislamiento, cifrado, mínimo privilegio, auditoría y restauración | Pruebas negativas y simulacro |
| Gobernanza IA | Registro de modelo/prompt/voz, evaluaciones, revisión humana y formación | Historial de cambios y asistencia a formación |
| Menores | Ruta por edad/representación según país y función; mínima recopilación | Casos de tutor, acceso y privacidad revisados |
| Publicidad | Promesas verificables, marketing separado y baja sencilla | Revisión de landing y pruebas de tracking/opt-out |
| Incidentes | Plazos por obligación/rol, no reloj universal | Ejercicio con asesoría y contactos correctos |

## 3. España y Unión Europea

**AI Act:** la Comisión sitúa las obligaciones de transparencia del artículo 50 desde el 2 de agosto de 2026 y alfabetización/prohibiciones desde febrero de 2025. Su cronograma actual distingue fechas posteriores para ciertos usos de alto riesgo; no reutilizar sin comprobar el calendario original de 2024. Revisar texto consolidado y régimen transitorio aplicable al producto concreto antes de la release. [Cronograma oficial](https://ai-act-service-desk.ec.europa.eu/en/ai-act/eu-ai-act-implementation-timeline), [directrices de transparencia de julio de 2026](https://digital-strategy.ec.europa.eu/en/library/guidelines-transparency-obligations-providers-and-deployers-ai-systems).

Para IAEVA: registrar papel de proveedor/desplegador, propósito y funciones; informar de IA; evaluar obligaciones aplicables a texto/audio sintéticos y su marcado cuando corresponda; formar operadores; mantener supervisión y evidencia. No asumir obligaciones de fabricante de modelo general por usar una API, ni asumir que el proveedor de API absorbe las obligaciones propias.

**RGPD:** documentar bases del artículo 6 y condición aplicable del 9 cuando haya datos de salud; contratos de encargo, seguridad, derechos, evaluación de impacto y transferencias según los artículos pertinentes. La respuesta a derechos usa **un mes**, no un fijo de 30 días; las extensiones requieren condiciones y comunicación. El aviso de brecha a autoridad tiene reglas de riesgo y, cuando procede, plazo de 72 horas para responsable; el encargado informa sin dilación indebida. No aplicar el mismo plazo a todos los países. [Texto del RGPD](https://eur-lex.europa.eu/legal-content/EN/ALL/?uri=celex%3A32016R0679).

IAEVA puede ser encargado respecto de pacientes y responsable de sus cuentas/facturación; usos propios de datos o entrenamiento pueden cambiar esa relación. Resolverlo por actividad. Un recordatorio de cita puede revelar salud aun sin diagnóstico. La obligación de DPO debe evaluarse para IAEVA y para cada cliente, incluida la regla española de centros sanitarios y sus excepciones; no presumir obligación idéntica para todo autónomo. [LOPDGDD, artículo 34](https://www.boe.es/buscar/act.php?id=BOE-A-2018-16673&lang=es&p=&tn=1).

Revisar cookies y comunicaciones comerciales bajo LSSI, con distinción entre marketing y mensajes operativos; la aceptación del contrato no autoriza toda promoción. [LSSI](https://www.boe.es/buscar/act.php?id=BOE-A-2002-13758&p=20241224&tn=0). Evaluar LOPDGDD, secreto sanitario, normativa de consumidores/accesibilidad y facturación según actividad real; no trasladar automáticamente conservación de historia clínica a un chat administrativo.

**Clasificación sanitaria:** fijar finalidad y claims antes de clasificar. Agenda administrativa no permite afirmar por sí sola una exención; diagnóstico, decisión terapéutica o triaje pueden alterar evaluación de software sanitario y de IA. Solicitar revisión con criterios aplicables y conservar razonamiento. [Guía europea MDCG 2019-11 rev.1](https://health.ec.europa.eu/latest-updates/update-mdcg-2019-11-rev1-qualification-and-classification-software-regulation-eu-2017745-and-2025-06-17_en?prefLang=es).

Herramientas/guías útiles para EIPD y gestión del tratamiento, no certificaciones: [AEPD, innovación y tecnología](https://www.aepd.es/areas-de-actuacion/innovacion-y-tecnologia), [Evalúa-Riesgo](https://evalua-riesgo.aepd.es/).

## 4. Países soberanos y España: cobertura explícita

La lista incluye Centroamérica, Sudamérica y países caribeños aunque no sean hispanohablantes. Cada fila necesita expediente independiente y revalidación antes de lanzamiento.

| Código / mercado | Base o pista oficial localizada | Trabajo específico antes de habilitar |
|---|---|---|
| ES España | RGPD, LOPDGDD, AI Act y LSSI, fuentes arriba | EIPD/riesgo, clasificación, DPO cuando proceda, transferencias y transparencia |
| MX México | [LFPDPPP de 2025 y reformas, Cámara](https://www.diputados.gob.mx/LeyesBiblio/pdf/LFPDPPP.pdf) | No usar ley de 2010 abrogada; autoridad vigente, datos sensibles, avisos, ARCO, transferencias, salud y normas IA actuales |
| GT Guatemala | Investigación local requerida | Constitución/habeas data, salud, consumidor, comunicaciones y nuevas normas de datos/IA; localizar texto vigente y autoridad |
| BZ Belice | [Data Protection Act 45/2021](https://www.nationalassembly.gov.bz/wp-content/uploads/2021/12/Act-No-45-of-2021-Data-Protection-Act.pdf) | Vigencia por disposiciones, transferencias, salud, derechos y régimen institucional; ES/EN separados |
| HN Honduras | Investigación local requerida | Privacidad constitucional, normativa sanitaria, datos, ciberseguridad, comunicaciones e IA vigente |
| SV El Salvador | [Datos, anuncio legislativo 2024](https://www.asamblea.gob.sv/node/13376); [Ley de Fomento a IA, decreto 234](https://www.asamblea.gob.sv/leyes-y-decretos/view/6137) | Obtener textos consolidados, reglamentos y reformas de IA/datos; no usar anuncios como único sustento operativo |
| NI Nicaragua | [Ley 787](https://legislacion.asamblea.gob.ni/normaweb.nsf/9e314815a08d4a6206257265005d21f9/e5d37e9b4827fc06062579ed0076ce1d) | Reglamento, autoridad/plazos vigentes, transferencias, salud y servicios/proveedores disponibles |
| CR Costa Rica | [Ley 8968, PGR](https://www.pgrweb.go.cr/DOCS/NORMAS/1/VIGENTE/L/2010-2019/2010-2014/2011/1153F/DCEF7.HTML) | Reglamento, PRODHAB, registros aplicables, datos sensibles y transferencias; verificar cambios IA |
| PA Panamá | [Ley 81 y derechos, ANTAI](https://www.antai.gob.pa/preguntas-frecuentes-proteccion-de-datos-personales/); [reglamentación](https://antai.gob.pa/reglamentacion-de-la-ley-n-81-de-proteccion-de-datos-personales/) | Dossier Ley 81/Decreto 285, roles, autorizaciones, seguridad, transferencias y salud |
| CO Colombia | [Circular SIC 002/2024 sobre datos en IA](https://sedeelectronica.sic.gov.co/transparencia/normativa/circular-externa-2-de-2024-de-la-superintendencia-de-industria-y-comercio-lineamientos-sobre-el-tratamiento-de-datos) | Incorporar Ley 1581 y reglamentación consolidada, responsabilidad demostrada, autorización/datos sensibles, transmisión vs transferencia y RNBD cuando proceda |
| VE Venezuela | Investigación local requerida | Privacidad/habeas data, salud y secreto, normas sectoriales/IA, mecanismos de pago y restricciones legales/proveedores |
| GY Guyana | [Data Protection Act 18/2023](https://parliament.gov.gy/publications/acts-of-parliament/dataprotectionact18of2023) | El texto remite commencement a orden: confirmar disposiciones efectivamente aplicables, salud/transferencias y autoridad |
| SR Surinam | Investigación local requerida | Texto de datos/IA vigente, salud, transferencias y condiciones de contratación; NL y otros idiomas no equivalen a ley neerlandesa |
| EC Ecuador | [Registro oficial de resoluciones SPDP](https://spdp.gob.ec/resoluciones2/) | LOPDP/reglamento, norma IA 2026-0009-R y revisión de la reforma 2026-0037-R listada; confirmar fecha, texto consolidado y alcance antes de codificar |
| PE Perú | [DS 115-2025-PCM, reglamento Ley 31814](https://www.gob.pe/institucion/pcm/normas-legales/7133522-115-2025-pcm); [reglamento datos DS 016-2024-JUS](https://www.gob.pe/institucion/minjus/noticias/1067368-ejecutivo-aprueba-nuevo-reglamento-de-la-ley-de-proteccion-de-datos-personales) | Clasificación de IA, transparencia/riesgo, Ley 29733, obligaciones progresivas, datos sensibles, registros y transferencias |
| BO Bolivia | Investigación local requerida | Privacidad constitucional, telecomunicaciones, salud, datos/IA sectorial y alcance territorial; no marcar «sin regulación» |
| BR Brasil | [LGPD consolidada](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709compilado.htm); [ANPD Resolución 19/2024](https://www.gov.br/anpd/pt-br/acesso-a-informacao/institucional/atos-normativos/regulamentacoes_anpd/resolucao-cd-anpd-no-19-de-23-de-agosto-de-2024) | Base para datos sensibles, encargado/operador, incidentes, derechos, menores, transferencias conforme ANPD; verificar legislación IA sancionada, no confundir PL con ley |
| PY Paraguay | [Ley 7593/2025, BACN](https://www.bacn.gov.py/leyes-paraguayas/12924/ley-n-75932025-de-proteccion-de-datos-personales-en-la-republica-del-paraguay) | Confirmar vigencia diferida y transitorios, reglamentación/autoridad y coexistencia normativa; el texto completo no pudo recuperarse en esta sesión |
| CL Chile | [Ley 19.628 y cambios de 21.719](https://www.bcn.cl/leychile/Navegar?dt=open&idLey=19628) | Diseñar transición a 1 diciembre 2026 según BCN; confirmar texto/obligaciones aplicables al lanzamiento, autoridad, salud y transferencias |
| AR Argentina | [Ley 25.326, texto oficial](https://www.argentina.gob.ar/normativa/nacional/64790/texto) | Revisar consolidado/reglamento/AAIP, datos sensibles, registros y transferencias, salud y cambios de IA; guías no equivalen a ley |
| UY Uruguay | [Ley 18.331, fuente oficial](https://www.gub.uy/ministerio-economia-finanzas/institucional/normativa/ley-n-18331-fecha-18082008-ley-proteccion-datos-personales) | Reglamentos/modificaciones, URCDP, registros, evaluación de impacto, responsable de datos e incidentes según alcance |
| CU Cuba | Investigación local requerida | Localizar Ley 149/2022 y desarrollo vigente en Gaceta; salud, transferencias, disponibilidad contractual y restricciones de proveedores/comercio |
| DO República Dominicana | [Ley 172-13, publicación INDOTEL](https://indotel.gob.do/wp-content/uploads/2025/04/Ley-172-13-Sobre-proteccion-de-Datos-personales.pdf) | Alcance general/sectorial, derechos, salud, autoridad competente y transferencias; no importar mecánicamente reglas españolas |
| HT Haití | Investigación local requerida | Privacidad, comunicaciones, salud, IA/datos vigentes, transferencia y operación; revisión HT/FR y capacidad real de soporte |
| JM Jamaica | [Obligaciones de responsables, OIC](https://oic.gov.jm/content/what-are-obligations-data-controllers) | Data Protection Act 2020, registro, DPO cuando proceda, transferencias y evaluación/seguridad; confirmar obligaciones por rol |
| BS Bahamas | [Índice de leyes, ley 2003](https://laws.bahamas.gov.bs/cms/legislation/index/by-category.html); [ley 2025 listada «not in force»](https://laws.bahamas.gov.bs/cms/legislation/acts_only/not-in-force.html) | Confirmar transición y commencement antes de lanzamiento; no asumir ley nueva operativa por estar publicada |
| BB Barbados | [Expediente legislativo oficial 2019](https://www.barbadosparliament.com/bills/details/417) | Recuperar Act final, commencement y reglamentos; el expediente del Bill no basta para fijar plazos/controlador |
| TT Trinidad y Tobago | [Data Protection Act cap.22:04](https://agla.gov.tt/downloads/laws/22.04.pdf) | Copia localizada antigua: confirmar proclamaciones y partes vigentes, cambios posteriores, salud/transferencias |
| AG Antigua y Barbuda | Investigación local requerida | Localizar ley de datos/IA, reglamentos/commencement, registros y salud; expediente separado de otras islas |
| DM Dominica | Investigación local requerida | Marco vigente de privacidad/datos/IA y salud; no confundir con DO |
| GD Granada | Investigación local requerida | Marco actual, entrada en vigor y requisitos de salud/transferencias/IA |
| KN San Cristóbal y Nieves | Investigación local requerida | Marco federal/local aplicable, privacidad/datos/IA y salud; soporte por isla |
| LC Santa Lucía | Investigación local requerida | Ley y commencement por disposiciones, autoridad, privacidad/IA y salud |
| VC San Vicente y las Granadinas | Investigación local requerida | Texto vigente y reglamentos, salud, datos/IA, transferencias y comunicaciones |

## 5. Territorios: expedientes separados

No asignar automáticamente RGPD/UK GDPR por vínculo histórico o idioma. Confirmar aplicación directa, extensión local, transferencias y norma sanitaria correspondiente.

| Código de mercado | Territorio | Evaluación requerida |
|---|---|---|
| PR | Puerto Rico | Normas locales y federales aplicables; HIPAA según covered entity/business associate y tratamiento, protección del consumidor, brechas y pagos |
| VI | Islas Vírgenes de EE. UU. | Dossier propio USVI, normas federales/locales y alcance HIPAA; no heredar aprobación PR |
| GP | Guadalupe | Francia/UE y particularidades territoriales/sanitarias; expediente y FR/cultura local |
| MQ | Martinica | Francia/UE y salud, proveedores y transferencias; expediente independiente |
| GF | Guayana Francesa | Francia/UE y salud; atender realidad multilingüe y ubicación continental |
| MF | San Martín, parte francesa | Aplicabilidad Francia/UE concreta; no mezclar con Sint Maarten |
| BL | San Bartolomé | Régimen territorial diferenciado y extensión de reglas francesas; no afirmar aplicación UE idéntica |
| AW | Aruba | Normativa propia, salud/transferencias y supervisión; NL/PAP no determinan RGPD |
| CW | Curazao | Normativa propia, privacidad/IA y salud; PAP/NL/ES/EN según necesidad |
| SX | Sint Maarten | Normativa propia y soporte EN/NL; distinto de MF |
| BQ-BO | Bonaire | Código de mercado interno; país ISO BQ; régimen BES específico |
| BQ-SA | Saba | Código interno; BQ; verificar régimen BES y canales/idioma propios |
| BQ-SE | San Eustaquio | Código interno; BQ; expediente de alcance/operación propio |
| AI | Anguila | Ley territorial, transferencias, salud; no asumir UK GDPR |
| VG | Islas Vírgenes Británicas | Ley territorial de datos y commencement, salud/IA y transferencias |
| KY | Islas Caimán | Ley y regulación local, transferencias/autoridad, salud/IA |
| MS | Montserrat | Marco territorial vigente, salud/datos/IA y proveedor |
| TC | Islas Turcas y Caicos | Marco territorial vigente, commencement/autoridad, salud/datos/IA |
| BM | Bermudas | Extensión comercial atlántica opcional, no Caribe geográfico; régimen propio de privacidad, salud y proveedores |

Para ultramar francés, consultar distinciones de [CNIL sobre RGPD y ultramar](https://www.cnil.fr/fr/loi-informatique-et-libertes-et-rgpd-ce-qui-change-pour-loutre-mer) y [ley Informatique et Libertés](https://www.cnil.fr/fr/le-cadre-national/la-loi-informatique-et-libertes). Estas fuentes no sustituyen la evaluación sanitaria/IA específica de cada territorio.

**HIPAA en PR/VI:** cuando aplique a la actividad, un proveedor cloud que maneje ePHI requiere obligaciones/contrato de business associate y medidas pertinentes; el cifrado por sí solo no elimina el análisis. [HHS, cloud computing](https://www.hhs.gov/hipaa/for-professionals/special-topics/health-information-technology/cloud-computing/index.html). Verificar cada subproveedor y canal, incluyendo mensajería, no solo DB. [Supabase exige BAA/add-on para proyectos PHI](https://supabase.com/docs/guides/platform/hipaa-projects). Si un proveedor/canal no satisface condiciones, no procesar PHI por él; una cita identificable puede ser PHI según contexto. Usar alternativa aprobada, no etiquetar datos sanitarios como «administrativos» para eludir el requisito.

## 6. Política contractual de WhatsApp y proveedores

Meta exige permisos apropiados para contactar, respetar bajas y usar plantillas aprobadas fuera de la ventana de servicio aplicable. Su política restringe usos de información de salud cuando el canal no cumple requisitos normativos pertinentes y requiere vías claras de escalado en automatización. Validar política vigente y elegibilidad del caso sanitario/vertical antes de activar cada cuenta. [WhatsApp Business Messaging Policy](https://business.whatsapp.com/policy).

Revisar condiciones actuales sobre proveedores de IA/uso general: documentar que IAEVA es una solución de negocio específica y confirmar que el uso está permitido; no asumir que una integración existente garantiza elegibilidad futura. Registrar fecha de revisión y responsable.

API de IA/ASR/TTS: revisar términos del producto contratado, retención por endpoint, uso para entrenamiento, localización efectiva, borrado, logs de abuso y subencargados. Algunas configuraciones de retención/residencia requieren condiciones adicionales. [Controles de datos de OpenAI API](https://platform.openai.com/docs/models/default-usage-policies-by-endpoint). No equiparar «no entrenar» a «no almacenar» ni «datos cifrados» a anonimización.

## 7. Dossier obligatorio por mercado

Crear `docs/compliance/markets/<market>.md` con campos y evidencias reales:

1. Fecha, autor, revisor competente, entidad vendedora y rol por tratamiento.
2. Fuentes primarias: título, artículo, URL, fecha de publicación, fecha efectiva, versión, consulta y nivel de certeza. Distinguir ley, reglamento, circular vinculante, guía y proyecto.
3. Hechos de aplicabilidad territorial y sectorial; establecimientos/sedes/clientes/pacientes afectados, sin recoger datos innecesarios.
4. Finalidad y clasificación IA/sanitaria por función y riesgo; incluir voz/transcripción y cualquier cambio de claims.
5. Base de cada finalidad, reglas de salud y menores, información al interesado y pruebas de autorización cuando corresponda.
6. Plazos de derechos/brechas/retención exactos, tipo de día/mes, evento que inicia cómputo, extensiones y autoridad competente. **No rellenar plazos no verificados con un default RGPD.**
7. Registro de actividades y evaluación de impacto/riesgos; representante, DPO y registros/notificaciones si aplican, con constancias.
8. DPA y subencargados aprobados; países de alojamiento/acceso y mecanismo de transferencia por relación y flujo.
9. Condiciones de salud/profesionales, grabación/audio/voz sintética, publicidad y comunicaciones. Números de emergencia y escalado validados sin convertir bot en servicio de emergencias.
10. Contratos B2B, facturación/impuestos, política de baja/export, disponibilidad y soporte local; revisar restricciones de proveedores y comercio cuando corresponda.
11. IDs de controles técnicos/pruebas, versiones de textos/idiomas/voz y hallazgos abiertos con responsables.
12. Decisión `research_required|legal_review|technical_validation|pilot_approved|production_approved|suspended`, alcance, firma externa, condiciones y próxima revisión.

## 8. Evidencia mínima para activar un país

- [ ] Dossier completo, sin asumir inexistencia de ley por búsqueda fallida.
- [ ] Revisión jurídica del alcance por profesional competente y evaluación clínica de los límites.
- [ ] Contratos/proveedores/transferencias documentados y funciones regionales compatibles.
- [ ] Avisos, consentimiento y derechos en idiomas aprobados; pruebas de plazos con calendario real.
- [ ] Perfil cultural y voz (si activa) validados; fallback explícito sin falsa publicidad.
- [ ] Personal formado, canal humano operativo, recursos de urgencia verificados.
- [ ] Pruebas técnicas, piloto y acta G7 del alcance exacto.

## 9. Registro de cambios normativos

Mantener `docs/production/REGULATORY-CALENDAR.md`: fuente, cambio, estado legislativo, vigencia, mercados/controles afectados, propietario, fecha de siguiente revisión y acción. Revisión inicial a menos de 30 días del lanzamiento como objetivo interno; volver a revisar antes si cambia proveedor/finalidad o aparece norma relevante. Revisión mensual posterior y alerta de caducidad de evidencias.

Fechas a comprobar prioritariamente: calendario AI Act consolidado y transitorios de contenido sintético; Chile 1 diciembre 2026; fases de obligaciones en Perú; transitorios Paraguay; commencement Bahamas/Guyana y territorios; resoluciones/reformas Ecuador y El Salvador. El código no debe contener afirmaciones permanentes de «país sin ley IA».

## 10. Lo que este documento no afirma

No se ha realizado un dictamen completo para 53 mercados, ni verificado una por una todas las gacetas/decisiones sectoriales. Algunas fuentes son índices, anuncios o copias antiguas y se señala expresamente dónde falta consolidación. Todos esos mercados están contemplados en el proceso, pero **ninguno está jurídicamente aprobado por esta investigación**. Este es el mecanismo para conseguir y demostrar cumplimiento por país sin inventarlo.

## Alcance añadido a revisar por mercado

T32 debe cubrir finalidad/base de cada seguimiento, límites de contacto, lista de espera, datos de casos y handoffs, retención de eventos y fuente de conocimiento. No equiparar solicitud de cita con consentimiento comercial ni usar conversaciones sanitarias para aprendizaje. Mantener únicamente WhatsApp oficial existente: se excluyen conectores/API adicionales y sesiones no oficiales. Las revisiones anteriores no aprueban automáticamente las nuevas funciones T36–T44.
