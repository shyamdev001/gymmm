/**
 * A stable key for "who is this client" in rate limits and login lockouts.
 * IPv6 clients usually control a whole /64, so they are keyed by that prefix;
 * otherwise one attacker could use a fresh address for every attempt.
 */
const clientKey = (req) => {
  let ip = String(req.ip || req.socket?.remoteAddress || '').trim();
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

module.exports = { clientKey };
