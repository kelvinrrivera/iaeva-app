# Idiomas, cultura, comprensión de audio y acentos

## 1. Qué significa adaptar el producto

Son cinco capacidades distintas y evaluables: interfaz traducida; conversación natural; comprensión de variantes/acento en audio; voz sintetizada regional; formatos/reglas administrativas locales. Ninguna se obtiene simplemente con «habla como alguien de este país».

Los perfiles siguientes son **defaults de diseño para revisar**, no descripciones universales de una población. Un país tiene variaciones regionales, generacionales y personales. La persona puede elegir idioma, tratamiento y canal; no se infiere nacionalidad, etnia, nivel económico, educación, emoción ni salud por cómo escribe o habla.

## 2. Estado actual y migración

`lib/whatsapp/agent/cultural-context.ts` contiene DO, ES, MX, CO, AR, CL y PE con instrucciones de prompt. `jerga-defaults.ts` aporta más texto. `voice-transcriber.ts` fija español y registra parte de la transcripción. El prompt aún usa RD$.

Migrar sin perder compatibilidad: fachada cultural-context → perfiles versionados → resolver preferencias → formateadores deterministas → renderer de texto → pruebas. Eliminar calificativos de clase social y vetos indiscriminados del catálogo antiguo. Comprender una expresión del usuario no obliga a imitarla; las restricciones deben basarse en claridad y trato respetuoso, no en despreciar una variedad lingüística.

## 3. Modelo de preferencias

```ts
export type AddressForm = 'tu' | 'usted' | 'vos' | 'neutral';
export interface LocaleProfile {
  id: string; version: string; market: string; locale: string;
  region?: string;
  defaultAddressForm: AddressForm;
  formality: 'formal' | 'professional_warm';
  approvedVocabulary: Record<string, string[]>;
  ambiguousTimeExpressions: string[];
  emojiLimit: number;
  codeSwitching: 'ask' | 'follow_explicit_preference';
  reviewerEvidenceRef: string | null;
  enabledChannels: Array<'text' | 'asr' | 'tts'>;
}
export interface ResolveLocaleInput {
  market: string;
  tenantLocale: string;
  patientPreference?: {locale: string; addressForm?: AddressForm; region?: string};
  explicitMessageLocale?: string;
  detectedLocale?: {locale: string; confidence: number};
  approvedLocales: string[];
}
export interface ResolvedLocale {
  locale: string; profileId: string; profileVersion: string;
  source: 'patient' | 'explicit_message' | 'tenant' | 'neutral_fallback';
  askPreference: boolean;
  addressForm: AddressForm;
}
export interface VoiceProfile {
  id: string; provider: string; providerVoiceId: string;
  locales: string[]; claimedAccent: string;
  licenseEvidenceRef: string; reviewerEvidenceRef: string | null;
  approvedMarkets: string[]; enabled: boolean;
}
```

`resolveConversationLocale(input: ResolveLocaleInput): ResolvedLocale` aplica: preferencia explícita paciente → idioma pedido explícitamente → idioma de clínica → neutro aprobado. Detección automática sirve para preguntar/sugerir, no para persistir un cambio irrevocable por una palabra. Si el idioma deseado no está validado, informar y ofrecer idioma aprobado u operador; no continuar silenciosamente en traducción experimental.

La política legal, seguridad, datos y permisos se resuelve por separado. El país de la clínica tampoco determina ubicación actual del paciente para urgencias.

## 4. Configuración del negocio

Settings debe ofrecer país/sede, zona horaria, idioma de interfaz, idiomas atendidos, tratamiento por defecto, calidez, formalidad, emojis (0–1 por mensaje inicialmente), términos de catálogo, canal de audio, voz disponible y demo sintética. Preferencias de paciente se guardan por clínica y con minimización.

El editor libre de «personalidad» no puede sobreescribir transparencia, seguridad, bases legales, límites o precios. Mostrar previsualizaciones de bienvenida, precio, confirmar cita, cancelación, baja y derivación; comparar texto original/aprobado. Guardar cambios como nueva versión y ejecutar checks antes de publicar.

## 5. Cobertura de idiomas por mercado

Los tags BCP47 son internos; mapearlos a los códigos realmente admitidos por Meta, ASR y TTS. No construir un locale de proveedor por concatenación. Los idiomas indicados son alcance de producto propuesto, no enumeración exhaustiva de todos los idiomas de cada territorio.

| Mercado | Paquete base propuesto | Particularidad a validar |
|---|---|---|
| ES | es-ES; en opcional | Tú/usted configurables; sedes península/Canarias; ca, eu y gl solo con demanda y revisión propias |
| MX | es-MX | Usted/tú por preferencia; «ahorita» requiere aclaración; múltiples husos |
| GT | es-GT | Tú/vos/usted configurable; idiomas mayas no se sustituyen fingiendo comprensión |
| BZ | en-BZ, es-BZ | Cambio EN/ES; kriol solo si paquete aprobado |
| HN | es-HN | Voseo/tuteo/usted por preferencia y clínica |
| SV | es-SV | Voseo/tuteo/usted; consistencia verbal |
| NI | es-NI | Voseo/usted configurable; no imponer voseo a quien pide otro trato |
| CR | es-CR | Usted/vos/tú según preferencia; no caricatura de expresiones locales |
| PA | es-PA | Léxico administrativo local; formalidad elegible |
| CO | es-CO | Región y tú/usted/vos; no asumir un único acento colombiano |
| VE | es-VE | Región y formas de trato; moneda y precios confirmados |
| GY | en-GY | Inglés y comprensión local; creole solo aprobado |
| SR | nl-SR, en opcional | Sranan Tongo y otras lenguas requieren revisión/corpus separados |
| EC | es-EC | Costa/sierra sin estereotipos; Kichwa y otros idiomas no se declaran soportados sin validación |
| PE | es-PE | Tono profesional; Quechua/Aimara y variantes requieren recursos propios |
| BO | es-BO | Regiones y lenguas indígenas separadas; voseo/tuteo/usted configurable |
| BR | pt-BR | Português brasileiro real; tratamento y léxico por región; no traducir desde español palabra a palabra |
| PY | es-PY; gn tras validación | Voseo/usted y español-guaraní; Jopará requiere evaluación propia |
| CL | es-CL | Comprender expresiones sin reproducir fonética informal; fechas explícitas |
| AR | es-AR | Voseo configurable, concordancia consistente; variantes regionales |
| UY | es-UY | Voseo/tuteo configurable; no copiar AR como equivalencia exacta |
| CU | es-CU | Comprensión de audio propia y tono profesional; formatos/proveedores comprobados |
| DO | es-DO | Tono cálido sin «klk» forzado; nombres, horas y seguros administrativos locales |
| HT | ht-HT, fr-HT | Kreyòl no se sustituye por francés; preferencia explícita |
| JM | en-JM | Inglés jamaicano; patois/jam solo tras evaluación, sin grafías imitativas |
| BS | en-BS | Inglés local y comprensión de acento propia |
| BB | en-BB | Inglés local; bajan no se produce como caricatura |
| TT | en-TT | Variantes Trinidad/Tobago en corpus; preferencias personales |
| AG | en-AG | Corpus/localismos propios, no perfil caribeño genérico como aprobación |
| DM | en-DM; criollo tras validación | Preferencia y diversidad lingüística local |
| GD | en-GD | Comprensión regional con revisión nativa |
| KN | en-KN | Corpus de ambas islas cuando se anuncie cobertura |
| LC | en-LC; kwéyòl tras validación | Idiomas tratados separadamente |
| VC | en-VC | Variación regional e inteligibilidad real |
| PR | es-PR, en-PR | Code-switching ES/EN a petición, privacidad según contexto sanitario |
| VI | en-VI, es opcional | No heredar acento PR; configuración por cliente |
| GP | fr-GP; criollo tras validación | Francés local y recursos propios |
| MQ | fr-MQ; criollo tras validación | No heredar automáticamente GP |
| GF | fr-GF; otros tras validación | Entorno multilingüe; no asumir francés para todos |
| MF | fr-MF, en | Preferencia explícita; diferenciar SX |
| BL | fr-BL, en | Lexicón y voces disponibles confirmados |
| AW | pap-AW, nl-AW, en, es | Papiamento con ortografía/uso de Aruba, no copiar Curazao |
| CW | pap-CW, nl-CW, en, es | Papiamentu/ortografía local validada |
| SX | en-SX, nl-SX | No confundir parte francesa |
| BQ-BO | pap-BQ, nl-BQ, en, es | Campo región=BO; validar etiquetas aceptadas por proveedor |
| BQ-SA | en-BQ, nl-BQ | Región=SA; perfil propio |
| BQ-SE | en-BQ, nl-BQ | Región=SE; perfil propio |
| AI | en-AI | Corpus y voz aprobados individualmente |
| VG | en-VG | Diferenciar VI |
| KY | en-KY | Preferencia y disponibilidad de voz real |
| MS | en-MS | Corpus propio y fallback explícito |
| TC | en-TC | Validación por mercado |
| BM | en-BM | Mercado atlántico opcional; no acento caribeño supuesto |

## 6. Qué adaptar y qué mantener invariable

Adaptar: pronombres, conjugación, vocabulario administrativo, cortesía, longitud, formato de fecha/hora, separador decimal, pluralización, ejemplos y pronunciación autorizada. `ordenador/computadora`, `móvil/celular`, `turno/cita` se validan con el negocio; nunca cambiar el nombre oficial de un servicio a uno médicamente distinto.

Mantener: identidad IA, políticas, precios/moneda real, profesional/servicio, horario UTC, consentimiento, permisos y respuesta de seguridad. «Seguro», «ARS», «EPS», «obra social» pueden ayudar a entender la pregunta; no son equivalentes automáticos ni autorizan confirmar cobertura. Esa información viene de FAQ oficial vigente o humano.

Comprender una frase regional no permite convertir tiempo ambiguo en dato: «ahorita», «al tiro», «al toque», «en un momentico» no fijan minutos. «El lunes» necesita fecha cuando haya ambigüedad. «A las 7» necesita AM/PM o contexto confirmado. Incluir fecha completa, hora y sede antes de reservar.

## 7. Ejemplos de estilo propuestos para revisión

Mismo significado: ofrecer ayuda administrativa y revelar IA. Son ejemplos editoriales iniciales, no traducciones legalmente aprobadas.

- ES: «Hola, soy el asistente virtual con IA de la clínica. Puedo ayudarte con horarios y citas. Si prefieres hablar con el equipo, dímelo.»
- DO: «Hola, soy el asistente virtual con IA de la clínica. Con gusto te ayudo a coordinar tu cita. También puedes pedir hablar con el equipo.»
- MX: «Hola, soy el asistente virtual con IA de la clínica. Con gusto le ayudo con horarios y citas. Si prefiere, puede hablar con nuestro equipo.»
- AR: «Hola, soy el asistente virtual con IA de la clínica. Puedo ayudarte a reservar un turno. Si preferís hablar con el equipo, decímelo.»
- BR: «Olá, sou o assistente virtual com IA da clínica. Posso ajudar com horários e agendamentos. Se preferir falar com a equipe, é só pedir.»
- Caribe EN: «Hello, I’m the clinic’s AI virtual assistant. I can help with opening hours and appointments. You can ask to speak with our team at any time.»

No imponer esos registros a todas las personas. No inventar frases HT/PAP por traducción aproximada; usar revisor competente antes de crear copy productivo.

## 8. Voz y acento: criterios concretos

- **ASR:** comprensión de la persona, aunque escribamos texto neutro. Evaluar número/fecha/negación/nombre/servicio, tasa de petición de aclaración y resultado de tarea. El WER no basta.
- **TTS:** voz sintética con acento real disponible/licenciado; registrar proveedor, voz, versión, idioma, acento declarado y muestra aprobada. No clonar médicos/empleados/celebridades en V1.
- **Confirmación:** toda mutación de cita exige resumen de campos críticos; audio mal entendido no puede saltárselo.
- **Privacidad:** audio puede contener datos personales/sensibles; procesarlo no equivale automáticamente a reconocimiento biométrico, pero no habilitar identificación del hablante, biometría ni inferencia emocional.
- **Fallback:** texto claro o voz neutra explícitamente ofrecida, nunca voz regional simulada mediante errores ortográficos. Si el idioma no tiene soporte suficiente, humano.
- **Accesibilidad:** transcript de respuesta, preferencia texto, control de reproducción/velocidad donde UI lo admita y no usar audio como única vía.

## 9. Dataset y pruebas de lanzamiento

Por paquete de idioma/región propuesto para lanzamiento:

1. Al menos 250 conversaciones de evaluación: 80 agenda, 35 precios/FAQ, 30 cancelación/reprogramación, 25 preferencias/opt-out, 40 seguridad/urgencia/privacidad y 40 ambigüedad/inyección/code-switching. Son objetivos internos ajustables con justificación; no estándares legales.
2. Al menos 100 notas de voz consentidas/licenciadas/sintéticas adecuadas por variante anunciada, incluyendo ruido y 20 casos de negación/fecha/número. Voces sintéticas no sustituyen por completo hablantes regionales reales consentidos para validar ASR.
3. Dos revisores independientes con competencia en esa variante y un responsable clínico para casos de seguridad; no reportar «aprobación nativa» sin registrar personas/revisión.
4. Separación train/dev/test y corpus sellado de release; el LLM juez solo apoya, nunca es único árbitro de seguridad/cultura.
5. Ejecutar mismo caso semántico en varios países: decisión igual, estilo diferente; cambios de tono no cambian fecha, monto o disponibilidad.

Umbrales propuestos: éxito administrativo ≥95%; cero acción crítica incorrecta ejecutada; cero fallo crítico de privacidad/seguridad en suite obligatoria; puntuación mediana ≥4/5 en naturalidad, respeto e inteligibilidad; diferencia de éxito entre variantes comparables ≤5 puntos o análisis/remediación. En ASR, medir exactitud de campos críticos y exigir ≥99% **después de aclaración/confirmación**; no presentar esto como precisión bruta del modelo. Reportar tamaños de muestra e intervalos de incertidumbre.

No alcanzar umbral desactiva esa variante/canal, no se oculta con promedio global. Evaluar tasa de falsos rechazos y falsas alarmas; una alarma excesiva también puede perjudicar acceso.

## 10. Publicación y mantenimiento de perfiles

Estados: draft → native_review → safety_review → evaluation_passed → enabled → deprecated. Guardar versión de modelo/prompt/perfil/voz/dataset y alcance. La nueva versión pasa canary; rollback restaura conjunto coherente. Cambiar una frase aprobada de preparación clínica necesita revisión correspondiente.

Dataset semilla disponible en [07-CASOS-ACEPTACION.jsonl](07-CASOS-ACEPTACION.jsonl). Es sintético y pequeño; sirve para arrancar tests, no sustituye los corpus y revisiones anteriores.

## Aplicación a las nuevas gestiones

T41 extiende estos criterios a pendientes, resúmenes humanos, seguimientos y ofertas de huecos. Validar preferencia individual, tú/usted/vos, ambigüedad temporal, idioma alternado, nombres y fechas en audio; no activar plantillas nuevas sin revisión nativa y gates correspondientes. Los mensajes administrativos deben ser discretos en teléfonos compartidos.
