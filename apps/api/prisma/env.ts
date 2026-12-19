import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Tiny .env loader for tsx scripts and vitest; the Prisma CLI loads apps/api/.env itself.
 * Existing process env always wins. Candidate order: apps/api/.env, cwd/.env, cwd/apps/api/.env.
 */
export function loadEnv(): void {
  const candidates = [
    ...(typeof __dirname !== 'undefined' ? [resolve(__dirname, '..', '.env')] : []),
    resolve(process.cwd(), '.env'),
    resolve(process.cwd(), 'apps/api/.env'),
  ];
  const file = candidates.find((candidate) => existsSync(candidate));
  if (!file) return;

  for (const rawLine of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (process.env[key] !== undefined) continue;

    let value = line.slice(eq + 1).trim();
    const quoted =
      (value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"));
    if (quoted) value = value.slice(1, -1);
    else value = value.replace(/\s+#.*$/, '');
    process.env[key] = value;
  }
}
