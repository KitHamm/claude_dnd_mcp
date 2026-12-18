# Self-hosting

The Claude app needs an HTTPS address it can reach, so you need to host the server somewhere. This guide uses a single Linux server with nginx, Postgres 16, Node 22 and pm2, and `dnd.example.com` stands for your own domain. Other setups work too, as long as the app gets a database, a few environment variables and TLS.

You build the server on your own machine into a plain folder, upload it to `/var/www/dnd-campaign`, and add one block to your pm2 ecosystem file. The server holds no source code and no `.env`; the only place secrets live is the `env` block in your ecosystem file.

The files in `server/deploy/`:

| File | Purpose |
|---|---|
| `build.sh` | Builds `server/release/`, the folder to upload |
| `pm2-app-block.cjs` | The app entry to add to your ecosystem file |
| `nginx-dnd.example.com.conf` | nginx vhost to run certbot against (proxies to the app's port) |
| `postgres-setup.sql` | Creates the `dnd` role and database |
| `run-with-env.cjs` | Runs one-off commands, such as creating an account, with the app's env from the ecosystem file |

Replace `dnd.example.com` with your domain in the pm2 block and the nginx file.

There are no build-time variables: the build only compiles TypeScript, and every setting is read when the app starts. Database migrations run automatically at startup (`MIGRATE_ON_START=1`).

## 1. Check the server

```bash
node -v            # v22 or newer, and the one pm2 runs under
uname -m           # x86_64 matches the default build target. For aarch64 build with TARGET_CPU=arm64
ldd --version | head -1    # "GNU libc" matches the default. For musl/Alpine build with TARGET_LIBC=musl
```

The build installs production dependencies on your machine for that platform (argon2 ships a separate native binary per platform), so the server does not need npm access.

## 2. Postgres: dedicated role and database

Your other databases are untouched. This only adds a new role and database.

```bash
DNDPW=$(openssl rand -hex 24); echo "$DNDPW"      # keep this for DATABASE_URL
sudo -u postgres psql -v dnd_password="'$DNDPW'" -f postgres-setup.sql
PGPASSWORD="$DNDPW" psql -h 127.0.0.1 -U dnd -d dnd -c "select version()"     # confirm password login works
```

If that is refused, check `pg_hba.conf` has a `host ... 127.0.0.1/32 scram-sha-256` line (the default on most installs).

## 3. Build and upload

```bash
cd server
docker compose up -d          # the tests need the local database; SKIP_TESTS=1 ./deploy/build.sh skips them
./deploy/build.sh
```

Upload the **contents** of `server/release/` to `/var/www/dnd-campaign` however you like, for example:

```bash
rsync -a --delete server/release/ user@host:/var/www/dnd-campaign/
```

`--delete` is safe here because nothing else lives in that folder (no `.env`, no data).

## 4. pm2

Add the object in `pm2-app-block.cjs` to the `apps` array of your existing ecosystem file and fill in `DATABASE_URL` (`postgres://dnd:PASSWORD@127.0.0.1:5432/dnd`) and `SESSION_SECRET` (`openssl rand -hex 32`, different from your local one). Check `PORT` is free (`ss -ltnp`). Then:

```bash
pm2 startOrReload /path/to/ecosystem.config.cjs --only dnd-campaign --update-env
pm2 save
curl -s localhost:3100/health        # {"status":"ok"}
```

`--only` leaves your other apps alone. Your ecosystem file now holds secrets, so keep it `chmod 600`.

## 5. nginx and TLS

```bash
sudo cp nginx-dnd.example.com.conf /etc/nginx/sites-available/dnd.example.com
sudo ln -s /etc/nginx/sites-available/dnd.example.com /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d dnd.example.com
```

The vhost proxies to the app's port, so if you changed `PORT` edit the `proxy_pass` line first. It does not serve files from `/var/www/dnd-campaign` itself. After certbot, run `sudo nginx -t` again and confirm there is now a `listen 443 ssl` block.

## 6. Create an account

```bash
cd /var/www/dnd-campaign
node bin/run-with-env.cjs /path/to/ecosystem.config.cjs dist/cli/create-admin.js --email you@example.com --name "Your Name"
```

It prompts for a password (12+ characters, hidden). Use the absolute path to your ecosystem file. Over SSH, add `-t` so the prompt works.

## 7. Import an existing campaign (optional)

If you already have a campaign written up as a markdown tracker (character sheet, NPCs, places, leads, deadlines and a journal), the importer copies it into the database. It copies **only what the tracker already records** and creates no hidden story. Claude plans that itself, quietly, the first time you play.

Upload the file, dry-run first, then import for real, then delete it:

```bash
scp my-tracker.md user@host:/tmp/tracker.md
ssh -t user@host
cd /var/www/dnd-campaign
node bin/run-with-env.cjs /path/to/ecosystem.config.cjs dist/cli/import-tracker.js --file /tmp/tracker.md --email you@example.com --dry-run
node bin/run-with-env.cjs /path/to/ecosystem.config.cjs dist/cli/import-tracker.js --file /tmp/tracker.md --email you@example.com
rm /tmp/tracker.md
```

The dry run prints what was found and writes nothing. The real run is a single transaction, so a failure leaves nothing behind, and a second run refuses because the campaign already exists. `--name` sets the campaign name and `--email` is the account from step 6. Open questions and leads become quests, deadlines become visible clocks, and the imported history becomes session 1, so the first `session_start` recaps the last ten journal entries.

What the tracker doesn't say isn't imported: whether the character has actually met each NPC, where each NPC is, and companions' stats.

## 8. Verify from outside

```bash
curl -s https://dnd.example.com/health
curl -s https://dnd.example.com/.well-known/oauth-authorization-server    # issuer must be https://dnd.example.com/
curl -si -X POST https://dnd.example.com/mcp | head -3                    # expect 401 with a WWW-Authenticate header
```

Then follow [Getting started](getting-started.md) to add `https://dnd.example.com/mcp` as a custom connector.

## The journal

The player's journal is served by the same app at `https://dnd.example.com/journal`. There is nothing extra to configure. Sign in with the same email and password as the Claude connector. It sets a cookie that works only under `/journal`, so it must be reached over https.

Browser sessions last 30 days and live in the database (`web_sessions`), so signing out, disabling a user or removing the row ends them. Claude's connector sign-in is separate.

## Updating

Run `./deploy/build.sh`, upload the folder again, and `pm2 reload dnd-campaign`. To change a setting or secret, edit the `env` block in your ecosystem file and run `pm2 startOrReload /path/to/ecosystem.config.cjs --only dnd-campaign --update-env`.

## Troubleshooting

- `pm2 logs dnd-campaign` for app output; `sudo tail /var/log/nginx/error.log` for proxy errors.
- Config error at startup: the app validates its environment and names the problem (for example `SESSION_SECRET must be at least 32 characters`).
- `Cannot find module` for a native package (argon2) on startup: the build target does not match the server. Re-check step 1 and rebuild.
- Issuer shows `http://` or the wrong host in the metadata: `PUBLIC_URL` in the env block is wrong.
- Everyone is rate limited together: `TRUST_PROXY` is 0, so the app sees nginx's IP. Set it to 1.
- 502 from nginx: the app is not running or `proxy_pass` points at the wrong port.
- A migration fails at startup: pm2 shows the app errored and the error is in `pm2 logs`.

## Known limits

All acceptable for one user on a personal server, and worth revisiting before inviting other people:

- Dynamic client registration is open (rate limited by the MCP SDK). It grants nothing without a valid login.
- A confidential client's secret, if a client registers one, is stored in plain text in `oauth_clients.info`. Public PKCE clients, which Claude uses, have none.
- The login rate limiter is in memory, so it resets on restart. That's also why the pm2 block runs a single process.
- Tokens aren't bound to a resource audience. There is only one resource.
- There is no admin app yet. Accounts are created from the command line, and there are no password-reset emails.
- There are no scheduled database backups. Take a manual `pg_dump` before risky migrations or upgrades, because campaign data can't be recreated.

Report security problems privately through the repository's security advisories rather than in a public issue.
