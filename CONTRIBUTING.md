# Contributing

1. Use Node 22 or newer. Run `npm ci`, then `npm run dev`, and open <http://localhost:8787>.
2. Make one change per pull request.
3. Before you open it, run `npx prettier --write .`, `npm run typecheck`, `npm test` and `npm run test:api`. For interface changes, also run `npm run test:e2e`.
4. Add a test for each bug you fix.

## Rules that keep the product honest

- A post becomes `published` only after the network returns an id or confirms it.
- A metric that a network does not provide is `null` and shown as "Not available". It is never `0`.
- When a publish request may or may not have arrived, do not send it again unless the network supports safe retries. Mark it for a person to check.
- Tokens never reach the browser, the logs or an error message.
- Fetch addresses that people type only through `safeFetch`.
- Check `workspace_id`, the permission and the account limit on every new route.

## Adding a network

Describe it in `shared/platforms.ts`, implement `Provider` (see `worker/providers/types.ts`), register it in `worker/providers/index.ts`, and add a protocol test. State each limit honestly in the `note`.

Report security problems privately, through GitHub's "Report a vulnerability" button. Do not open a public issue.
