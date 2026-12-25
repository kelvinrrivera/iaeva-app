-- Crons de producción de IAEVA, ejecutados por Supabase (pg_cron + pg_net).
--
-- Por qué aquí y no en GitHub Actions o Vercel: los workflows programados de GitHub
-- se retrasan, se saltan ejecuciones y se desactivan solos tras 60 días sin actividad
-- en el repositorio; el plan Hobby de Vercel solo permite crons diarios. pg_cron corre
-- dentro de la base de datos, al minuto.
--
-- Requisito previo (una vez, con el valor de CRON_SECRET de Vercel, sin dejarlo en el repo):
--   select vault.create_secret('<CRON_SECRET>', 'iaeva_cron_secret');
-- Para rotarlo:
--   select vault.update_secret((select id from vault.secrets where name = 'iaeva_cron_secret'), '<nuevo>');
--
-- Este fichero es idempotente: se puede volver a ejecutar entero.
-- Comprobar: select * from cron.job_run_details order by start_time desc limit 20;
--            select id, status_code, left(content, 120) from net._http_response order by id desc limit 20;
-- Horas en UTC.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Esquema propio, fuera de los expuestos por la API de Supabase.
create schema if not exists iaeva_cron;
revoke all on schema iaeva_cron from public;

create or replace function iaeva_cron.call(endpoint text, timeout_ms int default 60000)
returns bigint
language sql
as $$
  select net.http_get(
    url := 'https://app.iaeva.com/api/cron/' || endpoint,
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'iaeva_cron_secret')
    ),
    timeout_milliseconds := timeout_ms
  );
$$;
revoke all on function iaeva_cron.call(text, int) from public;

-- cron.schedule con nombre sustituye el trabajo si ya existe.
select cron.schedule('iaeva-dispatch-outbox',          '*/5 * * * *',  $$select iaeva_cron.call('dispatch-outbox')$$);
select cron.schedule('iaeva-deliver-webhooks',         '* * * * *',    $$select iaeva_cron.call('deliver-webhooks')$$);
select cron.schedule('iaeva-process-inbox',            '*/5 * * * *',  $$select iaeva_cron.call('process-inbox', 300000)$$);
select cron.schedule('iaeva-gap-fill',               '*/5 * * * *',  $$select iaeva_cron.call('gap-fill')$$);
select cron.schedule('iaeva-google-calendar',        '*/5 * * * *',  $$select iaeva_cron.call('google-calendar')$$);
select cron.schedule('iaeva-pms-sync',               '*/5 * * * *',  $$select iaeva_cron.call('pms-sync')$$);
select cron.schedule('iaeva-recall',                 '7 * * * *',    $$select iaeva_cron.call('recall')$$);
select cron.schedule('iaeva-owner-digest',             '*/15 * * * *', $$select iaeva_cron.call('owner-digest')$$);
select cron.schedule('iaeva-followups',                '*/30 * * * *', $$select iaeva_cron.call('followups')$$);
select cron.schedule('iaeva-reminders',                '*/30 * * * *', $$select iaeva_cron.call('reminders')$$);
select cron.schedule('iaeva-resume-bot',               '0 * * * *',    $$select iaeva_cron.call('resume-bot')$$);
select cron.schedule('iaeva-whatsapp-health',          '0 * * * *',    $$select iaeva_cron.call('whatsapp-health')$$);
select cron.schedule('iaeva-expire-memberships',       '5 3 * * *',    $$select iaeva_cron.call('expire-memberships')$$);
select cron.schedule('iaeva-cleanup-logs',             '0 4 * * *',    $$select iaeva_cron.call('cleanup-logs')$$);
select cron.schedule('iaeva-downgrade-grace-expired',  '0 8 * * *',    $$select iaeva_cron.call('downgrade-grace-expired')$$);
select cron.schedule('iaeva-meta-tokens',              '0 8 1 * *',    $$select iaeva_cron.call('refresh-meta-tokens')$$);

-- Motor de prospección (D-18). Obedecen el interruptor de /admin/prospeccion (apagado por
-- defecto). El envío solo en horario laboral de Latinoamérica (13–23 UTC, lunes a viernes).
select cron.schedule('iaeva-prospect-discover',        '15 6 * * *',          $$select iaeva_cron.call('prospect-discover', 300000)$$);
select cron.schedule('iaeva-prospect-send',            '*/10 13-23 * * 1-5',  $$select iaeva_cron.call('prospect-send', 300000)$$);
select cron.schedule('iaeva-trial-activation',         '20 * * * *',          $$select iaeva_cron.call('trial-activation')$$);

-- Limpieza del propio historial de pg_cron y pg_net (crecen con cada ejecución).
select cron.schedule('iaeva-purge-cron-history', '30 4 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$);
