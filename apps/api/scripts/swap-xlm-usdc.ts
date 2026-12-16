/**
 * Swap XLM → USDC on Stellar Testnet using Built-in DEX (Path Payment)
 * Run with: pnpm exec tsx scripts/swap-xlm-usdc.ts
 */

import { config as loadEnv } from 'dotenv';
import { resolve } from 'path';

// From apps/api/scripts/swap-xlm-usdc.ts -> go up 4 levels to workspace root
const workspaceRoot = resolve(__filename, '..', '..', '..', '..');
loadEnv({ path: resolve(workspaceRoot, '.env') });

import { Keypair, Horizon, rpc, Networks, TransactionBuilder, Asset, Operation } from '@stellar/stellar-sdk';

// Secrets come ONLY from the workspace .env (gitignored). Never hardcode keys.
const SECRET_KEY = process.env.STELLAR_SECRET_KEY;

const HORIZON_URL = 'https://horizon-testnet.stellar.org';
const RPC_URL = 'https://soroban-testnet.stellar.org';

const USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const USDC_ASSET = new Asset('USDC', USDC_ISSUER);
const XLM_ASSET = Asset.native();

/** Shape of the Horizon /paths/strict-send response (only the fields we use). */
interface StrictSendPath {
  destination_amount: string;
  path: Array<{
    asset_type: string;
    asset_code?: string;
    asset_issuer?: string;
  }>;
}
interface StrictSendResponse {
  records?: StrictSendPath[];
}

async function findPath(horizon: Horizon.Server, sourceAccount: string, sendAsset: Asset, destAsset: Asset, sendAmount: string) {
  // Use Horizon's paths endpoint directly via fetch
  const params = new URLSearchParams({
    source_account: sourceAccount,
    destination_asset_type: destAsset.getAssetType(),
    destination_asset_code: destAsset.getCode() || '',
    destination_asset_issuer: destAsset.getIssuer() || '',
    source_amount: sendAmount,
  });
  
  // For native asset, we need to specify it differently
  const pathParams = new URLSearchParams({
    source_account: sourceAccount,
    destination_asset_type: destAsset.getAssetType(),
    destination_asset_code: destAsset.getCode() || '',
    destination_asset_issuer: destAsset.getIssuer() || '',
    source_asset_type: sendAsset.getAssetType(),
    source_asset_code: sendAsset.getCode() || '',
    source_asset_issuer: sendAsset.getIssuer() || '',
    source_amount: sendAmount,
  });
  
  // Try the strict send paths endpoint
  const url = `${HORIZON_URL}/paths/strict-send?${pathParams.toString()}`;
  console.log(`   Querying: ${url}`);
  
  const response = await fetch(url);
  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Path finding failed: ${response.status} ${err}`);
  }
  return (await response.json()) as StrictSendResponse;
}

async function main() {
  console.log('🔄 XLM → USDC Swap via Stellar Built-in DEX');
  console.log('============================================\n');

  if (!SECRET_KEY) {
    console.error('❌ STELLAR_SECRET_KEY is not set. Add it to the workspace .env file.');
    process.exit(1);
  }

  const keypair = Keypair.fromSecret(SECRET_KEY);
  const publicKey = keypair.publicKey();
  console.log(`Account: ${publicKey}`);

  const horizon = new Horizon.Server(HORIZON_URL);
  const rpcServer = new rpc.Server(RPC_URL, { allowHttp: false });

  // Load account
  const account = await horizon.loadAccount(publicKey);
  console.log(`\nBalances before:`);
  for (const b of account.balances) {
    if (b.asset_type === 'native') console.log(`  XLM: ${b.balance}`);
    else if ('asset_code' in b) console.log(`  ${b.asset_code}: ${b.balance}`);
  }

  // Check USDC trustline (narrow to credit assets via the asset_code property)
  const hasUSDCTrustline = account.balances.some(b =>
    'asset_code' in b && b.asset_code === 'USDC' && b.asset_issuer === USDC_ISSUER
  );
  
  if (!hasUSDCTrustline) {
    console.log('❌ No USDC trustline! Run setup:testnet first');
    process.exit(1);
  }

  // Strict send amount: 100 XLM
  const sendAmount = '100';
  
  console.log(`\nSwap: ${sendAmount} XLM → USDC`);

  // Find path
  console.log('\n🔍 Finding path...');
  try {
    const pathResult = await findPath(horizon, publicKey, XLM_ASSET, USDC_ASSET, sendAmount);
    console.log('   Path result:', JSON.stringify(pathResult, null, 2));
    
    // Build path from result
    let path: Asset[] = [];
    let destMin = '0.01';
    
    if (pathResult.records && pathResult.records.length > 0) {
      const best = pathResult.records[0];
      if (!best) throw new Error('Malformed paths response: empty record');
      destMin = best.destination_amount;
      path = best.path.map((p) => {
        if (p.asset_type === 'native') return XLM_ASSET;
        if (!p.asset_code || !p.asset_issuer) {
          throw new Error('Path asset missing code or issuer');
        }
        return new Asset(p.asset_code, p.asset_issuer);
      });
      console.log(`   ✅ Path found: ${best.path.map((p) => p.asset_code || 'XLM').join(' → ')}`);
      console.log(`   Destination min: ${destMin} USDC`);
    } else {
      // Direct path
      path = [XLM_ASSET, USDC_ASSET];
      console.log('   Using direct path: XLM → USDC');
    }

    // Build path payment strict send
    const tx = new TransactionBuilder(account, {
      fee: '200000',
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(Operation.pathPaymentStrictSend({
        sendAsset: XLM_ASSET,
        sendAmount,
        destination: publicKey,
        destAsset: USDC_ASSET,
        destMin,
        path,
      }))
      .setTimeout(30)
      .build();

    tx.sign(keypair);
    
    console.log('\n📤 Submitting path payment...');
    const result = await horizon.submitTransaction(tx);
    console.log('✅ Swap successful!');
    console.log(`   Hash: ${result.hash}`);
    console.log(`   Ledger: ${result.ledger}`);
    
    // Check new balance
    const newAccount = await horizon.loadAccount(publicKey);
    console.log('\nBalances after:');
    for (const b of newAccount.balances) {
      if (b.asset_type === 'native') console.log(`  XLM: ${b.balance}`);
      else if ('asset_code' in b) console.log(`  ${b.asset_code}: ${b.balance}`);
    }
    
  } catch (e) {
    console.error('❌ Swap failed:', String(e).slice(0, 300));
    
    // Fallback: try direct path payment
    console.log('\n🔄 Trying direct path payment...');
    try {
      const tx = new TransactionBuilder(account, {
        fee: '200000',
        networkPassphrase: Networks.TESTNET,
      })
        .addOperation(Operation.pathPaymentStrictSend({
          sendAsset: XLM_ASSET,
          sendAmount,
          destination: publicKey,
          destAsset: USDC_ASSET,
          destMin: '0.01',
          path: [XLM_ASSET, USDC_ASSET],
        }))
        .setTimeout(30)
        .build();

      tx.sign(keypair);
      const result = await horizon.submitTransaction(tx);
      console.log('✅ Direct swap successful!');
      console.log(`   Hash: ${result.hash}`);
      
      const newAccount = await horizon.loadAccount(publicKey);
      console.log('\nBalances after:');
      for (const b of newAccount.balances) {
        if (b.asset_type === 'native') console.log(`  XLM: ${b.balance}`);
        else if ('asset_code' in b) console.log(`  ${b.asset_code}: ${b.balance}`);
      }
    } catch (e2) {
      console.error('❌ Direct also failed:', String(e2).slice(0, 300));
      process.exit(1);
    }
  }
}

main().catch(e => { console.error('FATAL:', e); process.exit(1); });
