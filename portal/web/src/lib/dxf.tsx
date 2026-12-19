import { IconFocusCentered, IconMinus, IconPlus } from "@tabler/icons-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { cx } from "./ui.tsx";

/**
 * Shows a DXF drawing (an AutoCAD or Civil 3D export) as vector lines you can zoom and pan, with no plugin or AutoCAD.
 * Arcs and curves are drawn as short straight segments; hatches and 3D faces are skipped. DWG can't be read in a browser.
 */
type M = [number, number, number, number, number, number]; // x' = a x + c y + e, y' = b x + d y + f
type Pt = { x: number; y: number };
interface Drawn { color: string; d: string }
interface Label { x: number; y: number; size: number; rot: number; text: string; color: string }
interface Scene { paths: Drawn[]; labels: Label[]; box: { x: number; y: number; w: number; h: number }; count: number }

const I: M = [1, 0, 0, 1, 0, 0];
const mul = (m: M, n: M): M => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const apply = (m: M, p: Pt): Pt => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
const rad = (deg: number) => (deg * Math.PI) / 180;
const arc = (c: Pt, r: number, a0: number, a1: number): Pt[] => {
  while (a1 <= a0) a1 += Math.PI * 2;
  const n = Math.max(4, Math.ceil(((a1 - a0) / (Math.PI * 2)) * 64));
  return Array.from({ length: n + 1 }, (_, i) => { const a = a0 + ((a1 - a0) * i) / n; return { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) }; });
};
/** A polyline segment with a bulge is an arc: bulge = tan(angle / 4). */
function bulged(p: Pt, q: Pt, b: number): Pt[] {
  if (!b) return [q];
  const th = 4 * Math.atan(b), dx = q.x - p.x, dy = q.y - p.y, chord = Math.hypot(dx, dy);
  if (!chord) return [q];
  const r = chord / (2 * Math.sin(th / 2)), mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }, h = r * Math.cos(th / 2);
  const c = { x: mid.x - (h * dy) / chord, y: mid.y + (h * dx) / chord }, a0 = Math.atan2(p.y - c.y, p.x - c.x), a1 = Math.atan2(q.y - c.y, q.x - c.x);
  const pts = b > 0 ? arc(c, Math.abs(r), a0, a1) : arc(c, Math.abs(r), a1, a0).reverse();
  return pts.slice(1);
}
const hex = (n: number | undefined) => (n == null ? null : `#${n.toString(16).padStart(6, "0")}`);
/** White (colour 7) and near-white draw dark on the white page, as AutoCAD does when you switch to a light background. */
const ink = (c: string | null) => (!c || /^#(f.f.f.|fffff.)$/i.test(c) ? "#14253B" : c);
const clean = (t: string) => t.replace(/\\P/g, "\n").replace(/\\[A-Za-z][^;\\]*;/g, "").replace(/[{}]/g, "").replace(/\\~/g, " ").replace(/%%[cC]/g, "⌀").replace(/%%[dD]/g, "°").replace(/%%[pP]/g, "±");

/* eslint-disable @typescript-eslint/no-explicit-any */
function build(dxf: any): Scene {
  const layers: Record<string, any> = dxf.tables?.layer?.layers ?? {}, byColor = new Map<string, string[]>(), labels: Label[] = [];
  let count = 0, minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const see = (p: Pt) => { if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return; minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); };
  const line = (pts: Pt[], color: string, close = false) => {
    if (pts.length < 2) return;
    pts.forEach(see); count++;
    const d = pts.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(3)} ${p.y.toFixed(3)}`).join("") + (close ? "Z" : "");
    const l = byColor.get(color); if (l) l.push(d); else byColor.set(color, [d]);
  };
  const walk = (list: any[], m: M, inherited: string | null, depth: number) => {
    for (const e of list ?? []) {
      const layer = layers[e.layer];
      if (layer && (layer.frozen || layer.visible === false)) continue;
      const own = e.colorIndex === 0 ? inherited : e.colorIndex === 256 || e.colorIndex == null ? hex(layer?.color) : hex(e.color);
      const color = ink(own ?? inherited), T = (p: Pt) => apply(m, p);
      switch (e.type) {
        case "LINE": line(e.vertices.map(T), color); break;
        case "LWPOLYLINE": case "POLYLINE": {
          const v: any[] = (e.vertices ?? []).filter((x: any) => x && Number.isFinite(x.x)); if (v.length < 2) break;
          const pts: Pt[] = [v[0]];
          for (let i = 1; i < v.length; i++) pts.push(...bulged(v[i - 1], v[i], v[i - 1].bulge ?? 0));
          if (e.shape) pts.push(...bulged(v[v.length - 1], v[0], v[v.length - 1].bulge ?? 0));
          line(pts.map(T), color); break;
        }
        case "CIRCLE": line(arc(e.center, e.radius, 0, Math.PI * 2).map(T), color, true); break;
        case "ARC": line(arc(e.center, e.radius, e.startAngle, e.endAngle).map(T), color); break;
        case "ELLIPSE": {
          const a = e.majorAxisEndPoint, ra = Math.hypot(a.x, a.y), rb = ra * e.axisRatio, rot = Math.atan2(a.y, a.x);
          let t0 = e.startAngle ?? 0, t1 = e.endAngle ?? Math.PI * 2; while (t1 <= t0) t1 += Math.PI * 2;
          const n = 64, pts = Array.from({ length: n + 1 }, (_, i) => { const t = t0 + ((t1 - t0) * i) / n, x = ra * Math.cos(t), y = rb * Math.sin(t); return { x: e.center.x + x * Math.cos(rot) - y * Math.sin(rot), y: e.center.y + x * Math.sin(rot) + y * Math.cos(rot) }; });
          line(pts.map(T), color); break;
        }
        case "SPLINE": line((e.fitPoints?.length ? e.fitPoints : e.controlPoints ?? []).map(T), color, !!e.closed); break;
        case "SOLID": if (e.points?.length >= 3) line([e.points[0], e.points[1], e.points[3] ?? e.points[2], e.points[2]].map(T), color, true); break;
        case "POINT": { const p = T(e.position); line([{ x: p.x - 0.1, y: p.y }, { x: p.x + 0.1, y: p.y }], color); break; }
        case "TEXT": case "MTEXT": case "ATTRIB": {
          const at = e.type === "MTEXT" ? e.position : e.startPoint ?? e.position; if (!at || !e.text) break;
          const p = T(at), scale = Math.hypot(m[0], m[1]), size = (e.textHeight ?? e.height ?? 1) * scale;
          labels.push({ x: p.x, y: p.y, size, rot: (e.rotation ?? 0) + (Math.atan2(m[1], m[0]) * 180) / Math.PI, text: clean(String(e.text)), color }); see(p); break;
        }
        case "INSERT": case "DIMENSION": {
          const b = dxf.blocks?.[e.type === "DIMENSION" ? e.block : e.name]; if (!b || depth > 8) break;
          const base = b.position ?? { x: 0, y: 0 }, pos = e.type === "DIMENSION" ? { x: 0, y: 0 } : e.position ?? { x: 0, y: 0 };
          const sx = e.xScale ?? 1, sy = e.yScale ?? 1, r = rad(e.rotation ?? 0), cs = Math.cos(r), sn = Math.sin(r);
          const local: M = [cs * sx, sn * sx, -sn * sy, cs * sy, pos.x, pos.y], toBase: M = [1, 0, 0, 1, -base.x, -base.y];
          walk(b.entities, mul(m, mul(local, toBase)), own ?? inherited, depth + 1); break;
        }
      }
    }
  };
  walk(dxf.entities, I, null, 0);
  if (!Number.isFinite(minX)) return { paths: [], labels, box: { x: 0, y: 0, w: 1, h: 1 }, count: 0 };
  const w = Math.max(maxX - minX, 1e-6), h = Math.max(maxY - minY, 1e-6), pad = Math.max(w, h) * 0.03;
  return { paths: [...byColor].map(([color, ds]) => ({ color, d: ds.join("") })), labels, box: { x: minX - pad, y: minY - pad, w: w + 2 * pad, h: h + 2 * pad }, count };
}

const MAX_PREVIEW = 40 * 1024 * 1024;
export function DxfView({ fileId, size, dark, className }: { fileId: string; size?: number | null; dark?: boolean; className?: string }) {
  const [scene, setScene] = useState<Scene | null>(null), [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (size && size > MAX_PREVIEW) { setErr("This drawing is too big to preview here. Download it, or hand in a PDF plot too."); return; }
    let stop = false;
    (async () => {
      try {
        const r = await fetch(`/api/files/${fileId}`); if (!r.ok) throw new Error("load");
        const text = await r.text(); if (text.startsWith("AutoCAD Binary DXF")) throw new Error("binary");
        const { default: Parser } = await import("dxf-parser");
        const s = build(new Parser().parseSync(text)); if (!stop) s.count || s.labels.length ? setScene(s) : setErr("This DXF has nothing to draw.");
      } catch (e) { if (!stop) setErr((e as Error).message === "binary" ? "This is a binary DXF. Export it as an ASCII DXF to preview it, or download it." : "This drawing couldn't be read. Download it to open in AutoCAD."); }
    })();
    return () => { stop = true; };
  }, [fileId, size]);
  if (err) return <div className={cx("grid place-items-center p-6 text-center", className)}><p className="max-w-md">{err} <a className="font-semibold underline" href={`/api/files/${fileId}?download=1`}>Download it</a></p></div>;
  if (!scene) return <div className={cx("grid place-items-center", className)} role="status"><p>Drawing the DXF…</p></div>;
  return <Canvas scene={scene} dark={dark} className={className} />;
}

/** Drag to pan, scroll or pinch to zoom, double-click to fit. The y axis is flipped, since CAD's y goes up. */
function Canvas({ scene, dark, className }: { scene: Scene; dark?: boolean; className?: string }) {
  const fit = scene.box, [view, setView] = useState(fit), ref = useRef<SVGSVGElement>(null), drag = useRef(new Map<number, Pt>()), pinch = useRef(0);
  const toWorld = (cx_: number, cy: number, v = view) => { const r = ref.current!.getBoundingClientRect(), s = Math.max(v.w / r.width, v.h / r.height), ox = v.x + v.w / 2 - (r.width * s) / 2, oy = v.y + v.h / 2 - (r.height * s) / 2; return { x: ox + (cx_ - r.left) * s, y: oy + (r.bottom - cy) * s, s }; };
  const zoom = (k: number, at?: Pt) => setView((v) => { const c = at ?? { x: v.x + v.w / 2, y: v.y + v.h / 2 }; return { x: c.x - (c.x - v.x) * k, y: c.y - (c.y - v.y) * k, w: v.w * k, h: v.h * k }; });
  useEffect(() => {
    const el = ref.current!, wheel = (e: WheelEvent) => { e.preventDefault(); const w = toWorld(e.clientX, e.clientY); zoom(Math.exp(e.deltaY * 0.0015), w); };
    el.addEventListener("wheel", wheel, { passive: false }); return () => el.removeEventListener("wheel", wheel);
  });
  const vb = `${view.x} ${-(view.y + view.h)} ${view.w} ${view.h}`, labels = useMemo(() => scene.labels.slice(0, 5000), [scene]);
  const tool = cx("grid size-10 place-items-center rounded-lg border", dark ? "border-white/30 bg-ink/80 text-white hover:bg-ink" : "border-line bg-white text-ink hover:border-line-strong");
  return <div className={cx("relative overflow-hidden", dark ? "bg-white" : "bg-white", className)}>
    <svg ref={ref} viewBox={vb} preserveAspectRatio="xMidYMid meet" className="size-full touch-none select-none" role="img" aria-label={`Drawing with ${scene.count} lines. Drag to move, scroll or pinch to zoom.`}
      onDoubleClick={() => setView(fit)}
      onPointerDown={(e) => { (e.target as Element).setPointerCapture?.(e.pointerId); drag.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (drag.current.size === 2) { const [a, b] = [...drag.current.values()]; pinch.current = Math.hypot(a!.x - b!.x, a!.y - b!.y); } }}
      onPointerMove={(e) => {
        const was = drag.current.get(e.pointerId); if (!was) return;
        if (drag.current.size === 2) { drag.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); const [a, b] = [...drag.current.values()], d = Math.hypot(a!.x - b!.x, a!.y - b!.y); if (pinch.current && d) { zoom(pinch.current / d, toWorld((a!.x + b!.x) / 2, (a!.y + b!.y) / 2)); pinch.current = d; } return; }
        const s = toWorld(0, 0).s; setView((v) => ({ ...v, x: v.x - (e.clientX - was.x) * s, y: v.y + (e.clientY - was.y) * s })); drag.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }}
      onPointerUp={(e) => { drag.current.delete(e.pointerId); pinch.current = 0; }} onPointerCancel={(e) => { drag.current.delete(e.pointerId); pinch.current = 0; }}>
      <g transform="scale(1,-1)">{scene.paths.map((p) => <path key={p.color} d={p.d} fill="none" stroke={p.color} strokeWidth={1} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />)}
        {labels.map((l, i) => <text key={i} transform={`translate(${l.x} ${l.y}) scale(1,-1) rotate(${-l.rot})`} fontSize={l.size} fill={l.color} fontFamily="Arial, sans-serif">{l.text.split("\n").map((t, k) => <tspan key={k} x={0} dy={k ? l.size * 1.25 : 0}>{t}</tspan>)}</text>)}</g></svg>
    <div className="absolute bottom-3 right-3 flex gap-1.5"><button className={tool} aria-label="Zoom in" onClick={() => zoom(0.7)}><IconPlus size={18} aria-hidden /></button><button className={tool} aria-label="Zoom out" onClick={() => zoom(1 / 0.7)}><IconMinus size={18} aria-hidden /></button><button className={tool} aria-label="Fit the whole drawing" onClick={() => setView(fit)}><IconFocusCentered size={18} aria-hidden /></button></div></div>;
}
