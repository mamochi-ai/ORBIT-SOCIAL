"use client";
/** 共通UI部品。画像は付属素材のみ（object-fit: contain、切り抜きなし）。状態は必ずテキスト併記。 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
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

/**
 * 数字の入力欄。空にしても 0 が入り直さず、そのまま打ち直せる（iPad で「0」が残る問題の対策）。
 * 入力中の文字列は欄の中で持ち、数字として読めたときだけ親へ渡す。欄を離れたら確定値を表示し直す。
 */
export function NumberInput({ value, onChange, min, max, ...rest }: { value: number; onChange: (n: number) => void; min?: number; max?: number; "aria-label"?: string; style?: CSSProperties; "data-testid"?: string }) {
  const [text, setText] = useState(String(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(String(value));
  }, [value]);
  return (
    <input
      {...rest}
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      autoComplete="off"
      value={text}
      onFocus={(e) => {
        focused.current = true;
        e.currentTarget.select();
      }}
      onChange={(e) => {
        const t = e.target.value.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[^0-9]/g, "");
        setText(t);
        if (t !== "") onChange(Number(t));
      }}
      onBlur={() => {
        focused.current = false;
        let n = text === "" ? value : Number(text);
        if (min !== undefined && n < min) n = min;
        if (max !== undefined && n > max) n = max;
        if (n !== value) onChange(n);
        setText(String(n));
      }}
    />
  );
}

/**
 * 区切り文字で複数の値を入れる欄（禁止語・許可URLなど）。入力中の文字列は欄の中で持ち、
 * 区切り（カンマ・読点・改行）を打った直後に消えないようにする。欄を離れたら整えて表示し直す。
 */
export function ListInput({ value, onChange, joiner = "、", multiline = false, ...rest }: { value: string[]; onChange: (v: string[]) => void; joiner?: string; multiline?: boolean; "aria-label"?: string; placeholder?: string; "data-testid"?: string }) {
  const [text, setText] = useState(value.join(joiner));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(value.join(joiner));
  }, [value, joiner]);
  const parse = (t: string) => t.split(/[,、，\n]/).map((x) => x.trim()).filter(Boolean);
  const props = {
    ...rest,
    value: text,
    autoCapitalize: "none",
    autoCorrect: "off",
    spellCheck: false,
    onFocus: () => {
      focused.current = true;
    },
    onChange: (e: { target: { value: string } }) => {
      setText(e.target.value);
      onChange(parse(e.target.value));
    },
    onBlur: () => {
      focused.current = false;
      setText(parse(text).join(joiner));
    },
  };
  return multiline ? <textarea {...props} style={{ minHeight: 72 }} /> : <input {...props} />;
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
