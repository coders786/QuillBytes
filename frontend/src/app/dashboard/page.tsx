"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import {
  Upload,
  Layers,
  FileCheck,
  AlertCircle,
  CheckCircle2,
  FileText,
  ArrowRight,
  ArrowLeft,
  Sparkles,
  RefreshCw,
  X,
} from "lucide-react";
import { fetchBatches, createBatch, fetchHealth, downloadBatchPdf } from "@/lib/api";
import type { BackendHealth } from "@/lib/api";
import { Batch } from "@/lib/types";
import LegacyHeader from "@/components/chat/LegacyHeader";
import LegacyFooter from "@/components/chat/LegacyFooter";

/**
 * Advanced tools dashboard — the original home page (document batches,
 * uploads and engine health), moved off `/` now that the app is chat-first.
 * Content is unchanged; only the shell (header/footer/main) moved in with it.
 */
export default function DashboardPage() {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [title, setTitle] = useState("");
  const [templateType, setTemplateType] = useState("exam_paper");
  const [language, setLanguage] = useState("sindhi");
  const [subject, setSubject] = useState("general");
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [systemHealth, setSystemHealth] = useState<BackendHealth | null>(null);

  useEffect(() => {
    loadData();
  }, []);

  async function loadData() {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [bList, health] = await Promise.all([
        fetchBatches().catch(() => []),
        fetchHealth(),
      ]);
      setBatches(bList);
      setSystemHealth(health);
      if (health.status === "unreachable") {
        setErrorMsg("Failed to connect to backend service. Ensure FastAPI is running on port 8000.");
      }
    } catch (e: any) {
      setErrorMsg("Failed to connect to backend service. Ensure FastAPI is running on port 8000.");
    } finally {
      setLoading(false);
    }
  }

  function handleFileSelection(e: React.ChangeEvent<HTMLInputElement>) {
    if (e.target.files) {
      const filesArray = Array.from(e.target.files);
      setSelectedFiles((prev) => [...prev, ...filesArray]);
    }
  }

  function removeFile(index: number) {
    setSelectedFiles((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleBatchUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setErrorMsg("Please enter a batch title");
      return;
    }
    if (selectedFiles.length === 0) {
      setErrorMsg("Please select at least one document photo");
      return;
    }

    setUploading(true);
    setErrorMsg(null);

    const formData = new FormData();
    formData.append("title", title);
    formData.append("template_type", templateType);
    formData.append("language", language);
    formData.append("subject", subject);
    selectedFiles.forEach((file) => {
      formData.append("files", file);
    });

    try {
      const newBatch = await createBatch(formData);
      setTitle("");
      setSelectedFiles([]);
      await loadData();
      // Redirect or highlight
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to upload batch");
    } finally {
      setUploading(false);
    }
  }

  function getStatusBadge(status: string) {
    switch (status) {
      case "pdf_generated":
        return <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-emerald-100 text-emerald-800 flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> PDF Ready</span>;
      case "approved":
        return <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-blue-100 text-blue-800 flex items-center gap-1"><FileCheck className="w-3.5 h-3.5" /> Approved</span>;
      case "needs_review":
        return <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-amber-100 text-amber-800 flex items-center gap-1"><AlertCircle className="w-3.5 h-3.5" /> Needs Review</span>;
      case "extracting":
        return <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-indigo-100 text-indigo-800 flex items-center gap-1"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> Extracting AI</span>;
      case "preprocessed":
        return <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-slate-100 text-slate-800 flex items-center gap-1"><Layers className="w-3.5 h-3.5" /> Preprocessed</span>;
      default:
        return <span className="px-2.5 py-1 text-xs font-semibold rounded-full bg-slate-100 text-slate-700">{status}</span>;
    }
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <LegacyHeader />
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="space-y-8">
          {/* Top Banner / System Notice */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 p-4 rounded-xl bg-gradient-to-r from-emerald-900 to-slate-900 text-white shadow-md">
            <div>
              <h1 className="text-xl font-bold flex items-center gap-2">
                Sindhi Educational Document Processing System
              </h1>
              <p className="text-sm text-emerald-200 mt-1">
                Handwritten Sindhi Document Automation SaaS &bull; Correct it once, store verified correction.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1.5 text-xs bg-black/40 px-3 py-1.5 rounded-lg border border-white/10 max-w-[340px]">
                <span
                  className={`w-2 h-2 rounded-full flex-shrink-0 ${
                    !systemHealth || systemHealth.status === "unreachable"
                      ? "bg-stone-400"
                      : systemHealth.gemini_configured
                        ? "bg-emerald-400"
                        : "bg-amber-400"
                  }`}
                />
                <span className="truncate" title={systemHealth ? systemHealth.active_engine : "engine status unknown"}>
                  Engine: {systemHealth ? systemHealth.active_engine : "status unknown"}
                </span>
              </div>
              <button
                onClick={loadData}
                className="p-1.5 text-slate-300 hover:text-white rounded-lg hover:bg-white/10 transition"
                title="Refresh Batches"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-red-800 flex items-center gap-2 text-sm">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Honest engine fallback notice — never claim Gemini when it will not run */}
          {systemHealth &&
            systemHealth.status !== "unreachable" &&
            !systemHealth.gemini_configured && (
              <div className="p-4 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 flex items-start gap-2 text-sm">
                <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">Gemini key not configured</span> — running the
                  local VLM fallback. Paste your key into{" "}
                  <code className="font-mono bg-amber-100 px-1 rounded">backend/.env</code>{" "}
                  (<code className="font-mono bg-amber-100 px-1 rounded">GEMINI_API_KEY=...</code>) and
                  restart the backend to run{" "}
                  {systemHealth.gemini_model !== "unknown"
                    ? systemHealth.gemini_model
                    : "gemini-3.7-flash"}
                  .
                </div>
              </div>
            )}

          {/* Main Grid: Upload Dropzone + Recent Batches */}
          <Link
            href="/compose"
            className="mb-8 flex items-center justify-between gap-4 bg-gradient-to-l from-emerald-600 to-emerald-500 hover:from-emerald-700 hover:to-emerald-600 text-white px-5 sm:px-7 py-4 rounded-xl shadow-md transition group"
          >
            <span className="flex items-center gap-3">
              <Sparkles className="w-6 h-6 flex-shrink-0" />
              <span>
                <span className="block text-sm sm:text-base font-bold">Chat Composer — chat your paper into existence</span>
                <span className="block text-xs text-emerald-50 mt-0.5">
                  No scanner needed: tell the AI what paper you need (class, subject, questions) and edit it by simply chatting. MCQs, 1-page layout, print-ready.
                </span>
              </span>
            </span>
            <ArrowLeft className="w-5 h-5 flex-shrink-0 group-hover:-translate-x-1 transition-transform rtl:rotate-180" />
          </Link>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
            {/* Upload Column */}
            <div className="lg:col-span-1 bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-5">
              <div className="border-b border-slate-100 pb-3">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Upload className="w-4 h-4 text-emerald-600" />
                  Upload New Document Batch
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Select photographs of exam papers, marksheets, or registers.
                </p>
              </div>

              <form onSubmit={handleBatchUpload} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Batch Title
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. BISE Sukkur Exam Paper 2026 - Class 10"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    required
                    className="w-full text-sm px-3 py-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Document Template Structure
                  </label>
                  <select
                    value={templateType}
                    onChange={(e) => setTemplateType(e.target.value)}
                    className="w-full text-sm px-3 py-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white"
                  >
                    <option value="exam_paper">Natural Layout Exam Paper (Sections, Q&A, Marks)</option>
                    <option value="marksheet">Tabular Marksheet / Gazette</option>
                    <option value="attendance">Class Attendance Register</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Paper Language
                  </label>
                  <select
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    className="w-full text-sm px-3 py-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white"
                  >
                    <option value="sindhi">Sindhi (RTL, Keheh/Do-cashmi protocol)</option>
                    <option value="urdu">Urdu (RTL, Nastaliq protocol)</option>
                    <option value="english">English (LTR, cursive/print protocol)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Subject Mode
                  </label>
                  <select
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    className="w-full text-sm px-3 py-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white"
                  >
                    <option value="general">General (no special handling)</option>
                    <option value="mathematics">Mathematics (equation &amp; working-handling protocol)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Document Photographs (JPEG, PNG, WebP)
                  </label>
                  <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 rounded-lg p-6 cursor-pointer hover:border-emerald-500 hover:bg-emerald-50/30 transition">
                    <Upload className="w-8 h-8 text-slate-400 mb-2" />
                    <span className="text-xs font-medium text-slate-700">Click or drag photos here</span>
                    <span className="text-[11px] text-slate-400 mt-1">Multi-page batches supported</span>
                    <input
                      type="file"
                      multiple
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleFileSelection}
                      className="hidden"
                    />
                  </label>
                </div>

                {/* Selected files preview */}
                {selectedFiles.length > 0 && (
                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    <span className="text-xs font-semibold text-slate-600">
                      Selected Pages ({selectedFiles.length}):
                    </span>
                    {selectedFiles.map((f, i) => (
                      <div
                        key={i}
                        className="flex items-center justify-between text-xs bg-slate-50 p-2 rounded border border-slate-200"
                      >
                        <span className="truncate max-w-[200px] text-slate-700 font-medium">
                          {f.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeFile(i)}
                          className="text-slate-400 hover:text-red-600 p-0.5"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={uploading || selectedFiles.length === 0}
                  className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-medium text-sm flex items-center justify-center gap-2 transition shadow-sm"
                >
                  {uploading ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      Preprocessing Images...
                    </>
                  ) : (
                    <>
                      <Upload className="w-4 h-4" />
                      Create Batch ({selectedFiles.length} pages)
                    </>
                  )}
                </button>
              </form>
            </div>

            {/* Batches Table Column */}
            <div className="lg:col-span-2 bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Layers className="w-4 h-4 text-slate-600" />
                    Active Document Batches
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Review, correct, and generate PDFs for your institution.
                  </p>
                </div>
                <span className="text-xs text-slate-400 font-medium">
                  {batches.length} batches total
                </span>
              </div>

              {loading ? (
                <div className="py-12 text-center text-slate-400 text-sm flex items-center justify-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  Loading institutional records...
                </div>
              ) : batches.length === 0 ? (
                <div className="py-12 text-center text-slate-400 text-sm space-y-2">
                  <Layers className="w-8 h-8 mx-auto text-slate-300" />
                  <p>No document batches uploaded yet.</p>
                  <p className="text-xs text-slate-500">
                    Upload photographs on the left to begin preprocessing and extraction.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 overflow-x-auto">
                  {batches.map((batch) => (
                    <div
                      key={batch.id}
                      className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/60 p-2 rounded-lg transition"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-sm text-slate-900">
                            {batch.title}
                          </span>
                          {getStatusBadge(batch.status)}
                        </div>
                        <div className="flex items-center gap-3 text-xs text-slate-500">
                          <span>{batch.total_pages} Pages</span>
                          <span>&bull;</span>
                          <span>{new Date(batch.created_at).toLocaleDateString()}</span>
                          <span>&bull;</span>
                          <span className="font-mono text-[11px] text-slate-400">
                            ID: {batch.id.slice(0, 8)}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <Link
                          href={`/batches/${batch.id}/review`}
                          className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 flex items-center gap-1 transition"
                        >
                          Workspace Review
                          <ArrowRight className="w-3.5 h-3.5" />
                        </Link>

                        {batch.status === "pdf_generated" && (
                          <button
                            onClick={() => downloadBatchPdf(batch.id).catch(() => undefined)}
                            className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center gap-1 transition"
                            title="Download PDF"
                          >
                            <FileText className="w-3.5 h-3.5 text-red-600" />
                            PDF
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
      <LegacyFooter />
    </div>
  );
}
