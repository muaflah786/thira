// Single source of truth for what each network can do. The composer, the server-side
// validator, the publishing engine and the Integrations screen all read this file.
export type Cap = 'yes' | 'review' | 'no';
export type CapKey = 'text' | 'image' | 'video' | 'short' | 'schedule' | 'analytics' | 'comments' | 'messages' | 'competitors';
export const CAP_LABELS: Record<CapKey, string> = {
  text: 'Text posts',
  image: 'Images',
  video: 'Video',
  short: 'Reels / Shorts',
  schedule: 'Scheduling',
  analytics: 'Analytics',
  comments: 'Comments',
  messages: 'Direct messages',
  competitors: 'Competitor tracking',
};
export interface Field {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'select' | 'checkbox' | 'media' | 'list';
  options?: [string, string][];
  max?: number;
  required?: boolean;
  default?: string | boolean;
  hint?: string;
}
export interface Platform {
  id: string;
  name: string;
  color: string;
  auth: 'oauth' | 'credentials';
  caps: Record<CapKey, Cap>;
  note: string;
  setupUrl: string;
  setup: string[];
  text: { max: number; required: boolean; unit?: 'grapheme' | 'x' };
  media: {
    min: number;
    maxImages: number;
    maxVideos: number;
    mixed?: boolean;
    imageMaxMB?: number;
    videoMaxMB?: number;
    videoMaxSec?: number;
    aspect?: [number, number];
    imageTypes?: string[];
  };
  fields: Field[];
  credentialFields?: Field[];
  extraAppFields?: Field[];
  idempotent?: boolean;
}
const caps = (
  text: Cap,
  image: Cap,
  video: Cap,
  short: Cap,
  analytics: Cap,
  comments: Cap,
  messages: Cap,
  competitors: Cap,
  schedule: Cap = 'yes',
): Platform['caps'] => ({ text, image, video, short, schedule, analytics, comments, messages, competitors });
const firstComment: Field = {
  key: 'firstComment',
  label: 'First comment',
  type: 'textarea',
  hint: 'Posted right after the post goes live.',
};
const thread: Field = {
  key: 'thread',
  label: 'Continue as a thread',
  type: 'list',
  hint: 'Each entry is published as a reply to the one before it.',
};

export const PLATFORMS: Platform[] = [
  {
    id: 'bluesky',
    name: 'Bluesky',
    color: '#076ee7',
    auth: 'credentials',
    idempotent: true,
    caps: caps('yes', 'yes', 'yes', 'no', 'yes', 'yes', 'no', 'yes'),
    note: 'Works immediately with an app password. No developer app or review.',
    setupUrl: 'https://bsky.app/settings/app-passwords',
    setup: [
      'Open Bluesky → Settings → Privacy and security → App passwords.',
      'Create an app password for Thira.',
      'Enter your handle and that app password here. Never use your main password.',
    ],
    text: { max: 300, required: false, unit: 'grapheme' },
    media: { min: 0, maxImages: 4, maxVideos: 1, imageMaxMB: 2, videoMaxMB: 50, videoMaxSec: 180 },
    fields: [thread],
    credentialFields: [
      { key: 'identifier', label: 'Handle', type: 'text', required: true, hint: 'you.bsky.social' },
      { key: 'password', label: 'App password', type: 'text', required: true },
      { key: 'service', label: 'Server', type: 'text', default: 'https://bsky.social' },
    ],
  },
  {
    id: 'mastodon',
    name: 'Mastodon',
    color: '#5b4be0',
    auth: 'credentials',
    idempotent: true,
    caps: caps('yes', 'yes', 'yes', 'no', 'yes', 'yes', 'no', 'yes'),
    note: 'Works immediately with an access token from your own server.',
    setupUrl: 'https://joinmastodon.org',
    setup: [
      'On your server open Preferences → Development → New application.',
      'Allow the read and write scopes, then save.',
      'Copy “Your access token” here.',
    ],
    text: { max: 500, required: false },
    media: { min: 0, maxImages: 4, maxVideos: 1, imageMaxMB: 16, videoMaxMB: 99 },
    fields: [
      {
        key: 'visibility',
        label: 'Visibility',
        type: 'select',
        options: [
          ['public', 'Public'],
          ['unlisted', 'Unlisted'],
          ['private', 'Followers only'],
        ],
        default: 'public',
      },
      { key: 'spoiler', label: 'Content warning', type: 'text', max: 100 },
      thread,
    ],
    credentialFields: [
      { key: 'service', label: 'Server address', type: 'text', required: true, hint: 'https://mastodon.social' },
      { key: 'token', label: 'Access token', type: 'text', required: true },
    ],
  },
  {
    id: 'telegram',
    name: 'Telegram channel',
    color: '#1678b0',
    auth: 'credentials',
    caps: caps('yes', 'yes', 'yes', 'no', 'yes', 'no', 'no', 'no'),
    note: 'Works immediately with a bot you own. Only subscriber counts are available as analytics.',
    setupUrl: 'https://t.me/BotFather',
    setup: [
      'Create a bot with @BotFather and copy its token.',
      'Add the bot to your channel as an administrator allowed to post.',
      'Enter the token and the channel name, such as @mychannel.',
    ],
    text: { max: 4096, required: false },
    media: { min: 0, maxImages: 10, maxVideos: 10, mixed: true, imageMaxMB: 10, videoMaxMB: 50 },
    fields: [{ key: 'silent', label: 'Send without a notification sound', type: 'checkbox' }],
    credentialFields: [
      { key: 'token', label: 'Bot token', type: 'text', required: true },
      { key: 'chat', label: 'Channel', type: 'text', required: true, hint: '@mychannel or a numeric id' },
    ],
  },
  {
    id: 'discord',
    name: 'Discord channel',
    color: '#5865f2',
    auth: 'credentials',
    caps: caps('yes', 'yes', 'yes', 'no', 'no', 'no', 'no', 'no'),
    note: 'Works immediately with a channel webhook. Discord provides no analytics for webhooks.',
    setupUrl: 'https://support.discord.com/hc/en-us/articles/228383668',
    setup: ['Open the channel’s settings → Integrations → Webhooks.', 'Create a webhook and copy its address here.'],
    text: { max: 2000, required: false },
    media: { min: 0, maxImages: 10, maxVideos: 10, mixed: true, imageMaxMB: 10, videoMaxMB: 10 },
    fields: [],
    credentialFields: [{ key: 'url', label: 'Webhook address', type: 'text', required: true }],
  },
  {
    id: 'youtube',
    name: 'YouTube',
    color: '#d92d2d',
    auth: 'oauth',
    idempotent: true,
    caps: caps('no', 'no', 'review', 'review', 'yes', 'yes', 'no', 'yes'),
    note: 'Uploads from a Google project that has not passed YouTube’s audit stay private. Community posts have no API.',
    setupUrl: 'https://console.cloud.google.com/apis/library/youtube.googleapis.com',
    setup: [
      'Create a Google Cloud project and enable YouTube Data API v3.',
      'Configure the OAuth consent screen and add yourself as a test user.',
      'Create an OAuth client of type “Web application” with the redirect address shown below.',
      'To publish publicly, submit YouTube’s API audit form.',
    ],
    text: { max: 5000, required: false },
    media: { min: 1, maxImages: 0, maxVideos: 1, videoMaxMB: 900 },
    fields: [
      { key: 'title', label: 'Title', type: 'text', max: 100, required: true },
      {
        key: 'privacy',
        label: 'Visibility',
        type: 'select',
        options: [
          ['public', 'Public'],
          ['unlisted', 'Unlisted'],
          ['private', 'Private'],
        ],
        default: 'public',
      },
      {
        key: 'category',
        label: 'Category',
        type: 'select',
        options: [
          ['22', 'People & blogs'],
          ['24', 'Entertainment'],
          ['27', 'Education'],
          ['28', 'Science & technology'],
          ['26', 'How-to & style'],
          ['25', 'News & politics'],
          ['23', 'Comedy'],
          ['20', 'Gaming'],
          ['17', 'Sports'],
          ['19', 'Travel & events'],
          ['10', 'Music'],
          ['1', 'Film & animation'],
        ],
        default: '22',
      },
      { key: 'tags', label: 'Tags, separated by commas', type: 'text', max: 480 },
      { key: 'thumbnail', label: 'Thumbnail', type: 'media' },
      { key: 'playlist', label: 'Playlist id', type: 'text' },
      { key: 'madeForKids', label: 'Made for kids', type: 'checkbox' },
      firstComment,
    ],
  },
  {
    id: 'instagram',
    name: 'Instagram',
    color: '#c8327d',
    auth: 'oauth',
    caps: caps('no', 'yes', 'yes', 'yes', 'yes', 'yes', 'no', 'yes'),
    note: 'Professional accounts only. Your own accounts work without App Review; other people’s need it.',
    setupUrl: 'https://developers.facebook.com/apps',
    setup: [
      'Create a Meta app owned by a business portfolio with the use case “Manage messaging & content on Instagram”.',
      'Open “API setup with Unified login” and create a configuration that includes instagram_basic, instagram_content_publish, instagram_manage_comments and instagram_manage_insights.',
      'Add the redirect address shown below and copy the configuration id.',
      'Enter the Meta app id, app secret and configuration id here.',
    ],
    text: { max: 2200, required: false },
    media: {
      min: 1,
      maxImages: 10,
      maxVideos: 10,
      mixed: true,
      imageMaxMB: 8,
      videoMaxMB: 300,
      videoMaxSec: 900,
      aspect: [0.56, 1.91],
      imageTypes: ['image/jpeg'],
    },
    fields: [
      {
        key: 'format',
        label: 'Format',
        type: 'select',
        options: [
          ['feed', 'Feed post or Reel'],
          ['story', 'Story'],
        ],
        default: 'feed',
      },
      { key: 'shareToFeed', label: 'Also show the Reel on the profile grid', type: 'checkbox', default: true },
      { key: 'cover', label: 'Reel cover image', type: 'media' },
      firstComment,
    ],
    extraAppFields: [{ key: 'config_id', label: 'Configuration id', type: 'text', required: true }],
  },
  {
    id: 'facebook',
    name: 'Facebook Page',
    color: '#166fe2',
    auth: 'oauth',
    caps: caps('yes', 'yes', 'yes', 'yes', 'yes', 'yes', 'no', 'no'),
    note: 'Pages only; personal profiles have no publishing API. Pages you manage work before App Review.',
    setupUrl: 'https://developers.facebook.com/apps',
    setup: [
      'Create a Meta app with the “Manage everything on your Page” use case.',
      'Add the redirect address shown below under Facebook Login.',
      'Request pages_show_list, pages_manage_posts, pages_read_engagement and pages_manage_engagement.',
      'Enter the app id and secret. Add a configuration id if your app uses Login for Business.',
    ],
    text: { max: 63206, required: false },
    media: { min: 0, maxImages: 10, maxVideos: 1, imageMaxMB: 10, videoMaxMB: 900 },
    fields: [
      { key: 'link', label: 'Link to attach', type: 'text' },
      {
        key: 'format',
        label: 'Video format',
        type: 'select',
        options: [
          ['video', 'Video'],
          ['reel', 'Reel'],
        ],
        default: 'video',
      },
      firstComment,
    ],
    extraAppFields: [{ key: 'config_id', label: 'Configuration id (optional)', type: 'text' }],
  },
  {
    id: 'threads',
    name: 'Threads',
    color: '#3d3d3d',
    auth: 'oauth',
    caps: caps('yes', 'yes', 'yes', 'no', 'yes', 'yes', 'no', 'no'),
    note: 'Your own profile works as a tester. Other people’s need App Review.',
    setupUrl: 'https://developers.facebook.com/apps',
    setup: [
      'Create a Meta app with the “Access the Threads API” use case.',
      'Add the redirect address shown below.',
      'Add your profile as a Threads tester and accept the invitation.',
      'Enter the Threads app id and secret (not the Meta app id).',
    ],
    text: { max: 500, required: false },
    media: { min: 0, maxImages: 20, maxVideos: 20, mixed: true, imageMaxMB: 8, videoMaxMB: 900, videoMaxSec: 300 },
    fields: [thread],
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    color: '#11808a',
    auth: 'oauth',
    idempotent: true,
    caps: caps('no', 'no', 'review', 'review', 'yes', 'no', 'no', 'no'),
    note: 'Until TikTok audits your app, posts can only be visible to you.',
    setupUrl: 'https://developers.tiktok.com/apps',
    setup: [
      'Create a TikTok developer app and add Login Kit and the Content Posting API.',
      'Request user.info.basic, user.info.stats, video.publish and video.list.',
      'Add the redirect address shown below.',
      'Request the Content Posting audit to publish publicly.',
    ],
    text: { max: 2200, required: false },
    media: { min: 1, maxImages: 0, maxVideos: 1, videoMaxMB: 900, videoMaxSec: 600 },
    fields: [
      {
        key: 'privacy',
        label: 'Who can view',
        type: 'select',
        required: true,
        options: [
          ['', 'Choose…'],
          ['PUBLIC_TO_EVERYONE', 'Everyone'],
          ['MUTUAL_FOLLOW_FRIENDS', 'Friends'],
          ['FOLLOWER_OF_CREATOR', 'Followers'],
          ['SELF_ONLY', 'Only me'],
        ],
        default: '',
      },
      { key: 'allowComment', label: 'Allow comments', type: 'checkbox' },
      { key: 'allowDuet', label: 'Allow duets', type: 'checkbox' },
      { key: 'allowStitch', label: 'Allow stitches', type: 'checkbox' },
    ],
  },
  {
    id: 'linkedin',
    name: 'LinkedIn',
    color: '#0a66c2',
    auth: 'oauth',
    caps: caps('yes', 'yes', 'yes', 'no', 'no', 'no', 'no', 'no'),
    note: 'Personal profile publishing is self-serve. Analytics, comments and company pages need LinkedIn’s Community Management approval.',
    setupUrl: 'https://www.linkedin.com/developers/apps',
    setup: [
      'Create a LinkedIn app (it must be linked to a company page).',
      'Add the products “Share on LinkedIn” and “Sign In with LinkedIn using OpenID Connect”.',
      'Add the redirect address shown below under Auth.',
      'Enter the client id and secret.',
    ],
    text: { max: 3000, required: true },
    media: { min: 0, maxImages: 20, maxVideos: 1, imageMaxMB: 8, videoMaxMB: 500 },
    fields: [
      {
        key: 'visibility',
        label: 'Visibility',
        type: 'select',
        options: [
          ['PUBLIC', 'Anyone'],
          ['CONNECTIONS', 'Connections only'],
        ],
        default: 'PUBLIC',
      },
    ],
  },
  {
    id: 'x',
    name: 'X',
    color: '#4a4a4a',
    auth: 'oauth',
    caps: caps('review', 'review', 'review', 'no', 'review', 'review', 'no', 'review'),
    note: 'The X API has no free tier: every request uses prepaid credits on your X developer account.',
    setupUrl: 'https://console.x.com',
    setup: [
      'Create an X developer project and buy API credits (X charges per request).',
      'Enable OAuth 2.0 as a confidential web app with read and write access.',
      'Add the redirect address shown below.',
      'Enter the OAuth 2.0 client id and secret.',
    ],
    text: { max: 280, required: false, unit: 'x' },
    media: { min: 0, maxImages: 4, maxVideos: 1, imageMaxMB: 5, videoMaxMB: 500, videoMaxSec: 140 },
    fields: [thread],
  },
  {
    id: 'pinterest',
    name: 'Pinterest',
    color: '#d3202f',
    auth: 'oauth',
    caps: caps('no', 'review', 'no', 'no', 'yes', 'no', 'no', 'no'),
    note: 'With trial access, Pins are visible only to you. Standard access is needed for public Pins.',
    setupUrl: 'https://developers.pinterest.com/apps/',
    setup: [
      'Create a Pinterest app and request trial access.',
      'Add the redirect address shown below.',
      'Enter the app id and secret, then request Standard access when ready.',
    ],
    text: { max: 800, required: false },
    media: { min: 1, maxImages: 1, maxVideos: 0, imageMaxMB: 20 },
    fields: [
      {
        key: 'board',
        label: 'Board id',
        type: 'text',
        required: true,
        hint: 'Your boards are listed on the account’s card in Integrations.',
      },
      { key: 'title', label: 'Pin title', type: 'text', max: 100 },
      { key: 'link', label: 'Destination link', type: 'text' },
    ],
  },
  {
    id: 'gbp',
    name: 'Google Business Profile',
    color: '#2971cc',
    auth: 'oauth',
    caps: caps('review', 'review', 'no', 'no', 'no', 'review', 'no', 'no'),
    note: 'Google must approve your project for the Business Profile APIs before any call succeeds. Reviews appear in the inbox.',
    setupUrl: 'https://developers.google.com/my-business/content/prereqs',
    setup: [
      'Request Business Profile API access (the profile must be verified for 60+ days).',
      'Once approved, enable the Business Profile APIs in your Google Cloud project.',
      'Create an OAuth client with the redirect address shown below.',
    ],
    text: { max: 1500, required: true },
    media: { min: 0, maxImages: 1, maxVideos: 0, imageMaxMB: 5 },
    fields: [
      {
        key: 'cta',
        label: 'Button',
        type: 'select',
        options: [
          ['', 'None'],
          ['LEARN_MORE', 'Learn more'],
          ['BOOK', 'Book'],
          ['ORDER', 'Order online'],
          ['SHOP', 'Shop'],
          ['SIGN_UP', 'Sign up'],
        ],
        default: '',
      },
      { key: 'link', label: 'Button link', type: 'text' },
    ],
  },
  {
    id: 'twitch',
    name: 'Twitch',
    color: '#8a45f0',
    auth: 'oauth',
    caps: caps('no', 'no', 'no', 'no', 'yes', 'no', 'no', 'yes', 'no'),
    note: 'Analytics only. Twitch has no API for publishing posts or videos.',
    setupUrl: 'https://dev.twitch.tv/console/apps',
    setup: [
      'Register an application in the Twitch developer console.',
      'Add the redirect address shown below.',
      'Enter the client id and secret.',
    ],
    text: { max: 0, required: false },
    media: { min: 0, maxImages: 0, maxVideos: 0 },
    fields: [],
  },
];
export const platform = (id: string): Platform => {
  const p = PLATFORMS.find((x) => x.id === id);
  if (!p) throw new Error('Unknown platform: ' + id);
  return p;
};

const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
export function countText(text: string, unit?: 'grapheme' | 'x'): number {
  if (unit === 'grapheme') return [...seg.segment(text)].length;
  if (unit === 'x') {
    // X weighting: links count 23; CJK and emoji count 2.
    let n = 0;
    const rest = text.replace(/https?:\/\/\S+/g, () => {
      n += 23;
      return '';
    });
    for (const { segment } of seg.segment(rest)) {
      const c = segment.codePointAt(0)!;
      n +=
        c <= 0x10ff || (c >= 0x2000 && c <= 0x200d) || (c >= 0x2010 && c <= 0x201f) || (c >= 0x2032 && c <= 0x2037)
          ? [...segment].length
          : 2;
    }
    return n;
  }
  return text.length;
}
export interface MediaLite {
  id: string;
  name?: string;
  kind: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  duration: number | null;
}
export interface Issue {
  level: 'error' | 'warn';
  message: string;
}
/** Rules a post must satisfy before it can be scheduled on a network. */
export function validateTarget(platformId: string, text: string, media: MediaLite[], options: Record<string, any>): Issue[] {
  const p = platform(platformId),
    out: Issue[] = [],
    err = (m: string) => out.push({ level: 'error', message: m }),
    warn = (m: string) => out.push({ level: 'warn', message: m });
  if (p.caps.schedule === 'no') {
    err(`${p.name} cannot receive posts through its API.`);
    return out;
  }
  const images = media.filter((m) => m.kind === 'image'),
    videos = media.filter((m) => m.kind === 'video');
  const n = countText(text, p.text.unit);
  if (n > p.text.max) err(`Text is ${n - p.text.max} characters over the ${p.text.max} limit.`);
  if (p.text.required && !text.trim()) err('Text is required.');
  if (!text.trim() && !media.length) err('Add text or media.');
  if (media.length < p.media.min)
    err(p.media.maxImages === 0 ? 'Add a video.' : p.media.maxVideos === 0 ? 'Add an image.' : 'Add an image or video.');
  if (images.length > p.media.maxImages)
    err(
      p.media.maxImages ? `Use at most ${p.media.maxImages} image${p.media.maxImages > 1 ? 's' : ''}.` : 'Images are not supported here.',
    );
  if (videos.length > p.media.maxVideos)
    err(p.media.maxVideos ? `Use at most ${p.media.maxVideos} video${p.media.maxVideos > 1 ? 's' : ''}.` : 'Video is not supported here.');
  if (images.length && videos.length && !p.media.mixed) err('Images and video cannot be combined in one post.');
  if (p.media.mixed && media.length > Math.max(p.media.maxImages, p.media.maxVideos)) err(`Use at most ${p.media.maxImages} items.`);
  for (const m of media) {
    const mb = m.size / 1048576,
      cap = m.kind === 'video' ? p.media.videoMaxMB : p.media.imageMaxMB,
      name = m.name || 'A file';
    if (cap && mb > cap) err(`${name} is ${mb.toFixed(1)} MB; the limit is ${cap} MB.`);
    if (m.kind === 'video' && p.media.videoMaxSec && m.duration && m.duration > p.media.videoMaxSec)
      err(`${name} is longer than ${p.media.videoMaxSec} seconds.`);
    if (m.kind === 'image' && p.media.imageTypes && !p.media.imageTypes.includes(m.mime))
      err(`${name} must be a JPEG. Use “Edit” in the media library to convert it.`);
    if (p.media.aspect && m.width && m.height && options.format !== 'story') {
      const r = m.width / m.height;
      if (r < p.media.aspect[0] - 0.01 || r > p.media.aspect[1] + 0.01)
        warn(`${name} has an unusual shape (${r.toFixed(2)}:1) and may be cropped or rejected.`);
    }
  }
  for (const f of p.fields) {
    const v = options[f.key];
    if (f.required && (v === undefined || v === null || String(v).trim() === '')) err(`${f.label} is required.`);
    if (f.max && typeof v === 'string' && v.length > f.max) err(`${f.label} is longer than ${f.max} characters.`);
    if (f.type === 'list' && Array.isArray(v))
      v.forEach((t: string, i: number) => {
        if (countText(t, p.text.unit) > p.text.max) err(`Thread part ${i + 2} is too long.`);
      });
  }
  if (platformId === 'instagram') {
    const tags = (text.match(/#[\p{L}\p{N}_]+/gu) || []).length;
    if (tags > 30) err('Instagram allows at most 30 hashtags.');
    if (options.format === 'story' && media.length > 1) err('A story takes one image or video.');
  }
  if (platformId === 'youtube' && /[<>]/.test(String(options.title || '') + text))
    err('YouTube does not allow < or > in titles and descriptions.');
  if (platformId === 'telegram' && media.length && n > 1024) err('With media, Telegram allows 1,024 characters.');
  if (platformId === 'gbp' && options.cta && !options.link) err('The button needs a link.');
  return out;
}
export const STATUSES = ['draft', 'ready', 'scheduled', 'processing', 'publishing', 'published', 'failed', 'manual', 'cancelled'] as const;
export const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft',
  ready: 'Ready',
  scheduled: 'Scheduled',
  processing: 'Processing',
  publishing: 'Publishing',
  published: 'Published',
  failed: 'Failed',
  manual: 'Needs you',
  cancelled: 'Cancelled',
  partial: 'Partly published',
};
export const PERMISSIONS: [string, string][] = [
  ['post.create', 'Create and edit posts'],
  ['post.publish', 'Schedule and publish'],
  ['post.approve', 'Approve posts'],
  ['campaign.manage', 'Manage campaigns'],
  ['media.manage', 'Manage media'],
  ['account.manage', 'Connect accounts'],
  ['inbox.reply', 'Reply in the inbox'],
  ['analytics.view', 'View analytics and reports'],
  ['competitor.manage', 'Manage competitors'],
  ['automation.manage', 'Manage automation'],
  ['ai.use', 'Use AI Studio'],
  ['bio.manage', 'Manage link pages'],
  ['team.manage', 'Manage the team'],
  ['settings.manage', 'Change workspace settings'],
];
export const ROLE_PRESETS: Record<string, string[]> = {
  Owner: PERMISSIONS.map((p) => p[0]),
  Manager: PERMISSIONS.map((p) => p[0]).filter((p) => p !== 'settings.manage' && p !== 'team.manage'),
  Editor: ['post.create', 'post.publish', 'campaign.manage', 'media.manage', 'inbox.reply', 'analytics.view', 'ai.use', 'bio.manage'],
  Contributor: ['post.create', 'media.manage', 'ai.use', 'analytics.view'],
  Viewer: ['analytics.view'],
};
export const TRIGGERS: [string, string][] = [
  ['post.published', 'A post is published'],
  ['post.failed', 'A post fails'],
  ['post.approved', 'A post is approved'],
  ['media.uploaded', 'Media is uploaded'],
  ['feed.item', 'A feed has a new item'],
  ['campaign.started', 'A campaign starts'],
  ['metric.threshold', 'A post reaches a number of interactions'],
  ['engagement.drop', 'Weekly engagement drops'],
  ['inbox.received', 'A comment or message arrives'],
  ['webhook.received', 'An outside service calls a webhook'],
];
export const ACTIONS: [string, string][] = [
  ['notify', 'Notify the team'],
  ['create_draft', 'Create a draft'],
  ['schedule_post', 'Create and schedule a post'],
  ['retry_post', 'Retry the failed post'],
  ['schedule_campaign', 'Schedule the campaign’s ready posts'],
  ['create_report', 'Create a report'],
  ['label_conversation', 'Label the conversation'],
  ['call_webhook', 'Call a web address'],
];
