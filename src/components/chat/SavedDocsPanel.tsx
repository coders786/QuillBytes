"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { FolderOpen, Loader2, MessageCircle, X } from "@/components/icons";
import { isHtmlArtifact, type DocumentArtifact } from "@/lib/api";
import { listLocalChats, loadLocalChat, restoreChatRecordFromVault } from "@/lib/chatStore";

/**
 * SavedDocsPanel — "📁 MY SAVED DOCUMENTS" (the safety net, user mandate).
 *
 * Non-techy teachers lose downloaded files; the app itself keeps EVERY
 * generated document on the device (the library's localStorage). This panel
 * lists every A4 document across all past chats — title, when it was made,
 * which chat it lives in, a real mini-A4 thumbnail — and one tap opens the
 * full viewer where the teacher can re-share it on WhatsApp, save it as a
 * picture, or download the PDF again. Nothing is ever lost.
 */

export interface SavedDocRow {
  chatId: string;
  chatTitle: string;
  artifact: DocumentArtifact;
  madeAt: string | null;
  /** True when the row was rehydrated from the IndexedDB vault (the
   *  localStorage copy had been evicted by the mobile quota). */
  restored?: boolean;
}

function when(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

const A4_W = 794;
const A4_H = 1123;

/** THE LAZY ROW THUMB (#46 mobile memory diet): the saved list used to
 *  render one LIVE 794×1123 iframe PER ROW on a phone. The iframe mounts
 *  only when the row scrolls near the viewport. */
function LazyDocThumb({ html, title, onOpen }: { html: string; title: string; onOpen: () => void }) {
  const holder = useRef<HTMLButtonElement | null>(null);
  const [live, setLive] = useState(false);
  useEffect(() => {
    const el = holder.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setLive(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) setLive(e.isIntersecting);
      },
      { rootMargin: "240px 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <button
      ref={holder}
      onClick={onOpen}
      className="shrink-0 rounded-lg overflow-hidden border border-zinc-200 bg-zinc-100"
      style={{ width: 52, height: Math.round((52 * A4_H) / A4_W) }}
      title="Yeh document kholein"
      aria-label={`${title} kholein`}
    >
      {live ? (
        <iframe
          title={`Saved document: ${title}`}
          srcDoc={html}
          sandbox="allow-same-origin"
          scrolling="no"
          tabIndex={-1}
          aria-hidden="true"
          style={{
            width: `${A4_W}px`,
            height: `${A4_H}px`,
            border: "0",
            transform: "scale(0.0655)",
            transformOrigin: "top left",
            pointerEvents: "none",
            display: "block",
          }}
        />
      ) : null}
    </button>
  );
}

/** Collect every saved A4 document from the device library (newest first). */
export function collectSavedDocs(): SavedDocRow[] {
  const rows: SavedDocRow[] = [];
  for (const r of listLocalChats()) {
    const rec = loadLocalChat(r.id);
    if (!rec) continue;
    const doc = rec.document;
    if (!isHtmlArtifact(doc)) continue;
    if (!doc.html || !doc.html.trim()) continue;
    const cur = (doc.versions || []).find((v) => v.v === doc.current);
    rows.push({
      chatId: rec.id,
      chatTitle: rec.title,
      artifact: doc,
      madeAt: (cur as { ts?: string } | undefined)?.ts || rec.updated_at || null,
    });
  }
  rows.sort((a, b) => (b.madeAt || "").localeCompare(a.madeAt || ""));
  return rows;
}

/** THE VAULT-AWARE COLLECTION (2026-11-17, #46 — user mandate: docs the
 *  teacher made MUST show in the saved folder on mobile): the sync path
 *  above misses rows the localStorage quota evicted (their roster rows
 *  survive, their records died on a 5MB phone). The vault kept them — this
 *  restore pass rehydrates each missing record (back into localStorage,
 *  best-effort) and adds its document to the list. Never throws. */
export async function collectSavedDocsFull(): Promise<SavedDocRow[]> {
  const local = collectSavedDocs();
  const seen = new Set(local.map((r) => r.chatId));
  for (const r of listLocalChats()) {
    if (seen.has(r.id)) continue;
    try {
      const rec = await restoreChatRecordFromVault(r.id);
      if (!rec) continue;
      const doc = rec.document;
      if (!isHtmlArtifact(doc) || !doc.html || !doc.html.trim()) continue;
      const cur = (doc.versions || []).find((v) => v.v === doc.current);
      local.push({
        chatId: rec.id,
        chatTitle: rec.title,
        artifact: doc,
        madeAt: (cur as { ts?: string } | undefined)?.ts || rec.updated_at || null,
        restored: true,
      });
    } catch {
      /* the vault is best-effort */
    }
  }
  local.sort((a, b) => (b.madeAt || "").localeCompare(a.madeAt || ""));
  return local;
}

export default function SavedDocsPanel({
  open,
  onClose,
  onOpenDoc,
  onShare,
}: {
  open: boolean;
  onClose: () => void;
  /** One tap — the full viewer opens (view / re-share / re-download). */
  onOpenDoc: (row: SavedDocRow) => void;
  /** Quick share straight from the list. */
  onShare: (row: SavedDocRow) => void;
}) {
  const [rows, setRows] = useState<SavedDocRow[] | null>(null);
  // #51: the collect run token — only the CURRENT panel open may paint.
  const collectRunRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    // Read the library when the panel opens (fresh every time) — sync rows
    // first, then the vault restore pass fills in anything the mobile
    // quota had evicted (the list updates in place when it returns).
    // #51: the previous open's in-flight vault snapshot used to land AFTER
    // the new open's fresh list — a quick close/reopen briefly HID a
    // just-created document. A run token makes only the CURRENT open's
    // result win.
    const runToken = ++collectRunRef.current;
    const t = window.setTimeout(() => {
      if (runToken !== collectRunRef.current) return;
      setRows(collectSavedDocs());
      void collectSavedDocsFull().then((full) => {
        if (runToken !== collectRunRef.current) return;
        setRows(full);
      });
    }, 60);
    return () => window.clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const list = useMemo(() => rows || [], [rows]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Saved Documents"
    >
      <button
        className="absolute inset-0 bg-black/40 backdrop-blur-[2px] animate-fade-in"
        onClick={onClose}
        aria-label="Saved Documents band karein"
        tabIndex={-1}
      />
      <div className="relative w-full sm:max-w-lg h-[86vh] sm:h-[76vh] bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden animate-slide-up-card flex flex-col">
        <div className="shrink-0 flex items-center gap-2.5 px-4 py-3.5 border-b border-zinc-100">
          <span className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
            <FolderOpen className="w-4.5 h-4.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[16px] font-bold text-zinc-900 leading-tight">Saved Documents</p>
            <p className="text-[12.5px] text-zinc-600 font-medium">
              Aap ke banaye hue sabhi papers aur documents yahan save hain
            </p>
          </div>
          <button
            onClick={onClose}
            className="w-11 h-11 rounded-xl flex items-center justify-center text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 transition cursor-pointer"
            title="Band karein"
            aria-label="Saved Documents band karein"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto sd-chat-scroll px-3 py-3">
          {rows === null ? (
            <div className="py-10 flex items-center justify-center text-zinc-500">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          ) : list.length === 0 ? (
            <p className="px-4 py-10 text-center text-[14px] text-zinc-600 leading-relaxed">
              Abhi koi document save nahi — chat mein banayen, yahan hamesha ke liye save rahega.
            </p>
          ) : (
            <ul className="space-y-2">
              {list.map((row) => {
                const v = row.artifact.current;
                return (
                  <li key={`${row.chatId}:${row.artifact.doc_id}`}>
                    <div className="flex items-center gap-3 rounded-2xl border border-zinc-200 bg-white hover:border-zinc-400 transition p-2.5">
                      <LazyDocThumb
                        html={row.artifact.html}
                        title={row.artifact.title || "document"}
                        onOpen={() => onOpenDoc(row)}
                      />
                      <button
                        onClick={() => onOpenDoc(row)}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <p className="text-[15px] font-bold text-zinc-900 truncate">
                          {row.artifact.title || "Untitled Document"}
                        </p>
                        <p suppressHydrationWarning className="text-[12px] text-zinc-600 font-medium truncate">
                          v{v}
                          {row.madeAt ? ` · ${when(row.madeAt)}` : ""}
                          {row.restored ? " · backup se restore" : ""}
                        </p>
                        <p className="text-[12px] text-zinc-600 font-medium truncate">
                          Chat: {row.chatTitle}
                        </p>
                      </button>
                      <button
                        onClick={() => onShare(row)}
                        className="shrink-0 w-11 h-11 rounded-xl bg-green-600 hover:bg-green-700 text-white flex items-center justify-center transition cursor-pointer"
                        title="WhatsApp par bhejein — asli PDF file"
                        aria-label="WhatsApp par bhejein — yeh PDF bhejein"
                      >
                        <MessageCircle className="w-5 h-5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="shrink-0 px-4 py-3 border-t border-zinc-100">
          <p className="text-[12.5px] text-zinc-600 text-center leading-relaxed">
            Koi bhi document kholein — phir WhatsApp par bhejein, Photo save karein ya PDF download karein.
          </p>
        </div>
      </div>
    </div>
  );
}
