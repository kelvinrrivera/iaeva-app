/**
 * Enlace a la conversación de un paciente en la bandeja, a partir de su teléfono.
 *
 * Sustituye a los enlaces a WhatsApp: escribir desde fuera deja la conversación sin
 * historial en el panel y al asistente contestando a la vez que la persona. La bandeja
 * resuelve el teléfono al abrirse (`openConversation`).
 */
export const inboxLink = (phone: string): string => `/dashboard/inbox?tel=${encodeURIComponent(phone)}`;
