# Deploy for free

You need Node 22 or newer and a free Cloudflare account. No payment card is needed.

1. Open the [Cloudflare dashboard](https://dash.cloudflare.com) and go to **Workers & Pages** once. New accounts choose their `workers.dev` name there.
2. Get the code and sign in. A browser window opens; allow the access.

   ```bash
   git clone https://github.com/muaflah786/thira.git
   cd thira
   npm ci
   npx wrangler login
   ```

   Run it inside the `thira` folder. Signing in on the Cloudflare website is not enough: click **Allow** on the page that opens, and wait for "Successfully logged in".

3. Deploy:

   ```bash
   npm run deploy
   ```

   The script creates the database, the encryption key and a setup code, builds the app, deploys it and checks the address. You can run it again at any time to update.

4. Open the address that it prints. Choose **Create an account** and enter the code from `SETUP_CODE.txt`.

## After the first deployment

- **Wait about 15 minutes.** Cloudflare can need that long to start a new every-minute schedule.
- **Keep `SETUP_CODE.txt` private.** Anyone with the code can create an account on your server. To disable it, run `npx wrangler secret put SETUP_CODE -c wrangler.deploy.jsonc` and enter a new random value.
- **Do not replace `MASTER_KEY`.** All connected accounts would have to be connected again. Cloudflare does not show it again after it is set.
- **Your own domain:** add it in the Cloudflare dashboard under the Worker's **Domains**. Then set `APP_URL` with `npx wrangler secret put APP_URL -c wrangler.deploy.jsonc`, and update the redirect address in each developer app.

## Check that it works

`https://YOUR-ADDRESS/api/health` should show `"ok":true` and `"overdueJobs":0`. For logs, run `npx wrangler tail thira`.

## Back up and restore

- Export the database: `npx wrangler d1 export thira --remote --output backup.sql -c wrangler.deploy.jsonc`. The file contains private data.
- D1 can also go back to any minute in the last 7 days: `npx wrangler d1 time-travel restore thira --timestamp=… -c wrangler.deploy.jsonc`.
- Media files are not in the database export. Keep your originals.

## Remove

Run `npx wrangler delete -c wrangler.deploy.jsonc` and `npx wrangler d1 delete thira`. This deletes all data for good.
