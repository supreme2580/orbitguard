/**
 * OrbitGuard Stellar Service
 * 
 * Handles Stellar Testnet account setup, balance queries, and transaction lookups.
 * Uses @stellar/stellar-sdk for all on-chain interactions.
 */

import { Keypair, Horizon, rpc, Networks, xdr } from '@stellar/stellar-sdk';
import { config } from '../../config';
import { formatUSDC, parseUSDC, USDC_DECIMALS, StellarAddressSchema, StellarTxHashSchema } from '@orbitguard/shared';
import { z } from 'zod';

// Testnet USDC Classic Issuer (for trustline)
export const TESTNET_USDC_ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';

// Testnet USDC SAC Contract Address (from @x402/stellar)
// This will be imported from the x402 package at runtime
let TESTNET_USDC_SAC_ADDRESS: string | null = null;

export async function getTestnetUSDCSAC(): Promise<string> {
  if (TESTNET_USDC_SAC_ADDRESS) return TESTNET_USDC_SAC_ADDRESS;
  
  try {
    const { USDC_TESTNET_ADDRESS } = await import('@x402/stellar');
    TESTNET_USDC_SAC_ADDRESS = USDC_TESTNET_ADDRESS;
    return USDC_TESTNET_ADDRESS;
  } catch (error) {
    console.warn('Could not import USDC_TESTNET_ADDRESS from @x402/stellar, using fallback');
    // Fallback to known testnet SAC address
    TESTNET_USDC_SAC_ADDRESS = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
    return TESTNET_USDC_SAC_ADDRESS;
  }
}

// Initialize Horizon and RPC clients
const horizon = new Horizon.Server(config.stellarHorizonUrl);
const rpcServer = new rpc.Server(config.stellarRpcUrl, { allowHttp: false });

// ============================================================================
// Account Management
// ============================================================================

export interface TestnetAccount {
  publicKey: string;
  secretKey: string;
  usdcBalance: string; // formatted USDC
  usdcBalanceUnits: bigint; // raw base units
  hasTrustline: boolean;
  xlmBalance: string;
}

/**
 * Generate a new testnet keypair
 */
export function generateTestnetKeypair(): { publicKey: string; secretKey: string } {
  const keypair = Keypair.random();
  return {
    publicKey: keypair.publicKey(),
    secretKey: keypair.secretKey(),
  };
}

/**
 * Fund account with Friendbot
 */
export async function fundWithFriendbot(publicKey: string): Promise<void> {
  const response = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(publicKey)}`);
  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Friendbot funding failed: ${error}`);
  }
  // Wait a moment for the network to process
  await new Promise(resolve => setTimeout(resolve, 2000));
}

/**
 * Add USDC trustline to account
 */
export async function addUSDCTrustline(secretKey: string): Promise<string> {
  const keypair = Keypair.fromSecret(secretKey);
  const account = await horizon.loadAccount(keypair.publicKey());
  
  const transaction = new rpc.TransactionBuilder(account, {
    fee: '100000',
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      rpc.Operation.changeTrust({
        asset: new rpc.Asset('USDC', TESTNET_USDC_ISSUER, 'credit_alphanum4'),
        source: keypair.publicKey(),
      })
    )
    .setTimeout(30)
    .build();
  
  transaction.sign(keypair);
  
  const result = await horizon.submitTransaction(transaction);
  return result.hash;
}

/**
 * Check if account has USDC trustline
 */
export async function hasUSDCTrustline(publicKey: string): Promise<boolean> {
  try {
    const account = await horizon.loadAccount(publicKey);
    return account.balances.some(
      b => b.asset_type !== 'native' && 
           b.asset_code === 'USDC' && 
           b.asset_issuer === TESTNET_USDC_ISSUER
    );
  } catch {
    return false;
  }
}

/**
 * Get USDC balance for account
 */
export async function getUSDCBalance(publicKey: string): Promise<{ formatted: string; units: bigint }> {
  try {
    const account = await horizon.loadAccount(publicKey);
    const usdcBalance = account.balances.find(
      b => b.asset_type !== 'native' && 
           b.asset_code === 'USDC' && 
           b.asset_issuer === TESTNET_USDC_ISSUER
    );
    
    if (!usdcBalance) {
      return { formatted: '0.00', units: 0n };
    }
    
    const units = BigInt(Math.floor(parseFloat(usdcBalance.balance) * 10_000_000));
    return { formatted: formatUSDC(units), units };
  } catch {
    return { formatted: '0.00', units: 0n };
  }
}

/**
 * Get XLM balance for account
 */
export async function getXLMBalance(publicKey: string): Promise<string> {
  try {
    const account = await horizon.loadAccount(publicKey);
    const xlmBalance = account.balances.find(b => b.asset_type === 'native');
    return xlmBalance?.balance || '0.0000000';
  } catch {
    return '0.0000000';
  }
}

/**
 * Get full testnet account status
 */
export async function getTestnetAccountStatus(secretKey: string): Promise<TestnetAccount> {
  const keypair = Keypair.fromSecret(secretKey);
  const publicKey = keypair.publicKey();
  
  const [usdcBalance, xlmBalance, hasTrustline] = await Promise.all([
    getUSDCBalance(publicKey),
    getXLMBalance(publicKey),
    hasUSDCTrustline(publicKey),
  ]);
  
  return {
    publicKey,
    secretKey,
    usdcBalance: usdcBalance.formatted,
    usdcBalanceUnits: usdcBalance.units,
    hasTrustline,
    xlmBalance,
  };
}

// ============================================================================
// Transaction Lookup
// ============================================================================

export interface TransactionEvidence {
  hash: string;
  ledger: number;
  confirmed: boolean;
  successful: boolean;
  feeCharged: string;
  explorerUrl: string;
  rawEnvelopeXdr?: string;
}

/**
 * Look up transaction on Stellar Testnet
 */
export async function lookupTransaction(hash: string): Promise<TransactionEvidence | null> {
  try {
    const tx = await horizon.transactions().transaction(hash).call();
    
    const successful = tx.successful === true;
    const ledger = tx.ledger;
    
    return {
      hash,
      ledger,
      confirmed: true,
      successful,
      feeCharged: tx.fee_charged || '0',
      explorerUrl: `https://stellar.expert/explorer/testnet/tx/${hash}`,
      rawEnvelopeXdr: tx.envelope_xdr,
    };
  } catch (error) {
    // Transaction not found or other error
    return null;
  }
}

/**
 * Verify transaction hash format
 */
export function isValidTxHash(hash: string): boolean {
  return StellarTxHashSchema.safeParse(hash).success;
}

/**
 * Verify Stellar address format
 */
export function isValidStellarAddress(address: string): boolean {
  return StellarAddressSchema.safeParse(address).success;
}

// ============================================================================
// Amount Helpers
// ============================================================================

/**
 * Convert human-readable USDC to base units (7 decimals)
 */
export function usdcToUnits(usdc: string): bigint {
  return parseUSDC(usdc);
}

/**
 * Convert base units to human-readable USDC
 */
export function unitsToUSDC(units: bigint): string {
  return formatUSDC(units);
}

// ============================================================================
// Testnet Setup Verification
// ============================================================================

export interface TestnetSetupStatus {
  configured: boolean;
  publicKey?: string;
  usdcBalance: string;
  usdcBalanceUnits: bigint;
  hasTrustline: boolean;
  xlmBalance: string;
  needsFunding: boolean;
  needsTrustline: boolean;
  needsUSDC: boolean;
  errors: string[];
}

/**
 * Check complete testnet setup status
 */
export async function checkTestnetSetup(secretKey?: string): Promise<TestnetSetupStatus> {
  const errors: string[] = [];
  
  if (!secretKey) {
    return {
      configured: false,
      usdcBalance: '0.00',
      usdcBalanceUnits: 0n,
      hasTrustline: false,
      xlmBalance: '0.0000000',
      needsFunding: true,
      needsTrustline: true,
      needsUSDC: true,
      errors: ['No secret key configured'],
    };
  }
  
  try {
    const status = await getTestnetAccountStatus(secretKey);
    
    return {
      configured: true,
      publicKey: status.publicKey,
      usdcBalance: status.usdcBalance,
      usdcBalanceUnits: status.usdcBalanceUnits,
      hasTrustline: status.hasTrustline,
      xlmBalance: status.xlmBalance,
      needsFunding: parseFloat(status.xlmBalance) < 1,
      needsTrustline: !status.hasTrustline,
      needsUSDC: status.usdcBalanceUnits === 0n,
      errors,
    };
  } catch (error) {
    errors.push(`Failed to check account: ${error}`);
    return {
      configured: false,
      usdcBalance: '0.00',
      usdcBalanceUnits: 0n,
      hasTrustline: false,
      xlmBalance: '0.0000000',
      needsFunding: true,
      needsTrustline: true,
      needsUSDC: true,
      errors,
    };
  }
}
