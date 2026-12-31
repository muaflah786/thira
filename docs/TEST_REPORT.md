# Test report

Run on 31 December 2026 on Windows 11 with Node 24, on the code of version 1.0.0. Only tests that were actually run are listed.

| Suite | Command | Result |
| --- | --- | --- |
| Rules and calculations | `npm test` | 40 of 40 passed |
| API on the real Worker runtime | `npm run test:api` | 47 of 47 passed |
| Browser journeys (Microsoft Edge) | `npm run test:e2e` | 15 of 15 passed |
| Types | `npm run typecheck` | No errors |
| Build | `npm run build:web` | Passed |
| Known package vulnerabilities | `npm audit` | 0 found |

The API and browser tests use the real Cloudflare runtime on the computer, with a real database and Durable Objects. The networks and the AI service are replaced by a local server that follows their protocol (`tests/double.mjs`).

## What the browser tests do

1. Create an account; connect Bluesky and Discord; see the real error for a wrong password
2. Write, autosave, reload, change the text for one account, add an image, publish
3. A rejected post shows the reason and can be retried
4. Schedule, see it in each planner view, move it by dragging
5. Import CSV, search, change posts in bulk
6. Collect figures, compare a competitor, download PDF and CSV reports
7. Set up AI, write, ask, run agents, approve their drafts
8. Build an automation and see it run
9. Read, answer and finish a conversation
10. Open the link page and a tracked link as a visitor
11. A contributor must ask for approval and cannot reach settings
12. and 13. Accessibility scan of 16 pages (WCAG 2.1 A and AA rules of axe), in light and dark colours
14. All pages on a phone width without sideways scrolling
15. Sign out and in

## Failure cases covered by the API tests

Temporary fault with one final post, lost answer from a network with safe repeats, lost answer from one without, rate limit, rejected post, partly published post, interrupted video upload, forged writes, access to another workspace, access to an account outside a member's limit, reused invitation, disguised or incomplete file, malformed AI answer, password guessing.

## Found and fixed during testing

| Problem | Fix |
| --- | --- |
| People limited to certain accounts could read, cancel and schedule other accounts' posts through MCP, and see them on the overview | One shared check for the API and MCP, with a regression test |
| The result of an AI connection test disappeared after a moment | The form keeps its state |
| "Create account" did nothing if pressed before an invitation had loaded | The button waits for the invitation |
| Some network badges had too little contrast | Darker colours |

## Not tested

- **No live network account.** Every adapter still needs one real post and one real sync.
- Mastodon, Telegram, Facebook, Threads, TikTok, LinkedIn, X, Pinterest, Google Business Profile and Twitch have no protocol test.
- A server process that stops in the middle of publishing, and the refresh of an expired network sign-in, have code but no automated test.
- Video tools have no automated test.
- Workers AI, Claude and Ollama were not called; the AI tests use a local server.
- Firefox, Safari, screen readers and heavy load.

## Live deployment check, 1 January 2027

Run against a real installation on Cloudflare's free plan, without creating an account.

| Check | Result |
| --- | --- |
| Health and database | Passed |
| Password check for an unknown address (600,000 rounds) | Correct refusal in 0.6 s, so the free CPU limit is enough |
| Sign-up without the setup code | Refused |
| Request from another website | Refused |
| Private API and MCP without sign-in | Refused |
| Unknown media, link page and short link | 404 |
| Security headers, deep links, sign-up page in a browser | Passed, no console errors |
| Scheduler | Passed. The first run came about 10 minutes after deployment; after that a temporary test job was picked up within a minute |

Signing in, uploading and publishing on the live installation were not tested.
