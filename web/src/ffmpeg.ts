import type { FFmpeg } from '@ffmpeg/ffmpeg';
let loading: Promise<FFmpeg> | null = null;
/** Video work happens on this device: nothing is sent to a processing service. */
export function engine(): Promise<FFmpeg> {
  return (loading ??= (async () => {
    const [{ FFmpeg }, info] = await Promise.all([
      import('@ffmpeg/ffmpeg'),
      fetch('/ffmpeg/parts.json').then((r) => {
        if (!r.ok || !r.headers.get('content-type')?.includes('json'))
          throw new Error('The video engine is missing. Run “npm run build:web”.');
        return r.json() as Promise<{ parts: number }>;
      }),
    ]);
    const parts = await Promise.all(
      Array.from({ length: info.parts }, (_, i) =>
        fetch(`/ffmpeg/core.${i}.bin`).then((r) => {
          if (!r.ok) throw new Error('The video engine could not be loaded.');
          return r.arrayBuffer();
        }),
      ),
    );
    const f = new FFmpeg();
    await f.load({
      coreURL: location.origin + '/ffmpeg/ffmpeg-core.js',
      wasmURL: URL.createObjectURL(new Blob(parts, { type: 'application/wasm' })),
    });
    return f;
  })().catch((e) => {
    loading = null;
    throw e;
  }));
}
export interface VideoJob {
  start: number;
  end: number;
  ratio: number | null;
  height: number | null;
  quality: number;
  mute: boolean;
  speed: number;
}
export async function processVideo(src: Blob, j: VideoJob, onProgress: (p: number) => void): Promise<Blob> {
  const f = await engine(),
    { fetchFile } = await import('@ffmpeg/util'),
    len = (j.end - j.start) / j.speed,
    onP = ({ time }: any) => onProgress(Math.min(1, time / 1e6 / len));
  f.on('progress', onP);
  const tail: string[] = [],
    onL = ({ message }: any) => {
      tail.push(message);
      if (tail.length > 6) tail.shift();
    };
  f.on('log', onL);
  try {
    await f.writeFile('in', await fetchFile(src));
    const vf = [
      j.ratio && `crop='min(iw,ih*${j.ratio})':'min(ih,iw/${j.ratio})'`,
      j.height ? `scale=-2:'trunc(min(${j.height},ih)/2)*2'` : "scale='trunc(iw/2)*2':'trunc(ih/2)*2'",
      j.speed !== 1 && `setpts=PTS/${j.speed}`,
    ]
      .filter(Boolean)
      .join(',');
    const code = await f.exec([
      '-ss',
      String(j.start),
      '-t',
      String(j.end - j.start),
      '-i',
      'in',
      '-vf',
      vf,
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      String(j.quality),
      '-pix_fmt',
      'yuv420p',
      ...(j.mute ? ['-an'] : ['-c:a', 'aac', '-b:a', '128k', ...(j.speed !== 1 ? ['-af', `atempo=${j.speed}`] : [])]),
      '-movflags',
      '+faststart',
      'out.mp4',
    ]);
    if (code !== 0) throw new Error('The video could not be processed: ' + tail.slice(-2).join(' '));
    return new Blob([(await f.readFile('out.mp4')) as any], { type: 'video/mp4' });
  } finally {
    f.off('progress', onP);
    f.off('log', onL);
    for (const n of ['in', 'out.mp4']) await f.deleteFile(n).catch(() => {});
  }
}
export async function extractAudio(src: Blob): Promise<Blob> {
  const f = await engine(),
    { fetchFile } = await import('@ffmpeg/util');
  try {
    await f.writeFile('in', await fetchFile(src));
    if ((await f.exec(['-i', 'in', '-vn', '-c:a', 'aac', '-b:a', '160k', 'out.m4a'])) !== 0) throw new Error('No sound track was found.');
    return new Blob([(await f.readFile('out.m4a')) as any], { type: 'audio/mp4' });
  } finally {
    for (const n of ['in', 'out.m4a']) await f.deleteFile(n).catch(() => {});
  }
}
/** 16 kHz mono WAV pieces of one minute, the size the transcription service accepts. */
export async function speechParts(src: Blob): Promise<{ at: number; wav: Blob }[]> {
  const ctx = new OfflineAudioContext(1, 16000, 16000);
  let a: AudioBuffer;
  try {
    a = await ctx.decodeAudioData(await src.arrayBuffer());
  } catch {
    throw new Error('No sound track was found.');
  }
  const mono = new Float32Array(a.length);
  for (let c = 0; c < a.numberOfChannels; c++) {
    const d = a.getChannelData(c);
    for (let i = 0; i < d.length; i++) mono[i] += d[i] / a.numberOfChannels;
  }
  const out = [],
    n = 60 * a.sampleRate;
  for (let s = 0; s < mono.length; s += n) {
    const p = mono.subarray(s, s + n),
      b = new DataView(new ArrayBuffer(44 + p.length * 2)),
      w = (o: number, t: string) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF');
    b.setUint32(4, 36 + p.length * 2, true);
    w(8, 'WAVEfmt ');
    b.setUint32(16, 16, true);
    b.setUint16(20, 1, true);
    b.setUint16(22, 1, true);
    b.setUint32(24, a.sampleRate, true);
    b.setUint32(28, a.sampleRate * 2, true);
    b.setUint16(32, 2, true);
    b.setUint16(34, 16, true);
    w(36, 'data');
    b.setUint32(40, p.length * 2, true);
    p.forEach((v, i) => b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 32767, true));
    out.push({ at: s / a.sampleRate, wav: new Blob([b.buffer as ArrayBuffer], { type: 'audio/wav' }) });
  }
  return out;
}
export const srt = (s: { start: number; end: number; text: string }[]) => {
  const t = (x: number) => new Date(Math.round(x * 1000)).toISOString().slice(11, 23).replace('.', ',');
  return s.map((x, i) => `${i + 1}\n${t(x.start)} --> ${t(x.end)}\n${x.text}\n`).join('\n');
};
