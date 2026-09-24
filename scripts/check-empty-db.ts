/**
 * Comprueba si una base de Supabase está vacía.
 *
 * ## Por qué las credenciales vienen del entorno
 *
 * La versión anterior de este script llevaba **la service_role key escrita dentro**. Esa
 * clave ignora toda política de seguridad de la base: quien la tiene lee y escribe
 * cualquier tabla de cualquier clínica.
 *
 * No llegó a commitearse —se detectó antes—, y eso importa porque un secreto que entra en
 * el historial de git **no se borra quitándolo**: sigue en cada clon y en cada copia del
 * repositorio para siempre. La única salida sería rotar la clave.
 *
 * Aquí las credenciales se leen del entorno y el script falla si faltan, en vez de traer un
 * valor por defecto que acabe siendo el de producción.
 */

import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.error(
    'Faltan NEXT_PUBLIC_SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY.\n' +
    'Pásalas por entorno; este script no lleva credenciales dentro.\n\n' +
    '  NEXT_PUBLIC_SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npx tsx scripts/check-empty-db.ts',
  );
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);

async function checkEmpty() {
  // Se imprime el host, nunca la clave.
  console.log(`Comprobando ${new URL(supabaseUrl!).host}…`);

  const { data, error } = await supabase.from('Shop').select('id').limit(1);

  if (error) {
    console.log('\n--- RESULTADO ---');
    if (error.code === '42P01') {
      console.log('✅ La tabla "Shop" no existe: la base está vacía.');
    } else {
      console.log('No se pudo leer la tabla "Shop":', error.message);
      console.log('Código:', error.code);
    }
    return;
  }

  console.log('\n--- RESULTADO ---');
  console.log('⚠️  La tabla "Shop" existe.');
  console.log('Filas encontradas:', data.length);
}

checkEmpty().catch((e) => {
  // El mensaje de error de Supabase puede incluir la URL con credenciales en algunos
  // casos; se imprime solo el mensaje, no el objeto entero.
  console.error('Fallo:', e instanceof Error ? e.message : 'error desconocido');
  process.exit(1);
});
