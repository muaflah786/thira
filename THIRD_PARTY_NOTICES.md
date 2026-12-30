# Third-party notices

Thira's own code is MIT licensed. No code was copied from other social media tools. The packages below are installed from npm and are not stored in this repository.

| Package | Licence | Used for |
| --- | --- | --- |
| hono, zod | MIT | API routing and input checks |
| react, react-dom | MIT | Interface |
| wouter | Unlicense | Page routing |
| lucide-react | ISC | Icons |
| jspdf, papaparse | MIT | PDF reports, CSV files |
| @ffmpeg/ffmpeg, @ffmpeg/util | MIT | Video tools in the browser |
| **@ffmpeg/core** | **GPL-2.0-or-later** | The FFmpeg program itself, compiled to WebAssembly |
| Bricolage Grotesque, Instrument Sans (Fontsource) | OFL-1.1 | Typefaces |
| vite, vitest, wrangler, prettier | MIT (wrangler: MIT or Apache-2.0) | Development |
| typescript, @playwright/test | Apache-2.0 | Development |
| @axe-core/playwright | MPL-2.0 | Accessibility tests |

**FFmpeg:** a built or deployed copy of Thira serves the unmodified `@ffmpeg/core` files as a separate program that runs in a web worker. If you pass a build on to others, the GPL applies to those files. Their source is at <https://github.com/ffmpegwasm/ffmpeg.wasm>. To ship without them, remove `web/src/ffmpeg.ts` and the video tools that import it.

Platform names belong to their owners. Thira is not affiliated with Metricool or any social network.
