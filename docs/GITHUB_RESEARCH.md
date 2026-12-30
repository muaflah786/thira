# GitHub research

Data read from the GitHub API on 30 and 31 December 2026. "No SPDX" means GitHub could not name one standard licence, so the licence file needs reading before use.

## Complete social media tools

| Project | Licence | Stars | Last push | Decision |
| --- | --- | --- | --- | --- |
| gitroomhq/postiz-app | AGPL-3.0 | 44,857 | 2026-12-30 | Compared ideas only. Needs an always-on server with a database, Redis and workers |
| inovector/mixpost | AGPL-3.0 | 4,096 | 2026-12-30 | Compared ideas only |
| brightbean-studio | AGPL-3.0 | 2,772 | 2026-12-17 | Compared ideas only |
| trypost | AGPL-3.0 | 1,782 | 2026-12-30 | Compared ideas only |
| postmill-app | AGPL-3.0 | 379 | not recorded | Compared ideas only |
| langchain-ai/social-media-agent | MIT | 3,099 | archived | Its step "a person approves before publishing" matches our agent design |
| cogsend | MIT | 322 | not recorded | Not needed |
| ndesv21/socialclaw | MIT | 119 | not recorded | Not needed |

The strongest complete tools are AGPL. Forking one would fix the licence of this project and would need paid, always-on hosting. **No code from them was read into or copied to Thira.**

## Building blocks

| Need | Chosen | Licence | Looked at and not used |
| --- | --- | --- | --- |
| API | hono | MIT | |
| Input checks | zod | MIT | |
| Database access | Plain parameterised SQL | n/a | drizzle-orm (Apache-2.0): one more layer for few queries |
| Sign-in | Own module, about 100 lines | n/a | better-auth (MIT): its password hashing does not fit the free CPU limit without the same workaround |
| Job queue | Durable Object alarms with jobs in D1 | n/a | bullmq, pg-boss (MIT), trigger.dev (Apache-2.0): need Redis, Postgres or a server |
| Charts | Own SVG components | n/a | recharts (MIT), echarts (Apache-2.0): large for four chart types |
| Calendar | Own component | n/a | fullcalendar (MIT), dnd-kit (MIT): native drag and drop was enough |
| Workflow editor | Own vertical builder | n/a | xyflow (MIT): workflows are linear, so a free canvas adds work. n8n: fair-code licence |
| Video | ffmpeg.wasm | MIT, core GPL-2.0-or-later | |
| Transcripts | Whisper on Workers AI | service | whisper.cpp (MIT), transformers.js (Apache-2.0): large downloads in the browser |
| Uploads | Own 1 MiB chunks | n/a | uppy, tus-js-client (MIT) |
| PDF, CSV | jspdf, papaparse | MIT | |
| Background removal | Not included | | imgly/background-removal-js is AGPL-3.0 |
| Agents | Own step runner | n/a | mastra, vercel/ai (no SPDX), langgraphjs (MIT): the runner must survive restarts inside a Durable Object |
| Tests | vitest, playwright, axe-core | MIT, Apache-2.0, MPL-2.0 | |

## Skills worth installing for further work

| Skill | Licence | Stars | Last push | Good for |
| --- | --- | --- | --- | --- |
| cloudflare/skills | Apache-2.0 | 3,824 | 2026-12-17 | Changing or running this deployment |
| blacktwist/social-media-skills | MIT | 733 | 2026-12-24 | Writing and planning content |
| social-media-skills/skills | MIT | 740 | 2026-10-15 | Writing and planning content |
| ScrapeCreators/social-media-research-skills | MIT | 10,438 | 2026-12-11 | Research. May need a paid service; not verified |
