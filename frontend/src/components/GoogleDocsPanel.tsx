"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileText,
  Loader2,
  PlugZap,
  Trash2,
} from "lucide-react";
import {
  disconnectGoogle,
  exportBatchToGoogleDocs,
  fetchGoogleStatus,
  saveGoogleCredentials,
  type GoogleDocsExportResult,
  type GoogleDocsStatus,
} from "@/lib/api";

/**
 * Google Docs connection + export panel (modal).
 *
 * Two connection modes:
 *   - Full OAuth consent flow (button appears when the backend has
 *     GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET configured).
 *   - Manual paste of an access token (works with zero backend config; get
 *     one from Google OAuth Playground with the Docs + drive.file scopes).
 *
 * Export builds a real Google Doc from the batch's extracted pages; words the
 * AI flagged as "not fully understood" arrive HIGHLIGHTED (amber = medium,
 * red = low) — the same visual language as the in-app uncertainty layer.
 *
 * A4 guarantee: the Doc is forced to A4 + 0.15" margins, the live page size is
 * read back and verified (auto-repaired if the style did not stick), and a PDF
 * copy of the paper is exported and saved straight into the connected Google
 * Drive — so the PDFs that live on Google Docs are always A4 pages.
 */
export default function GoogleDocsPanel({
  batchId,
  open,
  onClose,
}: {
  batchId: string;
  open: boolean;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<GoogleDocsStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [result, setResult] = useState<GoogleDocsExportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [showPaste, setShowPaste] = useState(false);

  useEffect(() => {
    if (open) {
      setResult(null);
      setError(null);
      setShowPaste(false);
      fetchGoogleStatus()
        .then(setStatus)
        .catch(() => setStatus(null));
    }
  }, [open]);

  if (!open) return null;

  async function handleExport() {
    setExporting(true);
    setError(null);
    try {
      const r = await exportBatchToGoogleDocs(batchId);
      setResult(r);
    } catch (e: any) {
      setError(e?.message || "Google Docs export failed");
    } finally {
      setExporting(false);
    }
  }

  async function handleSaveToken() {
    if (!token.trim()) return;
    setBusy(true);
    setError(null);
    try {
      setStatus(await saveGoogleCredentials({ access_token: token.trim() }));
      setToken("");
      setShowPaste(false);
    } catch (e: any) {
      setError(e?.message || "Failed to save token");
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnect() {
    setBusy(true);
    try {
      setStatus(await disconnectGoogle());
    } catch {
      // keep panel open; status stays as-is
    } finally {
      setBusy(false);
    }
  }

  const connected = Boolean(status?.connected);

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl max-w-md w-full p-5 shadow-xl space-y-4">
        <div className="flex items-center justify-between border-b pb-2">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <FileText className="w-4 h-4 text-emerald-600" />
            Google Docs Export
          </h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Close">
            &times;
          </button>
        </div>

        {/* Connection status */}
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="flex items-center gap-2 text-slate-600">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                status === null ? "bg-slate-300" : connected ? "bg-emerald-500" : "bg-amber-500"
              }`}
            />
            {status === null
              ? "Checking connection…"
              : connected
                ? "Google account connected"
                : "Not connected"}
            {connected && status?.has_refresh ? " (auto-refresh)" : ""}
          </span>
          {connected && (
            <button
              onClick={handleDisconnect}
              disabled={busy}
              className="text-[11px] text-red-600 hover:text-red-700 font-semibold flex items-center gap-1 disabled:opacity-50"
            >
              <Trash2 className="w-3 h-3" /> Disconnect
            </button>
          )}
        </div>

        {!connected && (
          <div className="space-y-2">
            {status?.oauth_configured && (
              <a
                href="/api/google/auth/start"
                className="w-full px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-sm transition"
              >
                <PlugZap className="w-4 h-4" />
                Connect with Google (OAuth)
              </a>
            )}
            <button
              onClick={() => setShowPaste((s) => !s)}
              className="w-full px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
            >
              {showPaste ? "Hide token paste" : "Paste access token instead"}
            </button>
            {showPaste && (
              <div className="space-y-2 p-3 rounded-lg border border-slate-200 bg-slate-50">
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Create an access token at{" "}
                  <span className="font-mono">console.cloud.google.com</span> → OAuth Playground
                  (scopes: <span className="font-mono">documents</span>,{" "}
                  <span className="font-mono">drive.file</span>) and paste it here. Stored
                  server-side only.
                </p>
                <input
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="ya29.… access token"
                  className="w-full p-2 rounded-lg border border-slate-300 text-xs font-mono focus:ring-2 focus:ring-emerald-500"
                />
                <button
                  onClick={handleSaveToken}
                  disabled={busy || !token.trim()}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {busy ? "Saving…" : "Save token"}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Export action */}
        {connected && (
          <div className="space-y-2">
            <button
              onClick={handleExport}
              disabled={exporting}
              className="w-full px-3.5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 shadow-sm transition disabled:opacity-50"
            >
              {exporting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Creating Google Doc…
                </>
              ) : (
                <>
                  <FileText className="w-4 h-4" /> Send this document to Google Docs
                </>
              )}
            </button>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              All extracted pages are merged into one <span className="font-semibold">A4</span> Google Doc
              (headings + RTL text) and a <span className="font-semibold">PDF copy is saved to your Google Drive</span>.
              Words the AI flagged as uncertain arrive <span className="bg-amber-200/80 px-0.5 rounded">highlighted amber</span>{" "}
              / <span className="bg-red-200/80 px-0.5 rounded">red</span> — exactly like the review view.
            </p>
          </div>
        )}

        {result && (
          <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs space-y-2">
            <span className="flex items-center gap-1.5 font-semibold text-emerald-800">
              <CheckCircle2 className="w-4 h-4" /> Google Doc created ({result.pages} pages,{" "}
              {result.uncertainties_highlighted} highlights)
            </span>
            <span className="flex items-center gap-1.5 text-emerald-700">
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                  result.page_size?.a4 === false
                    ? "bg-red-100 text-red-700"
                    : "bg-emerald-600 text-white"
                }`}
              >
                {result.page_size?.a4 === false ? "PAGE SIZE CHECK FAILED" : "A4 verified"}
              </span>
              {result.page_size?.width_pt && result.page_size?.height_pt
                ? `${result.page_size.width_pt.toFixed(0)}×${result.page_size.height_pt.toFixed(0)} pt`
                : ""}
            </span>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <a
                href={result.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:text-emerald-800"
              >
                Open in Google Docs <ExternalLink className="w-3.5 h-3.5" />
              </a>
              {result.pdf?.saved && result.pdf?.url && (
                <a
                  href={result.pdf.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:text-emerald-800"
                >
                  Open PDF in Drive ({result.pdf.page_size || "A4"}) <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
            {result.pdf?.saved === false && (
              <span className="flex items-start gap-1.5 text-amber-700">
                <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
                <span className="break-words">
                  PDF copy could not be saved to Drive: {result.pdf?.error || "unknown error"}. The A4 Doc itself is
                  fine — retry the export to save the PDF.
                </span>
              </span>
            )}
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <span className="break-words">{error}</span>
          </div>
        )}
      </div>
    </div>
  );
}
