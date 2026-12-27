// PM2 config (only if you self-host on a VPS; Render/Docker don't use this).
// One process: the live reception feed, rate limits and caches are held in memory,
// so several processes would each see only part of them.
module.exports = {
  apps: [
    {
      name: 'gym-server',
      script: 'server.js',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '500M',
      kill_timeout: 5000,
      env: {
        NODE_ENV: 'production',
        TZ: 'Asia/Kolkata'
      },
      env_development: {
        NODE_ENV: 'development'
      }
    }
  ]
};
