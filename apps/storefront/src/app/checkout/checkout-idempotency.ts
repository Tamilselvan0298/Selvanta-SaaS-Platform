export interface StoredCheckoutIdempotency {
  signature: string;
  key: string;
  reconciliationBlocked?: boolean;
  reconciliationMessage?: string;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface MutableRefLike<T> {
  current: T;
}

export type ResolveIdempotencyKeyResult =
  | { blocked: false; key: string }
  | { blocked: true; key: string; message: string };

export const RECONCILIATION_HOLD_ERROR_CODE = "PAYMENT_RECONCILIATION_REQUIRED";

export const DEFAULT_RECONCILIATION_HOLD_MESSAGE =
  "This checkout requires payment verification before another attempt can be made. Please do not make another payment until store support confirms your existing payment status.";

/**
 * Only confirmed terminal backend outcomes where the prior checkout attempt is safely closed
 * (with no unresolved provider order) rotate the idempotency key.
 * PAYMENT_RECONCILIATION_REQUIRED MUST NEVER rotate the key; it places a persistent hold
 * until explicit backend resolution.
 * Network timeouts, 5xx errors, CHECKOUT_IN_PROGRESS, and CHECKOUT_PROVIDER_STATE_UNKNOWN
 * MUST also preserve the existing key.
 */
const TERMINAL_ROTATION_ERROR_CODES = new Set(["CHECKOUT_ORDER_CLOSED"]);

export function getCheckoutIdempotencyStorageKey(cartId: string): string {
  return `selvanta_checkout_idemp_${cartId}`;
}

export function getSafeSessionStorage(): StorageLike | null {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) {
      return null;
    }
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function defaultGenerateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `chk-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function safeReadStoredRecord(
  storage: StorageLike | null,
  cartId: string,
): StoredCheckoutIdempotency | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(getCheckoutIdempotencyStorageKey(cartId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredCheckoutIdempotency>;
    if (
      parsed &&
      typeof parsed.signature === "string" &&
      typeof parsed.key === "string" &&
      parsed.key.trim().length >= 8
    ) {
      return {
        signature: parsed.signature,
        key: parsed.key.trim(),
        ...(parsed.reconciliationBlocked === true ? { reconciliationBlocked: true } : {}),
        ...(typeof parsed.reconciliationMessage === "string" &&
        parsed.reconciliationMessage.trim().length > 0
          ? { reconciliationMessage: parsed.reconciliationMessage.trim() }
          : {}),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function safeWriteStoredRecord(
  storage: StorageLike | null,
  cartId: string,
  record: StoredCheckoutIdempotency,
): void {
  if (!storage) return;
  try {
    storage.setItem(getCheckoutIdempotencyStorageKey(cartId), JSON.stringify(record));
  } catch {
    // Gracefully fall back to in-memory ref when sessionStorage is blocked/full
  }
}

export function readCheckoutIdempotencyState(
  storage: StorageLike | null,
  cartId: string,
  inMemoryRef: MutableRefLike<StoredCheckoutIdempotency | null>,
): StoredCheckoutIdempotency | null {
  const existing = inMemoryRef.current ?? safeReadStoredRecord(storage, cartId);
  if (existing) {
    inMemoryRef.current = existing;
  }
  return existing;
}

export function clearCheckoutIdempotencyKey(
  storage: StorageLike | null,
  cartId: string,
  inMemoryRef: MutableRefLike<StoredCheckoutIdempotency | null>,
): void {
  inMemoryRef.current = null;
  if (!storage) return;
  try {
    storage.removeItem(getCheckoutIdempotencyStorageKey(cartId));
  } catch {
    // Ignore storage access errors
  }
}

export function isReconciliationHoldError(errorCode: string | undefined): boolean {
  return errorCode === RECONCILIATION_HOLD_ERROR_CODE;
}

/**
 * Persists a cart-scoped reconciliation hold while preserving the existing idempotency key.
 * Prevents further checkout attempts or new key generation until explicit backend resolution.
 */
export function markCheckoutReconciliationHold(params: {
  storage: StorageLike | null;
  cartId: string;
  inMemoryRef: MutableRefLike<StoredCheckoutIdempotency | null>;
  message?: string;
}): StoredCheckoutIdempotency | null {
  const existing = readCheckoutIdempotencyState(params.storage, params.cartId, params.inMemoryRef);
  if (!existing) {
    return null;
  }
  const heldRecord: StoredCheckoutIdempotency = {
    signature: existing.signature,
    key: existing.key,
    reconciliationBlocked: true,
    reconciliationMessage: params.message?.trim() || DEFAULT_RECONCILIATION_HOLD_MESSAGE,
  };
  params.inMemoryRef.current = heldRecord;
  safeWriteStoredRecord(params.storage, params.cartId, heldRecord);
  return heldRecord;
}

/**
 * Clears a reconciliation hold ONLY when the backend explicitly confirms reconciliation has
 * been resolved and a fresh checkout attempt is safe. Returns true only if cleared.
 */
export function clearCheckoutReconciliationHoldOnBackendResolution(params: {
  storage: StorageLike | null;
  cartId: string;
  inMemoryRef: MutableRefLike<StoredCheckoutIdempotency | null>;
  backendConfirmedResolved: boolean;
}): boolean {
  if (!params.backendConfirmedResolved) {
    return false;
  }
  clearCheckoutIdempotencyKey(params.storage, params.cartId, params.inMemoryRef);
  return true;
}

export function resolveCheckoutIdempotencyKey(params: {
  cartId: string;
  payloadSignature: string;
  storage: StorageLike | null;
  inMemoryRef: MutableRefLike<StoredCheckoutIdempotency | null>;
  generateKey?: () => string;
}): ResolveIdempotencyKeyResult {
  const existing = readCheckoutIdempotencyState(params.storage, params.cartId, params.inMemoryRef);

  // Check reconciliation hold FIRST — before payloadSignature comparison!
  // Neither page reload nor editing form fields can bypass the hold or mint a new key.
  if (existing?.reconciliationBlocked) {
    return {
      blocked: true,
      key: existing.key,
      message: existing.reconciliationMessage ?? DEFAULT_RECONCILIATION_HOLD_MESSAGE,
    };
  }

  if (existing && existing.signature === params.payloadSignature) {
    params.inMemoryRef.current = existing;
    safeWriteStoredRecord(params.storage, params.cartId, existing);
    return { blocked: false, key: existing.key };
  }

  const nextRecord: StoredCheckoutIdempotency = {
    signature: params.payloadSignature,
    key: (params.generateKey ?? defaultGenerateIdempotencyKey)(),
  };
  params.inMemoryRef.current = nextRecord;
  safeWriteStoredRecord(params.storage, params.cartId, nextRecord);
  return { blocked: false, key: nextRecord.key };
}

export function shouldRotateIdempotencyKeyOnError(errorCode: string | undefined): boolean {
  return Boolean(errorCode && TERMINAL_ROTATION_ERROR_CODES.has(errorCode));
}

/**
 * Synchronous submission lock helper to prevent rapid double-clicks or simultaneous
 * Enter key presses from launching duplicate concurrent checkout requests.
 */
export async function runWithSyncSubmitLock<T>(
  lockRef: MutableRefLike<boolean>,
  task: () => Promise<T>,
): Promise<{ skipped: true } | { skipped: false; value: T }> {
  if (lockRef.current) {
    return { skipped: true };
  }
  lockRef.current = true;
  try {
    const value = await task();
    return { skipped: false, value };
  } finally {
    lockRef.current = false;
  }
}
