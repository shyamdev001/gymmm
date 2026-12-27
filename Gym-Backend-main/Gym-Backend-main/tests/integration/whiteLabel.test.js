// Phase 1 / batch 4: nothing from another gym's accounts is baked into the server.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../..');
const files = ['controllers', 'services', 'utils', 'routes', 'models', 'config', 'middleware']
  .flatMap((d) => fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith('.js')).map((f) => path.join(d, f)));

test('no other Cloudinary account or StarGym host is hard-coded', () => {
  const offenders = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    src.split('\n').forEach((line, i) => {
      if (/dovjfipbt|star-?gym[\w-]*\.(vercel|netlify|onrender)/i.test(line)) offenders.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(offenders, []);
});

test('the default member photo is the app\'s built-in avatar', () => {
  const { DEFAULT_MEMBER_PHOTO } = require('../../config/urls');
  assert.equal(DEFAULT_MEMBER_PHOTO, '/images/default-avatar.svg');
});
