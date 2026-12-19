# Deploying to Railway

One Railway project holds three services: **Postgres**, **Redis** and the **arcade-board** app. GitHub Actions deploys the app after CI passes on `main`. About 15 minutes the first time.

## 1. Put the code on GitHub

Create an empty repository on GitHub (no README or .gitignore), then from the project folder:

```bash
git remote add origin https://github.com/<you>/arcade-board.git
git push -u origin main
```

The first push runs **CI** (Actions tab). The **Deploy** workflow also runs and skips with a warning until step 4 is done; that's expected.

## 2. Create the Railway project

1. On [railway.com](https://railway.com): **New Project → Empty Project**.
2. **+ New → Database → PostgreSQL** (the button may read **+ Create**).
3. **+ New → Database → Redis**.
4. **+ New → Empty Service**, and name it `arcade-board`.
   Don't connect the GitHub repo to this service. Deploys come from GitHub Actions so they only happen after CI passes. (If you'd rather use Railway's GitHub integration, connect the repo, turn on **Wait for CI**, and you can delete `deploy.yml`.)

## 3. Configure the app service

In **arcade-board → Variables**, add:

| Variable | Value |
|---|---|
| `REDIS_URL` | `${{Redis.REDIS_URL}}` |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |

`Redis` and `Postgres` are the service names in your project; if Railway named them differently, use those names. Railway sets `PORT` itself. The other variables in `.env.example` have working defaults.

Then **arcade-board → Settings → Networking → Generate Domain**. The URL looks like `https://arcade-board-production-xxxx.up.railway.app`.

Nothing else is needed for the database: the app applies migrations every time it starts (under a Postgres advisory lock, so several replicas are safe), and `railway.json` sets the Dockerfile build and the `/health` health check.

## 4. Connect GitHub Actions to Railway

1. Railway: **Project Settings → Tokens → Create**, for the `production` environment. Copy the token.
2. GitHub: **Settings → Secrets and variables → Actions**.
   - **Secrets** tab → New secret: `RAILWAY_TOKEN` = the token.
   - **Variables** tab → New variable: `RAILWAY_SERVICE` = `arcade-board`.
   - **Variables** tab → New variable: `PUBLIC_URL` = the domain from step 3, with `https://` and no trailing slash. Optional, but it turns on the post-deploy health check.

## 5. Deploy

Either push to `main`, or go to **Actions → Deploy → Run workflow**. The workflow:

1. Waits for CI to pass on that commit (on push).
2. Runs `railway up --ci --service arcade-board`, which uploads that exact commit, builds the Dockerfile on Railway, and streams the build log.
3. Polls `PUBLIC_URL/health` until it returns 200, for up to 5 minutes.

## 6. Verify

```bash
URL=https://<your-domain>
curl $URL/health
curl -X POST $URL/scores -H 'content-type: application/json' -d '{"gameId":"pong","userId":"alice","points":120}'
curl "$URL/leaderboard/global?top=10"
curl $URL/rank/pong/alice
```

Then open the URL in a browser, press **Simulate players**, and open a second tab to see both update.

## Troubleshooting

- **Deploy job says "Skipping deploy"**: the `RAILWAY_TOKEN` secret or `RAILWAY_SERVICE` variable is missing or misspelled.
- **`/health` shows `"redis": false`**: check `REDIS_URL` uses `${{Redis.REDIS_URL}}`. The app already sets `family: 0` for Railway's IPv6 private network.
- **`/health` shows `"postgres": false`**: check `DATABASE_URL`, and that the Postgres service is running.
- **Build fails on Railway**: the build log is in the Deploy job output and in Railway's Deployments tab. CI builds the same Dockerfile, so a green CI build should build on Railway too.
