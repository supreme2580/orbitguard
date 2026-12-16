/**
 * Drizzle Studio Launcher
 * Run with: pnpm db:studio
 */

import { spawn } from 'child_process';

const studio = spawn('npx', ['drizzle-kit', 'studio'], {
  stdio: 'inherit',
  shell: true,
});

studio.on('error', (err) => {
  console.error('Failed to start Drizzle Studio:', err);
  process.exit(1);
});
