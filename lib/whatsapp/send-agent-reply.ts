/**
 * Envía una respuesta del asistente: texto, lista, botones o ubicación.
 *
 * Lo usan la respuesta automática y la aprobada por una persona, para que el paciente
 * reciba lo mismo en los dos casos.
 */
import type { PendingInteractive } from './agent/tools';

export async function sendAgentReply(p: {
  to: string;
  shopId: string;
  message: string;
  interactive?: PendingInteractive | null;
}): Promise<{ success: boolean; messageId?: string; error?: string }> {
  const sender = await import('@/lib/whatsapp/sender');
  const { to, shopId, message, interactive: i } = p;

  // En listas y botones el texto es `message`, no `i.bodyText`: `message` lleva además el
  // aviso de que contesta una IA, que antes se perdía si el primer mensaje era una lista.
  if (i?.kind === 'list') {
    return sender.sendInteractiveList({ to, shopId, bodyText: message, buttonLabel: i.buttonLabel, sections: i.sections });
  }
  if (i?.kind === 'buttons') {
    return sender.sendInteractiveButtons({ to, shopId, bodyText: message, buttons: i.buttons });
  }
  if (i?.kind === 'location') {
    return sender.sendLocation({
      to, shopId, latitude: i.latitude, longitude: i.longitude, name: i.name, address: i.address,
    });
  }
  return sender.sendWhatsAppMessage({ to, message, shopId });
}
