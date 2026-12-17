/**
 * The user's NVIDIA API key is kept only in this browser tab's session storage
 * and is sent to the OrbitGuard backend at run time. It is never written to a
 * mission, returned by an API, or persisted in localStorage.
 */

const prefix = 'orbitguard:nvidia-key:';

export function setSessionLlmKey(missionId: string, apiKey: string): void {
  try {
    sessionStorage.setItem(`${prefix}${missionId}`, apiKey);
  } catch {
    // Session storage unavailable — the user can still use the server key.
  }
}

export function getSessionLlmKey(missionId: string): string | undefined {
  try {
    return sessionStorage.getItem(`${prefix}${missionId}`) ?? undefined;
  } catch {
    return undefined;
  }
}

export function clearSessionLlmKey(missionId: string): void {
  try {
    sessionStorage.removeItem(`${prefix}${missionId}`);
  } catch {
    // No-op.
  }
}
