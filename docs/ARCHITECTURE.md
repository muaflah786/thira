# Architecture

Thira is one Cloudflare Worker with static files, one D1 database and three kinds of Durable Object. No other service is needed.

```mermaid
flowchart LR
  B[Browser app] -->|/api| W[Worker]
  X[MCP and API clients] -->|API key| W
  V[Visitors] -->|/b and /l| W
  W --> A[Api objects x4<br/>Hono routes]
  W --> S[(Static files)]
  A --> D[(D1 database)]
  A --> M[MediaStore<br/>one object per file]
  C[Cron, every minute] --> E
  A -->|wake| E[Engine<br/>publish and work lanes]
  E --> D
  E --> M
  E -->|official APIs| N[Social networks]
  E --> AI[AI provider]
```

| Part | Where | Job |
| --- | --- | --- |
| Browser app | `web/src` | React interface, image editing, video tools, PDF files |
| Routes | `worker/routes` | Sign-in, permissions, input checks, public pages |
| Engine | `worker/engine.ts` | Runs due jobs from D1. An alarm wakes it at the next due time; cron is the safety net |
| MediaStore | `worker/media-store.ts` | Stores each file as 1 MiB rows and streams ranges |
| Networks | `worker/providers` | One adapter for each network |
| Agents | `worker/agents.ts` | 12 agents that run as resumable steps |
| Automation | `worker/automation.ts` | Trigger, conditions, actions |
| Shared rules | `shared` | Network limits and time zone calculations, used by both sides |

## Why the API runs in Durable Objects

A Worker on the free plan gets 10 ms of CPU for each request, and secure password hashing needs far more. A Durable Object gets 30 s. The Worker therefore only routes, and sends API calls to one of four `Api` objects.

## Publishing

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> scheduled
  scheduled --> processing: due
  processing --> publishing
  publishing --> published: network confirmed
  publishing --> scheduled: temporary error, retry later
  publishing --> failed: rejected or no attempts left
  publishing --> manual: outcome unknown
  manual --> published: a person confirms
  failed --> scheduled: a person retries
  scheduled --> cancelled
```

1. Each account in a post is its own target with its own job, so one failure does not stop the others.
2. A job is claimed with a lease. If the process stops, the lease ends and another run continues.
3. Before the request that makes the post public, the target enters the `committing` phase. If the process stops there, the result is unknown.
4. For Bluesky, Mastodon, YouTube and TikTok a repeat is safe, or the result can be looked up, so Thira continues by itself. For the others it asks a person, because a second attempt could publish twice.
5. Retries wait 1, 5, 15, 60 and 120 minutes with some randomness, or as long as the network asks.

## Security

- Tokens and app secrets: AES-256-GCM. The key comes from `MASTER_KEY`, and each value is bound to its owner.
- Passwords: PBKDF2-SHA256 with 600,000 rounds plus a server-side key. Sessions are stored as hashes; the cookie is `HttpOnly`, `Secure` and `SameSite=Lax`.
- Writes with a cookie need our own origin and header. Sign-in, sign-up, API keys and webhooks have rate limits.
- Every query filters by workspace. Roles, custom roles and account limits are checked on the server.
- Files are recognised by content, not name, and served in a sandbox with signed addresses that expire.
- Addresses typed by people must be public `https`. Each redirect is checked too.
- AI text is treated as data. Agents cannot publish; a person approves their drafts.

## Known limits

- The publish lane handles one target at a time. Very large batches at the same minute will finish one after another.
- 5 GB of media in total on the free plan.
