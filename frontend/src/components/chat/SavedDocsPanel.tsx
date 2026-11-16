"use client";

import { useEffect, useMemo, useState } from "react";
import { FolderOpen, Loader2, X } from "lucide-react";
import { WaBadge } from "@/components/chat/DownloadIcons";
import CloudLine from "@/components/chat/CloudLine";
import { isHtmlArtifact, type DocumentArtifact } from "@/lib/api";
import { listLocalChats, loadLocalChat } from "@/lib/chatStore";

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
}

function when(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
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

  useEffect(() => {
    if (!open) return;
    // Read the library when the panel opens (fresh every time).
    const t = window.setTimeout(() => setRows(collectSavedDocs()), 60);
    return () => window.clearTimeout(t);
  }, [open]);

  const list = useMemo(() => rows || [], [rows]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="My Saved Documents"
    >
      <button
        className="absolute inset-0 bg-black/40 backdrop-blur-[2px] animate-fade-in"
        onClick={onClose}
        aria-label="My Saved Documents band karein"
        tabIndex={-1}
      />
      <div className="relative w-full sm:max-w-lg h-[86vh] sm:h-[76vh] bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden animate-slide-up-card flex flex-col">
        <div className="shrink-0 flex items-center gap-2.5 px-4 py-3.5 border-b border-zinc-100">
          <span className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
            <FolderOpen className="w-4.5 h-4.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-bold text-zinc-900 leading-tight">My Saved Documents</p>
            <p className="text-[11px] text-zinc-400 font-medium">
              Aap ke banaye hue tamam documents — is app mein mehfooz
            </p>
          </div>
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-900 hover:bg-zinc-100 transition"
            title="Close"
            aria-label="My Saved Documents band karein"
          >
            <X className="w-[18px] h-[18px]" />
          </button>
        </div>

        {/* THE CLOUD LINE (dormant until Firebase envs exist) — honest sync
            state, the 1-tap Google claim, and the restore banner. */}
        <CloudLine />

        <div className="flex-1 min-h-0 overflow-y-auto sd-chat-scroll px-3 py-3">
          {rows === null ? (
            <div className="py-10 flex items-center justify-center text-zinc-400">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          ) : list.length === 0 ? (
            <p className="px-4 py-10 text-center text-[13px] text-zinc-400 leading-relaxed">
              Abhi koi document nahi — chat mein banaein, yahan hamesha ke liye mehfooz rahega.
            </p>
          ) : (
            <ul className="space-y-2">
              {list.map((row) => {
                const v = row.artifact.current;
                return (
                  <li key={`${row.chatId}:${row.artifact.doc_id}`}>
                    <div className="flex items-center gap-3 rounded-2xl border border-zinc-200 bg-white hover:border-zinc-400 transition p-2.5">
                      <button
                        onClick={() => onOpenDoc(row)}
                        className="shrink-0 rounded-lg overflow-hidden border border-zinc-200 bg-zinc-100"
                        style={{ width: 52, height: Math.round((52 * 1123) / 794) }}
                        title="Yeh document kholein"
                        aria-label={`${row.artifact.title || "document"} kholein`}
                      >
                        <iframe
                          title={`Saved document: ${row.artifact.title || ""}`}
                          srcDoc={row.artifact.html}
                          sandbox="allow-same-origin"
                          scrolling="no"
                          tabIndex={-1}
                          aria-hidden="true"
                          style={{
                            width: "794px",
                            height: "1123px",
                            border: "0",
                            transform: "scale(0.0655)",
                            transformOrigin: "top left",
                            pointerEvents: "none",
                            display: "block",
                          }}
                        />
                      </button>
                      <button
                        onClick={() => onOpenDoc(row)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="text-[14.5px] font-bold text-zinc-900 truncate">
                          {row.artifact.title || "Bina naam document"}
                        </p>
                        <p className="text-[11px] text-zinc-400 font-medium truncate">
                          Doc #{row.artifact.doc_id.replace(/^doc_/, "")} • v{v}
                          {row.madeAt ? ` · banaya ${when(row.madeAt)}` : ""}
                        </p>
                        <p className="text-[11px] text-zinc-500 font-medium truncate">
                          chat: {row.chatTitle}
                        </p>
                      </button>
                      <button
                        onClick={() => onShare(row)}
                        className="shrink-0 w-11 h-11 rounded-xl bg-green-600 hover:bg-green-700 text-white flex items-center justify-center transition"
                        title="WhatsApp par bhejein — asli PDF file"
                        aria-label="WhatsApp par bhejein — share this PDF"
                      >
                        <WaBadge size={19} />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="shrink-0 px-4 py-3 border-t border-zinc-100">
          <p className="text-[10.5px] text-zinc-400 text-center leading-relaxed">
            Koi bhi document kholein — phir WhatsApp par bhejein, Photo save karein ya PDF save karein.
          </p>
        </div>
      </div>
    </div>
  );
}
