-- T46 — Autorización de canales privados de bandeja.
--
-- ## Por qué esta migración no crea la política
--
-- `realtime.messages` pertenece a `supabase_realtime_admin`. El rol de la aplicación no
-- puede alterarla, así que **la política se aplica desde el panel de Supabase**, no desde
-- aquí. Se intentó y falla con «must be owner of table messages».
--
-- Dejar la migración intentándolo haría fallar todo despliegue. Dejarla vacía y en
-- silencio haría creer que la autorización está puesta cuando no lo está, que es peor.
--
-- Esta migración **verifica** y deja constancia. El SQL exacto a aplicar está en
-- `docs/production/REALTIME-AUTHORIZATION.md`, y la comprobación vive en el arranque:
-- `lib/inbox/realtime-guard.ts` impide habilitar la bandeja en vivo sin la política.
--
-- El plan es explícito: «nombre de canal aleatorio o filtro shopId no sustituyen
-- autorización». Sin la política, cualquiera con la clave anónima —pública por
-- definición— podría escuchar el canal de cualquier clínica sabiendo su id.

DO $$
DECLARE
  tiene_politica boolean := false;
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'realtime' AND table_name = 'messages'
  ) THEN
    SELECT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'realtime'
        AND tablename = 'messages'
        AND policyname = 'inbox_channel_read'
    ) INTO tiene_politica;

    IF NOT tiene_politica THEN
      RAISE WARNING
        'T46: falta la política "inbox_channel_read" en realtime.messages. La bandeja en vivo queda deshabilitada hasta aplicarla desde el panel de Supabase. Ver docs/production/REALTIME-AUTHORIZATION.md';
    END IF;
  END IF;
END
$$;
