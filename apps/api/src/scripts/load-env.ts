/**
 * Load environment variables from .env file at workspace root
 * This must be imported FIRST before any other modules that read process.env
 */

import { config } from 'dotenv';
import { resolve } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
// From apps/api/src/scripts/load-env.ts -> go up 5 levels to workspace root
const __dirname = resolve(__filename, '..', '..', '..', '..', '..');
config({ path: resolve(__dirname, '.env') });

// Verify critical env vars are loaded
console.log('🔧 Environment loaded from:', resolve(__dirname, '.env'));
console.log('   STELLAR_NETWORK:', process.env.STELLAR_NETWORK);
console.log('   STELLAR_SECRET_KEY:', process.env.STELLAR_SECRET_KEY?.slice(0, 8) + '...');
console.log('   SESSION_SECRET:', process.env.SESSION_SECRET?.slice(0, 8) + '...');
