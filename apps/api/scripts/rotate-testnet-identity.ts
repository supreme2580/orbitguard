/**
 * OrbitGuard Testnet Identity Rotation
 * Run with: pnpm rotate:testnet
 *
 * Generates a NEW dedicated testnet keypair, funds it with Friendbot, adds the
 * USDC trustline, buys a small amount of testnet USDC from the testnet XLM/USDC
 * pool, and writes the secret into the workspace .env (mode 600).
 *
 * Why rotation exists: an earlier testnet secret was accidentally committed in
 * git history (a hardcoded fallback in scripts/swap-xlm-usdc.ts). Per OrbitGuard
 * security policy that key must never be the active payer again. This script
 * produces a fresh identity; the old key and its leftover balance are abandoned.
 *
 * The secret is printed masked. It is only ever written to .env.
 */

import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';
import { readFileSync, writeFileSync, existsSync, chmodSync } from 'fs';

// From apps/api/scripts/rotate-testnet-identity.ts -> go up 4 levels to workspace root
const workspaceRoot = resolve(__filename, '..', '..', '..', '..');
const ENV_PATH = resolve(workspaceRoot, '.env');
loadEnv({ path: ENV_PATH });

import {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from '@stellar/stellar-sdk';

const HORIZON_URL = 'https://horizon-testnet.stellar.org';
const USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const USDC = new Asset('USDC', USDC_ISSUER);

/** XLM to convert to USDC for the demo (testnet has no value; keep it small). */
const SWAP_SEND_MAX_XLM = '100';
const SWAP_DEST_MIN_USDC = '0.05';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitForAccount(horizon: Horizon.Server, publicKey: string, tries = 15): Promise<boolean> {
  for (let i = 0; i < tries; i++) {
    try {
      await horizon.loadAccount(publicKey);
      return true;
    } catch {
      await sleep(2000);
    }
  }
  return false;
}

async function main() {
  console.log('🔑 OrbitGuard Testnet Identity Rotation');
  console.log('=======================================\n');

  const keypair = Keypair.random();
  const publicKey = keypair.publicKey();
  console.log(`New public key: ${publicKey}`);

  const horizon = new Horizon.Server(HORIZON_URL);

  // 1. Friendbot funding
  console.log('\n💰 Funding with Friendbot...');
  const funded = await fetch(`https://friendbot.stellar.org?addr=${encodeURIComponent(publicKey)}`);
  if (!funded.ok) {
    const body = await funded.text();
    throw new Error(`Friendbot failed: HTTP ${funded.status} ${body.slice(0, 200)}`);
  }
  if (!(await waitForAccount(horizon, publicKey))) {
    throw new Error('Friendbot accepted but account never became loadable');
  }
  console.log('   ✅ Account funded');

  // 2. Trustline + USDC swap in one transaction (trustline must precede payment)
  console.log('\n🔗 Adding USDC trustline and buying testnet USDC...');
  const account = await horizon.loadAccount(publicKey);
  const tx = new TransactionBuilder(account, {
    fee: String(Number(BASE_FEE) * 10),
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.changeTrust({ asset: USDC, source: publicKey }))
    .addOperation(
      Operation.pathPaymentStrictSend({
        sendAsset: Asset.native(),
        sendAmount: SWAP_SEND_MAX_XLM,
        destination: publicKey,
        destAsset: USDC,
        destMin: SWAP_DEST_MIN_USDC,
        path: [],
        source: publicKey,
      })
    )
    .setTimeout(60)
    .build();
  tx.sign(keypair);
  const result = await horizon.submitTransaction(tx);
  console.log(`   ✅ Trustline + swap submitted: ${result.hash}`);

  // 3. Verify balances
  await sleep(3000);
  const after = await horizon.loadAccount(publicKey);
  const usdcLine = after.balances.find((b) => 'asset_code' in b && b.asset_code === 'USDC');
  const xlmLine = after.balances.find((b) => b.asset_type === 'native');
  console.log(`\n📊 Balances: XLM=${xlmLine?.balance ?? '0'} USDC=${usdcLine?.balance ?? '0'}`);

  // 4. Write the secret to .env (never printed in full)
  if (!existsSync(ENV_PATH)) {
    throw new Error(`.env not found at ${ENV_PATH}`);
  }
  const original = readFileSync(ENV_PATH, 'utf-8');
  const lines = original.split('\n').map((line) => {
    if (line.trimStart().startsWith('STELLAR_SECRET_KEY=')) {
      return `STELLAR_SECRET_KEY=${keypair.secret()}`;
    }
    return line;
  });
  const hasKey = lines.some((l) => l.trimStart().startsWith('STELLAR_SECRET_KEY='));
  if (!hasKey) lines.push(`STELLAR_SECRET_KEY=${keypair.secret()}`);
  writeFileSync(ENV_PATH, lines.join('\n') + (original.endsWith('\n') ? '' : '\n'));
  chmodSync(ENV_PATH, 0o600);
  console.log(`\n✅ .env updated (permissions 600): ${ENV_PATH}`);
  console.log(`   Secret: ${keypair.secret().slice(0, 8)}... (full value only in .env)`);
  console.log('\n🚀 The new identity is the active OrbitGuard payer.');
  console.log('   The previously exposed testnet key is abandoned.');
}

main().catch((e) => {
  console.error('❌ Rotation failed:', e instanceof Error ? e.message : e);
  process.exit(1);
});