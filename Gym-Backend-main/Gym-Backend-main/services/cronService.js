const cron = require('node-cron');
const { markExpiredSubscriptions, sendExpiryNotices } = require('./subscriptionService');
const logger = require('../utils/logger');

const IST = { scheduled: true, timezone: 'Asia/Kolkata' };

// 00:00 IST: mark lapsed memberships expired (no messages at midnight)
const runMidnightJob = async () => {
  try {
    logger.info('Running scheduled midnight expiry marking...');
    const result = await markExpiredSubscriptions();
    const log = result.failed > 0 ? logger.error : logger.info;
    log('Midnight expiry marking: %d expired, %d failed', result.expired, result.failed);
    // Expired unpaid shop orders give their stock back even if nobody opens the shop
    const released = await require('./paymentService').releaseExpiredStoreOrders({ force: true });
    if (released) logger.info('Released stock from %d expired unpaid store orders', released);
  } catch (err) {
    logger.error('Error during midnight expiry marking: %s', err.message);
  }
};

// 09:00 IST: expired notices + 7/3/1-day reminders (claim keys stop duplicates)
const runReminderJob = async () => {
  try {
    const result = await sendExpiryNotices();
    const log = result.failed > 0 ? logger.error : logger.info;
    log('Expiry reminders: %d expired notices, %d reminders, %d failed', result.noticed, result.reminded, result.failed);
  } catch (err) {
    logger.error('Error during expiry reminders: %s', err.message);
  }
};

const istHour = (now = new Date()) => new Date(now.getTime() + 5.5 * 3600 * 1000).getUTCHours();

/**
 * Once on startup: a server that was down at midnight / 09:00 catches up. Marking is always
 * safe; messages only go out in the daytime (09:00-20:59 IST), otherwise the next 09:00 run
 * sends them. Waits for the database connection.
 */
const runStartupCatchUp = () => {
  const mongoose = require('mongoose');
  const run = async () => {
    await runMidnightJob();
    const h = istHour();
    if (h >= 9 && h < 21) await runReminderJob();
  };
  const start = () => setTimeout(() => { run().catch(() => {}); }, 5000).unref?.();
  if (mongoose.connection.readyState === 1) start();
  else mongoose.connection.once('connected', start);
};

const scheduleSubscriptionCheck = () => {
  cron.schedule('0 0 * * *', runMidnightJob, IST);
  cron.schedule('0 9 * * *', runReminderJob, IST);
};

// Optional external ping keep-alive for platforms with auto-sleep
const initKeepAlive = () => {
  const url = process.env.BACKEND_URL;
  if (process.env.NODE_ENV === 'production' && url && process.env.ENABLE_INTERNAL_PING === 'true') {
    logger.info('Internal keep-alive scheduled for %s', url);
    cron.schedule('*/14 * * * *', () => {
      const https = require('https');
      https.get(url, (res) => {
        logger.info('Keep-alive ping status: %s', res.statusCode);
      }).on('error', (err) => {
        logger.error('Keep-alive ping failed: %s', err.message);
      });
    });
  }
};

const initCronJobs = () => {
  // Guard against duplicate cron runs in PM2 cluster mode
  const instance = process.env.NODE_APP_INSTANCE;
  if (instance !== undefined && instance !== '0') {
    console.log(`ℹ️ PM2 worker instance #${instance}: skipping duplicate cron scheduler.`);
    return;
  }

  scheduleSubscriptionCheck();
  if (process.env.NODE_ENV !== 'test') runStartupCatchUp();
  initKeepAlive();
  console.log('✅ Cron jobs initialized (node-cron, primary instance)');
};

module.exports = {
  initCronJobs,
  runMidnightJob,
  runReminderJob,
  istHour
};
