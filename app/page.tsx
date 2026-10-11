/**
 * Raíz de `app.iaeva.com`.
 *
 * Este subdominio **es la aplicación**, no un sitio de marketing: quien llega aquí o tiene
 * cuenta —y va al panel— o no la tiene, y entonces lo que necesita es identificarse.
 *
 * ## Por qué no hay landing aquí
 *
 * La había: la que vino de Domicita, con su héroe y sus precios. Se movió a
 * `/(marketing)/inicio` en lugar de borrarla, por si hace falta recuperar algo.
 *
 * Dos landings con contenido parecido en dos dominios reparten el posicionamiento y dejan
 * que Google elija cuál mostrar. La que importa es `iaeva.com`, que lleva años
 * posicionándose; duplicarla en un subdominio nuevo compite contra ella.
 *
 * ## Por qué se mira la sesión aquí
 *
 * El middleware redirige **sin sesión → login** para las rutas protegidas, pero no hace lo
 * contrario. Si la raíz mandara siempre a `/login`, alguien ya identificado volvería a ver
 * el formulario, que es exactamente la sensación de «esto no me reconoce».
 *
 * `redirect()` responde un 307 antes de enviar nada al navegador. Redirigir por JavaScript
 * enseñaría una pantalla en blanco primero, y los rastreadores la verían como una página
 * vacía en vez de como un reenvío.
 */

import { redirect } from 'next/navigation';
import { createRouteHandlerClient } from '@/lib/supabase/server';

export default async function Root() {
  let identificado = false;

  try {
    const supabase = await createRouteHandlerClient();
    const { data } = await supabase.auth.getUser();
    identificado = !!data?.user;
  } catch {
    // Si no se puede comprobar la sesión, se trata como «no identificado». Mandar al
    // panel a quien quizá no tiene acceso sería peor: el panel volvería a rechazarle y
    // acabaría en un rebote entre dos páginas.
  }

  redirect(identificado ? '/dashboard' : '/login');
}
