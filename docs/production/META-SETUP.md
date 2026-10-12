# Conectar WhatsApp: qué hay que hacer en Meta

**Estado:** pendiente. Sin esto, el núcleo del producto no funciona — ninguna clínica puede
conectar su WhatsApp, y por tanto no hay agenda por chat, ni recordatorios, ni bandeja.

**Por qué no está automatizado:** crear una app de Meta **no se puede hacer por API**. Solo
existe el panel web, porque el proceso implica aceptar términos legales y vincular un
portafolio de negocio — cosas que requieren una persona identificada. Lo mismo la
verificación de empresa.

Lo que sí está hecho: `WHATSAPP_WEBHOOK_VERIFY_TOKEN` ya está generado y configurado en
Vercel. El resto sale del panel de Meta.

---

## 1. Crear la app (10 min)

**developers.facebook.com/apps/creation**

| Campo | Valor |
|---|---|
| Nombre | IAEVA |
| Correo | el tuyo |
| Caso de uso | **Otro** → tipo **Empresa** |
| Portafolio | el de tu negocio, o créalo |

Después: **Agregar producto → WhatsApp → Configurar**.

Al terminar tienes tres datos. Los tres los necesito.

- **App ID** (visible en el panel)
- **App Secret** (Configuración → Básica → Mostrar)
- **WABA ID** (WhatsApp → Configuración de la API)

---

## 2. Token de usuario del sistema (10 min)

No uses el token temporal que da el panel: **caduca en 24 horas** y el servicio se cae sin
avisar a nadie.

**business.facebook.com → Configuración del negocio → Usuarios del sistema**

1. **Agregar** → nombre `iaeva-api`, rol **Administrador**
2. **Agregar activos** → tu WABA → control total
3. **Generar token** → selecciona la app IAEVA
4. Permisos: `whatsapp_business_messaging`, `whatsapp_business_management`,
   `business_management`
5. Caducidad: **Nunca**

Guarda ese token. Es el cuarto dato.

---

## 3. Webhook (5 min)

**Panel de la app → WhatsApp → Configuración → Webhooks → Editar**

| Campo | Valor |
|---|---|
| URL de devolución de llamada | `https://app.iaeva.com/api/whatsapp/webhook` |
| Token de verificación | el que está en Vercel como `WHATSAPP_WEBHOOK_VERIFY_TOKEN` |

El token lo lees con:

```bash
npx vercel env pull .env.vercel --environment=production
grep WHATSAPP_WEBHOOK_VERIFY_TOKEN .env.vercel
```

Después **Administrar** y suscribe estos campos:

- `messages` — sin esto no llega nada
- `message_template_status_update` — avisa si Meta rechaza una plantilla
- `smb_message_echoes` — solo si usas coexistencia con la app del móvil

La verificación debe dar el visto bueno al instante. Si falla, el token no coincide.

---

## 4. Número de teléfono (15 min)

**WhatsApp → Administrar números de teléfono → Agregar**

Tiene que ser un número **sin cuenta de WhatsApp activa**. Si lo usas en tu móvil, bórralo
primero desde la app (Ajustes → Cuenta → Eliminar mi cuenta) y espera cinco minutos.

Meta envía un código por SMS o llamada. Al verificarlo tienes el **Phone Number ID**, que
es distinto del número.

---

## 5. Verificación de empresa (de 1 a 5 días)

**business.facebook.com → Configuración → Información del negocio → Verificar**

Hace falta un documento con el nombre legal y la dirección: registro mercantil, documento
fiscal o una factura de suministro.

Sin verificar, Meta limita el envío a **250 conversaciones nuevas al día** y no deja
escribir a números que no hayan escrito antes. Para probar sirve; para operar, no.

---

## 6. Dámelos y lo configuro

Con estos cuatro datos dejo el resto listo:

```
META_APP_ID
FACEBOOK_APP_SECRET
WHATSAPP_SYSTEM_USER_TOKEN
WHATSAPP_WABA_ID
```

**No los pegues en el chat.** Mételos en `.env.local` y dime que están: los leo sin
imprimirlos, igual que con el token de Vercel.

Yo me encargo de subirlos a Vercel, redesplegar, verificar que el webhook responde y
comprobar el recorrido completo con un número de prueba.

---

## Aparte: transcripción de voz

`DEEPGRAM_API_KEY` tampoco está configurada. Sin ella, una nota de voz de un paciente no se
transcribe y el asistente no sabe qué le pidieron.

Se saca en **console.deepgram.com** → API Keys. El DPA ya está firmado y el endpoint de
Estados Unidos aceptado (expediente de RD, 2026-09-23).

---

## Lo que NO hay que hacer

**No usar el token temporal del panel.** Caduca en 24 h y el fallo aparece como «no se
pudo contactar con Meta», sin decir que es por eso.

**No reutilizar un número que esté en WhatsApp.** Da el error `2388001` y hay que
desvincularlo y esperar.

**No saltarse la verificación de empresa** antes de dar de alta clínicas reales. El límite
de 250 conversaciones se alcanza antes de lo que parece, y cuando se alcanza los mensajes
dejan de salir.
