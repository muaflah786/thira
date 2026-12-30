import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Btn, Empty } from './ui';
import { dayLabel, num, short, NA, WEEKDAYS } from './util';
export const COLORS = Array.from({ length: 8 }, (_, i) => `var(--c${i + 1})`);
export interface Series {
  name: string;
  color: string;
  values: (number | null)[];
  total?: number | null;
}
function useWidth() {
  const ref = useRef<HTMLDivElement>(null),
    [w, set] = useState(640);
  useLayoutEffect(() => {
    const o = new ResizeObserver(([e]) => set(Math.max(240, e.contentRect.width)));
    o.observe(ref.current!);
    return () => o.disconnect();
  }, []);
  return [ref, w] as const;
}
function ticks(lo: number, hi: number) {
  const span = hi - lo || 1,
    raw = span / 4,
    p = 10 ** Math.floor(Math.log10(raw)),
    step = Math.max(
      1,
      [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= raw)!,
    );
  const a = Math.floor(lo / step) * step,
    out = [];
  for (let v = a; v < hi + step; v += step) {
    out.push(v);
    if (v >= hi) break;
  }
  return out;
}

/** Lines or columns over days, with crosshair, legend and a table view. */
export function TimeChart({
  days,
  series,
  kind = 'line',
  label,
  height = 210,
  zero,
}: {
  days: string[];
  series: Series[];
  kind?: 'line' | 'bar';
  label: string;
  height?: number;
  zero?: boolean;
}) {
  const [ref, W] = useWidth(),
    [at, setAt] = useState<number | null>(null),
    [table, setTable] = useState(false);
  const vals = series.flatMap((s) => s.values).filter((v): v is number => v !== null);
  const { ys, lo, hi } = useMemo(() => {
    const mx = Math.max(...vals, 1),
      mn = zero || kind === 'bar' ? 0 : Math.min(...vals),
      pad = kind === 'line' && !zero ? Math.max(1, (mx - mn) * 0.1) : 0,
      y = ticks(Math.max(0, mn - pad), mx + pad);
    return { ys: y, lo: y[0], hi: y[y.length - 1] };
  }, [JSON.stringify(vals), kind, zero]);
  if (!vals.length)
    return <Empty title="No figures for this period">Numbers appear after the first sync with a network that reports them.</Empty>;
  const L = 46,
    R = 10,
    T = 8,
    B = 24,
    iw = W - L - R,
    ih = height - T - B,
    n = days.length,
    step = iw / (kind === 'bar' ? n : Math.max(1, n - 1)),
    x = (i: number) => L + (kind === 'bar' ? (i + 0.5) * step : n === 1 ? iw / 2 : i * step),
    y = (v: number) => T + ih - ((v - lo) / (hi - lo || 1)) * ih,
    every = Math.ceil(n / Math.max(2, Math.floor(iw / 78)));
  const path = (v: (number | null)[]) => {
    let d = '',
      pen = false;
    v.forEach((k, i) => {
      if (k === null) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(k).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const bw = Math.min(24, step - 2);
  return (
    <div className="stack s">
      <div className="row between wrap">
        {series.length > 1 ? (
          <div className="legend">
            {series.map((s) => (
              <span key={s.name} className="row" style={{ gap: 6 }}>
                <i className="key" style={{ background: s.color }} />
                {s.name}
              </span>
            ))}
          </div>
        ) : (
          <span />
        )}
        <Btn small kind="quiet" aria-pressed={table} onClick={() => setTable(!table)}>
          {table ? 'Chart' : 'Table'}
        </Btn>
      </div>
      {table ? (
        <div className="scroll" style={{ maxHeight: height + 40, overflowY: 'auto' }} ref={ref}>
          <table>
            <thead>
              <tr>
                <th>Day</th>
                {series.map((s) => (
                  <th key={s.name} className="r">
                    {s.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {days
                .map((d, i) => (
                  <tr key={d}>
                    <td>{dayLabel(d)}</td>
                    {series.map((s) => (
                      <td key={s.name} className="r">
                        {num(s.values[i])}
                      </td>
                    ))}
                  </tr>
                ))
                .reverse()}
            </tbody>
          </table>
        </div>
      ) : (
        <div
          className="chart"
          ref={ref}
          tabIndex={0}
          role="img"
          aria-label={`${label}. Use the arrow keys to read values, or switch to the table.`}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') setAt((a) => Math.min(n - 1, (a ?? -1) + 1));
            if (e.key === 'ArrowLeft') setAt((a) => Math.max(0, (a ?? n) - 1));
            if (e.key === 'Escape') setAt(null);
          }}
          onBlur={() => setAt(null)}
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect(),
              k = kind === 'bar' ? Math.floor((e.clientX - r.left - L) / step) : Math.round((e.clientX - r.left - L) / step);
            setAt(Math.min(n - 1, Math.max(0, k)));
          }}
          onPointerLeave={() => setAt(null)}
        >
          <svg height={height} viewBox={`0 0 ${W} ${height}`}>
            {ys.map((v) => (
              <g key={v}>
                <line className="grid" x1={L} x2={W - R} y1={y(v)} y2={y(v)} />
                <text x={L - 8} y={y(v) + 4} textAnchor="end">
                  {short(v)}
                </text>
              </g>
            ))}
            {days.map(
              (d, i) =>
                i % every === 0 && (
                  <text key={d} x={x(i)} y={height - 5} textAnchor={i === 0 && kind === 'line' ? 'start' : 'middle'}>
                    {dayLabel(d, { day: 'numeric', month: 'short' })}
                  </text>
                ),
            )}
            {at !== null && <line x1={x(at)} x2={x(at)} y1={T} y2={T + ih} stroke="var(--line-strong)" />}
            {kind === 'bar'
              ? series[0].values.map((v, i) =>
                  v ? (
                    <path
                      key={i}
                      d={`M${x(i) - bw / 2} ${y(lo)}V${y(v) + Math.min(4, bw / 2)}q0 ${-Math.min(4, bw / 2)} ${Math.min(4, bw / 2)} ${-Math.min(4, bw / 2)}h${bw - 2 * Math.min(4, bw / 2)}q${Math.min(4, bw / 2)} 0 ${Math.min(4, bw / 2)} ${Math.min(4, bw / 2)}V${y(lo)}z`}
                      fill={series[0].color}
                      opacity={at === null || at === i ? 1 : 0.55}
                    />
                  ) : null,
                )
              : series.map((s) => (
                  <g key={s.name}>
                    <path d={path(s.values)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                    {s.values.map(
                      (v, i) =>
                        v !== null &&
                        (at === i || ((s.values[i - 1] ?? null) === null && (s.values[i + 1] ?? null) === null)) && (
                          <circle key={i} cx={x(i)} cy={y(v)} r={4.5} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
                        ),
                    )}
                  </g>
                ))}
          </svg>
          {at !== null && (
            <div className="tip" style={{ top: 6, ...(x(at) > W / 2 ? { right: W - x(at) + 12 } : { left: x(at) + 12 }) }}>
              <div className="muted">{dayLabel(days[at])}</div>
              {series.map((s) => (
                <div key={s.name} className="row between" style={{ gap: 12 }}>
                  <span className="row" style={{ gap: 6 }}>
                    <i className="key" style={{ background: s.color }} />
                    {s.name}
                  </span>
                  <b>{num(s.values[at])}</b>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
export function Bars({
  rows,
  unit,
  digits = 1,
}: {
  rows: { label: string; value: number | null; note?: string; color?: string }[];
  unit?: string;
  digits?: number;
}) {
  const mx = Math.max(...rows.map((r) => r.value ?? 0), 0.0001);
  return (
    <div className="bars">
      {rows.map((r) => (
        <div
          key={r.label}
          title={`${r.label}: ${r.value === null ? 'not available' : r.value.toFixed(digits)} ${unit ?? ''}${r.note ? ` · ${r.note}` : ''}`}
        >
          <span className="clip">{r.label}</span>
          <span>{r.value !== null && <i style={{ width: `${(r.value / mx) * 100}%`, background: r.color }} />}</span>
          <span className="num">
            <b>{r.value === null ? NA : Number(r.value.toFixed(digits)).toLocaleString()}</b>
            {r.note && <span className="muted small"> · {r.note}</span>}
          </span>
        </div>
      ))}
    </div>
  );
}
/** Weekday × hour. One hue, darker means better than the account's own average. */
export function Heat({ grid }: { grid: { weekday: number; hour: number; score: number; posts: number }[] }) {
  const mx = Math.max(...grid.map((g) => g.score), 1);
  return (
    <div className="scroll">
      <div className="heat" role="img" aria-label="Average results by weekday and hour">
        {[
          <span key="c" />,
          ...Array.from({ length: 24 }, (_, h) => (
            <span key={h} style={{ textAlign: 'center' }}>
              {h % 3 === 0 ? h : ''}
            </span>
          )),
        ]}
        {[1, 2, 3, 4, 5, 6, 0].flatMap((d) => [
          <span key={'d' + d} style={{ alignSelf: 'center' }}>
            {WEEKDAYS[d].slice(0, 3)}
          </span>,
          ...Array.from({ length: 24 }, (_, h) => {
            const g = grid.find((x) => x.weekday === d && x.hour === h);
            return (
              <i
                key={d + '-' + h}
                title={
                  g
                    ? `${WEEKDAYS[d]} ${h}:00 — ${g.score}× your average (${g.posts} post${g.posts > 1 ? 's' : ''})`
                    : `${WEEKDAYS[d]} ${h}:00 — no posts`
                }
                style={
                  g ? { background: `color-mix(in oklab, var(--c1) ${Math.round(18 + (g.score / mx) * 82)}%, var(--surface))` } : undefined
                }
              />
            );
          }),
        ])}
      </div>
    </div>
  );
}
