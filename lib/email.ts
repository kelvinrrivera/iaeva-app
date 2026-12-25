/**
 * Transactional email helper using Resend.
 * All sends are fire-and-forget — errors are logged but never thrown.
 */

import { Resend } from 'resend';
import { redactEmail } from '@/lib/privacy/redaction';

const FROM = process.env.TRANSACTIONAL_EMAIL_FROM?.trim() || 'IAEVA <no-reply@iaeva.com>';

function getResend(): Resend | null {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn('[email] RESEND_API_KEY is not set — email sending is disabled');
    return null;
  }
  return new Resend(apiKey);
}

export async function sendInvitationEmail(params: {
  to: string;
  inviteLink: string;
  shopName: string;
  role: string;
}): Promise<{ ok: boolean; error?: string }> {
  const resend = getResend();
  if (!resend) return { ok: false, error: 'email_not_configured' };

  const { to, inviteLink } = params;
  const shopName = escapeHtml(params.shopName);
  const role = params.role;

  const roleLabel =
    role === 'ORG_ADMIN' ? 'Administrador' : role === 'TEAM_LEADER' ? 'Líder de equipo' : role === 'RECEPTIONIST' ? 'Recepción' : 'Profesional';

  const html = `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="font-family:Arial,sans-serif;background:#f4f4f4;margin:0;padding:0;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f4;padding:40px 0;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:8px;overflow:hidden;max-width:600px;width:100%;">
        <tr>
          <td style="background:#0369A1;padding:24px 32px;">
            <h1 style="color:#ffffff;margin:0;font-size:22px;">IAEVA</h1>
          </td>
        </tr>
        <tr>
          <td style="padding:32px;">
            <h2 style="color:#1C1F26;font-size:20px;margin:0 0 16px;">¡Te invitaron a unirte a ${shopName}!</h2>
            <p style="color:#555;font-size:15px;line-height:1.6;margin:0 0 12px;">
              Hola, te han invitado a unirte a <strong>${shopName}</strong> en IAEVA como <strong>${roleLabel}</strong>.
            </p>
            <p style="color:#555;font-size:15px;line-height:1.6;margin:0 0 24px;">
              Pulsa el botón para crear tu acceso. El enlace caduca en 72 horas.
            </p>
            <a href="${inviteLink}"
               style="display:inline-block;background:#0D9488;color:#ffffff;text-decoration:none;padding:14px 28px;border-radius:6px;font-size:15px;font-weight:bold;">
              Aceptar invitación
            </a>
            <p style="color:#999;font-size:12px;margin:24px 0 0;">
              Si no esperabas esta invitación puedes ignorar este correo.
            </p>
          </td>
        </tr>
        <tr>
          <td style="background:#f4f4f4;padding:16px 32px;text-align:center;">
            <p style="color:#aaa;font-size:12px;margin:0;">© ${new Date().getFullYear()} IAEVA · Todos los derechos reservados</p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>
  `.trim();

  try {
    const { error } = await resend.emails.send({
      from: FROM,
      to,
      subject: `Invitación para unirte a ${params.shopName} en IAEVA`,
      html,
    });
    if (error) {
      console.error('[email] Invitation email rejected:', error.message);
      return { ok: false, error: error.message };
    }
    console.log(`[email] Invitation email sent to ${redactEmail(to)}`);
    return { ok: true };
  } catch (err: any) {
    console.error('[email] Failed to send invitation email:', err);
    return { ok: false, error: err?.message ?? 'send_failed' };
  }
}

export async function sendPaymentFailedEmail(params: {
  to: string;
  shopName: string;
  invoiceUrl?: string;
}): Promise<void> {
  const resend = getResend();
  if (!resend) return;

  const { to, shopName, invoiceUrl } = params;

  const actionBlock = invoiceUrl
    ? `<a href="${invoiceUrl}"
         style="display:inline-block;background:#0D9488;color:#ffffff;text-decoration:none;padding:14px 28px;border-radius:6px;font-size:15px;font-weight:bold;">
        Actualizar método de pago
      </a>`
    : `<p style="color:#555;font-size:15px;">Por favor accede a tu cuenta en <a href="https://iaeva.com/dashboard" style="color:#0D9488;">IAEVA</a> para actualizar tu método de pago.</p>`;

  const html = `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="font-family:Arial,sans-serif;background:#f4f4f4;margin:0;padding:0;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f4;padding:40px 0;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:8px;overflow:hidden;max-width:600px;width:100%;">
        <tr>
          <td style="background:#0369A1;padding:24px 32px;">
            <h1 style="color:#ffffff;margin:0;font-size:22px;">IAEVA</h1>
          </td>
        </tr>
        <tr>
          <td style="padding:32px;">
            <h2 style="color:#0D9488;font-size:20px;margin:0 0 16px;">Problema con tu pago</h2>
            <p style="color:#555;font-size:15px;line-height:1.6;margin:0 0 12px;">
              Hubo un problema procesando el pago de la suscripción de <strong>${shopName}</strong> en IAEVA.
            </p>
            <p style="color:#555;font-size:15px;line-height:1.6;margin:0 0 24px;">
              Por favor actualiza tu método de pago para continuar usando el servicio sin interrupciones.
            </p>
            ${actionBlock}
            <p style="color:#999;font-size:12px;margin:24px 0 0;">
              Si ya resolviste el problema puedes ignorar este correo. Si tienes dudas contáctanos en soporte@iaeva.com.
            </p>
          </td>
        </tr>
        <tr>
          <td style="background:#f4f4f4;padding:16px 32px;text-align:center;">
            <p style="color:#aaa;font-size:12px;margin:0;">© ${new Date().getFullYear()} IAEVA · Todos los derechos reservados</p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>
  `.trim();

  try {
    await resend.emails.send({
      from: FROM,
      to,
      subject: `Problema con el pago de tu suscripción en IAEVA`,
      html,
    });
    console.log(`[email] Payment failed email sent to ${redactEmail(to)}`);
  } catch (err) {
    console.error('[email] Failed to send payment failed email:', err);
  }
}

// ─── Activación de la prueba (D-18) ──────────────────────────────────────────

export type TrialActivationEmailStep = 'welcome' | 'connect_whatsapp' | 'add_services' | 'first_booking' | 'renewal_notice';

const APP = 'https://app.iaeva.com';

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Contenido de cada email de activación. Exportado para poder revisarlo en tests. */
export function trialActivationContent(params: {
  shopName: string;
  step: TrialActivationEmailStep;
  /** «cita», «turno» u «hora», según el país. */
  word: string;
  renewal?: { amount: string; chargeDate: string };
}): { subject: string; paragraphs: string[]; cta: { label: string; href: string } } {
  const { shopName, word } = params;
  switch (params.step) {
    case 'welcome':
      return {
        subject: `Tu prueba de IAEVA para ${shopName} ya está en marcha`,
        paragraphs: [
          'Ya puedes usar IAEVA. Para que el asistente empiece a atender a tus pacientes por WhatsApp faltan dos cosas: conectar el WhatsApp Business de la clínica y revisar tus servicios y horarios.',
          `Cuando lo tengas, prueba a escribirte desde otro móvil y pide una ${word}: verás cómo responde.`,
        ],
        cta: { label: 'Abrir el panel', href: `${APP}/dashboard` },
      };
    case 'connect_whatsapp':
      return {
        subject: 'Conecta tu WhatsApp para que IAEVA atienda a tus pacientes',
        paragraphs: [
          `Tu cuenta de ${shopName} está lista, pero el asistente todavía no puede contestar porque falta conectar el WhatsApp Business de la clínica.`,
          'Se hace desde el panel en unos minutos, con tu cuenta de Meta.',
        ],
        cta: { label: 'Conectar WhatsApp', href: `${APP}/dashboard/channel` },
      };
    case 'add_services':
      return {
        subject: `Añade tus servicios para que IAEVA pueda dar ${word === 'turno' ? 'turnos' : word === 'hora' ? 'horas' : 'citas'}`,
        paragraphs: [
          `Para ofrecer horarios a tus pacientes, IAEVA necesita saber qué servicios das en ${shopName} y cuánto dura cada uno.`,
          'Añádelos desde el panel; puedes cambiarlos cuando quieras.',
        ],
        cta: { label: 'Añadir servicios', href: `${APP}/dashboard/services` },
      };
    case 'first_booking':
      return {
        subject: `IAEVA acaba de dar su primera ${word} en ${shopName}`,
        paragraphs: [
          `Un paciente ha reservado por WhatsApp y el asistente ha dejado la ${word} en tu agenda.`,
          'Revísala en el calendario. A partir de ahora, IAEVA le mandará la confirmación y el recordatorio.',
        ],
        cta: { label: 'Ver la agenda', href: `${APP}/dashboard/calendar` },
      };
    case 'renewal_notice': {
      const r = params.renewal ?? { amount: 'el importe de tu plan', chargeDate: 'el último día de la prueba' };
      return {
        subject: `Tu prueba de IAEVA termina el ${r.chargeDate}`,
        paragraphs: [
          `La prueba de ${shopName} termina pronto. El ${r.chargeDate} se cobrarán ${r.amount} en la tarjeta que registraste y la suscripción seguirá activa.`,
          'Si no quieres continuar, cancela antes de esa fecha desde Facturación y no se te cobrará nada.',
        ],
        cta: { label: 'Gestionar o cancelar', href: `${APP}/dashboard/billing` },
      };
    }
  }
}

/** Envía un email de activación. Devuelve `true` solo si Resend lo aceptó. */
export async function sendTrialActivationEmail(params: {
  to: string;
  shopName: string;
  step: TrialActivationEmailStep;
  word: string;
  renewal?: { amount: string; chargeDate: string };
}): Promise<boolean> {
  const resend = getResend();
  if (!resend) return false;
  const c = trialActivationContent(params);
  const body = c.paragraphs
    .map((p) => `<p style="color:#444;font-size:15px;line-height:1.6;margin:0 0 14px;">${escapeHtml(p)}</p>`)
    .join('');
  const html = `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="font-family:Arial,sans-serif;background:#f4f4f4;margin:0;padding:32px 0;">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table width="560" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:8px;max-width:560px;width:100%;">
<tr><td style="padding:32px;">${body}
<a href="${c.cta.href}" style="display:inline-block;background:#0D9488;color:#fff;text-decoration:none;padding:12px 24px;border-radius:6px;font-size:15px;font-weight:bold;">${escapeHtml(c.cta.label)}</a>
<p style="color:#999;font-size:12px;margin:24px 0 0;">Si tienes dudas, responde a soporte@iaeva.com.</p>
</td></tr></table></td></tr></table></body></html>`;
  const text = `${c.paragraphs.join('\n\n')}\n\n${c.cta.label}: ${c.cta.href}`;
  try {
    const { error } = await resend.emails.send({ from: FROM, to: params.to, subject: c.subject, html, text });
    if (error) {
      console.error('[email] trial activation rejected:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.error('[email] trial activation failed:', err);
    return false;
  }
}
