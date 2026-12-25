/**
 * Por qué Meta no entregó un mensaje, sin datos del destinatario.
 *
 * Aceptar el envío no es entregarlo: el motivo llega después, en el recibo. Los códigos de
 * reserva y los avisos a la clínica no están en la bandeja, así que sin este registro su
 * fallo no dejaba rastro.
 */
export function deliveryFailure(st: any): { messageId: string; code: number | null; reason: string } | null {
  if (st?.status !== 'failed' || !st?.id) return null;
  const e = st.errors?.[0];
  const reason = [e?.title ?? e?.message, e?.error_data?.details].filter(Boolean).join(': ') || 'sin motivo';
  // Meta puede citar el número en el detalle.
  return { messageId: String(st.id), code: typeof e?.code === 'number' ? e.code : null, reason: reason.replace(/\+?\d{8,}/g, '[número]').slice(0, 300) };
}
