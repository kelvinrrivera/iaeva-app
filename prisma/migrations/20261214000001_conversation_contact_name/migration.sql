-- Nombre de perfil de WhatsApp del contacto (lo envía Meta en cada mensaje entrante).
ALTER TABLE "WhatsAppConversation" ADD COLUMN IF NOT EXISTS "contactName" TEXT;
