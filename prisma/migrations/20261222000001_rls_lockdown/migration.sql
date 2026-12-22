-- Cierre de la API de datos de Supabase (revisión de seguridad 2026-12-22, C1).
--
-- ## Qué pasaba
--
-- Supabase concede por defecto todos los privilegios sobre las tablas de `public` a los
-- roles `anon` y `authenticated`, y 54 de 62 tablas no tenían RLS. La clave anónima es
-- pública (va en el JavaScript del navegador), así que cualquiera podía leer, modificar o
-- borrar pacientes, citas y conversaciones de todas las clínicas por la API REST.
--
-- ## Por qué no rompe la app
--
-- La app se conecta como `postgres`, que se salta RLS, y no lee ninguna tabla con
-- supabase-js: el navegador solo usa canales de Realtime.
--
-- ## La única excepción: "Membership"
--
-- La política `inbox_channel_read` de `realtime.messages` (aplicada desde el panel, ver
-- docs/production/REALTIME-AUTHORIZATION.md) consulta "Membership" como `authenticated`.
-- Esa tabla queda con SELECT para `authenticated` y una política que solo deja ver las
-- filas del propio usuario: la autorización del canal sigue funcionando y nadie ve
-- membresías ajenas.
--
-- Fuera de Supabase (tests, bases locales) los roles pueden no existir: todo lo que los
-- nombra va condicionado.

DO $$
DECLARE
  t record;
  has_anon boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon');
  has_auth boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated');
BEGIN
  -- 1. RLS en todas las tablas de public. Sin políticas, nadie que no se salte RLS ve filas.
  FOR t IN
    SELECT c.relname
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.relname);
  END LOOP;

  -- 2. Quitar privilegios a los roles de la API, también para lo que se cree después.
  IF has_anon THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon;
  END IF;

  IF has_auth THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM authenticated;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM authenticated;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM authenticated;

    -- 3. Lo justo para la política de Realtime: cada usuario ve solo sus membresías.
    IF EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'auth' AND p.proname = 'uid'
    ) THEN
      GRANT SELECT ON public."Membership" TO authenticated;
      DROP POLICY IF EXISTS "membership_own_rows" ON public."Membership";
      CREATE POLICY "membership_own_rows" ON public."Membership"
        FOR SELECT TO authenticated
        USING ("userId" = (SELECT auth.uid())::text);
    END IF;
  END IF;
END
$$;
