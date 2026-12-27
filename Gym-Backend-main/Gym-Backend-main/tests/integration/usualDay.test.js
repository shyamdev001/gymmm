const { describe, test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { startDb, stopDb, clearDb, callController } = require('./setup');

let attendance;
let Attendance;
let istDateString;
before(async () => {
  await startDb();
  attendance = require('../../controllers/attendanceController');
  Attendance = require('../../models/Attendance');
  ({ istDateString } = require('../../utils/formatters'));
});
after(stopDb);
beforeEach(clearDb);

const DAY = 86_400_000;
const daysAgo = (n) => istDateString(new Date(Date.now() - n * DAY));
/** One check-in on an IST date at an IST clock time */
const punch = (date, hhmm, name = 'Asha Rao') => Attendance.create({
  userId: new mongoose.Types.ObjectId(), userName: name, date,
  checkInTime: new Date(`${date}T${hhmm}:00+05:30`), status: 'active',
});
const usual = () => callController(attendance.getUsualDay, { query: {} });

describe('the usual day for the dashboard', () => {
  test('averages the same weekday over the last four weeks, skipping days with no check-ins', async () => {
    const a = daysAgo(7), b = daysAgo(14);
    await punch(a, '06:10'); await punch(a, '06:40');
    await punch(b, '06:15'); await punch(b, '06:20'); await punch(b, '18:05'); await punch(b, '18:20');
    // Another weekday and today never count
    for (let i = 0; i < 5; i++) await punch(daysAgo(3), '06:10');
    await punch(daysAgo(0), '06:10');

    const res = await usual();
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(res.body.days, 2);
    assert.equal(res.body.date, daysAgo(0));
    assert.equal(res.body.startHour, 5);
    assert.equal(res.body.binMinutes, 30);
    assert.equal(res.body.bins.length, 36);
    assert.equal(res.body.bins[2], 1.5); // 6:00 to 6:30
    assert.equal(res.body.bins[3], 0.5); // 6:30 to 7:00
    assert.equal(res.body.bins[26], 1); // 6 pm to 6:30 pm
    assert.equal(res.body.bins.reduce((s, v) => s + v, 0), 3);
  });

  test('arrivals before 5 am are averaged on their own; after 11 pm are left out', async () => {
    const a = daysAgo(7);
    await punch(a, '04:30'); await punch(a, '04:50'); await punch(a, '23:30'); await punch(a, '09:00');
    const res = await usual();
    assert.equal(res.body.early, 2);
    assert.equal(res.body.bins.reduce((s, v) => s + v, 0), 1);
  });

  test('with no history it says so, and it never sends names', async () => {
    const empty = await usual();
    assert.equal(empty.statusCode, 200);
    assert.equal(empty.body.days, 0);
    await punch(daysAgo(7), '07:00', 'Private Name');
    const res = await usual();
    assert.ok(!JSON.stringify(res.body).includes('Private Name'));
  });
});
