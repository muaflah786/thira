# Technical decisions

| # | Decision | Reason | Cost |
| --- | --- | --- | --- |
| 1 | Cloudflare Workers, D1 and Durable Objects | Free, no sleeping, exact timers, one deployment. Supabase's free plan pauses unused projects, which would stop scheduled posts | Tied to one provider |
| 2 | Files in Durable Objects, not R2 | R2 asks for a payment method even for free use | 5 GB limit, own streaming code |
| 3 | API inside Durable Objects | 30 s of CPU instead of 10 ms on the free plan | One extra hop |
| 4 | Jobs in D1, timers in a Durable Object | Jobs can be searched and shown; alarms are precise; cron covers a lost alarm | Two parts to keep in step |
| 5 | Ask a person when the publish result is unknown | A duplicate public post is worse than a delay | Sometimes one manual click |
| 6 | Every person registers their own network apps | Networks tie approval to an app and its owner. A shared secret in open source would be unsafe | Setup work for OAuth networks |
| 7 | Sign-up needs a setup code | A public address must not let strangers use your free quota | One extra field |
| 8 | Video work runs in the browser | FFmpeg cannot run on the free server plan | Slower on weak computers |
| 9 | PDF files are made in the browser | Correct shaping of scripts such as Malayalam with the system's fonts | Text in the PDF is an image |
| 10 | AI through one small interface | Works with Workers AI, any OpenAI-compatible service, Claude or Ollama | Features limited to what all share |
| 11 | Own charts | Small, accessible, with a table view for each chart | More code to maintain |
| 12 | MIT licence | Easiest to reuse. No AGPL code included | FFmpeg core stays GPL, see THIRD_PARTY_NOTICES |

## Free limits this design depends on (read December 2026)

| Service | Free allowance |
| --- | --- |
| Workers | 100,000 requests a day; static files are unlimited |
| D1 | 5 million rows read and 100,000 written a day; 500 MB for each database |
| Durable Objects | SQLite storage, 5 GB in total |
| Workers AI | 10,000 neurons a day |

When a daily limit is reached, requests fail until midnight UTC. Nothing is charged on the free plan. Scheduled posts continue after the reset.

Sources: [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/), [Durable Objects limits](https://developers.cloudflare.com/durable-objects/platform/limits/), [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/), [R2 pricing](https://developers.cloudflare.com/r2/pricing/), [Supabase pausing](https://supabase.com/docs/guides/platform/free-project-pausing).
