# Changelog

Versions follow [Semantic Versioning](https://semver.org).

## 1.0.0 – 2027-01-01

First public release.

### Included

- Planner, composer, publishing queue, media library, analytics, reports, competitors, inbox, AI Studio, automation, link pages, team roles and approvals
- 14 networks, a full API, webhooks and an MCP server
- One-command deployment to Cloudflare's free plan

### Fixed before the release

- TikTok: the link of a published video could point to the wrong video, because the id was rounded
- TikTok: a lost answer during the upload stopped a post that TikTok had already received
- Threads: an answer to a reply is now sent only after Threads has prepared it
- Confirmation messages were lost when the window that caused them closed at the same moment
- Videos with an odd height could not be edited

### Known limits

- No adapter has been run with a live network account yet. See the [test report](docs/TEST_REPORT.md).
