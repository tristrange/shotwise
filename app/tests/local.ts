import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export function localStack() {
  // Invoke the installed CLI directly in each Playwright worker.
  const cli = fileURLToPath(import.meta.resolve('supabase/dist/supabase.js'));
  const result = execFileSync(
    process.execPath,
    [cli, 'status', '--output', 'json'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const status = z
    .object({
      API_URL: z.string(),
      PUBLISHABLE_KEY: z.string(),
      SERVICE_ROLE_KEY: z.string(),
      DB_URL: z.string(),
    })
    .parse(JSON.parse(result));
  if (
    !/^http:\/\/(127\.0\.0\.1|localhost):/.test(status.API_URL) ||
    !status.DB_URL.includes('127.0.0.1:')
  )
    throw new Error('Acceptance tests only run against local Supabase.');
  return status;
}
