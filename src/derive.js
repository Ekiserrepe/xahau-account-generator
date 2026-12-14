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
// Base58 alphabet used by Xahau/XRPL addresses (no 0, O, I, l)
const BASE58 = 'rpshnaf39wBUDNEGHJKLM4PQRST7VWXYZ2bcdeCg65jkm8oFqi1tuvAxyz';
// Expected attempts for one prefix match. An address is 'r' plus the base58
// digits of a ~uniform 192-bit number, so characters are NOT all equally
// likely right after the 'r': the first ~24 alphabet characters (r..Q) lead
// about 1 in 24 addresses each, the rest only appear on rarer, shorter
// addresses (about 1 in 1,400). Returns null when no exact figure applies.
function expectedAttempts(pattern, ci = false) {
  const options = [...pattern].map((c) => (ci
    ? [...new Set([c.toLowerCase(), c.toUpperCase()])].filter((x) => BASE58.includes(x))
    : [c]));
  if (!options.length || options.some((o) => o.length === 0)) return null;
  if (options[0].includes('r')) return null; // needs a second zero byte; not modelled
  if (options.reduce((n, o) => n * o.length, 1) > 65536) return null;
  const MAX = 1n << 192n;
  const m = BigInt(pattern.length);
  let favourable = 0n;
  const visit = (i, value) => {
    if (i < options.length) {
      for (const c of options[i]) visit(i + 1, value * 58n + BigInt(BASE58.indexOf(c)));
      return;
    }
    for (let k = m; k <= 33n; k++) {
      const scale = 58n ** (k - m);
      const lo = value * scale;
      if (lo >= MAX) break;
      const hi = (value + 1n) * scale;
      favourable += (hi < MAX ? hi : MAX) - lo;
    }
  };
  visit(0, 0n);
  return favourable > 0n ? Number((MAX * 1000n) / favourable) / 1000 : null;
}
module.exports = { deriveAddress, createMatcher, expectedAttempts, BASE58 };
