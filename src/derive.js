'use strict';
const { createHash, createPrivateKey, createPublicKey } = require('node:crypto');
const { encodeAccountID } = require('xahau-address-codec');
// RFC 8410 PKCS#8 wrapper for a 32-byte Ed25519 private seed.
const PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const ED_PREFIX = Buffer.from([0xed]);
const hash = (algorithm, bytes) => createHash(algorithm).update(bytes).digest();
function deriveAddress(entropy) {
  if (entropy.length !== 16) throw new Error('Xahau entropy must be 16 bytes');
  const secret = hash('sha512', entropy).subarray(0, 32);
  const privateKey = createPrivateKey({
    key: Buffer.concat([PKCS8_PREFIX, secret]), format: 'der', type: 'pkcs8',
  });
  const publicKey = createPublicKey(privateKey)
    .export({ format: 'der', type: 'spki' }).subarray(-32);
  return encodeAccountID(hash('ripemd160', hash('sha256', Buffer.concat([ED_PREFIX, publicKey]))));
}
function createMatcher(pattern, ci = false, contains = false) {
  const needle = ci ? pattern.toLowerCase() : pattern;
  const prefix = `r${needle}`;
  return (address) => {
    const text = ci ? address.toLowerCase() : address;
    return contains ? text.includes(needle) : text.startsWith(prefix);
  };
}
module.exports = { deriveAddress, createMatcher };
