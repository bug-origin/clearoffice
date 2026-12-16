import { useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import { Button, IconButton } from "@mason-ui/react/button";
import { Surface } from "@mason-ui/react/surface";
import { SegmentedControl } from "@mason-ui/react/navigation";
import { masonSpringSheet } from "@mason-ui/react/motion";
import { BarChart3, Download, LineChart, PieChart, X } from "lucide-react";
import { useI18n } from "@/i18n";

export interface ChartSeriesData { title: string; initialKind?: "bar" | "line" | "pie"; labels: string[]; series: Array<{ name: string; values: number[] }>; }
const COLORS = ["#059669", "#2563EB", "#D97706", "#7C3AED", "#DC2626", "#0891B2"];
const shortNum = (v: number) => Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1e4 ? `${(v / 1e3).toFixed(1)}k` : Number.isInteger(v) ? String(v) : v.toFixed(1);

export function QuickChartModal({ data, isDark, onClose }: { data: ChartSeriesData; isDark: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const [kind, setKind] = useState<"bar" | "line" | "pie">(data.initialKind ?? "bar");
  const svgRef = useRef<SVGSVGElement>(null);
  const W = 640, H = 340, pL = 56, pR = 24, pT = 24, pB = 46, plotW = W - pL - pR, plotH = H - pT - pB;

  const { maxVal, minVal } = useMemo(() => {
    let mx = 0, mn = 0;
    for (const s of data.series) for (const v of s.values) { if (v > mx) mx = v; if (v < mn) mn = v; }
    return { maxVal: (mx === mn ? mn + 10 : mx) * 1.12, minVal: Math.min(0, mn) };
  }, [data.series]);

  const span = Math.max(1e-6, maxVal - minVal);
  const yOf = (v: number) => pT + plotH - ((v - minVal) / span) * plotH;
  const zeroY = yOf(0);
  const ink = isDark ? "#E5E7EB" : "#18181B", muted = isDark ? "#9CA3AF" : "#6B7280", grid = isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.08)";

  const exportPng = () => {
    const svg = svgRef.current; if (!svg) return;
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml;charset=utf-8" }));
    const img = new Image();
    img.onload = () => {
      const c = Object.assign(document.createElement("canvas"), { width: W * 2, height: H * 2 });
      const ctx = c.getContext("2d");
      if (ctx) {
        ctx.fillStyle = isDark ? "#181A1F" : "#FFFFFF"; ctx.fillRect(0, 0, c.width, c.height);
        ctx.scale(2, 2); ctx.drawImage(img, 0, 0);
        Object.assign(document.createElement("a"), { href: c.toDataURL("image/png"), download: `${data.title || "chart"}.png` }).click();
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const pieSlices = useMemo(() => {
    const vals = (data.series[0]?.values ?? []).map((v) => Math.max(0, v));
    const total = vals.reduce((a, b) => a + b, 0);
    if (total <= 0) return [];
    let a = -Math.PI / 2;
    return vals.map((v, i) => {
      const s = (v / total) * Math.PI * 2, a0 = a, a1 = a + s; a = a1;
      return {
        d: `M 210 ${H / 2} L ${210 + 112 * Math.cos(a0)} ${H / 2 + 112 * Math.sin(a0)} A 112 112 0 ${s > Math.PI ? 1 : 0} 1 ${210 + 112 * Math.cos(a1)} ${H / 2 + 112 * Math.sin(a1)} Z`,
        color: COLORS[i % COLORS.length], label: data.labels[i] ?? `#${i + 1}`, pct: ((v / total) * 100).toFixed(1),
      };
    });
  }, [data.labels, data.series]);

  return (
    <div onClick={onClose} className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-center justify-center p-6">
      <motion.div initial={{ opacity: 0, scale: 0.96, y: 8 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96, y: 8 }} transition={masonSpringSheet} onClick={(e) => e.stopPropagation()} className="w-full max-w-[700px]">
        <Surface variant="plate" radius="lg" padding="md" className="space-y-3.5 shadow-2xl">
          <div className="flex items-center justify-between gap-3">
            <div className="text-[14px] font-semibold text-mason-ink truncate">{data.title || t("chart.defaultTitle")}</div>
            <div className="flex items-center gap-2 shrink-0">
              <SegmentedControl<"bar" | "line" | "pie"> size="xs" value={kind} onChange={setKind} ariaLabel={t("chart.typeAria")} options={[
                { id: "bar", label: t("chart.bar"), icon: <BarChart3 className="w-3.5 h-3.5" /> },
                { id: "line", label: t("chart.line"), icon: <LineChart className="w-3.5 h-3.5" /> },
                { id: "pie", label: t("chart.pie"), icon: <PieChart className="w-3.5 h-3.5" /> },
              ]} />
              <Button size="sm" variant="secondary" onPress={exportPng} className="h-7 px-2.5 text-[11.5px] gap-1"><Download className="w-3.5 h-3.5" />{t("chart.exportPng")}</Button>
              <IconButton label={t("common.close")} variant="ghost" size="sm" onPress={onClose} className="w-7 h-7"><X className="w-4 h-4" /></IconButton>
            </div>
          </div>

          <div className="rounded-mason-md mason-carved p-3 overflow-hidden">
            <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="w-full h-auto block" xmlns="http://www.w3.org/2000/svg">
              {kind !== "pie" ? (
                <>
                  {[0, 0.25, 0.5, 0.75, 1].map((t, i) => {
                    const val = minVal + span * t, y = yOf(val);
                    return (
                      <g key={i}>
                        <line x1={pL} y1={y} x2={W - pR} y2={y} stroke={grid} strokeWidth={1} />
                        <text x={pL - 8} y={y + 4} textAnchor="end" fontSize={10.5} fill={muted} fontFamily="ui-monospace, monospace">{shortNum(val)}</text>
                      </g>
                    );
                  })}
                  {kind === "bar" && data.labels.map((lbl, i) => {
                    const gW = plotW / Math.max(1, data.labels.length), inW = Math.min(gW * 0.72, 96), bW = Math.max(6, inW / Math.max(1, data.series.length) - 3), left = pL + i * gW + (gW - inW) / 2;
                    return (
                      <g key={i}>
                        {data.series.map((s, si) => {
                          const v = s.values[i] ?? 0, y = v >= 0 ? yOf(v) : zeroY;
                          return <rect key={si} x={left + si * (bW + 3)} y={y} width={bW} height={Math.max(1, Math.abs(yOf(v) - zeroY))} rx={3} fill={COLORS[si % COLORS.length]} />;
                        })}
                        <text x={pL + (i + 0.5) * gW} y={H - 18} textAnchor="middle" fontSize={11} fill={muted}>{lbl.length > 7 ? `${lbl.slice(0, 6)}…` : lbl}</text>
                      </g>
                    );
                  })}
                  {kind === "line" && (
                    <>
                      {data.labels.map((lbl, i) => <text key={i} x={data.labels.length === 1 ? pL + plotW / 2 : pL + (i / (data.labels.length - 1)) * plotW} y={H - 18} textAnchor="middle" fontSize={11} fill={muted}>{lbl.length > 7 ? `${lbl.slice(0, 6)}…` : lbl}</text>)}
                      {data.series.map((s, si) => {
                        const pts = data.labels.map((_, i) => ({ x: data.labels.length === 1 ? pL + plotW / 2 : pL + (i / (data.labels.length - 1)) * plotW, y: yOf(s.values[i] ?? 0) }));
                        const c = COLORS[si % COLORS.length];
                        return (
                          <g key={si}>
                            <polyline fill="none" stroke={c} strokeWidth={2.4} strokeLinejoin="round" strokeLinecap="round" points={pts.map((p) => `${p.x},${p.y}`).join(" ")} />
                            {pts.map((p, idx) => <circle key={idx} cx={p.x} cy={p.y} r={3.5} fill={c} />)}
                          </g>
                        );
                      })}
                    </>
                  )}
                </>
              ) : pieSlices.map((sl, i) => (
                <g key={i}>
                  <path d={sl.d} fill={sl.color} stroke={isDark ? "#14171A" : "#FFFFFF"} strokeWidth={1.5} />
                  <rect x={370} y={42 + i * 24} width={11} height={11} rx={3} fill={sl.color} />
                  <text x={388} y={51 + i * 24} fontSize={11.5} fill={ink}>{sl.label.slice(0, 12)} · {sl.pct}%</text>
                </g>
              ))}
            </svg>
          </div>
          {kind !== "pie" && data.series.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-mason-muted px-1">
              {data.series.map((s, i) => <div key={i} className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-[3px]" style={{ backgroundColor: COLORS[i % COLORS.length] }} /><span>{s.name}</span></div>)}
            </div>
          )}
        </Surface>
      </motion.div>
    </div>
  );
}
