<p align="center"><img src="web/public/icon.svg" width="72" alt=""></p>
<h1 align="center">Thira</h1>
<p align="center">Plan, publish, measure and automate your social media from one place that you own.</p>
<p align="center">
  <a href="https://github.com/muaflah786/thira/actions/workflows/ci.yml"><img src="https://github.com/muaflah786/thira/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/muaflah786/thira/releases"><img src="https://img.shields.io/github/v/release/muaflah786/thira" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-MIT-blue" alt="MIT licence"></a>
</p>

![Overview with the week ahead and key figures](docs/screenshots/overview.png)

Thira (തിര, Malayalam for "wave") is an open-source social media workspace. It runs on Cloudflare's free plan, so there is no server to rent. Each person or team runs their own copy, and the accounts and data stay in it.

## What it does

| Section | Highlights |
| --- | --- |
| Planner and Content | Month, week, day, list and campaign views, drag to move, CSV import, bulk actions |
| Composer | Text for each account, live checks against network limits, previews, threads, repeats, queue |
| Publish | Every attempt is logged. Temporary errors are retried. An unknown result is never sent twice |
| Media library | Folders, tags, image editor, video trim, resize, captions and thumbnails in your browser |
| Analytics and Reports | Figures from the networks, best times, PDF and CSV. Missing figures say "Not available", never 0 |
| Competitors and Inbox | Public comparisons; comments, replies and reviews with assignment and notes |
| AI Studio | Writing tools, an assistant that shows its sources, 12 agents that wait for your approval |
| Automation | Trigger, conditions, actions; RSS; repeating content; webhooks |
| Team | Roles, approvals, limits by account, audit log |
| Link in bio, API, MCP | Public link page, tracked links, full API, 9 tools for AI assistants |

| Composer | Planner |
| --- | --- |
| ![Composer](docs/screenshots/composer.png) | ![Planner](docs/screenshots/planner.png) |
| **Automation** | **Dark colours** |
| ![Automation builder](docs/screenshots/automation.png) | ![Overview in dark colours](docs/screenshots/overview-dark.png) |

The screenshots show test data from the automated browser tests.

## Networks

**Ready in minutes:** Bluesky, Mastodon, Telegram, Discord.
**With your own developer app:** YouTube, Instagram, Facebook Pages, Threads, TikTok, LinkedIn, X, Pinterest, Google Business Profile, Twitch (analytics only).

Several networks show posts publicly only after they approve your app, and X charges for each request. See [integrations](docs/INTEGRATIONS.md) for exact steps and for what has been tested.

## Run it on your computer

You need Git and Node 22 or newer.

```bash
git clone https://github.com/muaflah786/thira.git
cd thira
npm ci
npm run dev
```

Open <http://localhost:8787>. On Windows, use a folder with a short path.

## Put it online for free

```bash
npx wrangler login
npm run deploy
```

The command creates the database, sets the secrets and prints your address. It also writes a setup code on your computer, which you need for the first account.

[Full deployment steps](docs/DEPLOYMENT.md)

## Test it

```bash
npm test            # rules and calculations
npm run test:api    # real Worker runtime with a local network server
npm run test:e2e    # real browser
```

## Not included yet

Direct messages, email notifications, ads, website analytics, company pages on LinkedIn, background removal and a browser extension. See the [comparison with Metricool](docs/FEATURE_COMPARISON.md).

## Documentation

[Architecture](docs/ARCHITECTURE.md) · [Database](docs/DATABASE_SCHEMA.md) · [API and MCP](docs/API_DESIGN.md) · [Integrations](docs/INTEGRATIONS.md) · [Decisions](docs/TECHNICAL_DECISIONS.md) · [Research](docs/GITHUB_RESEARCH.md) · [Tests](docs/TEST_REPORT.md) · [Tracker](docs/PROJECT_TRACKER.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## Licence

[MIT](LICENSE). A build includes FFmpeg under the GPL; see [third-party notices](THIRD_PARTY_NOTICES.md). Thira is independent and not affiliated with Metricool or any network.
