// Add this object to the `apps` array in your existing pm2 ecosystem file, fill in the two empty values,
// then:  pm2 startOrReload <your ecosystem file> --only dnd-campaign --update-env
{
  name: "dnd-campaign",
  cwd: "/var/www/dnd-campaign",
  script: "dist/index.js",
  instances: 1, // the login limiter is in memory, so keep a single process
  exec_mode: "fork",
  autorestart: true,
  max_memory_restart: "300M",
  time: true,
  env: {
    // postgres://dnd:PASSWORD@127.0.0.1:5432/dnd   (password from postgres-setup.sql; hex avoids URL-escaping issues)
    DATABASE_URL: "",
    // A port nothing else on the droplet uses (check: ss -ltnp). Must match proxy_pass in the nginx vhost.
    PORT: "3100",
    PUBLIC_URL: "https://dnd.example.com",
    // openssl rand -hex 32   (different from your local dev value)
    SESSION_SECRET: "",
    // One reverse proxy (nginx) in front of the app.
    TRUST_PROXY: "1",
    // Apply pending database migrations when the app starts.
    MIGRATE_ON_START: "1",
  },
},
