# ROUTE-INVENTORY — 94 rutas API (T00)

Generado el 2026-09-20 desde `app/api/` en HEAD `6887dde` más cambios locales.
Columna **Control** = guard detectado en el fichero y verificado contra
`lib/auth-middleware.ts` / `lib/admin-auth.ts`. Ver aviso al final.

| # | Ruta | Métodos | Control |
|---|---|---|---|
| 1 | `admin/crons/run` | POST | cron |
| 2 | `admin/founders` | GET | admin |
| 3 | `admin/health` | GET | admin |
| 4 | `admin/metrics` | GET | admin |
| 5 | `admin/migrate-whatsapp` | POST | session |
| 6 | `admin/provider` | GET POST | session |
| 7 | `admin/shops/[id]/impersonate` | POST | admin |
| 8 | `admin/shops/[id]/plan` | POST | admin |
| 9 | `admin/shops/[id]/reseed-templates` | POST | admin |
| 10 | `admin/shops/[id]/reset-wa` | POST | admin |
| 11 | `analytics` | GET | session |
| 12 | `appointments/[id]` | DELETE PATCH | session |
| 13 | `appointments/create-optimized` | POST | session |
| 14 | `appointments` | GET POST | session |
| 15 | `auth/profile` | POST | session |
| 16 | `auth/send-otp` | POST | público (revisado) |
| 17 | `auth/verify-otp` | POST | público (revisado) |
| 18 | `availability/blocks` | DELETE GET POST | session |
| 19 | `availability/settings` | GET POST | session |
| 20 | `availability/slots` | GET | session |
| 21 | `billing/subscription` | DELETE | session |
| 22 | `billing/usage` | GET | session |
| 23 | `calendar/callback` | GET | session |
| 24 | `calendar/connect` | POST | session |
| 25 | `calendar/feed/[token]` | GET | público (revisado) |
| 26 | `calendar/ics` | DELETE POST | session |
| 27 | `calendar/settings` | DELETE GET PUT | session |
| 28 | `calendar/sync` | GET POST | session |
| 29 | `chat/playground` | POST | session |
| 30 | `chatbot/analytics` | GET | session |
| 31 | `chatbot/config` | GET POST | session |
| 32 | `chatbot/message` | POST | internal |
| 33 | `chatbot/slots-optimized` | GET | internal |
| 34 | `chatbot/train` | POST | session |
| 35 | `clients/[id]` | GET PATCH | session |
| 36 | `clients/reactivate` | POST | session |
| 37 | `clients` | GET POST | session |
| 38 | `cron/cleanup-logs` | GET POST | cron |
| 39 | `cron/downgrade-grace-expired` | GET | cron |
| 40 | `cron/expire-memberships` | GET | cron |
| 41 | `cron/owner-digest` | GET | cron |
| 42 | `cron/refresh-meta-tokens` | GET | cron |
| 43 | `cron/reminders` | GET POST | cron |
| 44 | `cron/resume-bot` | GET | cron |
| 45 | `cron/walkin-notify` | GET POST | cron |
| 46 | `cron/whatsapp-health` | GET | cron |
| 47 | `dashboard/stats` | GET | session |
| 48 | `dashboard/upcoming` | GET | session |
| 49 | `demo/chat` | POST | público (revisado) |
| 50 | `exchange-rate` | GET | público (revisado) |
| 51 | `facebook/cancel` | GET | público (revisado) |
| 52 | `facebook/data-deletion` | GET POST | público (revisado) |
| 53 | `facebook/data-deletion/status` | GET | público (revisado) |
| 54 | `finance/summary` | GET | session |
| 55 | `founders/status` | GET | público (revisado) |
| 56 | `health` | GET | público (revisado) |
| 57 | `locations/[id]` | DELETE GET PUT | session |
| 58 | `locations` | GET POST | session |
| 59 | `loyalty/config` | GET POST | session |
| 60 | `memberships/assignments/[id]` | DELETE PATCH | session |
| 61 | `memberships/assignments` | GET POST | session |
| 62 | `memberships/plans/[id]` | DELETE PATCH | session |
| 63 | `memberships/plans` | GET POST | session |
| 64 | `models` | GET | session |
| 65 | `onboarding/complete` | POST | session |
| 66 | `places/autocomplete` | GET | público (revisado) |
| 67 | `places/details` | GET | público (revisado) |
| 68 | `reminders/config` | GET POST | session |
| 69 | `services` | DELETE GET POST PUT | session |
| 70 | `shop/hours` | GET POST | session |
| 71 | `shop` | GET PUT | session |
| 72 | `stripe/create-checkout` | POST | session |
| 73 | `stripe/portal` | POST | session |
| 74 | `stripe/webhook` | POST | público (revisado) |
| 75 | `team/invitations/accept` | POST | session |
| 76 | `team/invitations` | GET POST | session |
| 77 | `team/members/[id]` | DELETE PATCH | session |
| 78 | `team/members` | GET POST | session |
| 79 | `twilio/webhook` | POST | webhook-sig |
| 80 | `upload/image` | POST | session |
| 81 | `walkins/[id]` | DELETE PATCH | session |
| 82 | `walkins` | GET POST | session |
| 83 | `whatsapp/bot-schedule` | GET POST | session |
| 84 | `whatsapp/callback` | GET | público (revisado) |
| 85 | `whatsapp/connect` | GET | session |
| 86 | `whatsapp/conversations/[phone]/control` | GET POST | session |
| 87 | `whatsapp/disconnect` | DELETE | session |
| 88 | `whatsapp/embedded-signup` | POST | session |
| 89 | `whatsapp/register-phone` | POST | session |
| 90 | `whatsapp/templates/[id]` | DELETE GET POST | session |
| 91 | `whatsapp/templates` | GET POST | session |
| 92 | `whatsapp/verify/check` | POST | eliminada 2026-12-22 (seguridad A2) |
| 93 | `whatsapp/verify/send` | POST | eliminada 2026-12-22 (seguridad A2) |
| 94 | `whatsapp/webhook` | GET POST | webhook-sig |
| 95 | `public/booking/[slug]/otp/send` | POST | público: límite por IP y 3 códigos por teléfono y clínica / 10 min (2026-12-23) |
| 96 | `public/booking/[slug]/otp/verify` | POST | público: límite por IP y 5 intentos por código (2026-12-23) |
| 97 | `cron/google-calendar` | GET | cron |
| 98 | `import` | POST | dueños y responsables |
| 99 | `inbox/conversations/[id]/draft` | GET, POST | equipo con acceso a la bandeja; POST exige poder responder |
| 100 | `cron/pms-sync` | GET | cron |
| 101 | `integrations/pms` | GET POST PUT DELETE | dueños de la clínica |
| 102 | `integrations/pms/options` | GET | dueños de la clínica |
| 103 | `integrations/pms/sync` | POST | dueños de la clínica |
| 104 | `integrations/pms/conflicts/[id]` | POST | dueños de la clínica |

---

## Aviso de alcance

Esta tabla registra **qué guard aparece invocado en cada fichero**. Con eso basta para
inventariar y priorizar, pero **no** demuestra ninguna de estas tres cosas:

1. Que el guard cubra **todos** los métodos exportados de la ruta.
2. Que el alcance de tenant sea correcto (un guard de sesión válido puede seguir leyendo
   datos de otro `shopId` si la consulta no filtra).
3. Que no existan saltos vía `shopId` recibido del cliente.

Esa verificación corresponde a **T04 y T05** con pruebas negativas A/B reales y **no se
declara realizada**.

Las 16 rutas marcadas «público (revisado)» se leyeron una a una en T00; ninguna resultó
ser una fuga abierta. `stripe/webhook` valida firma Stripe y `calendar/feed/[token]` usa
token ICS por shop con 404 ante token inválido. `demo/chat` y `places/*` quedan marcadas
para cuotas antiabuso en T06.
