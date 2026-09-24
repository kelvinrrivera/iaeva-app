-- DEF-008: el OTP nacía caducado en servidores cuya zona horaria no es UTC.
--
-- La columna `expiresAt` es `TIMESTAMP(3)` SIN zona horaria, y su valor por defecto era
-- `NOW() + interval '5 minutes'`. `NOW()` devuelve `timestamptz`; al guardarlo en una
-- columna sin zona, PostgreSQL lo convierte a la hora LOCAL del servidor. Prisma, en
-- cambio, interpreta las columnas sin zona como UTC.
--
-- Resultado medido en un servidor en UTC-03 con el proceso en UTC+02:
--
--     createdAt : 2026-09-21T03:10:07Z   (Prisma, UTC)
--     expiresAt : 2026-09-21T00:15:07Z   (NOW() local, leído como UTC)
--     => el código caduca 175 minutos ANTES de crearse
--
-- Como `verifyWhatsAppOtp` exige `expiresAt > NOW()`, la condición nunca se cumplía:
-- **ningún inicio de sesión por WhatsApp era posible** salvo que el servidor estuviera
-- exactamente en UTC. Que funcione hoy en producción depende de la zona del host, no del
-- código.
--
-- Corrección: fijar el cálculo en UTC para que coincida con lo que Prisma lee.

ALTER TABLE "OtpCode"
  ALTER COLUMN "expiresAt"
  SET DEFAULT (NOW() AT TIME ZONE 'UTC') + interval '5 minutes';
