// Vercel Serverless Function to ping the Render backend (package.json is "type": "module")
import https from 'node:https';

export default async function handler(req, res) {
  // This gym's backend health URL, e.g. https://api.your-gym.example/api/health
  const renderUrl = process.env.RENDER_BACKEND_URL;
  if (!renderUrl) {
    res.status(500).json({ success: false, error: 'RENDER_BACKEND_URL is not set' });
    return;
  }
  console.log(`Cron: Pinging Render backend at ${renderUrl}`);

  return new Promise((resolve) => {
    const request = https.get(renderUrl, { timeout: 25000 }, (response) => {
      response.resume(); // drain body
      res.status(200).json({ success: true, status: response.statusCode, timestamp: new Date().toISOString() });
      resolve();
    });
    request.on('timeout', () => request.destroy(new Error('Ping timed out')));
    request.on('error', (error) => {
      console.error(`Cron: Failed to ping Render: ${error.message}`);
      res.status(500).json({ success: false, error: error.message });
      resolve();
    });
  });
}
