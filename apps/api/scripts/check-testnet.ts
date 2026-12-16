/**
 * Testnet Status Check Script
 * Run with: pnpm check-testnet
 */

import { config } from '../src/config';
import { checkTestnetSetup, getTestnetUSDCSAC } from '../src/services/stellar';
import { xlm402Provider } from '../src/services/xlm402';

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
  console.log(`   XLM Balance: ${wallet.xlmBalance}`);
  console.log(`   USDC Balance: ${wallet.usdcBalance} (${wallet.usdcBalanceUnits} units)`);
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
  
  // Check XLM402
  console.log('\n🌐 XLM402 Service:');
  const health = await xlm402Provider.checkHealth();
  console.log(`   Healthy: ${health.healthy ? 'Yes' : 'No'}`);
  if (health.data) {
    console.log(`   Status: ${health.data.status}`);
    console.log(`   Version: ${health.data.version || 'unknown'}`);
  }
  if (health.error) {
    console.log(`   Error: ${health.error}`);
  }
  
  // Check catalogue
  console.log('\n📋 XLM402 Catalogue:');
  const catalog = await xlm402Provider.getCatalog();
  const testnetServices = catalog.filter(s => s.testnet === true && s.network === 'stellar:testnet');
  console.log(`   Total services: ${catalog.length}`);
  console.log(`   Testnet services: ${testnetServices.length}`);
  
  for (const svc of testnetServices) {
    console.log(`   - ${svc.method} ${svc.path} ($${svc.price_usd})`);
  }
  
  // Overall status
  console.log('\n📊 Overall Status:');
  const ready = wallet.configured && wallet.hasTrustline && wallet.usdcBalanceUnits > 0n && health.healthy;
  console.log(`   Ready for demo: ${ready ? '✅ YES' : '❌ NO'}`);
  
  if (!ready) {
    console.log('\n   Missing:');
    if (!wallet.configured) console.log('     - Wallet not configured');
    if (!wallet.hasTrustline) console.log('     - USDC trustline missing');
    if (wallet.usdcBalanceUnits === 0n) console.log('     - No USDC balance');
    if (!health.healthy) console.log('     - XLM402 service unavailable');
  }
  
  process.exit(ready ? 0 : 1);
}

main().catch(console.error);
