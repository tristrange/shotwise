import { defineConfig } from 'vitest/config';

// The app-wide vitest config (vite.config.ts) only includes src/**/*.test.ts.
// The audit-private unit tests live next to the script they cover, so run them
// with this dedicated config from app/:
//   npx vitest run --config scripts/audit-private.vitest.config.ts
export default defineConfig({
  test: { include: ['scripts/**/*.test.ts'], environment: 'node' },
});
