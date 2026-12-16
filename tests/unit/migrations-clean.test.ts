import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DIR = join(process.cwd(), 'prisma/migrations');

describe('migraciones', () => {
  const dirs = readdirSync(DIR).filter((d) => existsSync(join(DIR, d, 'migration.sql')));
  it.each(dirs)('%s empieza por SQL o comentario (sin logs de herramientas)', (d) => {
    const first = readFileSync(join(DIR, d, 'migration.sql'), 'utf8').split('\n').find((l) => l.trim()) ?? '';
    expect(first).toMatch(/^\s*(--|\/\*|[A-Za-z(])/);
    expect(readFileSync(join(DIR, d, 'migration.sql'), 'utf8')).not.toMatch(/injected env|dotenv/);
  });
});
