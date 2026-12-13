"use client";
/** 共通UI部品。画像は付属素材のみ（object-fit: contain、切り抜きなし）。状態は必ずテキスト併記。 */
import { useEffect, useRef, type ReactNode } from "react";
import { ASSETS, assetSrc, type AssetId } from "@/domain/assets";
import type { PostState } from "@/domain/types";
import { STATE_LABEL } from "@/core/service";

export function Img({ id, className, alt, decorative }: { id: AssetId; className?: string; alt?: string; decorative?: boolean }) {
  return <img src={assetSrc(id)} className={className} alt={decorative ? "" : alt ?? ASSETS[id].label} aria-hidden={decorative || undefined} data-asset={id} loading="lazy" decoding="async" />;
}

const STATE_ICON: Partial<Record<PostState, AssetId>> = {
  review: "approval", draft: "write", approved: "approval", scheduled: "calendar", publishing: "generating", published: "success",
  held: "paused", failed: "failed", unknown: "offline",
};
const STATE_CLASS: Partial<Record<PostState, string>> = { published: "ok", scheduled: "ok", held: "warn", review: "warn", failed: "bad", unknown: "bad" };

export function StateLabel({ state }: { state: PostState }) {
  const icon = STATE_ICON[state];
  return (
    <span className={`state ${STATE_CLASS[state] ?? ""}`}>
      {icon && <Img id={icon} decorative />}
      {STATE_LABEL[state]}
    </span>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="dlg-title" style={wide ? { width: "min(760px,94vw)" } : undefined}>
      <div className="row">
        <h2 id="dlg-title">{title}</h2>
        <button onClick={onClose} aria-label="閉じる">閉じる</button>
      </div>
      {open && children}
    </dialog>
  );
}

export function Empty({ icon, title, children }: { icon: AssetId; title: string; children?: ReactNode }) {
  return (
    <div className="empty" role="status">
      <Img id={icon} decorative />
      <b>{title}</b>
      {children}
    </div>
  );
}

export function Notice({ icon, kind = "warn", children }: { icon: AssetId; kind?: "warn" | "info" | "bad"; children: ReactNode }) {
  return (
    <div className={`notice ${kind === "warn" ? "" : kind}`} role={kind === "bad" ? "alert" : "status"}>
      <Img id={icon} decorative />
      <div>{children}</div>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function RunState({ running, label }: { running: boolean; label?: string }) {
  return (
    <span className={`state ${running ? "ok" : "warn"}`}>
      <Img id={running ? "running" : "paused"} decorative className={running ? "orbit-running" : undefined} />
      {label ?? (running ? "稼働中" : "一時停止")}
    </span>
  );
}
