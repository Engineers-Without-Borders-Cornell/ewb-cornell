import { IconBrandGithub, IconBrandGoogleDrive, IconExternalLink, IconFile, IconLink, IconPaperclip, IconRuler2, IconTrash } from "@tabler/icons-react";
import { useRef, useState } from "react";
import { ACCEPT } from "@shared/files.ts";
import { classifyLink, ext } from "@shared/rules.ts";
import { upload } from "./api.ts";
import type { Attachment } from "./types.ts";
import { DxfView } from "./dxf.tsx";
import { Button, Dialog, Notice } from "./ui.tsx";

export type Draft = { fileId?: string; url?: string; label?: string; filename?: string | null };
export const toDrafts = (a: Attachment[]): Draft[] => a.map((x) => (x.fileId ? { fileId: x.fileId, filename: x.filename, label: x.label ?? undefined } : { url: x.url!, label: x.label ?? undefined }));
export const toInput = (d: Draft[]) => d.map(({ filename: _f, ...x }) => x);
const iconFor = (kind: string) => (kind === "file" ? IconFile : kind === "drive" ? IconBrandGoogleDrive : kind === "github" ? IconBrandGithub : IconLink);
const size = (n: number | null) => (n == null ? "" : n > 1e6 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export const isDxf = (a: { fileId: string | null; filename: string | null }) => !!a.fileId && ext(a.filename ?? "") === "dxf";
export function AttachList({ items }: { items: Attachment[] }) {
  const [view, setView] = useState<Attachment | null>(null);
  if (!items.length) return null;
  return <><ul className="flex flex-wrap gap-x-6 gap-y-1">{items.map((a) => { const I = iconFor(a.kind); return <li key={a.id} className="flex max-w-full items-center gap-2">{isDxf(a) && <Button small kind="plain" onClick={() => setView(a)}><IconRuler2 size={16} aria-hidden />View drawing</Button>}<a href={a.fileId ? `/api/files/${a.fileId}` : a.url!} target="_blank" rel="noreferrer" className="inline-flex min-h-11 max-w-full items-center gap-1.5 text-sm text-brand-ink underline-offset-4 hover:underline sm:min-h-8"><I size={16} className="shrink-0" aria-hidden /><span className="truncate">{a.filename ?? a.label ?? a.url!.replace(/^https:\/\/(www\.)?/, "").slice(0, 50)}</span>{a.size != null && <span className="shrink-0 text-xs text-muted">{size(a.size)}</span>}{!a.fileId && <IconExternalLink size={13} className="shrink-0" aria-label="opens another site" />}</a></li>; })}</ul>
    {view && <Dialog wide title={view.filename ?? "Drawing"} onClose={() => setView(null)}><DxfView fileId={view.fileId!} size={view.size} className="h-[70dvh] rounded-lg border border-line" /><p className="mt-2 text-xs text-muted">Drag to move, scroll or pinch to zoom, double-click to fit. Hatches aren't shown. <a className="link" href={`/api/files/${view.fileId}?download=1`}>Download the DXF</a></p></Dialog>}</>;
}
/** Files and links together. Uploads start as soon as a file is picked. */
export function AttachEditor({ value, onChange, onBusy }: { value: Draft[]; onChange: (v: Draft[]) => void; onBusy?: (b: boolean) => void }) {
  const [url, setUrl] = useState(""), [err, setErr] = useState(""), [up, setUp] = useState<{ name: string; p: number } | null>(null), input = useRef<HTMLInputElement>(null);
  const cad = value.some((v) => ["dwg", "dxf"].includes(ext(v.filename ?? ""))), pdf = value.some((v) => ext(v.filename ?? "") === "pdf");
  async function pick(files: FileList | null) {
    setErr(""); onBusy?.(true);
    let next = value;
    try { for (const f of Array.from(files ?? [])) { setUp({ name: f.name, p: 0 }); const r = await upload(f, (p) => setUp({ name: f.name, p })); next = [...next, { fileId: r.fileId, filename: r.filename }]; onChange(next); } }
    catch (e) { setErr((e as Error).message); } finally { setUp(null); onBusy?.(false); if (input.current) input.current.value = ""; }
  }
  function addLink() {
    const l = classifyLink(url.trim());
    if (!l) return setErr("Paste a full link that starts with https://");
    onChange([...value, { url: url.trim() }]); setUrl(""); setErr("");
  }
  return <fieldset className="space-y-2.5"><legend className="mb-1 text-sm font-medium">Files and links</legend>
    {value.map((v, i) => <div key={i} className="flex items-center gap-2 border-t border-line text-sm"><IconPaperclip size={16} className="shrink-0 text-muted" aria-hidden /><span className="min-w-0 flex-1 truncate">{v.filename ?? v.url}</span><button type="button" aria-label={`Remove ${v.filename ?? v.url}`} className="grid size-11 place-items-center rounded-lg text-bad hover:bg-bad-soft" onClick={() => onChange(value.filter((_, j) => j !== i))}><IconTrash size={16} aria-hidden /></button></div>)}
    {up && <div role="status" className="text-sm">Uploading {up.name}… {Math.round(up.p * 100)}%<div className="mt-1 h-1.5 overflow-hidden rounded bg-line"><div className="h-full bg-brand transition-all" style={{ width: `${Math.max(4, up.p * 100)}%` }} /></div></div>}
    <div className="flex flex-wrap gap-2"><input ref={input} type="file" multiple accept={ACCEPT} className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => pick(e.target.files)} /><Button kind="plain" disabled={!!up} onClick={() => input.current?.click()}>Upload a file</Button>
      <div className="flex min-w-56 flex-1 gap-2"><input className="input" aria-label="Paste a link" placeholder="Paste a Drive, GitHub, Linear or other link" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addLink(); } }} /><Button kind="plain" disabled={!url.trim()} onClick={addLink}>Add</Button></div></div>
    {err && <Notice tone="bad">{err}</Notice>}
    {value.some((v) => v.url && classifyLink(v.url)?.kind === "drive") && <Notice>In Google Drive, set sharing to <b>Anyone at Cornell with the link</b>, or your leads won't be able to open it.</Notice>}
    {cad && !pdf && <Notice tone="warn">DWG and DXF files need a PDF plot alongside them before you can submit.</Notice>}
    <p className="text-xs text-muted">PDF, images, video, Office files, DWG, DXF or ZIP, up to 100 MB each.</p></fieldset>;
}
