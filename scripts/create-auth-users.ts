/**
 * Create Supabase Auth Users
 *
 * This script creates all the seeded users in Supabase Auth
 * with a temporary password so they can log in.
 *
 * Run: pnpm tsx scripts/create-auth-users.ts
 */

// `dotenv/config` solo carga `.env`, no `.env.local`, así que una variable puesta en
// `.env.local` —donde Next.js espera los secretos locales— no llegaba a este script.
// `loadEnvConfig` aplica la MISMA precedencia que la aplicación (.env → .env.local).
import { loadEnvConfig } from '@next/env';
loadEnvConfig(process.cwd());
import { createClient } from '@supabase/supabase-js';

if (process.env.NODE_ENV === 'production') {
  console.error('ERROR: This seed script must not run in production.');
  process.exit(1);
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

if (!supabaseUrl || !supabaseServiceKey) {
  console.error('❌ Missing environment variables:');
  console.error('   NEXT_PUBLIC_SUPABASE_URL');
  console.error('   SUPABASE_SERVICE_ROLE_KEY');
  process.exit(1);
}

if (!process.env.SEED_PASSWORD) {
  console.error('❌ SEED_PASSWORD env var is required — refusing to use a hardcoded default.');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseServiceKey);

const TEMP_PASSWORD = process.env.SEED_PASSWORD;

// Users to create in Supabase Auth
const users = [
  // OWNER REAL — acceso al panel /admin.
  //
  // El acceso de propietario NO lo concede el rol de la base de datos, sino la variable
  // OWNER_EMAILS (ver lib/admin-auth.ts). Este correo debe coincidir con el que figura
  // allí, o la cuenta se creará pero el panel seguirá denegando el acceso.
  {
    email: 'krrcrypto@gmail.com',
    password: TEMP_PASSWORD,
    email_confirm: true,
    user_metadata: {
      name: 'Kelvin Rivera',
      role: 'SUPER_ADMIN',
    }
  },

  // SUPER_ADMIN de demo (rol en la base; no da acceso al panel /admin)
  {
    email: 'admin@iaevas.do',
    password: TEMP_PASSWORD,
    email_confirm: true,
    user_metadata: {
      name: 'Carlos Rodríguez',
      role: 'SUPER_ADMIN',
    }
  },

  // ORG_ADMINS
  {
    email: 'miguel.dental@iaevas.do',
    password: TEMP_PASSWORD,
    email_confirm: true,
    user_metadata: {
      name: 'Miguel Ángel Rodríguez Pérez',
      role: 'ORG_ADMIN',
      shop_id: 'shop-dental-solo',
    }
  },
  {
    email: 'ana.estetica@iaevas.do',
    password: TEMP_PASSWORD,
    email_confirm: true,
    user_metadata: {
      name: 'Ana Sofía Martínez García',
      role: 'ORG_ADMIN',
      shop_id: 'shop-aesthetic-team',
    }
  },
  {
    email: 'luis.terapia@iaevas.do',
    password: TEMP_PASSWORD,
    email_confirm: true,
    user_metadata: {
      name: 'Luis Manuel Sánchez Flores',
      role: 'ORG_ADMIN',
      shop_id: 'shop-aesthetic-team',
    }
  },
  {
    email: 'carlos.bienestar@iaevas.do',
    password: TEMP_PASSWORD,
    email_confirm: true,
    user_metadata: {
      name: 'Carlos Eduardo Ramírez Luna',
      role: 'ORG_ADMIN',
      shop_id: 'shop-therapy-business',
    }
  },

  // TEAM_LEADERS
  {
    email: 'maria.equipo@iaevas.do',
    password: TEMP_PASSWORD,
    email_confirm: true,
    user_metadata: {
      name: 'María Gabriela Hernández Cruz',
      role: 'TEAM_LEADER',
      shop_id: 'shop-dental-team',
    }
  },
  {
    email: 'jose.sucursal@iaevas.do',
    password: TEMP_PASSWORD,
    email_confirm: true,
    user_metadata: {
      name: 'José María Torres Vargas',
      role: 'TEAM_LEADER',
      shop_id: 'shop-therapy-business',
    }
  },

  // PROFESSIONALS
  {
    email: 'rafael.higienista@iaevas.do',
    password: TEMP_PASSWORD,
    email_confirm: true,
    user_metadata: {
      name: 'Rafael Antonio Rodríguez Pérez',
      role: 'PROFESSIONAL',
      shop_id: 'shop-dental-solo',
    }
  },
  {
    email: 'daniela.esteticista@iaevas.do',
    password: TEMP_PASSWORD,
    email_confirm: true,
    user_metadata: {
      name: 'Daniela Alejandra Sánchez Reyes',
      role: 'PROFESSIONAL',
      shop_id: 'shop-aesthetic-team',
    }
  },
  {
    email: 'pedro.fisioterapeuta@iaevas.do',
    password: TEMP_PASSWORD,
    email_confirm: true,
    user_metadata: {
      name: 'Pedro Miguel García Hernández',
      role: 'PROFESSIONAL',
      shop_id: 'shop-dental-team',
    }
  },
  {
    email: 'sofia.esteticista@iaevas.do',
    password: TEMP_PASSWORD,
    email_confirm: true,
    user_metadata: {
      name: 'Sofía Alejandra Flores Ramos',
      role: 'PROFESSIONAL',
      shop_id: 'shop-aesthetic-team',
    }
  },
  {
    email: 'andres.terapeuta@iaevas.do',
    password: TEMP_PASSWORD,
    email_confirm: true,
    user_metadata: {
      name: 'Andrés Felipe Luna Cruz',
      role: 'PROFESSIONAL',
      shop_id: 'shop-therapy-business',
    }
  },

  // CUSTOMERS
  {
    email: 'juan.cliente@gmail.com',
    password: TEMP_PASSWORD,
    email_confirm: true,
    user_metadata: {
      name: 'Juan Carlos Pérez Martínez',
      role: 'CUSTOMER',
    }
  },
  {
    email: 'laura.cliente@gmail.com',
    password: TEMP_PASSWORD,
    email_confirm: true,
    user_metadata: {
      name: 'Laura Isabel García Sánchez',
      role: 'CUSTOMER',
    }
  },
];

async function main() {
  console.log('🔐 Creating Supabase Auth Users...\n');
  console.log('📧 Using password from SEED_PASSWORD env var (not logged)\n');
  console.log('═══════════════════════════════════════════════════════════\n');

  let successCount = 0;
  let errorCount = 0;

  for (const user of users) {
    try {
      console.log(`📧 Creating user: ${user.email}`);

      const { data, error } = await supabase.auth.admin.createUser({
        email: user.email,
        password: user.password,
        email_confirm: user.email_confirm,
        user_metadata: user.user_metadata,
      });

      if (error) {
        // Check if user already exists
        if (error.message.includes('already been registered')) {
          console.log(`   ⚠️  Already exists, skipping...\n`);

          // Try to update the user instead
          const { error: updateError } = await supabase.auth.admin.updateUserById(
            data.user.id,
            {
              password: user.password,
              email_confirm: true,
              user_metadata: user.user_metadata,
            }
          );

          if (updateError) {
            console.log(`   ❌ Could not update: ${updateError.message}\n`);
            errorCount++;
          } else {
            console.log(`   ✅ Updated existing user\n`);
            successCount++;
          }
        } else {
          console.log(`   ❌ Error: ${error.message}\n`);
          errorCount++;
        }
      } else {
        console.log(`   ✅ Created - ID: ${data.user.id}`);
        console.log(`   👤 Name: ${user.user_metadata.name}`);
        console.log(`   🔑 Role: ${user.user_metadata.role}\n`);
        successCount++;
      }
    } catch (err: any) {
      console.log(`   ❌ Exception: ${err.message}\n`);
      errorCount++;
    }

    // Pausa entre altas.
    //
    // Sin ella, Supabase Auth limita las peticiones en ráfaga y responde con una página
    // HTML de error en lugar de JSON. El cliente intenta parsearla y el fallo aparece
    // como `Unexpected token '<', "<!DOCTYPE "... is not valid JSON`, que no dice nada
    // sobre la causa real. En una ejecución de 15 cuentas fallaron 7 por este motivo.
    await new Promise((resolve) => setTimeout(resolve, 2500));
  }

  console.log('═══════════════════════════════════════════════════════════');
  console.log('✅ Supabase Auth Users Creation Complete!');
  console.log('═══════════════════════════════════════════════════════════\n');

  console.log('📊 Summary:');
  console.log(`   ✅ Successful: ${successCount}`);
  console.log(`   ❌ Errors: ${errorCount}`);
  console.log(`   📧 Total Users: ${users.length}`);
  console.log('\n📖 See CREDENCIALES_TESTING.md for complete login credentials\n');
}

main()
  .catch((err) => {
    console.error('❌ Fatal Error:', err);
    process.exit(1);
  });
