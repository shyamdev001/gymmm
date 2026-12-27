/** One rule for every staff password (owner set-up, adding staff, changing a password) */
const passwordError = (p) => {
  if (typeof p !== 'string' || p.length < 8) return 'Password must be at least 8 characters.';
  if (p.length > 128) return 'Password is too long.';
  if (!/[A-Za-z]/.test(p) || !/\d/.test(p)) return 'Password must contain letters and numbers.';
  return null;
};

module.exports = { passwordError };
