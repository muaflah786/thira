import { useEffect, useRef, useState } from 'react';
import { Captions, FileAudio, ImageDown, RotateCw } from 'lucide-react';
import { api, refresh, request } from '../api';
import { Media, loadVideo, mediaSrc, seek, uploadFile } from '../upload';
import { Btn, Checkbox, Field, Input, Modal, Note, Pick, toast, useAction } from '../ui';
import { bytes, download, secs } from '../util';
const RATIOS: [string, string][] = [
  ['', 'Original'],
  ['1', 'Square 1:1'],
  ['0.8', 'Portrait 4:5'],
  ['0.5625', 'Vertical 9:16'],
  ['1.7778', 'Wide 16:9'],
  ['1.91', 'Link 1.91:1'],
  ['0.6667', 'Pin 2:3'],
];
const file = async (m: Media) => {
  const r = await fetch(mediaSrc(m));
  if (!r.ok) throw new Error('The file could not be read.');
  return r.blob();
};
const rename = (n: string, tag: string, ext: string) => `${n.replace(/\.\w+$/, '')}-${tag}.${ext}`;
export function MediaEditor({ m, onClose, onSaved }: { m: Media; onClose: () => void; onSaved: (m: Media) => void }) {
  return m.kind === 'image' ? <ImageEditor {...{ m, onClose, onSaved }} /> : <VideoEditor {...{ m, onClose, onSaved }} />;
}

function ImageEditor({ m, onClose, onSaved }: { m: Media; onClose: () => void; onSaved: (m: Media) => void }) {
  const cv = useRef<HTMLCanvasElement>(null),
    [img, setImg] = useState<ImageBitmap | null>(null),
    act = useAction(),
    [o, set] = useState({
      ratio: '',
      zoom: 1,
      x: 0.5,
      y: 0.5,
      rot: 0,
      bright: 100,
      contrast: 100,
      sat: 100,
      text: '',
      tsize: 8,
      tcolor: '#ffffff',
      tpos: '0.85',
      plate: true,
      max: '1920',
      type: 'image/jpeg',
      q: 88,
    });
  const up = (p: Partial<typeof o>) => set((s) => ({ ...s, ...p }));
  useEffect(() => {
    let on = true;
    file(m)
      .then(createImageBitmap)
      .then((b) => on && setImg(b))
      .catch((e) => toast(e.message, { bad: true }));
    return () => {
      on = false;
    };
  }, [m.id]);
  const draw = (c: HTMLCanvasElement, limit: number) => {
    if (!img) return;
    const flip = o.rot % 180 !== 0,
      W = flip ? img.height : img.width,
      H = flip ? img.width : img.height,
      r = Number(o.ratio) || W / H;
    let cw = Math.min(W, H * r),
      ch = cw / r;
    cw /= o.zoom;
    ch /= o.zoom;
    const k = Math.min(1, limit / Math.max(cw, ch));
    c.width = Math.round(cw * k);
    c.height = Math.round(ch * k);
    const g = c.getContext('2d')!;
    if (o.type === 'image/jpeg') {
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
    }
    g.save();
    g.filter = `brightness(${o.bright}%) contrast(${o.contrast}%) saturate(${o.sat}%)`;
    g.scale(k, k);
    g.translate(-(W - cw) * o.x + W / 2, -(H - ch) * o.y + H / 2);
    g.rotate((o.rot * Math.PI) / 180);
    g.drawImage(img, -img.width / 2, -img.height / 2);
    g.restore();
    if (o.text.trim()) {
      const fs = (c.width * o.tsize) / 100;
      g.font = `700 ${fs}px "Bricolage Grotesque Variable", sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const lines: string[] = [];
      for (const p of o.text.split('\n')) {
        let l = '';
        for (const w of p.split(' ')) {
          const t = l ? l + ' ' + w : w;
          if (g.measureText(t).width > c.width * 0.88 && l) {
            lines.push(l);
            l = w;
          } else l = t;
        }
        lines.push(l);
      }
      const lh = fs * 1.2,
        bh = lines.length * lh,
        cy = Math.min(c.height - bh / 2 - fs * 0.5, Math.max(bh / 2 + fs * 0.5, c.height * Number(o.tpos)));
      if (o.plate) {
        const w = Math.max(...lines.map((l) => g.measureText(l).width)) + fs;
        g.fillStyle = 'rgb(0 0 0 / .58)';
        g.beginPath();
        g.roundRect((c.width - w) / 2, cy - bh / 2 - fs * 0.25, w, bh + fs * 0.5, fs * 0.25);
        g.fill();
      }
      g.fillStyle = o.tcolor;
      lines.forEach((l, i) => g.fillText(l, c.width / 2, cy - bh / 2 + lh * (i + 0.5)));
    }
  };
  useEffect(() => {
    if (cv.current) draw(cv.current, 900);
  }, [img, o]);
  const save = () =>
    act.run('save', async () => {
      const c = document.createElement('canvas');
      await document.fonts.ready;
      draw(c, Number(o.max));
      const b = await new Promise<Blob | null>((r) => c.toBlob(r, o.type, o.q / 100));
      if (!b) throw new Error('The image could not be created.');
      const r = await uploadFile(b, rename(m.name, 'edited', o.type.split('/')[1].replace('jpeg', 'jpg')), {
        folderId: m.folder_id,
        alt: m.alt,
      });
      toast(`Saved a new copy (${bytes(b.size)})`);
      onSaved(r.media);
    });
  const Range = ({ k, label, min, max, step = 1 }: any) => (
    <Field label={label}>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={(o as any)[k]}
        onChange={(e) => up({ [k]: Number(e.target.value) } as any)}
      />
    </Field>
  );
  return (
    <Modal
      wide
      title="Edit image"
      onClose={onClose}
      foot={
        <>
          <Btn onClick={onClose}>Close</Btn>
          <Btn kind="primary" busy={act.busy === 'save'} disabled={!img} onClick={save}>
            Save as a new file
          </Btn>
        </>
      }
    >
      <div className="cols2">
        <div className="stack">
          <canvas ref={cv} style={{ maxWidth: '100%', maxHeight: 460, margin: 'auto', borderRadius: 8, background: 'var(--sunken)' }} />
        </div>
        <div className="stack">
          <Field label="Shape">
            <Pick value={o.ratio} options={RATIOS} onValue={(ratio) => up({ ratio })} />
          </Field>
          <div className="cols2">
            {Range({ k: 'zoom', label: 'Zoom', min: 1, max: 4, step: 0.05 })}
            <Field label="Rotate">
              <Btn icon={<RotateCw size={16} />} onClick={() => up({ rot: (o.rot + 90) % 360 })}>
                90°
              </Btn>
            </Field>
            {Range({ k: 'x', label: 'Move left and right', min: 0, max: 1, step: 0.01 })}
            {Range({ k: 'y', label: 'Move up and down', min: 0, max: 1, step: 0.01 })}
            {Range({ k: 'bright', label: 'Brightness', min: 40, max: 160 })}
            {Range({ k: 'contrast', label: 'Contrast', min: 40, max: 160 })}
            {Range({ k: 'sat', label: 'Colour', min: 0, max: 200 })}
          </div>
          <Field label="Text on the image">
            <textarea className="in" style={{ minHeight: 60 }} value={o.text} onChange={(e) => up({ text: e.target.value })} />
          </Field>
          {o.text && (
            <div className="cols2">
              {Range({ k: 'tsize', label: 'Text size', min: 3, max: 18 })}
              <Field label="Text colour">
                <Input type="color" value={o.tcolor} onValue={(tcolor) => up({ tcolor })} />
              </Field>
              <Field label="Text position">
                <Pick
                  value={o.tpos}
                  options={[
                    ['0.12', 'Top'],
                    ['0.5', 'Middle'],
                    ['0.85', 'Bottom'],
                  ]}
                  onValue={(tpos) => up({ tpos })}
                />
              </Field>
              <Checkbox checked={o.plate} onValue={(plate) => up({ plate })}>
                Dark plate behind the text
              </Checkbox>
            </div>
          )}
          <div className="cols2">
            <Field label="Format">
              <Pick
                value={o.type}
                options={[
                  ['image/jpeg', 'JPEG'],
                  ['image/png', 'PNG'],
                  ['image/webp', 'WebP'],
                ]}
                onValue={(type) => up({ type })}
              />
            </Field>
            <Field label="Longest side">
              <Pick
                value={o.max}
                options={[
                  ['4096', '4096 px'],
                  ['1920', '1920 px'],
                  ['1080', '1080 px'],
                  ['720', '720 px'],
                ]}
                onValue={(max) => up({ max })}
              />
            </Field>
          </div>
          {o.type !== 'image/png' && Range({ k: 'q', label: `Quality ${o.q}%`, min: 40, max: 100 })}
        </div>
      </div>
    </Modal>
  );
}
function VideoEditor({ m, onClose, onSaved }: { m: Media; onClose: () => void; onSaved: (m: Media) => void }) {
  const v = useRef<HTMLVideoElement>(null),
    act = useAction(),
    [p, setP] = useState(0),
    len = m.duration ?? 0,
    [o, set] = useState({ start: 0, end: len, ratio: '', height: '1080', quality: '26', mute: false, speed: '1' }),
    up = (x: Partial<typeof o>) => set((s) => ({ ...s, ...x }));
  const [text, setText] = useState(m.transcript ?? '');
  const run = () =>
    act.run('video', async () => {
      if (o.end - o.start < 0.2) throw new Error('The end must be after the start.');
      setP(0);
      const { processVideo } = await import('../ffmpeg');
      const b = await processVideo(
        await file(m),
        {
          start: o.start,
          end: o.end,
          ratio: Number(o.ratio) || null,
          height: Number(o.height) || null,
          quality: Number(o.quality),
          mute: o.mute,
          speed: Number(o.speed),
        },
        setP,
      );
      const r = await uploadFile(b, rename(m.name, 'edited', 'mp4'), { folderId: m.folder_id, alt: m.alt });
      toast(`Saved a new copy (${bytes(b.size)})`);
      onSaved(r.media);
    });
  const still = () =>
    act.run(
      'still',
      async () => {
        const el = await loadVideo(mediaSrc(m));
        await seek(el, v.current?.currentTime ?? 0);
        const c = document.createElement('canvas');
        c.width = el.videoWidth;
        c.height = el.videoHeight;
        c.getContext('2d')!.drawImage(el, 0, 0);
        const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.9));
        if (!b) throw new Error('The frame could not be saved.');
        await uploadFile(b, rename(m.name, 'frame', 'jpg'), { folderId: m.folder_id });
      },
      'Frame saved to the library',
    );
  const audio = () =>
    act.run('audio', async () => {
      const { extractAudio } = await import('../ffmpeg');
      download(rename(m.name, 'audio', 'm4a'), await extractAudio(await file(m)));
    });
  const speech = () =>
    act.run(
      'speech',
      async () => {
        const { speechParts, srt } = await import('../ffmpeg');
        const parts = await speechParts(await file(m)),
          seg: any[] = [];
        for (const [i, x] of parts.entries()) {
          setP(i / parts.length);
          const r = (await (await request('POST', '/ai/transcribe', x.wav)).json()) as any;
          (r.segments.length ? r.segments : r.text ? [{ start: 0, end: 60, text: r.text }] : []).forEach((s: any) =>
            seg.push({ ...s, start: s.start + x.at, end: s.end + x.at }),
          );
        }
        if (!seg.length) throw new Error('No speech was recognised.');
        const t = srt(seg);
        setText(t);
        await api.patch('/media/' + m.id, { transcript: t });
        refresh('/media');
      },
      'Transcript saved with the video',
    );
  const saveText = () => act.run('text', () => api.patch('/media/' + m.id, { transcript: text }), 'Transcript saved');
  return (
    <Modal
      wide
      title="Edit video"
      onClose={() => {
        if (!act.busy) onClose();
      }}
      foot={
        <>
          {act.busy === 'video' && <progress value={p} max={1} aria-label="Progress" style={{ flex: 1 }} />}
          <Btn onClick={onClose} disabled={!!act.busy}>
            Close
          </Btn>
          <Btn kind="primary" busy={act.busy === 'video'} disabled={!!act.busy} onClick={run}>
            Save as a new video
          </Btn>
        </>
      }
    >
      <div className="cols2">
        <div className="stack">
          <video
            ref={v}
            src={mediaSrc(m)}
            controls
            playsInline
            style={{ width: '100%', maxHeight: 360, borderRadius: 10, background: '#000' }}
          />
          <div className="row wrap">
            <Btn small icon={<ImageDown size={15} />} busy={act.busy === 'still'} onClick={still}>
              Save this frame
            </Btn>
            <Btn small icon={<FileAudio size={15} />} busy={act.busy === 'audio'} disabled={!!act.busy} onClick={audio}>
              Download the sound
            </Btn>
          </div>
          <Note>Editing runs in this browser. The first use loads a 33 MB engine, and long videos take time and memory.</Note>
        </div>
        <div className="stack">
          <div className="cols2">
            <Field label={`Start (${secs(o.start) || '0:00'})`}>
              <Input type="number" min={0} max={len} step={0.1} value={o.start} onValue={(x) => up({ start: Number(x) })} />
            </Field>
            <Field label={`End (${secs(o.end)})`}>
              <Input
                type="number"
                min={0}
                max={len}
                step={0.1}
                value={Number(o.end.toFixed(2))}
                onValue={(x) => up({ end: Math.min(len || 1e6, Number(x)) })}
              />
            </Field>
          </div>
          <div className="row wrap">
            <Btn small onClick={() => up({ start: Number((v.current?.currentTime ?? 0).toFixed(2)) })}>
              Start here
            </Btn>
            <Btn small onClick={() => up({ end: Number((v.current?.currentTime ?? len).toFixed(2)) })}>
              End here
            </Btn>
          </div>
          <Field label="Shape">
            <Pick value={o.ratio} options={RATIOS} onValue={(ratio) => up({ ratio })} />
          </Field>
          <div className="cols2">
            <Field label="Height">
              <Pick
                value={o.height}
                options={[
                  ['', 'Original'],
                  ['1080', '1080p or less'],
                  ['720', '720p'],
                  ['480', '480p'],
                ]}
                onValue={(height) => up({ height })}
              />
            </Field>
            <Field label="File size">
              <Pick
                value={o.quality}
                options={[
                  ['20', 'Best quality'],
                  ['26', 'Balanced'],
                  ['32', 'Smallest file'],
                ]}
                onValue={(quality) => up({ quality })}
              />
            </Field>
            <Field label="Speed">
              <Pick
                value={o.speed}
                options={[
                  ['0.5', 'Half'],
                  ['1', 'Normal'],
                  ['1.5', '1.5×'],
                  ['2', 'Double'],
                ]}
                onValue={(speed) => up({ speed })}
              />
            </Field>
            <Checkbox checked={o.mute} onValue={(mute) => up({ mute })}>
              Remove the sound
            </Checkbox>
          </div>
          <Field label="Transcript and subtitles (SRT)" hint="Written by the hosted speech model. Check names and numbers before using it.">
            <textarea className="in" value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          <div className="row wrap">
            <Btn small icon={<Captions size={15} />} busy={act.busy === 'speech'} disabled={!!act.busy} onClick={speech}>
              Transcribe
            </Btn>
            {text && (
              <>
                <Btn small busy={act.busy === 'text'} onClick={saveText}>
                  Save text
                </Btn>
                <Btn small onClick={() => download(rename(m.name, 'subtitles', 'srt'), text)}>
                  Download SRT
                </Btn>
              </>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
