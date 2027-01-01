# Integrations

Thira uses only official APIs. "After approval" means that the network must first approve your developer app, or that it charges for each request.

| Network | Text | Image | Video | Short video | Schedule | Analytics | Comments | Competitors |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Bluesky | Yes | Yes | Yes | No | Yes | Yes | Yes | Yes |
| Mastodon | Yes | Yes | Yes | No | Yes | Yes | Yes | Yes |
| Telegram channel | Yes | Yes | Yes | No | Yes | Yes | No | No |
| Discord channel | Yes | Yes | Yes | No | Yes | No | No | No |
| YouTube | No | No | After approval | After approval | Yes | Yes | Yes | Yes |
| Instagram | No | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| Facebook Page | Yes | Yes | Yes | Yes | Yes | Yes | Yes | No |
| Threads | Yes | Yes | Yes | No | Yes | Yes | Yes | No |
| TikTok | No | No | After approval | After approval | Yes | Yes | No | No |
| LinkedIn | Yes | Yes | Yes | No | Yes | No | No | No |
| X | After approval | After approval | After approval | No | Yes | After approval | After approval | After approval |
| Pinterest | No | After approval | No | No | Yes | Yes | No | No |
| Google Business Profile | After approval | After approval | No | No | Yes | No | After approval | No |
| Twitch | No | No | No | No | No | Yes | No | Yes |

No network has direct messages in Thira yet. Where a network cannot publish a certain format, use the manual workflow: Thira keeps the text and media ready, reminds you, and you confirm after posting.

**What was tested:** all 14 adapters ran against a local server that follows each network’s documented protocol, including sign-in. That server was written from the documentation, so it cannot show where a network behaves differently in practice. **None has been run against a live network account yet,** because that needs your own accounts and developer apps. Use **Integrations → More → Diagnose** after connecting.

Before you start, open **Integrations** in Thira to see the redirect address. It is `https://YOUR-ADDRESS/api/oauth/callback`.

## Ready in minutes, no developer app

### Bluesky

Works immediately with an app password. No developer app or review.

1. Open Bluesky → Settings → Privacy and security → App passwords.
2. Create an app password for Thira.
3. Enter your handle and that app password here. Never use your main password.

Setup page: <https://bsky.app/settings/app-passwords>

### Mastodon

Works immediately with an access token from your own server.

1. On your server open Preferences → Development → New application.
2. Allow the read and write scopes, then save.
3. Copy “Your access token” here.

Setup page: <https://joinmastodon.org>

### Telegram channel

Works immediately with a bot you own. Only subscriber counts are available as analytics.

1. Create a bot with @BotFather and copy its token.
2. Add the bot to your channel as an administrator allowed to post.
3. Enter the token and the channel name, such as @mychannel.

Setup page: <https://t.me/BotFather>

### Discord channel

Works immediately with a channel webhook. Discord provides no analytics for webhooks.

1. Open the channel’s settings → Integrations → Webhooks.
2. Create a webhook and copy its address here.

Setup page: <https://support.discord.com/hc/en-us/articles/228383668>

## Needs your own developer app

### YouTube

Uploads from a Google project that has not passed YouTube’s audit stay private. Community posts have no API.

1. Create a Google Cloud project and enable YouTube Data API v3.
2. Configure the OAuth consent screen and add yourself as a test user.
3. Create an OAuth client of type “Web application” with the redirect address shown below.
4. To publish publicly, submit YouTube’s API audit form.

Setup page: <https://console.cloud.google.com/apis/library/youtube.googleapis.com>

### Instagram

Professional accounts only. Your own accounts work without App Review; other people’s need it.

1. Create a Meta app owned by a business portfolio with the use case “Manage messaging & content on Instagram”.
2. Open “API setup with Unified login” and create a configuration that includes instagram_basic, instagram_content_publish, instagram_manage_comments and instagram_manage_insights.
3. Add the redirect address shown below and copy the configuration id.
4. Enter the Meta app id, app secret and configuration id here.

Setup page: <https://developers.facebook.com/apps>

### Facebook Page

Pages only; personal profiles have no publishing API. Pages you manage work before App Review.

1. Create a Meta app with the “Manage everything on your Page” use case.
2. Add the redirect address shown below under Facebook Login.
3. Request pages_show_list, pages_manage_posts, pages_read_engagement and pages_manage_engagement.
4. Enter the app id and secret. Add a configuration id if your app uses Login for Business.

Setup page: <https://developers.facebook.com/apps>

### Threads

Your own profile works as a tester. Other people’s need App Review.

1. Create a Meta app with the “Access the Threads API” use case.
2. Add the redirect address shown below.
3. Add your profile as a Threads tester and accept the invitation.
4. Enter the Threads app id and secret (not the Meta app id).

Setup page: <https://developers.facebook.com/apps>

### TikTok

Until TikTok audits your app, posts can only be visible to you.

1. Create a TikTok developer app and add Login Kit and the Content Posting API.
2. Request user.info.basic, user.info.stats, video.publish and video.list.
3. Add the redirect address shown below.
4. Request the Content Posting audit to publish publicly.

Setup page: <https://developers.tiktok.com/apps>

### LinkedIn

Personal profile publishing is self-serve. Analytics, comments and company pages need LinkedIn’s Community Management approval.

1. Create a LinkedIn app (it must be linked to a company page).
2. Add the products “Share on LinkedIn” and “Sign In with LinkedIn using OpenID Connect”.
3. Add the redirect address shown below under Auth.
4. Enter the client id and secret.

Setup page: <https://www.linkedin.com/developers/apps>

### X

The X API has no free tier: every request uses prepaid credits on your X developer account.

1. Create an X developer project and buy API credits (X charges per request).
2. Enable OAuth 2.0 as a confidential web app with read and write access.
3. Add the redirect address shown below.
4. Enter the OAuth 2.0 client id and secret.

Setup page: <https://console.x.com>

### Pinterest

With trial access, Pins are visible only to you. Standard access is needed for public Pins.

1. Create a Pinterest app and request trial access.
2. Add the redirect address shown below.
3. Enter the app id and secret, then request Standard access when ready.

Setup page: <https://developers.pinterest.com/apps/>

### Google Business Profile

Google must approve your project for the Business Profile APIs before any call succeeds. Reviews appear in the inbox.

1. Request Business Profile API access (the profile must be verified for 60+ days).
2. Once approved, enable the Business Profile APIs in your Google Cloud project.
3. Create an OAuth client with the redirect address shown below.

Setup page: <https://developers.google.com/my-business/content/prereqs>

### Twitch

Analytics only. Twitch has no API for publishing posts or videos.

1. Register an application in the Twitch developer console.
2. Add the redirect address shown below.
3. Enter the client id and secret.

Setup page: <https://dev.twitch.tv/console/apps>

## Sources

[Instagram with Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started) · [YouTube quota](https://developers.google.com/youtube/v3/determine_quota_cost) · [TikTok sharing guidelines](https://developers.tiktok.com/doc/content-sharing-guidelines) · [X pricing](https://docs.x.com/x-api/getting-started/pricing) · [Pinterest access tiers](https://developers.pinterest.com/docs/key-concepts/access-tiers/) · [Business Profile access](https://developers.google.com/my-business/content/prereqs)
