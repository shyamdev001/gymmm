/**
 * Environment Configuration Validator
 * Runs first on startup. Production is the DEFAULT (NODE_ENV unset => production), so a
 * forgotten setting can never silently turn on development behaviour (open CORS, verbose
 * errors). Local development sets NODE_ENV=development (nodemon.json does this for `npm run dev`).
 */


const MIN_SECRET_LENGTH = 32;

const validateEnv = () => {
  if (!process.env.NODE_ENV) {
    process.env.NODE_ENV = 'production';
    console.warn('NODE_ENV was not set; running in production mode. Use NODE_ENV=development locally.');
  }
  // Loaded only after the mode is settled (it picks its format from NODE_ENV)
  const logger = require('../utils/logger');
  const isProd = process.env.NODE_ENV === 'production';

  const problems = [];
  if (!process.env.MONGODB_URI) problems.push('MONGODB_URI (MongoDB connection string) is missing');
  if (!process.env.JWT_SECRET) {
    problems.push('JWT_SECRET (login signing key) is missing');
  } else if (isProd && process.env.JWT_SECRET.length < MIN_SECRET_LENGTH) {
    problems.push(`JWT_SECRET must be at least ${MIN_SECRET_LENGTH} characters in production`);
  }
  if (isProd) {
    if (!process.env.FRONTEND_URL) problems.push("FRONTEND_URL (the gym's website address) is missing");
    if (!process.env.BASE_URL && !process.env.RENDER_EXTERNAL_URL) {
      problems.push("BASE_URL (this server's public address, used in emailed links) is missing");
    }
  }

  if (problems.length > 0) {
    console.error('\n❌ CONFIGURATION ERROR:');
    problems.forEach((p) => console.error(`   - ${p}`));
    console.error('Set these in the server environment (.env locally) and restart.\n');
    // Without the database or the login key nothing works, so stop here in every mode;
    // the other gaps only stop production
    const essentialMissing = !process.env.MONGODB_URI || !process.env.JWT_SECRET;
    if (isProd || essentialMissing) process.exit(1);
  }

  const recommended = [
    ['CLOUDINARY_CLOUD_NAME', 'photo uploads'],
    ['CLOUDINARY_API_KEY', 'photo uploads'],
    ['CLOUDINARY_API_SECRET', 'photo uploads'],
    ['EMAIL_USER', 'emails'],
    ['EMAIL_PASSWORD', 'emails'],
  ];
  if (process.env.VERCEL) recommended.push(['CRON_SECRET', 'the nightly expiry job on Vercel']);
  recommended
    .filter(([key]) => !process.env[key])
    .forEach(([key, what]) => logger.warn(`Config warning: ${key} is not set, so ${what} will not work.`));
};

module.exports = { validateEnv, MIN_SECRET_LENGTH };
