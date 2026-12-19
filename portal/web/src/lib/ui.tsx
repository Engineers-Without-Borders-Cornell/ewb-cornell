import { IconAlertTriangle, IconCheck, IconCircleCheck, IconCircleX, IconClock, IconHourglass, IconInfoCircle, IconLoader2, IconShieldCheck, IconX, type Icon } from "@tabler/icons-react";
import { createContext, type ReactNode, useContext, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router";
import type { AttendanceStatus } from "@shared/enums.ts";
import type { LimitState } from "@shared/rules.ts";
import type { ApiError } from "./api.ts";
import type { Me } from "./types.ts";

export const MeContext = createContext<Me | null>(null);
export const useMe = () => useContext(MeContext)!;
/** The server's clock, which demo mode moves to October 2026. */
export const useNow = () => { const me = useMe(); return Date.now() + me.skew; };

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
type Tone = "plain" | "brand" | "good" | "warn" | "bad";
const text: Record<Tone, string> = { plain: "text-muted", brand: "text-brand-ink", good: "text-good", warn: "text-warn", bad: "text-bad" };
const soft: Record<Tone, string> = { plain: "bg-alt text-ink", brand: "bg-brand-soft text-ink", good: "bg-good-soft text-good", warn: "bg-warn-soft text-warn", bad: "bg-bad-soft text-bad" };
const press = "transition-[background-color,border-color,scale] duration-150 ease-out active:scale-[.97]";

export function Button({ kind = "main", busy, small, className, children, ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "main" | "plain" | "quiet" | "danger"; busy?: boolean; small?: boolean }) {
  return <button type="button" {...p} disabled={p.disabled || busy} className={cx("inline-flex items-center justify-center gap-1.5 rounded-lg text-sm font-medium disabled:opacity-50", press, small ? "min-h-11 px-3 sm:min-h-9" : "min-h-11 px-4.5",
    kind === "main" && "bg-brand-ink text-white hover:bg-brand-deep", kind === "plain" && "border border-line-strong bg-white text-ink hover:border-ink", kind === "quiet" && "text-brand-ink hover:bg-brand-soft", kind === "danger" && "bg-bad text-white hover:bg-bad/90", className)}>
    {busy && <IconLoader2 size={16} className="animate-spin" aria-hidden />}{children}</button>;
}
export const LinkButton = ({ to, children, plain }: { to: string; children: ReactNode; plain?: boolean }) => <Link to={to} className={cx("inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-4.5 text-sm font-medium", press, plain ? "border border-line-strong bg-white hover:border-ink" : "bg-brand-ink text-white hover:bg-brand-deep")}>{children}</Link>;

/** Set when a page is one tab of a larger place, so the place's name is the heading and the tabs sit under it. */
export const PlaceContext = createContext<{ label: string; tabs: ReactNode } | null>(null);
export const Page = ({ title, lead, actions, children }: { title: string; lead?: ReactNode; actions?: ReactNode; children: ReactNode }) => {
  const place = useContext(PlaceContext);
  useEffect(() => { document.title = `${title} · EWB Portal`; }, [title]);
  return <div className="space-y-10"><header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-5"><div className="min-w-0 max-w-2xl"><h1>{place?.label ?? title}</h1>{place?.tabs}{lead && <p className="mt-3 text-muted">{lead}</p>}</div>{actions && <div className="flex flex-wrap gap-2">{actions}</div>}</header>{children}</div>;
};
/** A section: a heading, then its content. Space and one hairline do the grouping, not a box. */
export const Card = ({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) =>
  <section className={className}>{(title || actions) && <div className="mb-4 flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2">{title && <h2>{title}</h2>}{actions}</div>}{children}</section>;
/** A status in words. Color and the icon only back it up. */
export const Badge = ({ tone = "plain", icon: I, children }: { tone?: Tone; icon?: Icon; children: ReactNode }) => <span className={cx("inline-flex items-center gap-1 text-sm sm:whitespace-nowrap", tone !== "plain" && "font-medium", text[tone])}>{I && tone !== "plain" && <I size={15} className="shrink-0" aria-hidden />}{children}</span>;
export const Notice = ({ tone = "brand", children, title }: { tone?: Tone; title?: string; children?: ReactNode }) => {
  const I = tone === "bad" ? IconCircleX : tone === "warn" ? IconAlertTriangle : tone === "good" ? IconCircleCheck : IconInfoCircle;
  return <div className={cx("flex gap-3 rounded-lg px-4 py-3.5 text-sm", soft[tone])}><I size={18} className="mt-0.5 shrink-0" aria-hidden /><div className="min-w-0">{title && <p className="font-semibold">{title}</p>}{children}</div></div>;
};
export const Empty = ({ children }: { children: ReactNode }) => <p className="border-t border-line pt-4 text-muted">{children}</p>;

export const STATUS: Record<AttendanceStatus, { label: string; tone: Tone; icon: Icon; mark: string }> = {
  present: { label: "Present", tone: "good", icon: IconCheck, mark: "P" }, late: { label: "Late", tone: "warn", icon: IconClock, mark: "L" }, absent: { label: "Absent", tone: "bad", icon: IconX, mark: "A" },
  pending: { label: "Excuse pending", tone: "brand", icon: IconHourglass, mark: "?" }, excused: { label: "Excused", tone: "plain", icon: IconShieldCheck, mark: "E" },
};
export const StatusBadge = ({ s }: { s: AttendanceStatus }) => <Badge tone={STATUS[s].tone} icon={STATUS[s].icon}>{STATUS[s].label}</Badge>;
export const LIMIT: Record<LimitState, { tone: Tone; icon: Icon; text: string }> = {
  ok: { tone: "good", icon: IconCheck, text: "On track" }, warn: { tone: "warn", icon: IconAlertTriangle, text: "1 absence left" }, limit: { tone: "bad", icon: IconAlertTriangle, text: "At the limit" }, over: { tone: "bad", icon: IconCircleX, text: "Over the limit, can't pass" },
};

/** Loading, error and data in one place, so no page forgets a state. */
export function Load<T>({ q, children }: { q: { data?: T; error: ApiError | null; refetch?: () => void }; children: (d: T) => ReactNode }) {
  if (q.data !== undefined) return <>{children(q.data)}</>;
  if (q.error) return <Notice tone="bad" title="Couldn't load this">{q.error.message} {q.refetch && <button className="font-semibold underline" onClick={() => q.refetch!()}>Try again</button>}</Notice>;
  return <div role="status" className="animate-pulse space-y-4 border-t border-line pt-5"><span className="sr-only">Loading…</span>{["w-1/2", "w-5/6", "w-2/3"].map((w) => <div key={w} className={cx("h-4 rounded bg-line", w)} />)}</div>;
}

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; className?: string; children: (id: { id: string; "aria-describedby"?: string }) => ReactNode }) {
  const id = useId();
  return <div className={className}><label htmlFor={id} className="mb-1.5 block text-sm font-medium">{label}</label>{children({ id, "aria-describedby": hint ? `${id}-h` : undefined })}{hint && <p id={`${id}-h`} className="mt-1 text-xs text-muted">{hint}</p>}</div>;
}
export const Check = ({ label, checked, onChange, hint, disabled }: { label: ReactNode; hint?: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) =>
  <label className="flex items-start gap-3 py-1.5 text-sm"><input type="checkbox" className="mt-px size-5 shrink-0 accent-brand-ink" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /><span><span className="font-medium">{label}</span>{hint && <span className="block text-xs text-muted">{hint}</span>}</span></label>;
export const Select = ({ value, onChange, options, ...p }: { value: string; onChange: (v: string) => void; options: (readonly [string, string])[] } & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "onChange" | "value">) =>
  <select {...p} className={cx("input", p.className)} value={value} onChange={(e) => onChange(e.target.value)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); // Only with a mouse: on a phone, focusing a field opens the keyboard and shoves the sheet around.
    if (matchMedia("(pointer: fine)").matches) d.querySelector<HTMLElement>("[data-autofocus]")?.focus(); else (document.activeElement as HTMLElement | null)?.blur(); return () => d.close(); }, []);
  return <dialog ref={ref} aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }} className={cx("sheet mx-auto mb-0 mt-auto max-h-[92dvh] w-full overflow-auto overscroll-contain rounded-t-2xl bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-ink sm:my-auto sm:rounded-2xl sm:p-7", wide ? "max-w-none sm:max-w-3xl" : "max-w-none sm:max-w-lg")}>
    <div className="mb-5 flex items-start justify-between gap-3"><h2 id={id} className="pt-1">{title}</h2><button aria-label="Close" className="-mr-2 -mt-1 grid size-11 shrink-0 place-items-center rounded-lg text-muted hover:bg-alt" onClick={onClose}><IconX size={20} aria-hidden /></button></div>{children}</dialog>;
}
export const Actions = ({ children }: { children: ReactNode }) => <div className="mt-6 flex flex-wrap justify-end gap-2">{children}</div>;
export function Table({ head, children, label, fit }: { head: ReactNode[]; children: ReactNode; label: string; fit?: boolean }) {
  const ref = useRef<HTMLTableElement>(null);
  // Phones show rows as blocks, so every cell carries its column's name. The roles keep it a table for screen readers.
  useEffect(() => {
    const t = ref.current; if (!t || fit) return;
    t.setAttribute("role", "table"); const names = [...t.tHead!.rows[0]!.cells].map((c) => c.textContent ?? "");
    for (const r of t.tBodies[0]!.rows) { r.setAttribute("role", "row"); [...r.cells].forEach((c, i) => { const n = names[i] ?? ""; c.setAttribute("role", "cell"); c.dataset.label = n; c.toggleAttribute("data-long", n.length > 15); }); }
  });
  return <div className="sm:overflow-x-auto" tabIndex={0} role="region" aria-label={label}><table ref={ref} className={cx("w-full border-collapse", !fit && "stack")}><thead><tr>{head.map((h, i) => <th key={i} scope="col" className="px-3 pb-2.5 first:pl-0 last:pr-0">{h}</th>)}</tr></thead><tbody>{children}</tbody></table></div>;
}
export const Tabs = <T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: (readonly [T, ReactNode])[] }) =>
  <div className="-mx-5 flex gap-6 overflow-x-auto border-b border-line px-5 [scrollbar-width:none] sm:mx-0 sm:px-0" role="group">{tabs.map(([v, l]) => <button key={v} aria-pressed={v === value} onClick={() => onChange(v)} className={cx("min-h-11 shrink-0 border-b-2 text-sm font-medium", v === value ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink")}>{l}</button>)}</div>;

/* ---------- Toasts ---------- */
let push: ((t: { id: number; text: string; bad: boolean }) => void) | null = null;
export const toast = (text: string, bad = false) => push?.({ id: Math.random(), text, bad });
export function Toasts() {
  const [list, set] = useState<{ id: number; text: string; bad: boolean }[]>([]);
  useEffect(() => { push = (t) => { set((l) => [...l.slice(-2), t]); setTimeout(() => set((l) => l.filter((x) => x.id !== t.id)), t.bad ? 8000 : 4000); }; return () => { push = null; }; }, []);
  // A popover sits above open dialogs, where most errors happen.
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = ref.current; if (!el) return; try { el.hidePopover(); } catch { /* not open */ } if (list.length) el.showPopover(); }, [list]);
  return <div ref={ref} popover="manual" role="status" aria-live="polite" className="fixed inset-x-0 bottom-24 top-auto md:bottom-6 m-auto w-fit max-w-[calc(100%-2rem)] space-y-2 bg-transparent">{list.map((t) => <div key={t.id} className={cx("flex items-start gap-2 rounded-lg px-4 py-3 text-sm font-medium text-white", t.bad ? "bg-bad" : "bg-ink")}>{t.bad ? <IconAlertTriangle size={18} className="shrink-0" aria-hidden /> : <IconCheck size={18} className="shrink-0" aria-hidden />}{t.text}</div>)}</div>;
}
