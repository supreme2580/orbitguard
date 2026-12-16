/**
 * OrbitGuard Testnet Setup Script
 * 
 * Generates a dedicated testnet payer account and guides through funding.
 * Run with: pnpm setup:testnet
 */

import { config } from '../src/config';
import { generateTestnetKeypair, fundWithFriendbot, addUSDCTrustline, checkTestnetSetup, getTestnetUSDCSAC } from '../src/services/stellar';
import { writeFileSync, existsSync, chmodSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = join(__filename, '..', '..', '..', '..');

const ENV_PATH = join(__dirname, '.env');

async function main() {
  console.log('🚀 OrbitGuard Testnet Setup');
  console.log('============================\n');
  
  // Check if .env exists
  let envContent = '';
  if (existsSync(ENV_PATH)) {
    envContent = require('fs').readFileSync(ENV_PATH, 'utf-8');
    console.log('📄 Found existing .env file');
  } else {
    console.log('📄 Creating new .env file');
  }
  
  // Parse existing env
  const envVars: Record<string, string> = {};
  for (const line of envContent.split('\n')) {
    const [key, ...valueParts] = line.split('=');
    if (key && !key.startsWith('#')) {
      envVars[key.trim()] = valueParts.join('=').trim();
    }
  }
  
  // Check if we already have a testnet secret
  let secretKey = envVars.STELLAR_SECRET_KEY;
  let isNewKey = false;
  
  if (!secretKey || secretKey === 'REPLACE_WITH_DEDICATED_TESTNET_SECRET') {
    console.log('\n🔑 Generating new testnet keypair...');
    const keypair = generateTestnetKeypair();
    secretKey = keypair.secretKey;
    isNewKey = true;
    console.log(`   Public: ${keypair.publicKey}`);
    console.log(`   Secret: ${secretKey}`);
  } else {
    console.log('\n🔑 Using existing testnet secret key');
    // Validate it's a valid secret key format
    if (secretKey.length !== 56 || !secretKey.startsWith('S')) {
      console.error('❌ Invalid STELLAR_SECRET_KEY format. Must be 56 chars starting with S');
      process.exit(1);
    }
  }
  
  // Update .env
  envVars.STELLAR_SECRET_KEY = secretKey;
  envVars.STELLAR_NETWORK = 'stellar:testnet';
  
  // Write .env
  const newEnvContent = Object.entries(envVars)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n') + '\n';
  
  writeFileSync(ENV_PATH, newEnvContent);
  chmodSync(ENV_PATH, 0o600); // Restrict permissions
  
  console.log('\n✅ .env updated with testnet credentials');
  console.log(`   File: ${ENV_PATH} (permissions: 600)`);
  
  // Check setup status
  console.log('\n🔍 Checking testnet setup...');
  const setup = await checkTestnetSetup(secretKey);
  
  console.log(`\n📋 Account: ${setup.publicKey}`);
  console.log(`   XLM Balance: ${setup.xlmBalance}`);
  console.log(`   USDC Balance: ${setup.usdcBalance}`);
  console.log(`   Has Trustline: ${setup.hasTrustline ? 'Yes' : 'No'}`);
  
  if (setup.needsFunding) {
    console.log('\n💰 Step 1: Fund with Friendbot (XLM)');
    console.log(`   Visit: https://friendbot.stellar.org/?addr=${setup.publicKey}`);
    console.log('   Or run: curl "https://friendbot.stellar.org/?addr=' + setup.publicKey + '"');
    
    const readline = require('readline').createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    
    await new Promise<void>((resolve) => {
      readline.question('\nPress Enter after funding with Friendbot...', () => {
        readline.close();
        resolve();
      });
    });
    
    // Fund automatically
    console.log('   Funding via Friendbot...');
    try {
      await fundWithFriendbot(setup.publicKey!);
      console.log('   ✅ Friendbot funding complete');
    } catch (error) {
      console.log(`   ⚠️  Auto-funding failed: ${error}. Please fund manually.`);
    }
  }
  
  if (setup.needsTrustline) {
    console.log('\n🔗 Step 2: Add USDC Trustline');
    console.log(`   Issuer: GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`);
    
    const readline = require('readline').createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    
    await new Promise<void>((resolve) => {
      readline.question('Press Enter to add trustline automatically...', async () => {
        readline.close();
        try {
          const txHash = await addUSDCTrustline(secretKey!);
          console.log(`   ✅ Trustline added: ${txHash}`);
        } catch (error) {
          console.log(`   ⚠️  Trustline failed: ${error}. Add manually via Stellar Laboratory.`);
        }
        resolve();
      });
    });
  }
  
  if (setup.needsUSDC) {
    console.log('\n💵 Step 3: Get Testnet USDC from Circle Faucet');
    console.log(`   Visit: https://faucet.circle.com/`);
    console.log(`   1. Select "Stellar Testnet"`);
    console.log(`   2. Enter address: ${setup.publicKey}`);
    console.log(`   3. Complete CAPTCHA`);
    console.log(`   4. Submit`);
    
    const readline = require('readline').createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    
    await new Promise<void>((resolve) => {
      readline.question('\nPress Enter after receiving USDC from Circle faucet...', () => {
        readline.close();
        resolve();
      });
    });
  }
  
  // Final verification
  console.log('\n🔍 Final verification...');
  const finalSetup = await checkTestnetSetup(secretKey!);
  
  console.log(`\n✅ Setup Complete!`);
  console.log(`   Public Key: ${finalSetup.publicKey}`);
  console.log(`   XLM Balance: ${finalSetup.xlmBalance}`);
  console.log(`   USDC Balance: ${finalSetup.usdcBalance}`);
  console.log(`   Trustline: ${finalSetup.hasTrustline ? 'Active' : 'Missing'}`);
  
  if (finalSetup.usdcBalanceUnits === 0n) {
    console.log('\n⚠️  Warning: USDC balance is 0. You need USDC to run paid missions.');
    console.log('   Get testnet USDC from: https://faucet.circle.com/');
  }
  
  // Show USDC SAC address
  const usdcSac = await getTestnetUSDCSAC();
  console.log(`\n📋 Testnet USDC SAC: ${usdcSac}`);
  
  console.log('\n🚀 Ready to run: pnpm dev');
}

main().catch(console.error);
