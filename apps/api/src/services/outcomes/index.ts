/**
 * OrbitGuard Outcome Registry
 *
 * Centralized, human-readable interpretation of every stable outcome code the
 * system can produce: policy denials, tool errors, purchase/settlement
 * results, wallet failures, inference errors, and mission lifecycle failures.
 *
 * Two audiences consume this registry:
 *  1. Nemotron — every structured tool result carries an `explanation` and
 *     `nextAction` written here, so the model explains outcomes in ordinary
 *     language instead of echoing raw codes.
 *  2. The user — the frontend renders the same explanations in activity
 *     events, denials, and receipts.
 *
 * Unknown codes must NEVER be invented into a specific reason: `describeOutcome`
 * returns a safe generic classification for anything not registered.
 */

export interface OutcomeFacts {
  /** A purchase actually completed and settled. */
  purchaseCompleted: boolean;
  /** Mission budget was reserved for this outcome (may still settle). */
  fundsReserved: boolean;
  /** The Stellar signer was invoked (only meaningful when known). */
  signingOccurred: boolean;
  /** An on-chain transaction exists for this outcome. */
  transactionExists: boolean;
}

export interface OutcomeInfo {
  code: string;
  /** Short human-readable title. */
  title: string;
  /** Plain-language explanation of what happened. */
  explanation: string;
  /** How the agent should communicate this outcome to the user. */
  modelGuidance: string;
  /** Suggested safe next action, when one exists. */
  nextAction?: string;
  facts: OutcomeFacts;
}

const NO_FACTS: OutcomeFacts = {
  purchaseCompleted: false,
  fundsReserved: false,
  signingOccurred: false,
  transactionExists: false,
};

function facts(partial: Partial<OutcomeFacts>): OutcomeFacts {
  return { ...NO_FACTS, ...partial };
}

const REGISTRY: Record<string, OutcomeInfo> = {};

function register(
  code: string,
  title: string,
  explanation: string,
  modelGuidance: string,
  factSet: Partial<OutcomeFacts> = {},
  nextAction?: string
): void {
  REGISTRY[code] = { code, title, explanation, modelGuidance, nextAction, facts: facts(factSet) };
}

// ============================================================================
// Policy denials (before signing — no funds moved, no transaction exists)
// ============================================================================

register(
  'MISSION_NOT_APPROVED',
  'Mission not authorized',
  'OrbitGuard could not authorize this purchase because the mission is not in an approved, running state.',
  'Explain that the purchase was not authorized because the mission is not approved or is no longer active. Do not retry.',
  {},
  'Ask the user to approve or restart the mission.'
);

register(
  'MISSION_PAUSED',
  'Mission paused',
  'The mission is paused, so OrbitGuard blocked this purchase.',
  'Explain that the mission is paused and purchases are blocked until it is resumed.',
  {},
  'Ask the user to resume the mission.'
);

register(
  'MISSION_EXPIRED',
  'Mission expired',
  'The mission reached its expiry time, so OrbitGuard blocked this purchase.',
  'Explain that the mission time limit was reached and no further purchases are allowed.',
  {},
  'Ask the user to create a new mission.'
);

register(
  'MISSION_BUDGET_EXHAUSTED',
  'Budget exhausted',
  'OrbitGuard prevented this purchase because the remaining mission budget was insufficient to cover the seller\'s actual charge.',
  'Explain plainly that the remaining budget could not cover this purchase, so the information was not obtained. State what was successfully purchased earlier and what is therefore missing from the answer. Do not retry the same purchase.',
  { fundsReserved: false },
  'Continue with the data already purchased and explain the gap.'
);

register(
  'REQUEST_LIMIT_REACHED',
  'Purchase limit reached',
  'OrbitGuard blocked this purchase because this mission reached its purchase limit.',
  'Explain that the mission reached its maximum number of purchases, so no more data could be bought for this mission.',
  {},
  'Summarize the information already purchased and note the limit.'
);

register(
  'PER_REQUEST_LIMIT_EXCEEDED',
  'Charge too high for this mission',
  'The seller\'s actual charge exceeded what OrbitGuard allows for a single request on this mission, so the purchase was blocked before payment.',
  'Explain that the price the seller requested was above the allowed single-purchase limit, so OrbitGuard stopped it. The information was not obtained.',
  {},
  'Look for a cheaper or different service if one is relevant.'
);

register(
  'SERVICE_NOT_ALLOWLISTED',
  'Service not authorized',
  'OrbitGuard blocked this purchase because the service was not registered for this mission after backend verification.',
  'Explain that OrbitGuard did not authorize this service for the mission, so no purchase was made.',
  {},
  'Choose a different service from the discovery results.'
);

register(
  'NETWORK_NOT_ALLOWED',
  'Unsupported network',
  'The seller requested payment on a network OrbitGuard does not support. Only Stellar Testnet is allowed, so the purchase was rejected before payment.',
  'Explain that the seller asked for payment on an unsupported network and OrbitGuard rejected it for safety. No payment was made and no information was obtained from that seller.',
  {},
  'Choose a different service.'
);

register(
  'ASSET_NOT_ALLOWED',
  'Unsupported payment asset',
  'The seller requested payment in an asset OrbitGuard does not accept. Only Testnet USDC is allowed, so the purchase was rejected before payment.',
  'Explain that the seller asked for an unsupported payment asset and OrbitGuard rejected it. No payment was made.',
  {},
  'Choose a different service.'
);

register(
  'SCHEME_NOT_ALLOWED',
  'Unsupported payment scheme',
  'The seller used a payment scheme OrbitGuard does not support. Only the "exact" x402 scheme is allowed, so the purchase was rejected before payment.',
  'Explain that the seller\'s payment method was not supported and OrbitGuard rejected it. No payment was made.',
  {},
  'Choose a different service.'
);

register(
  'RECIPIENT_NOT_APPROVED',
  'Payment destination rejected',
  'OrbitGuard rejected this purchase because the payment destination did not satisfy the mission\'s payment security rules. No payment was made.',
  'Explain that OrbitGuard rejected the seller\'s payment destination because it did not satisfy the payment security rules, so no information was purchased from that service.',
  {},
  'Choose a different service.'
);

register(
  'TRUST_NOT_APPROVED',
  'Seller trust level not accepted',
  'This marketplace listing has the weakest trust classification ("settled"). OrbitGuard never purchases from such listings, so the request was rejected before payment.',
  'Explain that the marketplace rated this seller too weakly to buy from automatically, so OrbitGuard refused the purchase and no information was obtained.',
  {},
  'Choose a differently-rated service.'
);

register(
  'ARTICLE_DOMAIN_NOT_APPROVED',
  'Destination not approved',
  'The destination of this request is not approved for the mission, so OrbitGuard blocked it.',
  'Explain that the request destination was not approved for this mission and OrbitGuard blocked it.',
  {},
  'Adjust the request to an approved destination or skip it.'
);

register(
  'UNSAFE_URL',
  'Unsafe request URL',
  'OrbitGuard blocked this request because its URL failed safety checks (for example, a private or reserved address).',
  'Explain that OrbitGuard blocked the request because its address was not safe to contact. No payment was made.',
  {},
  'Use a different, publicly resolvable resource.'
);

register(
  'INVALID_PAYMENT_CHALLENGE',
  'Invalid payment request',
  'The payment terms the seller presented could not be validated (for example, a malformed or non-atomic amount), so OrbitGuard rejected the purchase.',
  'Explain that the seller\'s payment request could not be validated and OrbitGuard rejected it. No payment was made.',
  {},
  'Choose a different service.'
);

register(
  'PAYMENT_STATUS_UNCERTAIN',
  'Payment outcome uncertain',
  'OrbitGuard signed and submitted a payment but could not confirm its final outcome. The reservation is retained and OrbitGuard will not automatically try to pay again.',
  'Explain that a payment was made but its confirmation could not be established, so OrbitGuard will not retry it automatically. Treat this purchase\'s data as unavailable unless a later record confirms settlement.',
  { fundsReserved: true, signingOccurred: true },
  'Do not retry. Report the uncertainty and continue with confirmed purchases.'
);

register(
  'POLICY_STORE_UNAVAILABLE',
  'Policy store unavailable',
  'OrbitGuard could not reach its policy database, so it failed closed and blocked the purchase.',
  'Explain that OrbitGuard could not verify its spending rules at that moment, so it blocked the purchase to stay safe.',
  {},
  'Report the outage; do not retry in a loop.'
);

// ============================================================================
// Tool-level errors (discovery / inspection / purchase plumbing)
// ============================================================================

register(
  'INVALID_TOOL_ARGUMENTS',
  'Invalid tool arguments',
  'The arguments for this tool call did not pass OrbitGuard\'s strict validation, so the tool was not executed.',
  'Explain that the call was rejected because its arguments did not match the required format. Correct the arguments or skip this step; nothing was purchased.',
  {},
  'Fix the arguments and retry once, or move on.'
);

register(
  'UNKNOWN_TOOL',
  'Unknown tool',
  'The requested tool does not exist in OrbitGuard, so nothing was executed.',
  'Explain that the tool is not available. Use only the provided tools.',
  {},
  'Use one of the available tools.'
);

register(
  'SERVICE_NOT_FOUND',
  'Service not found',
  'The requested service was not present in the marketplace catalog at purchase time.',
  'Explain that the service could not be found in the marketplace, so no information was obtained from it.',
  {},
  'Re-run discovery and choose a different service.'
);

register(
  'PROVIDER_UNAVAILABLE',
  'Marketplace unavailable',
  'OrbitGuard could not reach the marketplace provider, so it could not retrieve or verify the requested information.',
  'Explain that the marketplace could not be reached, so the information could not be retrieved. Do not invent its contents.',
  {},
  'Report the outage and continue with data already obtained.'
);

// ============================================================================
// Purchase / settlement outcomes (after the policy gate)
// ============================================================================

register(
  'PURCHASE_SETTLED',
  'Purchase settled',
  'The purchase completed: OrbitGuard verified the payment on Stellar Testnet and received the data.',
  'Explain what was obtained, from which service, and how it was used. The authoritative receipt (amount, transaction hash) is appended by OrbitGuard — never invent transaction hashes.',
  { purchaseCompleted: true, fundsReserved: true, signingOccurred: true, transactionExists: true }
);

register(
  'SELLER_REJECTED_PAYMENT',
  'Seller rejected the payment',
  'The seller refused the signed payment and re-issued the payment request. OrbitGuard released the reservation; no funds moved.',
  'Explain that the seller rejected the payment, so no information was obtained and no funds were spent.',
  {},
  'Choose a different service or report the failure.'
);

register(
  'SETTLEMENT_FAILED',
  'Settlement failed',
  'The facilitator reported the settlement failed. OrbitGuard released the reservation; no funds moved.',
  'Explain that the payment did not go through and no information was obtained.',
  {},
  'Continue with confirmed purchases.'
);

register(
  'NO_PAYMENT_CHALLENGE',
  'No payment required or offered',
  'The provider responded without a valid payment request, so OrbitGuard treated the attempt as failed and released any reservation.',
  'Explain that the provider did not present a valid payment request, so no purchase was completed.',
  {},
  'Try a different service.'
);

register(
  'SETTLEMENT_UNCONFIRMED',
  'Settlement not confirmed on-chain',
  'The facilitator reported success, but OrbitGuard could not confirm the transaction on-chain yet. The reservation is retained and the outcome is uncertain — OrbitGuard will not retry automatically.',
  'Explain that payment confirmation could not be established on-chain, so the purchase cannot be counted as complete and will not be retried automatically.',
  { fundsReserved: true, signingOccurred: true },
  'Do not retry. Report the uncertainty.'
);

// ============================================================================
// Personal wallet outcomes
// ============================================================================

register(
  'WALLET_NOT_CONNECTED',
  'Wallet not connected',
  'The mission requires the user\'s connected Stellar wallet, but no wallet is connected to this session.',
  'Explain that the user\'s wallet must be connected before purchases can be funded by it.',
  {},
  'Ask the user to connect their wallet.'
);

register(
  'WALLET_WRONG_NETWORK',
  'Wallet on the wrong network',
  'The connected wallet is not on Stellar Testnet. OrbitGuard only operates on Testnet and will not sign or pay on any other network.',
  'Explain that the wallet must be switched to Stellar Testnet manually in the wallet extension before purchases can proceed.',
  {},
  'Ask the user to switch the wallet network to Testnet.'
);

register(
  'WALLET_REJECTED',
  'Wallet signature rejected',
  'The user rejected the signing request in their wallet, so no transaction was signed and no funds moved.',
  'Explain that the user declined the wallet signature, so this purchase did not happen.',
  {},
  'Do not retry the same signature request automatically.'
);

register(
  'WALLET_TIMEOUT',
  'Wallet signing timed out',
  'The wallet signing request was not completed in time. Nothing was signed and no funds moved; the reservation was released.',
  'Explain that the wallet did not confirm in time, so the purchase did not complete.',
  {},
  'Continue with other data or ask the user to keep the wallet page open.'
);

register(
  'WALLET_DISCONNECTED',
  'Wallet disconnected',
  'The connected wallet was disconnected before the purchase could be signed.',
  'Explain that the wallet connection ended, so the purchase could not proceed.',
  {},
  'Ask the user to reconnect their wallet.'
);

// ============================================================================
// Mission lifecycle
// ============================================================================

register(
  'MISSION_NOT_FOUND',
  'Mission not found',
  'The referenced mission does not exist.',
  'Explain that the mission could not be found.',
  {}
);

register(
  'MISSION_INVALID_STATE',
  'Mission in an invalid state',
  'The mission cannot perform this action in its current state.',
  'Explain that the mission is not in a state that allows this action.',
  {}
);

// ============================================================================
// Lookup helpers
// ============================================================================

const UNKNOWN_OUTCOME: OutcomeInfo = {
  code: 'UNKNOWN',
  title: 'Unrecognized outcome',
  explanation:
    'OrbitGuard received an outcome it could not classify. No specific reason is asserted; the technical code is preserved in the audit record.',
  modelGuidance:
    'Explain that the operation failed for a reason OrbitGuard could not classify, quote that no data was obtained if the purchase did not complete, and point to the audit record. Do not invent a cause.',
  facts: { ...NO_FACTS },
};

/** Classify an inference-provider failure into a safe, generic outcome. */
export function describeInferenceError(code: string | undefined): OutcomeInfo {
  if (code && code.startsWith('nemotron_http_4')) {
    return {
      code: 'INFERENCE_AUTH_OR_REQUEST_ERROR',
      title: 'AI provider rejected the request',
      explanation:
        'The NVIDIA inference provider rejected the request (for example, an invalid API key or malformed request). The mission could not run.',
      modelGuidance:
        'Explain that the AI provider rejected the request and the mission could not run; suggest checking the API key.',
      facts: { ...NO_FACTS },
    };
  }
  if (code === 'nemotron_timeout' || (code && code.startsWith('nemotron_http_5'))) {
    return {
      code: 'INFERENCE_UNAVAILABLE',
      title: 'AI provider unavailable',
      explanation:
        'The NVIDIA inference provider could not be reached or timed out. The mission could not run.',
      modelGuidance:
        'Explain that the AI provider was unreachable, so the mission could not run.',
      facts: { ...NO_FACTS },
      nextAction: 'Retry later or check provider status.',
    };
  }
  return {
    code: 'INFERENCE_ERROR',
    title: 'AI provider error',
    explanation:
      'The AI inference provider returned an error. The mission could not complete.',
    modelGuidance:
      'Explain that the AI provider returned an error and the mission could not complete. Do not fabricate results.',
    facts: { ...NO_FACTS },
  };
}

/**
 * Classify a stable outcome code. Unknown codes return a safe generic
 * classification — never a fabricated specific reason.
 */
export function describeOutcome(code: string | undefined | null): OutcomeInfo {
  if (!code) return UNKNOWN_OUTCOME;
  const exact = REGISTRY[code];
  if (exact) return exact;
  if (code.startsWith('nemotron_')) return describeInferenceError(code);
  return {
    ...UNKNOWN_OUTCOME,
    code,
    explanation: `${UNKNOWN_OUTCOME.explanation} (code: ${code})`,
  };
}

/** True when a code names a policy denial that happens before signing. */
export function isPreSigningDenial(code: string): boolean {
  return (
    REGISTRY[code] !== undefined &&
    !REGISTRY[code]!.facts.signingOccurred &&
    !REGISTRY[code]!.facts.purchaseCompleted
  );
}

export interface ToolOutcomeEnvelope {
  status: 'success' | 'denied' | 'uncertain' | 'error';
  code: string;
  title: string;
  explanation: string;
  modelGuidance: string;
  nextAction?: string;
  facts: OutcomeFacts;
  [key: string]: unknown;
}

/**
 * Build the structured tool result envelope returned to Nemotron. Every tool
 * result carries a plain-language explanation and safe next action so the model
 * never has to interpret raw internal codes.
 */
export function toolOutcome(params: {
  status: ToolOutcomeEnvelope['status'];
  code: string;
  details?: Record<string, unknown>;
  factsOverride?: Partial<OutcomeFacts>;
}): ToolOutcomeEnvelope {
  const info = describeOutcome(params.code);
  return {
    status: params.status,
    code: info.code,
    title: info.title,
    explanation: info.explanation,
    modelGuidance: info.modelGuidance,
    ...(info.nextAction ? { nextAction: info.nextAction } : {}),
    facts: { ...info.facts, ...(params.factsOverride ?? {}) },
    ...(params.details ?? {}),
  };
}
