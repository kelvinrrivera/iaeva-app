-- Estado de WhatsApp: última foto de lo que Meta dice del número y de la cuenta.
--
-- Se rellena al pulsar «Comprobar ahora» (POST /api/whatsapp/health) y la página la lee
-- sin volver a consultar a Meta, que es la regla de esa ruta: una consulta a la Graph API
-- por cada refresco de cada operador no está acotada.

ALTER TABLE "Shop" ADD COLUMN "whatsappStatusSnapshot" JSONB;
