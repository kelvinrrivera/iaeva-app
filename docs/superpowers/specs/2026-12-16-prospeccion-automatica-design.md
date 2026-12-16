# Prospección automática de clínicas (motor A)

Fecha: 2026-12-16 · Estado: aprobado por Kelvin («ok», 2026-12-16)

## Intención

Kelvin quiere clínicas que paguen, y que el sistema las consiga **100 % automático, 24/7, sin
él**. Stripe cobra en modo real desde el 2026-12-16 y en producción solo hay clínicas de prueba:
todavía no sabemos qué mensaje convence a una clínica real, así que el sistema tiene que medir y
aprender solo.

Éxito: clínicas que llegan por este motor, empiezan la prueba de 14 días con tarjeta y pagan
al terminar. La métrica que manda es **clínicas de pago atribuidas al motor**, no emails
enviados ni respuestas.

## Objetivos

1. Encontrar cada día clínicas nuevas de los mercados abiertos y puntuarlas.
2. Escribir a las elegibles un email personalizado con IA, en una secuencia corta.
3. Contestar las respuestas con un agente de IA que lleva a la prueba.
4. Guiar a cada clínica en prueba hasta que esté funcionando antes del día 14.
5. Medir todo el embudo por país, especialidad y variante de mensaje, y desplazar volumen hacia
   lo que convierte en pago.

## No objetivos

- Publicidad de pago (opción C) y SEO programático (opción B): pueden sumarse después.
- Llamadas de teléfono o voz.
- Un CRM para personas: no hay vendedor. La vista de administración es para que Kelvin mire
  si quiere, no para operar.

## Anti-objetivos (fracaso aunque funcione)

- **Ningún WhatsApp en frío.** La política de Meta lo prohíbe y un bloqueo del número de IAEVA
  pone en riesgo el producto entero.
- **Ningún email en frío a España.** La LSSI (art. 21) prohíbe el email comercial no solicitado
  también entre empresas. España solo entra por la landing y el blog.
- Nada de afirmaciones falsas: sin cifras sin fuente, sin «clientes como tú» que no existen, sin
  urgencia inventada, sin decir que IAEVA hace lo que no hace.
- No quemar el dominio iaeva.com: el correo en frío sale de un dominio aparte.
- No escribir a personas: solo a direcciones genéricas que la clínica publica (info@, contacto@,
  citas@, recepcion@). Nada de emails personales de médicos.

## Restricciones

- Mercados: los 14 países abiertos menos España (D-16). Orden de salida: México, Colombia,
  Chile, Argentina, Perú; el resto al confirmar entregabilidad.
- Cada email lleva: quién envía (titular legal y dirección), por qué le escribimos y de dónde
  sacamos el dato (su web pública), y baja en un clic que se respeta para siempre.
- El agente de respuestas avisa de que es una IA, como el producto (AI Act art. 50 y D-01).
- Entregabilidad: dominio nuevo con SPF, DKIM y DMARC; calentamiento de 20 envíos al día
  subiendo hasta un máximo de 150 al día en cuatro semanas. Pausa automática si los rebotes
  superan el 3 % o las quejas el 0,1 % en 24 h.
- Presupuesto con tope mensual configurable para DataForSEO y OpenAI; al llegar al tope, el
  motor se detiene y lo registra.
- Infraestructura existente: Next.js en Vercel, Postgres con Prisma, pg_cron
  (`supabase/cron.sql`), Resend (`lib/email.ts`), OpenAI. Nada de servicios nuevos salvo el
  dominio de envío.

## Enfoques considerados

- **A. Email activo en Latinoamérica + contenido para España** (elegido por Kelvin). Trae
  pruebas en semanas sin presupuesto de anuncios. Exige cuidar la entregabilidad y escribe a
  quien no lo ha pedido, dentro de la ley de cada país.
- B. Solo captación entrante (páginas por ciudad, blog, redes). Sin riesgo legal, pero meses
  hasta las primeras clínicas.
- C. A + anuncios con ajuste automático. Lo más rápido; necesita presupuesto mensual.

## Diseño

Cinco piezas, todas tareas programadas en pg_cron que llaman a rutas `/api/cron/prospect-*`,
con el estado en tablas nuevas de Postgres.

### 1. Descubrimiento (diario)

- DataForSEO Business Listings por país × ciudad × categoría (dentista, clínica dental,
  fisioterapia, oftalmología, dermatología, centro médico, psicología, nutrición).
- Se guarda cada clínica una vez (clave: place_id) con nombre, web, teléfono, ciudad,
  valoración, número de reseñas, categoría y horario.
- Se visita su web (página principal y de contacto) para sacar direcciones genéricas de email,
  si tiene enlace a WhatsApp y si tiene reserva online. Respeta robots.txt.

### 2. Puntuación

Reglas explicables, no un modelo opaco:

- Tiene WhatsApp en la web y no tiene reserva online → +.
- Muchas reseñas (clínica con volumen) → +.
- Reseñas que mencionan «no contestan», «imposible conseguir cita» → + (lo lee la IA).
- Sin email genérico → no elegible.
- Ya es cliente, ya se dio de baja o ya está en una secuencia → excluida.

### 3. Secuencia de email

- Tres emails en 10 días (día 0, 3, 10). Para al primer clic en la prueba, respuesta o baja.
- La IA escribe cada email con datos reales de esa clínica (su ciudad, su especialidad, que
  tiene WhatsApp pero no reserva online, su horario) a partir de plantillas aprobadas; no
  inventa nada que no esté en los datos.
- Tuteo, español del país (cita / turno / hora según `lib/localization`), texto plano, sin
  imágenes, un solo enlace: a la prueba con `?ref=<id de la clínica prospectada>`.
- Variantes de asunto y de ángulo (pacientes fuera de horario, recordatorios, lista de espera)
  repartidas para comparar; el reparto se mueve solo hacia la variante con más pruebas pagadas
  (bandido multibrazo simple, con un mínimo de exploración).

### 4. Agente de respuestas

- Las respuestas llegan al dominio de envío por el inbound de Resend → webhook.
- Clasifica: interesado, pregunta, no ahora, baja, persona equivocada, respuesta automática.
- Contesta en menos de 5 minutos, 24/7, con una base de conocimiento cerrada (precios, planes,
  prueba con tarjeta, países, cumplimiento, qué hace y qué no hace IAEVA). Siempre termina con
  el enlace a la prueba. Avisa de que es una IA.
- No negocia precios (solo existe el 50 % de fundador, mensual, mientras queden plazas). Si no
  sabe algo, lo dice y no inventa.
- «Baja» o cualquier queja → baja inmediata y permanente del dominio entero de esa clínica.

### 5. Activación durante la prueba

Aplica a **todas** las clínicas en prueba, vengan del motor o no:

- Emails desde iaeva.com según el estado real de la cuenta: día 0 bienvenida; si no ha
  conectado WhatsApp a las 24 h, guía de conexión; si no tiene servicios, guía; primera cita
  creada por el asistente → aviso con lo que ha pasado; día 12 resumen de lo que ha hecho el
  asistente y aviso de que el cobro llega el día 14 (aviso de renovación).
- Si al día 7 no hay WhatsApp conectado, se ofrece ayuda en un clic a la conexión.

### Medición

- `Shop.acquisitionRef` se guarda en el alta desde `?ref=`.
- Embudo por país, especialidad y variante: descubiertas → elegibles → enviadas → abiertas →
  respuestas → pruebas → con WhatsApp conectado → pagando.
- Vista en `/admin/prospeccion` (solo lectura) con el embudo, la salud del dominio y los topes de
  gasto.

### Seguridad y control

- Interruptor general (`PROSPECTING_ENABLED`) y por país.
- Pausa automática por rebotes, quejas o tope de gasto.
- Registro de cada email enviado y cada respuesta del agente.
- Lista de bajas global que gana sobre todo lo demás.

## Lo que deja abierto para quien construya

- Esquema concreto de las tablas (`ProspectClinic`, `ProspectMessage`, `ProspectSuppression`,
  `ProspectVariant`).
- Qué ciudades por país entran primero (por población).
- Redacción exacta de las plantillas base, dentro de las reglas de arriba.
- Detalle del bandido (sugerido: Thompson sampling sobre pruebas iniciadas, con el pago como
  señal cuando haya datos).

## Decisiones de arranque

Kelvin aprobó el diseño sin responder a las tres preguntas; se aplican las propuestas:

- Dominio de envío: `getiaeva.com` (compra y DNS en Cloudflare requieren su permiso explícito
  en ese paso).
- Firma: «Equipo IAEVA». Pie legal con el titular publicado en los términos (Rivera Digital
  Media S.R.L.), pendiente de cuadrar con la cuenta de Stripe (persona física en Francia).
- Tope de gasto: 100 USD al mes entre DataForSEO y OpenAI.

Decisiones del diseñador (corregibles): países de salida MX, CO, CL, AR, PE; solo emails
genéricos publicados, sin Lusha en la primera versión; 3 emails en 10 días; 20 → 150 envíos/día
en cuatro semanas; sin escalado a persona; activación de la prueba para todas las clínicas.
