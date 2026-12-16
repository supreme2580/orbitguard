/**
 * Testnet Status Check Script
 * Run with: pnpm check-testnet
 */

import { config } from '../src/config';
import { checkTestnetSetup, getTestnetUSDCSAC } from '../src/services/stellar';
import { rail402Provider } from '../src/services/providers/rail402/rail402.provider';

async function main() {
  console.log('🔍 OrbitGuard Testnet Status Check');
  console.log('===================================\n');
  
  // Check wallet
  console.log('👛 Wallet Status:');
  const wallet = await checkTestnetSetup(config.stellarSecretKey);
  
  console.log(`   Configured: ${wallet.configured ? 'Yes' : 'No'}`);
  if (wallet.publicKey) {
    console.log(`   Public Key: ${wallet.publicKey}`);
    console.log(`   Short: ${wallet.publicKey.slice(0, 6)}...${wallet.publicKey.slice(-4)}`);
  }
  console.log(`   XLM Balance: ${wallet.xlmBalance ?? 'Unavailable'}`);
  console.log(`   USDC Balance: ${wallet.usdcBalance ?? 'Unavailable'} (${wallet.usdcBalanceUnits} units)`);
  console.log(`   Trustline: ${wallet.hasTrustline ? 'Active' : 'Missing'}`);
  console.log(`   Needs Funding: ${wallet.needsFunding ? 'Yes' : 'No'}`);
  console.log(`   Needs Trustline: ${wallet.needsTrustline ? 'Yes' : 'No'}`);
  console.log(`   Needs USDC: ${wallet.needsUSDC ? 'Yes' : 'No'}`);
  
  if (wallet.errors.length > 0) {
    console.log('   Errors:');
    for (const err of wallet.errors) {
      console.log(`     - ${err}`);
    }
  }
  
  // Check USDC SAC
  console.log('\n🪙 USDC SAC Contract:');
  const usdcSac = await getTestnetUSDCSAC();
  console.log(`   ${usdcSac}`);
  
  // Check Rail402 marketplace
  console.log('\n🌐 Rail402 Bazaar (hosted Testnet facilitator):');
  const health = await rail402Provider.health();
  console.log(`   Healthy: ${health.healthy ? 'Yes' : 'No'}`);
  if (health.version) {
    console.log(`   Version: ${health.version}`);
  }
  if (health.error) {
    console.log(`   Error: ${health.error}`);
  }
  
  // Check live catalog
  console.log('\n📋 Rail402 Testnet catalog (stellar:testnet, exact, USDC):');
  let catalogCount = 0;
  try {
    const services = await rail402Provider.list(100);
    catalogCount = services.length;
    console.log(`   Purchasable resources: ${catalogCount}`);
    for (const svc of services.slice(0, 12)) {
      console.log(`   - ${svc.resourceType.toUpperCase()} ${svc.method} ${svc.resourceUrl} (${svc.priceUnits / 1e7} USDC, trust=${svc.trust})`);
    }
  } catch (error) {
    console.log(`   Catalog unavailable: ${error instanceof Error ? error.message : error}`);
  }
  
  // Overall status
  console.log('\n📊 Overall Status:');
  const ready = wallet.configured && wallet.hasTrustline && wallet.usdcBalanceUnits > 0 && health.healthy;
  console.log(`   Ready for demo: ${ready ? '✅ YES' : '❌ NO'}`);
  
  if (!ready) {
    console.log('\n   Missing:');
    if (!wallet.configured) console.log('     - Wallet not configured');
    if (!wallet.hasTrustline) console.log('     - USDC trustline missing');
    if (!wallet.balancesAvailable) console.log('     - Wallet balances unreadable (Horizon error)');
    else if (wallet.usdcBalanceUnits === 0) console.log('     - No USDC balance');
    if (!health.healthy) console.log('     - Rail402 marketplace unavailable');
  }
  
  process.exit(ready ? 0 : 1);
}

main().catch(console.error);
