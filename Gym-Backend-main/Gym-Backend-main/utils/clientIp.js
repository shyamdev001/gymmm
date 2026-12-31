const net = require('net');
const jwt = require('jsonwebtoken');

/**
 * The visitor's own address when the request came through this gym's Netlify forward.
 *
 * Behind Netlify, req.ip is Netlify's edge (one address shared by many visitors), so every
 * visitor would share one rate limit. Netlify puts the real address in x-nf-client-connection-ip,
 * but anyone can send that header straight to the backend. It is used ONLY when the request also
 * carries Netlify's signature (x-nf-sign: an HS256 JWS made with the shared secret in
 * NETLIFY_PROXY_SIGNATURE, see netlify.toml `signed`). Without that env var nothing changes.
 */
const signedNetlifyIp = (req) => {
  const secret = process.env.NETLIFY_PROXY_SIGNATURE;
  if (!secret || !req || !req.headers) return null;
  if (Object.prototype.hasOwnProperty.call(req, '_netlifyClientIp')) return req._netlifyClientIp;

  let ip = null;
  const sign = req.headers['x-nf-sign'];
  const claimed = String(req.headers['x-nf-client-connection-ip'] || '').trim();
  if (typeof sign === 'string' && sign.length < 4096 && net.isIP(claimed)) {
    try {
      // Checks the signature, the algorithm, iss "netlify" and exp when present
      jwt.verify(sign, secret, { algorithms: ['HS256'], issuer: 'netlify' });
      ip = claimed;
    } catch {
      ip = null; // forged, expired or signed with another secret: ignore the header
    }
  }
  Object.defineProperty(req, '_netlifyClientIp', { value: ip, enumerable: false });
  return ip;
};

/** The client's address as seen by this server (or by Netlify's edge, when signed). */
const clientIp = (req) => signedNetlifyIp(req) || String(req.ip || req.socket?.remoteAddress || '').trim();

/**
 * A stable key for "who is this client" in rate limits and login lockouts.
 * IPv6 clients usually control a whole /64, so they are keyed by that prefix;
 * otherwise one attacker could use a fresh address for every attempt.
 */
const clientKey = (req) => {
  let ip = clientIp(req);
  if (ip.startsWith('::ffff:')) ip = ip.slice(7); // IPv4 written as IPv6
  if (!ip.includes(':')) return ip || 'unknown';

  // Expand "::" so the first four 16-bit groups (the /64 prefix) can be taken
  const bare = ip.split('%')[0];
  const [head, tail = ''] = bare.split('::');
  const headParts = head ? head.split(':') : [];
  const tailParts = bare.includes('::') && tail ? tail.split(':') : [];
  const groups = bare.includes('::')
    ? [...headParts, ...Array(Math.max(8 - headParts.length - tailParts.length, 0)).fill('0'), ...tailParts]
    : headParts;
  return `${groups.slice(0, 4).map((g) => (g || '0').toLowerCase().replace(/^0+(?=.)/, '')).join(':')}::/64`;
};

module.exports = { clientKey, clientIp, signedNetlifyIp };
