"use client";
/** 参照画面と同じ曲線グラフ。数値表を併設（色や動きだけに依存しない）。 */
import { jstMD } from "@/domain/time";

const fmt = (n: number) => n.toLocaleString("ja-JP");

export function LineChart({ label, points, floor, table }: { label: string; points: { date: string; value: number | null }[]; floor?: number; table?: boolean }) {
  const vals = points.map((p) => p.value).filter((v): v is number => v !== null);
  const n = points.length;
  if (!vals.length) return <p className="muted">データを集計中です（欠測）</p>;
  const lo = floor !== undefined ? Math.min(floor, ...vals) : 0;
  let hi = floor !== undefined ? Math.max(...vals) : Math.ceil(Math.max(...vals) * 1.06);
  if (hi === lo) hi = lo + 1;
  const pts = points.map((p, j) => (p.value === null ? null : ([(600 * j) / Math.max(1, n - 1), (160 * (hi - p.value)) / (hi - lo)] as const)));
  let path = "";
  let prev: readonly [number, number] | null = null;
  for (const p of pts) {
    if (!p) {
      prev = null;
      continue;
    }
    if (!prev) path += ` M${p[0]} ${p[1]}`;
    else {
      const c = (p[0] + prev[0]) / 2;
      path += ` C${c} ${prev[1]} ${c} ${p[1]} ${p[0]} ${p[1]}`;
    }
    prev = p;
  }
  const first = pts.find(Boolean)!,
    last = [...pts].reverse().find(Boolean)!;
  const ticks = n <= 7 ? points.map((p) => p.date) : [0, 5, 10, 15, 20, 25, n - 1].map((i) => points[Math.min(i, n - 1)]!.date);
  return (
    <>
      <div className="graph">
        <div className="scale" aria-hidden>
          {[0, 1, 2, 3, 4].map((j) => (
            <span key={j}>{fmt(Math.round(hi - (j * (hi - lo)) / 4))}</span>
          ))}
        </div>
        <svg viewBox="0 0 600 160" preserveAspectRatio="none" role="img" aria-label={`${label}の推移：${points.map((p) => `${jstMD(p.date + "T12:00:00+09:00")} ${p.value === null ? "欠測" : fmt(p.value)}`).join("、")}`}>
          <defs>
            <linearGradient id="orbitFill" x2="0" y2="1">
              <stop stopColor="#9485ff" stopOpacity=".44" />
              <stop offset="1" stopColor="#7669ff" stopOpacity=".02" />
            </linearGradient>
          </defs>
          <path d="M0 0H600 M0 40H600 M0 80H600 M0 120H600 M0 160H600" stroke="#383e52" strokeDasharray="4 5" vectorEffect="non-scaling-stroke" />
          <path fill="url(#orbitFill)" d={`${path} L${last[0]} 160 L${first[0]} 160Z`} />
          <path fill="none" stroke="#aa9aff" strokeWidth="3.5" d={path} vectorEffect="non-scaling-stroke" />
          {pts.map((p, j) => p && <circle key={j} cx={p[0]} cy={p[1]} r={n <= 7 || j === n - 1 ? 5 : 2} fill="#c0b7ff" stroke="#292643" strokeWidth="2" />)}
        </svg>
      </div>
      <div className="dates" aria-hidden>
        {ticks.map((d, i) => (
          <span key={i}>{jstMD(d + "T12:00:00+09:00")}</span>
        ))}
      </div>
      {table && (
        <table className="data mt" id="chart-table" aria-label={`${label}の数値表`}>
          <thead>
            <tr><th>日付</th><th>{label}</th></tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.date}><td>{p.date}</td><td>{p.value === null ? "—（欠測）" : fmt(p.value)}</td></tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
