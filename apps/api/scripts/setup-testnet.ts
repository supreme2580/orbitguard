/**
 * OrbitGuard Testnet Setup Script
 * Run with: pnpm setup:testnet
 */

import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';

// From apps/api/scripts/setup-testnet.ts -> go up 4 levels to workspace root
const workspaceRoot = resolve(__filename, '..', '..', '..', '..');
loadEnv({ path: resolve(workspaceRoot, '.env') });

import { Keypair, Horizon, Networks, TransactionBuilder, Operation, Asset } from '@stellar/stellar-sdk';
import { writeFileSync, existsSync, chmodSync, readFileSync } from 'fs';

const ENV_PATH = resolve(workspaceRoot, '.env');

const TESTNET_USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

async function getTestnetUSDCSAC(): Promise<string> {
  try {
    const mod = await import('@x402/stellar');
    return mod.USDC_TESTNET_ADDRESS || 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
  } catch {
    return 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
  }
}

async function fundWithFriendbot(publicKey: string): Promise<void> {
  const response = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(publicKey)}`);
  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Friendbot funding failed: ${error}`);
  }
  await new Promise(resolve => setTimeout(resolve, 3000));
}

async function addUSDCTrustline(secretKey: string): Promise<string> {
  const keypair = Keypair.fromSecret(secretKey);
  const horizon = new Horizon.Server('https://horizon-testnet.stellar.org');
  const account = await horizon.loadAccount(keypair.publicKey());
  
  const transaction = new TransactionBuilder(account, {
    fee: '100000',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.changeTrust({
        asset: new Asset('USDC', TESTNET_USDC_ISSUER),
        source: keypair.publicKey(),
      })
    )
    .setTimeout(30)
    .build();
  
  transaction.sign(keypair);
  const result = await horizon.submitTransaction(transaction);
  return result.hash;
}

async function checkTestnetSetup(secretKey?: string) {
  if (!secretKey) {
    console.log('   [debug] checkTestnetSetup: no secretKey');
    return { configured: false, publicKey: '', usdcBalance: '0.00', usdcBalanceUnits: 0n, hasTrustline: false, xlmBalance: '0.0000000', needsFunding: true, needsTrustline: true, needsUSDC: true, errors: ['No secret key'] };
  }
  
  const keypair = Keypair.fromSecret(secretKey);
  const publicKey = keypair.publicKey();
  console.log(`   [debug] checkTestnetSetup: secretKey len=${secretKey.length}, publicKey="${publicKey}"`);
  
  try {
    const horizon = new Horizon.Server('https://horizon-testnet.stellar.org');
    const account = await horizon.loadAccount(publicKey);
    
    // Narrow to credit assets: only BalanceLineAsset carries asset_code/asset_issuer.
    const usdcBalance = account.balances.find(b => 'asset_code' in b && b.asset_code === 'USDC' && b.asset_issuer === TESTNET_USDC_ISSUER);
    const xlmBalance = account.balances.find(b => b.asset_type === 'native');
    const hasTrustline = !!usdcBalance;
    const usdcUnits = usdcBalance ? BigInt(Math.floor(parseFloat(usdcBalance.balance) * 10_000_000)) : 0n;
    const usdcFormatted = usdcUnits === 0n ? '0.00' : (usdcUnits / 10_000_000n).toString() + '.' + (usdcUnits % 10_000_000n).toString().padStart(7, '0').replace(/0+$/, '');
    
    return {
      configured: true,
      publicKey,
      usdcBalance: usdcFormatted,
      usdcBalanceUnits: usdcUnits,
      hasTrustline,
      xlmBalance: xlmBalance?.balance || '0.0000000',
      needsFunding: parseFloat(xlmBalance?.balance || '0') < 1,
      needsTrustline: !hasTrustline,
      needsUSDC: usdcUnits === 0n,
      errors: [],
    };
  } catch (e) {
    const errStr = String(e);
    console.log(`   [DEBUG CATCH] errStr="${errStr.slice(0, 200)}"`);
    const isNotFound = errStr.includes('Not Found') || errStr.includes('not_found') || errStr.includes('404') || errStr.includes('NotFound');
    console.log(`   [DEBUG CATCH] errStr="${errStr.slice(0, 200)}", isNotFound=${isNotFound}`);
    if (isNotFound) {
      console.log(`   [DEBUG CATCH] MATCHED not found, returning publicKey="${publicKey}"`);
      const result = { configured: true, publicKey, usdcBalance: '0.00', usdcBalanceUnits: 0n, hasTrustline: false, xlmBalance: '0.0000000', needsFunding: true, needsTrustline: true, needsUSDC: true, errors: [] };
      console.log(`   [DEBUG CATCH] result.publicKey="${result.publicKey}"`);
      return result;
    }
    console.error('   [DEBUG CATCH] UNMATCHED ERROR:', e);
    return { configured: false, publicKey: '', usdcBalance: '0.00', usdcBalanceUnits: 0n, hasTrustline: false, xlmBalance: '0.0000000', needsFunding: true, needsTrustline: true, needsUSDC: true, errors: [String(e)] };
  }
}

async function main() {
  console.log('🚀 OrbitGuard Testnet Setup');
  console.log('============================\n');
  
  let envContent = '';
  if (existsSync(ENV_PATH)) {
    envContent = readFileSync(ENV_PATH, 'utf-8');
    console.log('📄 Found existing .env file');
  } else {
    console.log('📄 Creating new .env file');
  }
  
  const envVars: Record<string, string> = {};
  for (const line of envContent.split('\n')) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#')) {
      const [key, ...valueParts] = trimmed.split('=');
      if (key) envVars[key.trim()] = valueParts.join('=').trim();
    }
  }
  
  let secretKey = envVars.STELLAR_SECRET_KEY;
  let isNewKey = false;
  
  if (!secretKey || secretKey === 'REPLACE_WITH_DEDICATED_TESTNET_SECRET' || secretKey.length !== 56) {
    console.log('\n🔑 Generating new testnet keypair...');
    const keypair = Keypair.random();
    secretKey = keypair.secret();
    console.log(`   Public: ${keypair.publicKey()}`);
    // Never print full secrets; the key is written to .env (mode 600) below.
    console.log(`   Secret: ${secretKey.slice(0, 8)}... (full value saved to .env)`);
    isNewKey = true;
  } else {
    console.log('\n🔑 Using existing testnet secret key');
    const kp = Keypair.fromSecret(secretKey);
    console.log(`   Public: ${kp.publicKey()}`);
  }
  
  // Update .env
  envVars.STELLAR_SECRET_KEY = secretKey;
  envVars.STELLAR_NETWORK = 'stellar:testnet';
  envVars.SESSION_SECRET = envVars.SESSION_SECRET || 'REPLACE_WITH_RANDOM_LONG_SECRET_FOR_DEVELOPMENT_ONLY';
  envVars.LLM_BASE_URL = envVars.LLM_BASE_URL || '';
  envVars.LLM_API_KEY = envVars.LLM_API_KEY || '';
  envVars.LLM_MODEL = envVars.LLM_MODEL || '';
  
  const newEnvContent = Object.entries(envVars).map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
  writeFileSync(ENV_PATH, newEnvContent);
  chmodSync(ENV_PATH, 0o600);
  
  console.log('\n✅ .env updated');
  console.log(`   File: ${ENV_PATH} (permissions: 600)`);
  
  console.log('\n🔍 Checking testnet setup...');
  const setup = await checkTestnetSetup(secretKey);
  
  console.log(`   [MAIN] setup.publicKey = "${setup.publicKey}"`);
  console.log(`\n📋 Account: ${setup.publicKey}`);
  console.log(`   XLM Balance: ${setup.xlmBalance}`);
  console.log(`   USDC Balance: ${setup.usdcBalance}`);
  console.log(`   Has Trustline: ${setup.hasTrustline ? 'Yes' : 'No'}`);
  
  // Auto-fund if needed
  if (setup.needsFunding) {
    console.log('\n💰 Step 1: Funding with Friendbot (XLM)...');
    console.log(`   Account: ${setup.publicKey}`);
    if (!setup.publicKey) {
      console.log('   ❌ No public key available');
    } else {
      try {
        await fundWithFriendbot(setup.publicKey);
        console.log('   ✅ Friendbot funding complete');
      } catch (e) {
        console.log(`   ⚠️  Auto-fund failed: ${e}`);
        console.log(`   Manual: https://friendbot.stellar.org/?addr=${setup.publicKey}`);
      }
    }
  }
  
  // Re-check after funding
  const afterFund = await checkTestnetSetup(secretKey);
  console.log(`\n📋 After funding: XLM=${afterFund.xlmBalance}, Trustline=${afterFund.hasTrustline}, Key="${afterFund.publicKey}"`);
  
  // Add trustline if needed
  if (afterFund.needsTrustline && afterFund.publicKey) {
    console.log('\n🔗 Step 2: Adding USDC Trustline...');
    try {
      const tx = await addUSDCTrustline(secretKey);
      console.log(`   ✅ Trustline added: ${tx}`);
    } catch (e) {
      console.log(`   ⚠️  Trustline failed: ${e}`);
      console.log('   Manual: Use Stellar Laboratory with issuer GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
    }
  }
  
  // Re-check after trustline
  const afterTrust = await checkTestnetSetup(secretKey);
  console.log(`\n📋 After trustline: USDC=${afterTrust.usdcBalance}, Trustline=${afterTrust.hasTrustline}, Key="${afterTrust.publicKey}"`);
  
  // Circle faucet
  if (afterTrust.needsUSDC && afterTrust.publicKey) {
    console.log('\n💵 Step 3: Get Testnet USDC from Circle Faucet (MANUAL REQUIRED)');
    console.log(`   Visit: https://faucet.circle.com/`);
    console.log(`   1. Select "Stellar Testnet"`);
    console.log(`   2. Enter: ${afterTrust.publicKey}`);
    console.log(`   3. Complete CAPTCHA`);
    console.log(`   4. Submit`);
    
    const readline = (await import('readline')).createInterface({ input: process.stdin, output: process.stdout });
    await new Promise<void>(resolve => readline.question('\nPress Enter after receiving USDC from Circle faucet...', () => { readline.close(); resolve(); }));
  }
  
  // Final
  const final = await checkTestnetSetup(secretKey);
  console.log(`\n✅ Setup Complete!`);
  console.log(`   Public Key: ${final.publicKey}`);
  console.log(`   XLM: ${final.xlmBalance}`);
  console.log(`   USDC: ${final.usdcBalance}`);
  console.log(`   Trustline: ${final.hasTrustline ? 'Active' : 'Missing'}`);
  
  if (final.usdcBalance === '0.00') console.log('\n⚠️  Need USDC from Circle faucet to run paid missions');
  
  const sac = await getTestnetUSDCSAC();
  console.log(`\n📋 Testnet USDC SAC: ${sac}`);
  console.log('\n🚀 Ready: pnpm dev');
  process.exit(0);
}

main().catch(e => { console.error('FATAL:', e); process.exit(1); });
