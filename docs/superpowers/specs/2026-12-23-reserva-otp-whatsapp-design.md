# Verificación por WhatsApp en la reserva online

Fecha: 2026-12-23. Estado: pendiente de aprobación.

## Por qué

La reserva pública (`/c/<bookingSlug>` y el widget, que es un iframe de esa misma página)
no comprueba que el teléfono sea de quien reserva. Cualquiera puede llenar la agenda de una
clínica con citas falsas y hacer que el número de la clínica escriba por WhatsApp a
desconocidos (revisión de seguridad 2026-12-22, M4).

El usuario decidió: el código se envía **por WhatsApp desde el número de la propia
clínica**, y mientras eso no sea posible la reserva online queda en pausa (opción 1).

## Objetivos

- Ninguna cita se crea desde la página pública sin que el paciente demuestre que recibe
  WhatsApp en ese número.
- El código sale del número de la clínica, con la plantilla de autenticación de su cuenta.
- Si la clínica no puede enviar códigos, la página no permite reservar: ofrece escribir a
  la clínica por WhatsApp. El servidor lo impone, no solo la interfaz.

## Fuera de alcance

- El inicio de sesión por código de la app (sigue igual, por Twilio).
- Recordar teléfonos verificados entre visitas.
- Clínicas con Twilio: quedan en el caso «no puede enviar códigos».

## Lo que no debe pasar

- Que una cita se cree sin código válido aunque se llame a la API directamente.
- Que la página prometa reservar y falle al final por falta de plantilla.
- Que un atacante use el envío de códigos para gastar dinero de la clínica o escribir a
  números ajenos en bucle.
- Que el paciente lea «hueco» o que la recepción «descansa».

## Restricciones

- Meta solo deja escribir primero con una plantilla aprobada. Para códigos exige la
  categoría AUTHENTICATION con formato fijo: cuerpo generado por Meta (con aviso de
  seguridad opcional), pie con caducidad y botón OTP «copiar código». El texto no es libre.
- Cada clínica necesita su propia plantilla aprobada en su cuenta de WhatsApp.
- Cada código lo cobra Meta a la clínica como conversación de autenticación.

## Enfoques

1. **Código desde el número de la clínica, reserva en pausa sin plantilla** — elegido por el
   usuario. Ningún periodo desprotegido; una clínica nueva no tiene reserva online hasta que
   Meta aprueba la plantilla.
2. Reservar sin código hasta la aprobación — descartado: deja la clínica desprotegida.
3. Código desde el número de IAEVA hasta la aprobación — descartado: el paciente recibe un
   mensaje de otra marca.

## Diseño

### Cuándo una clínica puede verificar

`canVerifyBookings(shop)` es verdadero si:

- `whatsappProvider = 'META'`, `whatsappEnabled = true` y `metaPhoneNumberId` no es nulo;
- existe su plantilla con `purpose = 'booking_otp'` en estado `APPROVED`.

La página de reserva lo consulta al cargar. Si es falso, en lugar del flujo muestra
«Reserva por WhatsApp» con un enlace `wa.me` al número de la clínica y un mensaje inicial
(«Hola, quiero pedir una cita»). Si la clínica no tiene número, muestra solo sus datos de
contacto.

### Plantilla

- Nueva entrada en el sembrado: `codigo_reserva_<slug>`, categoría AUTHENTICATION,
  `purpose = 'booking_otp'`, caducidad 10 minutos.
- El gestor de plantillas aprende a enviar a Meta el formato de autenticación
  (`add_security_recommendation`, `code_expiration_minutes`, botón `OTP`/`COPY_CODE`).
- El envío usa los parámetros de autenticación: el código en el cuerpo y en el botón.
- Las clínicas existentes reciben la plantilla en el próximo sembrado y se envía a Meta con
  el mismo flujo que las demás.

### Flujo del paciente

En el último paso (nombre, WhatsApp, notas):

1. Pulsa «Enviarme el código». La página llama a
   `POST /api/public/booking/<slug>/otp/send` con el teléfono.
2. Aparece un campo de 6 dígitos: «Te hemos enviado un código por WhatsApp desde
   <Clínica>». Con «Reenviar» (tras 60 s) y «Cambiar número».
3. Al escribirlo, la página llama a `POST /api/public/booking/<slug>/otp/verify` y recibe
   un justificante de verificación válido 30 minutos.
4. «Confirmar cita» envía el justificante junto con la reserva. Si el horario ya no está
   libre, el paciente elige otro sin pedir otro código mientras el justificante sea válido.

### Servidor

- `otp/send`: valida el teléfono con el país de la clínica, comprueba `canVerifyBookings`,
  genera un código de 6 dígitos y lo guarda cifrado con HMAC en `OtpCode`, que gana las
  columnas `shopId` y `purpose` (`'login'` por defecto, `'booking'` aquí). Lo envía con la
  plantilla.
- `otp/verify`: compara el código (como mucho 5 intentos por código; caduca a los 10 min) y
  devuelve un justificante firmado con HMAC sobre `shopId + teléfono + caducidad`.
- `book`: exige un justificante válido para esa clínica y ese teléfono. Sin él responde 403
  `verification_required`. Si la clínica no puede verificar, 409 `booking_paused`.
- Límites de envío: 3 códigos por teléfono y clínica cada 10 minutos, y un límite por IP
  con el limitador existente. Así se acota el gasto y el abuso.
- Secreto del HMAC: variable propia `BOOKING_OTP_SECRET`, sin valor por defecto. Si falta,
  `canVerifyBookings` es falso y la reserva queda en pausa: falla cerrado. Hay que crearla en
  Vercel antes de desplegar (cambio de configuración de producción, con aprobación).
  *Decisión del constructor:* no se reutiliza `OTP_PEPPER` del inicio de sesión; quitar su
  valor por defecto (M7) podría romper el login si no está configurada, y va aparte.

### Lo que ve la clínica

- La plantilla aparece en Ajustes → Plantillas como las demás, con su estado.
- Mientras no esté aprobada, la página pública muestra el enlace a WhatsApp.

## Efecto al desplegar

Las clínicas que hoy tienen reserva online la verán en pausa (enlace a WhatsApp) hasta que
Meta apruebe su plantilla `codigo_reserva_<slug>`, normalmente en minutos u horas. Es la
consecuencia directa de la opción 1.

## Lo que queda al constructor

- Textos exactos de la interfaz (tuteo, «horario», nunca «hueco»).
- Formato visual del campo de código, siguiendo el estilo actual de `BookingFlow`.
- Forma concreta del justificante (por ejemplo `base64url(payload).firma`).
