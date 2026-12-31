// src/lib/nostr.js - Nostr authentication utilities
// Uses @cloistr/collab-common for NIP-07/NIP-46 signer management
import { nip19 } from 'nostr-tools';

// ============================================
// NIP-07 Browser Extension Support
// ============================================

/**
 * Check if a NIP-07 compatible browser extension is available
 */
export function hasNostrExtension() {
  return typeof window !== 'undefined' && typeof window.nostr !== 'undefined';
}

/**
 * Wait for nostr extension to be available (some extensions load async)
 */
export async function waitForNostrExtension(timeoutMs = 3000) {
  if (hasNostrExtension()) return true;

  return new Promise((resolve) => {
    const startTime = Date.now();
    const checkInterval = setInterval(() => {
      if (hasNostrExtension()) {
        clearInterval(checkInterval);
        resolve(true);
      } else if (Date.now() - startTime > timeoutMs) {
        clearInterval(checkInterval);
        resolve(false);
      }
    }, 100);
  });
}

// ============================================
// Authentication Helpers
// ============================================

/**
 * Create an unsigned authentication event for challenge-response
 */
export function createAuthEvent(pubkey, challenge, nonce) {
  const content = JSON.stringify({ challenge, nonce });

  return {
    kind: 27235, // NIP-98 HTTP Auth event kind
    created_at: Math.floor(Date.now() / 1000),
    tags: [
      ['u', window.location.origin + '/api/auth/verify'],
      ['method', 'POST'],
      ['challenge', challenge],
      ['nonce', nonce]
    ],
    content,
    pubkey
  };
}

// ============================================
// NIP-19 Encoding Utilities
// ============================================

/**
 * Encode a hex pubkey as npub
 */
export function encodeNpub(hexPubkey) {
  try {
    return nip19.npubEncode(hexPubkey);
  } catch (error) {
    console.error('Failed to encode npub:', error);
    return null;
  }
}

/**
 * Decode an npub to hex pubkey
 */
export function decodeNpub(npub) {
  try {
    const decoded = nip19.decode(npub);
    if (decoded.type !== 'npub') {
      throw new Error('Not an npub');
    }
    return decoded.data;
  } catch (error) {
    console.error('Failed to decode npub:', error);
    return null;
  }
}

/**
 * Format pubkey for display (truncated or npub)
 */
export function formatPubkey(pubkey, useNpub = true) {
  if (useNpub) {
    const npub = encodeNpub(pubkey);
    if (npub) {
      return npub.substring(0, 12) + '...' + npub.substring(npub.length - 4);
    }
  }
  return pubkey.substring(0, 8) + '...' + pubkey.substring(pubkey.length - 4);
}
