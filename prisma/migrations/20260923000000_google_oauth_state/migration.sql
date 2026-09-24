-- T18 / DEF-028: el state de OAuth tenía su propio sitio.
--
-- Antes se guardaba en `Shop.language`, que es el idioma con el que el bot escribe a los
-- pacientes. Conectar Google Calendar lo sobrescribía con un hex aleatorio y el callback
-- lo "restauraba" a 'es' fijo: una clínica en portugués acababa escribiendo en español.
ALTER TABLE "Shop" ADD COLUMN "googleOauthState" TEXT;
ALTER TABLE "Shop" ADD COLUMN "googleOauthStateExpiresAt" TIMESTAMP(3);

-- Único: dos clínicas no pueden compartir state, y el índice hace la búsqueda del
-- callback O(log n) en vez de un escaneo.
CREATE UNIQUE INDEX "Shop_googleOauthState_key" ON "Shop"("googleOauthState");
