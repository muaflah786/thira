# API design

The browser app, API keys and MCP all use the same rules. The 131 routes below are listed from the code.

## Calling the API

Create a key under **Settings → API keys**, then:

```bash
curl https://YOUR-ADDRESS/api/posts -H "Authorization: Bearer thira_…"
```

- A key belongs to one workspace and can never do more than its owner.
- Bodies and answers are JSON. An error is `{"error":{"message":"…","code":"…"}}` with a matching HTTP status.
- Limit: 240 requests a minute for each key. After that the answer is `429`.
- Browser requests use the session cookie and must also send `x-thira: 1` and `x-workspace`.

Create and schedule a post:

```bash
curl -X POST https://YOUR-ADDRESS/api/posts -H "Authorization: Bearer thira_…" -H "content-type: application/json" \
  -d '{"body":"Hello","targets":[{"accountId":"acc_…"}]}'
curl -X POST https://YOUR-ADDRESS/api/posts/post_…/schedule -H "Authorization: Bearer thira_…" -H "content-type: application/json" \
  -d '{"at":1800000000000}'
```

## MCP

Address: `https://YOUR-ADDRESS/mcp` (streamable HTTP) with the same key in the `Authorization` header. Tools: `list_accounts`, `list_posts`, `get_post`, `create_draft`, `schedule_post`, `cancel_post`, `get_analytics`, `get_insights`, `list_inbox`.

## Webhooks

**Outgoing:** each request has the header `x-thira-signature: t=<time>,v1=<hex>`. The value is HMAC-SHA256 of `<time>.<body>` with your webhook's secret. Check it, and refuse old times.

**Incoming:** an automation with the trigger "An outside service calls a webhook" has its own private address, `/hooks/<token>`. It accepts 60 calls a minute.

## Routes

### Public and sign-in

- `GET /api/health`
- `GET /api/config`
- `POST /api/auth/register`
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/me`
- `POST /api/me`
- `POST /api/me/password`
- `POST /api/workspaces`
- `GET /api/invites/:t`
- `POST /api/invites/:t/accept`
- `POST /hooks/:token`
- `GET /api/oauth/callback`

### overview

- `GET /api/overview`

### accounts

- `GET /api/accounts`
- `POST /api/accounts/connect`
- `POST /api/accounts/:id/sync`
- `POST /api/accounts/:id/diagnose`
- `PATCH /api/accounts/:id`
- `DELETE /api/accounts/:id`

### integrations

- `GET /api/integrations`
- `PUT /api/integrations/:p/app`
- `DELETE /api/integrations/:p/app`

### oauth

- `POST /api/oauth/:p/start`
- `GET /api/oauth/pending/:t`
- `POST /api/oauth/pending/:t`

### posts

- `GET /api/posts`
- `POST /api/posts`
- `GET /api/posts/:id`
- `PATCH /api/posts/:id`
- `DELETE /api/posts/:id`
- `GET /api/posts/:id/validate`
- `POST /api/posts/:id/schedule`
- `POST /api/posts/:id/publish`
- `POST /api/posts/:id/queue`
- `POST /api/posts/:id/cancel`
- `POST /api/posts/:id/unschedule`
- `POST /api/posts/:id/ready`
- `POST /api/posts/:id/submit`
- `POST /api/posts/:id/decide`
- `POST /api/posts/:id/duplicate`
- `POST /api/posts/bulk`
- `POST /api/posts/import`

### targets

- `POST /api/targets/:id/retry`
- `POST /api/targets/:id/confirm`

### jobs

- `GET /api/jobs`

### queue

- `GET /api/queue`
- `PUT /api/queue`

### media

- `GET /api/media`
- `POST /api/media`
- `GET /api/media/:id/upload`
- `PUT /api/media/:id/chunks/:n`
- `POST /api/media/:id/complete`
- `PATCH /api/media/:id`
- `DELETE /api/media/:id`

### folders

- `GET /api/folders`
- `POST /api/folders`
- `DELETE /api/folders/:id`
- `POST /api/folders/:id/items`

### campaigns

- `GET /api/campaigns`
- `POST /api/campaigns`
- `PATCH /api/campaigns/:id`
- `DELETE /api/campaigns/:id`

### comments

- `POST /api/comments`

### analytics

- `GET /api/analytics`
- `GET /api/analytics/best-times`

### competitors

- `GET /api/competitors`
- `POST /api/competitors`
- `PATCH /api/competitors/:id`
- `POST /api/competitors/:id/sync`
- `DELETE /api/competitors/:id`

### reports

- `GET /api/reports`
- `POST /api/reports`
- `GET /api/reports/:id`
- `DELETE /api/reports/:id`

### inbox

- `GET /api/inbox`
- `GET /api/inbox/:id`
- `PATCH /api/inbox/:id`
- `POST /api/inbox/:id/reply`
- `POST /api/inbox/:id/suggest`

### ai

- `GET /api/ai`
- `PUT /api/ai`
- `POST /api/ai/test`
- `POST /api/ai/generate`
- `POST /api/ai/adapt`
- `POST /api/ai/transcribe`
- `POST /api/ai/image`
- `POST /api/ai/assistant`

### agent-runs

- `GET /api/agent-runs`
- `POST /api/agent-runs`
- `POST /api/agent-runs/:id/:act{approve|cancel|retry}`

### workflows

- `GET /api/workflows`
- `POST /api/workflows`
- `PUT /api/workflows/:id`
- `POST /api/workflows/:id/toggle`
- `DELETE /api/workflows/:id`
- `GET /api/workflows/:id/runs`

### feeds

- `GET /api/feeds`
- `POST /api/feeds`
- `DELETE /api/feeds/:id`

### evergreen

- `GET /api/evergreen`
- `POST /api/evergreen`
- `PATCH /api/evergreen/:id`
- `DELETE /api/evergreen/:id`

### bio

- `GET /api/bio`
- `POST /api/bio`
- `PUT /api/bio/:id`
- `DELETE /api/bio/:id`

### links

- `GET /api/links`
- `POST /api/links`
- `DELETE /api/links/:id`

### team

- `GET /api/team`
- `POST /api/team/invites`
- `DELETE /api/team/invites/:id`
- `PATCH /api/team/:uid`
- `DELETE /api/team/:uid`

### roles

- `POST /api/roles`
- `PATCH /api/roles/:id`
- `DELETE /api/roles/:id`

### audit

- `GET /api/audit`

### workspace

- `PATCH /api/workspace`
- `DELETE /api/workspace`

### notifications

- `GET /api/notifications`
- `POST /api/notifications/read`

### keys

- `GET /api/keys`
- `POST /api/keys`
- `DELETE /api/keys/:id`

### webhooks

- `GET /api/webhooks`
- `POST /api/webhooks`
- `DELETE /api/webhooks/:id`

### export

- `GET /api/export`

## Other addresses

- `GET /m/<id>`: a media file, for members or with a signed address that expires
- `GET /b/<slug>`: a public link page
- `GET /l/<slug>`: a tracked link
- `GET /api/health`: `overdueJobs` should be `0`
