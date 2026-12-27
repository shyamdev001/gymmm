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
const punch = (date, hhmm, name = 'Asha Rao') => Attendance.create({
  userId: new mongoose.Types.ObjectId(), userName: name, date,
  checkInTime: new Date(`${date}T${hhmm}:00+05:30`), status: 'active',
});
const trend = () => callController(attendance.getTrend, { query: {} });
/** Monday = 0 … Sunday = 6, for an IST date string */
const weekdayOf = (ymd) => (new Date(`${ymd}T12:00:00+05:30`).getUTCDay() + 6) % 7;

describe('attendance trend for the dashboard charts', () => {
  test('counts check-ins for each of the last 30 days, oldest first, today last', async () => {
    await punch(daysAgo(0), '07:00'); await punch(daysAgo(0), '08:00', 'Kiran');
    await punch(daysAgo(2), '18:00');
    await punch(daysAgo(29), '06:00');
    await punch(daysAgo(30), '06:00'); // outside the window

    const res = await trend();
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(res.body.days.length, 30);
    assert.deepEqual(res.body.days[29], { date: daysAgo(0), count: 2 });
    assert.deepEqual(res.body.days[27], { date: daysAgo(2), count: 1 });
    assert.deepEqual(res.body.days[0], { date: daysAgo(29), count: 1 });
    assert.equal(res.body.days.reduce((s, d) => s + d.count, 0), 4);
  });

  test('weekday strength averages the last four full weeks, Monday first, leaving today out', async () => {
    const a = daysAgo(7), b = daysAgo(14);
    await punch(a, '06:00'); await punch(a, '07:00'); await punch(a, '08:00');
    await punch(b, '06:00');
    await punch(daysAgo(0), '06:00'); // today: same weekday, never counted

    const res = await trend();
    assert.equal(res.body.weekdays.length, 7);
    assert.equal(res.body.weekdays[weekdayOf(a)], 1); // (3 + 1 + 0 + 0) / 4 weeks
    assert.equal(res.body.weekdays.reduce((s, v) => s + v, 0), 1);
  });

  test('busy hours average each IST hour over the days that had check-ins', async () => {
    await punch(daysAgo(1), '06:10'); await punch(daysAgo(1), '06:50'); await punch(daysAgo(1), '19:30');
    await punch(daysAgo(3), '06:20');

    const res = await trend();
    assert.equal(res.body.hours.length, 24);
    assert.equal(res.body.hoursDays, 2);
    assert.equal(res.body.hours[6], 1.5);
    assert.equal(res.body.hours[19], 0.5);
  });

  test('with no check-ins everything is zero, and no names are sent', async () => {
    const res = await trend();
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.hoursDays, 0);
    assert.ok(res.body.days.every((d) => d.count === 0));
    await punch(daysAgo(1), '06:10', 'Secret Name');
    const again = await trend();
    assert.ok(!JSON.stringify(again.body).includes('Secret Name'));
  });
});
