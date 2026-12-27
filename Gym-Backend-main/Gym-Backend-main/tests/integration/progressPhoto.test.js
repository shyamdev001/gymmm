// A progress entry saved with a photo must keep that photo (it used to be uploaded and then lost:
// the upload helper was called with its arguments in the wrong order and its answer misread).
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startDb, stopDb, clearDb, makeUser, callController } = require('./setup');

let BodyMetric, memberAuth, cloudinary;
const uploads = [];

before(async () => {
  await startDb();
  BodyMetric = require('../../models/BodyMetric');
  memberAuth = require('../../controllers/memberAuthController');
  cloudinary = require('../../services/cloudinaryService');
  // the real helper returns the photo's address as a string
  cloudinary.uploadToCloudinary = async (buffer, fileType, folder) => {
    uploads.push({ fileType, folder });
    return `https://res.cloudinary.com/demo/image/upload/v1712345678/${folder}/abc123.jpg`;
  };
});
after(stopDb);
beforeEach(async () => { await clearDb(); uploads.length = 0; });

test('a progress photo is uploaded to its folder and kept on the entry', async () => {
  const member = await makeUser();
  const res = await callController(memberAuth.addMeasurement, {
    member,
    body: { weightKg: '70' },
    file: { buffer: Buffer.from('x'), mimetype: 'image/jpeg', originalname: 'me.jpg', size: 1 },
  });
  assert.equal(res.statusCode, 201, JSON.stringify(res.body));
  assert.deepEqual(uploads, [{ fileType: 'image/jpeg', folder: 'progress-photos' }]);
  const saved = await BodyMetric.findOne({ user: member._id }).lean();
  assert.equal(saved.photoUrl, 'https://res.cloudinary.com/demo/image/upload/v1712345678/progress-photos/abc123.jpg');
  assert.equal(saved.photoPublicId, 'progress-photos/abc123');
});
