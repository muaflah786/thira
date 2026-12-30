# Database schema

Source of truth: [`migrations/0001_init.sql`](../migrations/0001_init.sql). The database is Cloudflare D1 (SQLite).

- Ids are random text with a prefix, such as `post_…`. Times are UTC milliseconds. Days are `YYYY-MM-DD`.
- JSON values are stored as text. Metrics that a network does not provide are `NULL`, never `0`.
- Deleting a workspace deletes its data.

```mermaid
erDiagram
  workspaces ||--o{ members : has
  users ||--o{ members : joins
  roles ||--o{ members : grants
  workspaces ||--o{ accounts : connects
  workspaces ||--o{ posts : owns
  campaigns |o--o{ posts : groups
  posts ||--|{ targets : "goes to"
  accounts ||--o{ targets : receives
  targets ||--o{ jobs : "published by"
  targets ||--o{ publish_log : records
  accounts ||--o{ account_metrics : measures
  accounts ||--o{ remote_posts : reads
  accounts ||--o{ conversations : receives
  conversations ||--o{ messages : contains
  competitors ||--o{ competitor_posts : has
  workflows ||--o{ workflow_runs : runs
```

## People and access

| Table | Purpose | Columns |
| --- | --- | --- |
| `users` | Sign-in identity | id, email, name, pw_salt, pw_hash, created_at |
| `sessions` | Hashed session tokens | id_hash, user_id, created_at, expires_at, agent |
| `workspaces` | A team and its settings | id, name, timezone, settings, created_at |
| `roles` | Built-in and custom roles | id, workspace_id, name, permissions, builtin |
| `members` | Who is in a workspace; `account_ids` limits someone to certain accounts | workspace_id, user_id, role_id, account_ids, created_at |
| `invites` | Hashed, single-use invitations | id, workspace_id, email, role_id, token_hash, expires_at, accepted_at, created_at |
| `api_keys` | Hashed keys for the API and MCP | id, workspace_id, user_id, name, key_hash, prefix, permissions, last_used_at, created_at |
| `audit` | Who did what | id, workspace_id, user_id, action, subject, detail, at |
| `rate_limits` | Request counters | k, window, n |

## Accounts

| Table | Purpose | Columns |
| --- | --- | --- |
| `brands` | Brand and voice | id, workspace_id, name, color, voice, created_at |
| `oauth_apps` | Developer app for each network; secret encrypted | workspace_id, platform, client_id, secret_enc, extra |
| `oauth_states` | Single-use sign-in state | state_hash, workspace_id, user_id, platform, brand_id, verifier, expires_at |
| `accounts` | Connected accounts; credentials encrypted | id, workspace_id, brand_id, platform, remote_id, name, username, avatar_url, account_type, status, scopes, creds_enc, token_expires_at, meta, last_sync_at, last_error, created_at |

## Content and publishing

| Table | Purpose | Columns |
| --- | --- | --- |
| `campaigns` | Campaigns | id, workspace_id, name, color, goal, owner_id, starts_at, ends_at, utm, started, created_at |
| `posts` | The shared text and schedule | id, workspace_id, campaign_id, title, body, media, status, scheduled_at, timezone, approval, approved_by, recurrence, series_id, source, created_by, created_at, updated_at |
| `targets` | One post on one account, with its own result | id, post_id, workspace_id, account_id, platform, body, media, options, status, scheduled_at, phase, state, attempts, remote_id, remote_url, error, published_at |
| `jobs` | Everything that runs later | id, workspace_id, kind, ref_id, payload, run_at, status, attempts, max_attempts, lease_until, last_error, dedupe, created_at, finished_at |
| `publish_log` | Each publishing attempt | id, target_id, workspace_id, at, level, message |
| `queue_slots` | Weekly queue times | id, workspace_id, weekday, minute |
| `evergreen` | Content that repeats | id, workspace_id, name, account_ids, items, every_hours, cursor, active, next_at, created_by, created_at |
| `feeds` | RSS and Atom sources | id, workspace_id, url, name, account_ids, mode, template, seen, last_error, last_sync_at, created_by, created_at |
| `templates` | Saved captions and hashtags | id, workspace_id, kind, name, body, created_at |
| `comments` | Team notes | id, workspace_id, subject_type, subject_id, user_id, body, at |
| `tasks` | Team tasks | id, workspace_id, title, assignee, post_id, due_at, done, created_by, created_at |

## Media

| Table | Purpose | Columns |
| --- | --- | --- |
| `media` | File details; the bytes are in Durable Objects | id, workspace_id, name, kind, mime, size, width, height, duration, sha256, folder_id, tags, favorite, alt, transcript, thumb, status, created_by, created_at |
| `folders` | Folders and collections | id, workspace_id, name, kind |
| `collection_items` | Collection items | collection_id, media_id |

## Measurement

| Table | Purpose | Columns |
| --- | --- | --- |
| `account_metrics` | One row per account and day | account_id, day, followers, following, posts, reach, impressions, views, profile_visits, link_clicks |
| `remote_posts` | Posts read from the network, with figures | account_id, remote_id, workspace_id, text, url, format, thumb, published_at, likes, comments, shares, saves, views, reach, impressions, watch_seconds, fetched_at |
| `competitors` | Competitors | id, workspace_id, platform, handle, remote_id, name, avatar_url, url, group_name, last_sync_at, last_error, created_at |
| `competitor_metrics` | Competitor metrics | competitor_id, day, followers, following, posts |
| `competitor_posts` | Competitor posts | competitor_id, remote_id, text, url, format, published_at, likes, comments, shares, views |
| `reports` | Saved report with its figures at that time | id, workspace_id, name, config, data, created_by, created_at |
| `report_templates` | Report templates | id, workspace_id, name, config |
| `links` | Tracked short links | id, workspace_id, slug, url, label, campaign_id, created_at |
| `bio_pages` | Link pages | id, workspace_id, slug, title, bio, avatar_media, theme, links, published, created_at |
| `hits` | Daily totals only, no visitor data | subject_id, item, day, n |

## Inbox

| Table | Purpose | Columns |
| --- | --- | --- |
| `conversations` | Conversations | id, workspace_id, account_id, remote_id, kind, author, author_handle, avatar_url, snippet, url, context, reply_ref, last_at, unread, status, assignee, labels, priority, sentiment |
| `messages` | Messages | id, conversation_id, remote_id, direction, author, text, at |

## Automation and AI

| Table | Purpose | Columns |
| --- | --- | --- |
| `workflows` | Workflows | id, workspace_id, name, enabled, trigger, conditions, actions, retries, hook_token, created_by, created_at, updated_at |
| `workflow_runs` | Workflow runs | id, workflow_id, workspace_id, status, event, log, started_at, finished_at |
| `agent_runs` | Plan, progress and collected context | id, workspace_id, goal, status, plan, cursor, context, log, created_by, created_at, updated_at |
| `ai_settings` | Provider; key encrypted | workspace_id, provider, base_url, model, key_enc |
| `ai_usage` | Calls per day | workspace_id, day, calls |
| `webhooks` | Outgoing webhooks; secret encrypted | id, workspace_id, url, secret_enc, events, active, last_status, created_at |
| `notifications` | Notifications | id, workspace_id, user_id, kind, title, body, link, read_at, at |

## Rules kept by the database

- `jobs.dedupe` is unique, so the same work cannot be queued twice.
- `posts(series_id, scheduled_at)` is unique, so a repeating post cannot be created twice for one time.
- `users.email`, `bio_pages.slug` and `links.slug` are unique.

## Changing the schema

Add a new numbered file in `migrations/`. Never edit one that has been applied. `npm run deploy` applies new files before the new code goes live.
