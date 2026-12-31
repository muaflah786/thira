# Project tracker

One engineer agent did the work in sequence. "Agent" names the role for each task.

| # | Task | Status | Priority | Depends on | Agent | Tests | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Research tools, licences, platform rules, free hosting | Done | High | | Research | n/a | [Research](GITHUB_RESEARCH.md) |
| 2 | Architecture, database, API design | Done | High | 1 | Architect | n/a | [Architecture](ARCHITECTURE.md), [schema](DATABASE_SCHEMA.md) |
| 3 | Sign-in, workspaces, roles, account limits | Done | High | 2 | Backend | Pass | `tests/api/app.test.ts` |
| 4 | Publishing engine: jobs, retries, unknown results | Done | High | 2 | Backend | Pass | `tests/api/publishing.test.ts` |
| 5 | 14 network adapters | Done; not yet run on live accounts | High | 4 | Integrations | Pass for Bluesky, Discord, YouTube, Instagram against a local server; the rest have no protocol test | [Integrations](INTEGRATIONS.md) |
| 6 | Media storage, image and video tools | Done | High | 2 | Backend, frontend | Upload and use tested; video tools not covered by automated tests | `web/src/ffmpeg.ts` |
| 7 | Overview, planner, composer, content, publish | Done | High | 3, 4 | Frontend | Pass | `tests/e2e/journey.spec.ts` |
| 8 | Analytics, competitors, reports | Done | High | 5 | Analytics | Pass | Browser test 6 |
| 9 | Inbox | Done, without direct messages | Medium | 5 | Backend | Pass | Browser test 9 |
| 10 | AI Studio and 12 agents | Done | High | 3 | AI | Pass with a local AI server | Browser test 7 |
| 11 | Automation, feeds, repeating content | Done | High | 4 | Automation | Pass | Browser test 8 |
| 12 | Link pages, tracked links, API, webhooks, MCP | Done | Medium | 3 | Backend | Pass | Browser test 10, `app.test.ts` |
| 13 | Team approvals | Done | High | 3 | Backend | Pass | Browser test 11 |
| 14 | Accessibility and phone layout | Done | High | 7 | Quality | Pass | Browser tests 12 to 14 |
| 15 | Security review | Done | High | 3 to 13 | Security | Pass | [Test report](TEST_REPORT.md) |
| 16 | Documentation and CI | Done | High | all | Documentation | n/a | `docs/`, `.github/workflows/ci.yml` |
| 17 | Publish the source | Done | High | 16 | Release | n/a | GitHub repository |
| 18 | Live deployment | Done | High | 17 | Release | Pass | [Live check](TEST_REPORT.md#live-deployment-check-1-january-2027) |
| 19 | Connect and check live network accounts | Waiting for the owner's accounts | High | 18 | Integrations | Not run | |

## Next

1. Test every adapter with a live account.
2. Protocol tests for the ten networks that have none.
3. Several publish lanes at once.
4. Email notifications and scheduled reports.
5. Direct messages where the networks allow them.
