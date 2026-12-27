/**
 * Set up (or reset) a gym's owner account, from the server's own terminal.
 *
 *   npm run create-owner -- owner@yourgym.com
 *   npm run create-owner -- owner@yourgym.com --reset     (forgot the password / take back an account)
 *
 * The password is typed at a hidden prompt, so it never sits in shell history, a file or a chat.
 * Uses MONGODB_URI from .env (or the environment): run it once per gym, against that gym's database.
 */
const bcrypt = require('bcryptjs');
const Admin = require('../models/Admin');
const { passwordError } = require('../utils/passwordRule');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Create an owner, or with reset: true set a new password on an existing account and make it an active owner */
async function createOwner({ email, password, name = '', reset = false }) {
  const addr = String(email || '').trim().toLowerCase();
  if (!EMAIL.test(addr)) throw new Error('That doesn’t look like an email address.');
  const pErr = passwordError(password);
  if (pErr) throw new Error(pErr);
  const hash = await bcrypt.hash(password, 12);

  const existing = await Admin.findOne({ email: addr });
  if (existing && !reset) {
    throw new Error(`An account for ${addr} already exists. Add --reset to set a new password for it.`);
  }
  if (existing) {
    existing.password = hash;
    existing.role = 'owner';
    existing.isActive = true;
    existing.tokenVersion = (existing.tokenVersion || 0) + 1; // signs out every old session
    existing.passwordResetToken = undefined;
    existing.passwordResetExpires = undefined;
    if (name) existing.name = name;
    await existing.save();
    return { action: 'reset', email: addr };
  }
  await Admin.create({ email: addr, password: hash, name: String(name).trim().slice(0, 80), role: 'owner', isActive: true });
  return { action: 'created', email: addr };
}

/** Read a line without showing what is typed */
function askHidden(question) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) return reject(new Error('Run this in a terminal, so the password can be typed in privately.'));
    stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const onData = (ch) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') {
          stdin.setRawMode(false); stdin.pause(); stdin.removeListener('data', onData);
          stdout.write('\n');
          return resolve(value);
        }
        if (c === '\u0003') { stdout.write('\n'); process.exit(130); } // Ctrl+C
        if (c === '\u007f' || c === '\b') value = value.slice(0, -1);
        else value += c;
      }
    };
    stdin.on('data', onData);
  });
}

function askLine(question) {
  const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (a) => { rl.close(); resolve(a.trim()); }));
}

async function main() {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
  const args = process.argv.slice(2);
  const reset = args.includes('--reset');
  const email = args.find((a) => !a.startsWith('--'));
  if (!email) {
    console.log('Usage: npm run create-owner -- owner@yourgym.com [--reset]');
    process.exit(1);
  }
  if (!process.env.MONGODB_URI) {
    console.error('MONGODB_URI is not set. Put it in .env first.');
    process.exit(1);
  }

  const name = reset ? '' : await askLine('Owner’s name (optional): ');
  const password = await askHidden('Password (letters and numbers, at least 8): ');
  const again = await askHidden('Type it again: ');
  if (password !== again) {
    console.error('The two passwords don’t match. Nothing was saved.');
    process.exit(1);
  }

  const mongoose = require('mongoose');
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
  try {
    const r = await createOwner({ email, password, name, reset });
    console.log(r.action === 'created'
      ? `Owner account created for ${r.email}. Sign in at your gym’s /admin/login.`
      : `New password set for ${r.email}. It is an active owner now, and old sessions are signed out.`);
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  main().catch((e) => {
    // Only the reason, never the connection string
    console.error('Couldn’t reach the database:', e.name === 'MongooseServerSelectionError' ? 'check MONGODB_URI and Atlas Network Access.' : e.message);
    process.exit(1);
  });
}

module.exports = { createOwner };
