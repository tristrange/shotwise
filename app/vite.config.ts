import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()],
  test: { include: ['src/**/*.test.ts', 'scripts/audit-private.test.ts', 'scripts/practice-evidence.test.ts'], environment: 'node' },
});
