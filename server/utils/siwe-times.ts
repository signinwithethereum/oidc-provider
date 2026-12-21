import { isValidISO8601Date } from '@signinwithethereum/siwe'

// Clock skew + page-open-to-sign delay tolerance. The GET handler issues
// timestamps at "now", but the user signs some time later — by the time we
// verify, message.expirationTime may exceed (verifyNow + maxSeconds) by a
// few seconds in either direction.
const CLOCK_SKEW_GRACE_MS = 60_000

export interface SiweTimePolicy {
  /** Max seconds from verification time. 0 disables the policy. */
  expirationTime: number
  notBefore: number
}

export interface SiweTimestamps {
  issuedAt?: string
  expirationTime?: string
  notBefore?: string
}

type Field = keyof SiweTimestamps
type FailReason = 'missing' | 'exceeds_max' | 'invalid_format'

/**
 * Validate all supplied timestamps, including fields without a configured limit.
 * When a window is configured, the field must be present, parse to a real
 * timestamp, and not be set further in the future than (now + window +
 * grace). The library's verify() already handles the "in the past" side for
 * expirationTime and "in the future" side for notBefore — this enforces
 * the upper bound on top.
 *
 * @returns Error descriptor, or null if valid.
 */
export function validateSiweTimestamps(
  message: SiweTimestamps,
  policy: SiweTimePolicy,
  now: number = Date.now(),
): { field: Field; reason: FailReason } | null {
  // The signed-string parser requires issuedAt. Older verifiers still need
  // a check that each parsed timestamp is representable by Date.
  if (message.issuedAt !== undefined && !validTimestamp(message.issuedAt)) {
    return { field: 'issuedAt', reason: 'invalid_format' }
  }
  for (const field of ['expirationTime', 'notBefore'] as const) {
    const maxSeconds = policy[field]
    const required = Number.isFinite(maxSeconds) && maxSeconds > 0
    const value = message[field]
    if (value === undefined) {
      if (required) return { field, reason: 'missing' }
      continue
    }
    if (!validTimestamp(value)) return { field, reason: 'invalid_format' }
    if (!required) continue

    const parsed = Date.parse(value)
    const max = now + maxSeconds * 1000 + CLOCK_SKEW_GRACE_MS
    // Date.parse truncates digits after milliseconds. At the exact limit,
    // any further nonzero digit puts the signed instant beyond the policy.
    if (parsed > max || (parsed === max && /\.\d{3}\d*[1-9]/.test(value))) {
      return { field, reason: 'exceeds_max' }
    }
  }
  return null
}

function validTimestamp(value: string): boolean {
  return (
    typeof value === 'string' &&
    isValidISO8601Date(value) &&
    Number.isFinite(Date.parse(value))
  )
}

const FIELD_LABEL: Record<Field, string> = {
  issuedAt: 'Issued At',
  expirationTime: 'Expiration Time',
  notBefore: 'Not Before',
}

export function siweTimestampErrorMessage(
  err: NonNullable<ReturnType<typeof validateSiweTimestamps>>,
): string {
  const label = FIELD_LABEL[err.field]
  switch (err.reason) {
    case 'missing':
      return `SIWE message must include ${label}`
    case 'invalid_format':
      return `SIWE ${label} is not a valid timestamp`
    case 'exceeds_max':
      return `SIWE ${label} exceeds configured maximum`
  }
}
