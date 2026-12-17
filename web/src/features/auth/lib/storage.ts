/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
/**
 * Utilities for managing authentication-related browser storage
 */

// ============================================================================
// LocalStorage Keys
// ============================================================================

const STORAGE_KEYS = {
  AFFILIATE: 'aff',
  STATUS: 'status',
  PENDING_SIGNUP_EMAIL: 'pending_signup_email',
} as const

// ============================================================================
// Affiliate Code Storage
// ============================================================================

/**
 * Get affiliate code from localStorage
 */
export function getAffiliateCode(): string {
  if (typeof window === 'undefined') return ''
  try {
    return window.localStorage.getItem(STORAGE_KEYS.AFFILIATE) ?? ''
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to get affiliate code:', error)
    return ''
  }
}

/**
 * Save affiliate code to localStorage
 */
export function saveAffiliateCode(code: string): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(STORAGE_KEYS.AFFILIATE, code)
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Failed to save affiliate code:', error)
  }
}

const SIMPLE_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Temporarily store an email entered on the sign-in form so the sign-up form
 * can prefill it without exposing PII in URL query parameters.
 */
export function savePendingSignUpEmail(candidate: string): void {
  if (typeof window === 'undefined') return
  const trimmed = candidate.trim()
  try {
    if (SIMPLE_EMAIL_PATTERN.test(trimmed)) {
      window.sessionStorage.setItem(STORAGE_KEYS.PENDING_SIGNUP_EMAIL, trimmed)
    } else {
      window.sessionStorage.removeItem(STORAGE_KEYS.PENDING_SIGNUP_EMAIL)
    }
  } catch {
    // Ignore storage quota or private-mode access errors.
  }
}

/**
 * Read and immediately clear any pending sign-up email handed off from sign-in.
 */
export function consumePendingSignUpEmail(): string {
  if (typeof window === 'undefined') return ''
  try {
    const value =
      window.sessionStorage.getItem(STORAGE_KEYS.PENDING_SIGNUP_EMAIL) ?? ''
    if (value) {
      window.sessionStorage.removeItem(STORAGE_KEYS.PENDING_SIGNUP_EMAIL)
    }
    return value.trim()
  } catch {
    return ''
  }
}
