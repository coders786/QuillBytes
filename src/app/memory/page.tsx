"use client";

import { useState, useEffect, useCallback } from "react";
import { Database, Plus, Search, Edit2, Trash2, RefreshCw, Save, X, Check } from "@/components/icons";
import {
  fetchMemories,
  createMemory,
  updateMemory,
  toggleMemoryActive,
  deleteMemory,
} from "@/lib/api";
import { MemoryEntry, MemoryCategory } from "@/lib/types";
import LegacyHeader from "@/components/chat/LegacyHeader";
import LegacyFooter from "@/components/chat/LegacyFooter";

export default function MemoryPage() {
  const [memories, setMemories] = useState<MemoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingEntry, setEditingEntry] = useState<MemoryEntry | null>(null);

  const [formCategory, setFormCategory] = useState<MemoryCategory>("handwriting_confusion");
  const [formTitle, setFormTitle] = useState("");
  const [formPattern, setFormPattern] = useState("");
  const [formCanonical, setFormCanonical] = useState("");
  const [formGuidance, setFormGuidance] = useState("");

  const loadMemories = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await fetchMemories(search, selectedCategory);
      setMemories(data);
    } catch {
      setErrorMsg("Unable to load rules.");
    } finally {
      setLoading(false);
    }
  }, [search, selectedCategory]);

  useEffect(() => {
    void loadMemories();
  }, [loadMemories]);

  async function handleToggle(id: string) {
    setErrorMsg(null);
    try {
      await toggleMemoryActive(id);
      await loadMemories();
    } catch {
      setErrorMsg("Could not update rule status.");
    }
  }

  async function handleDelete(id: string) {
    setErrorMsg(null);
    try {
      await deleteMemory(id);
      setConfirmDeleteId(null);
      await loadMemories();
    } catch {
      setErrorMsg("Could not delete rule.");
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    try {
      await createMemory({
        category: formCategory,
        title: formTitle,
        key_pattern: formPattern,
        canonical_value: formCanonical,
        context_guidance: formGuidance,
      });
      setShowAddModal(false);
      resetForm();
      await loadMemories();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not create rule.");
    }
  }

  async function handleUpdate(e: React.FormEvent) {
    e.preventDefault();
    if (!editingEntry) return;
    setErrorMsg(null);
    try {
      await updateMemory(editingEntry.id, {
        category: formCategory,
        title: formTitle,
        key_pattern: formPattern,
        canonical_value: formCanonical,
        context_guidance: formGuidance,
      });
      setEditingEntry(null);
      resetForm();
      await loadMemories();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not update rule.");
    }
  }

  function resetForm() {
    setFormCategory("handwriting_confusion");
    setFormTitle("");
    setFormPattern("");
    setFormCanonical("");
    setFormGuidance("");
  }

  function startEdit(entry: MemoryEntry) {
    setEditingEntry(entry);
    setFormCategory(entry.category);
    setFormTitle(entry.title);
    setFormPattern(entry.key_pattern);
    setFormCanonical(entry.canonical_value);
    setFormGuidance(entry.context_guidance || "");
  }

  const categories: { label: string; value: string }[] = [
    { label: "All", value: "all" },
    { label: "Handwriting", value: "handwriting_confusion" },
    { label: "Aliases", value: "alias" },
    { label: "Spelling", value: "spelling_preference" },
    { label: "Dates", value: "date_format" },
    { label: "Marks", value: "mark_rule" },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <LegacyHeader />
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="space-y-5">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
            <div>
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-100 flex items-center justify-center text-emerald-700">
                  <Database className="w-4 h-4" />
                </div>
                <h1 className="text-lg font-bold text-slate-900">Memory Rules</h1>
              </div>
              <p className="text-xs text-slate-500 mt-1 max-w-2xl">
                Saved corrections, naming aliases, and formatting preferences applied during extraction and paper generation.
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowAddModal(true);
              }}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-zinc-900 hover:bg-zinc-700 text-white flex items-center gap-1.5 shadow-sm transition cursor-pointer self-start sm:self-auto"
            >
              <Plus className="w-4 h-4" />
              Add Rule
            </button>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-red-200 bg-red-50 text-red-800 text-xs font-semibold"
            >
              <span>{errorMsg}</span>
              <button
                type="button"
                onClick={() => setErrorMsg(null)}
                className="text-red-500 hover:text-red-800 cursor-pointer"
                aria-label="Dismiss"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Search and Filter */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white p-3 rounded-xl border border-slate-200 shadow-sm">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Search rules…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full text-xs pl-9 pr-3 py-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto">
              {categories.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => setSelectedCategory(c.value)}
                  className={`px-3 py-1.5 text-xs rounded-lg font-medium whitespace-nowrap transition cursor-pointer ${
                    selectedCategory === c.value
                      ? "bg-zinc-900 text-white"
                      : "bg-slate-50 text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          {/* Rules Grid */}
          {loading ? (
            <div className="py-20 text-center text-slate-400 text-sm flex items-center justify-center gap-2">
              <RefreshCw className="w-4 h-4 animate-spin" />
              Loading…
            </div>
          ) : memories.length === 0 ? (
            <div className="py-16 text-center text-slate-400 text-sm bg-white rounded-xl border border-slate-200 p-8 space-y-2">
              <Database className="w-8 h-8 mx-auto text-slate-300" />
              <p className="font-semibold text-slate-700">No rules saved</p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Add a correction or formatting rule to enforce consistent terms across papers and scans.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {memories.map((entry) => (
                <div
                  key={entry.id}
                  className={`p-4 rounded-xl border bg-white shadow-sm flex flex-col justify-between space-y-3 transition ${
                    entry.is_active ? "border-slate-200" : "border-slate-100 opacity-60 bg-slate-50/50"
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">
                        {entry.category.replace("_", " ")}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleToggle(entry.id)}
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-md cursor-pointer ${
                          entry.is_active
                            ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                            : "bg-slate-100 text-slate-500 border border-slate-200"
                        }`}
                      >
                        {entry.is_active ? "Active" : "Paused"}
                      </button>
                    </div>

                    <h3 className="font-bold text-sm text-slate-900">{entry.title}</h3>

                    <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100 space-y-1">
                      <div className="text-[11px] text-slate-400 flex items-center justify-between gap-2">
                        <span>Pattern</span>
                        <span className="font-mono text-slate-700 truncate">{entry.key_pattern}</span>
                      </div>
                      <div className="text-[11px] text-slate-400 flex items-center justify-between gap-2">
                        <span>Output</span>
                        <span className="font-bold text-emerald-700 sindhi-text text-sm truncate">
                          {entry.canonical_value}
                        </span>
                      </div>
                    </div>

                    {entry.context_guidance && (
                      <p className="text-xs text-slate-600">{entry.context_guidance}</p>
                    )}
                  </div>

                  <div className="border-t border-slate-100 pt-2 flex items-center justify-between text-[11px] text-slate-400">
                    <span className="truncate">{entry.verified_by}</span>
                    {confirmDeleteId === entry.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleDelete(entry.id)}
                          className="px-2 py-1 rounded bg-red-600 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Check className="w-3 h-3" />
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1 rounded border border-slate-200 text-slate-600 text-[11px] font-semibold cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => startEdit(entry)}
                          className="p-1.5 hover:text-slate-800 text-slate-500 rounded cursor-pointer"
                          title="Edit"
                          aria-label="Edit rule"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(entry.id)}
                          className="p-1.5 hover:text-red-600 text-slate-400 rounded cursor-pointer"
                          title="Delete"
                          aria-label="Delete rule"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Add / Edit Modal */}
          {(showAddModal || editingEntry) && (
            <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
              <form
                onSubmit={editingEntry ? handleUpdate : handleCreate}
                className="bg-white rounded-xl max-w-md w-full p-5 shadow-xl space-y-4"
              >
                <div className="flex items-center justify-between border-b pb-2">
                  <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                    <Database className="w-4 h-4 text-emerald-600" />
                    {editingEntry ? "Edit Rule" : "Add Rule"}
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddModal(false);
                      setEditingEntry(null);
                    }}
                    className="text-slate-400 hover:text-slate-600 cursor-pointer"
                    aria-label="Close"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="space-y-3 text-xs">
                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Category</label>
                    <select
                      value={formCategory}
                      onChange={(e) => setFormCategory(e.target.value as MemoryCategory)}
                      className="w-full p-2 rounded-lg border border-slate-200 bg-white"
                    >
                      <option value="handwriting_confusion">Handwriting</option>
                      <option value="alias">Alias</option>
                      <option value="spelling_preference">Spelling</option>
                      <option value="date_format">Date Format</option>
                      <option value="mark_rule">Marks Rule</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Title</label>
                    <input
                      type="text"
                      placeholder="Short descriptive title"
                      value={formTitle}
                      onChange={(e) => setFormTitle(e.target.value)}
                      required
                      className="w-full p-2 rounded-lg border border-slate-200"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Pattern</label>
                    <input
                      type="text"
                      placeholder="Match pattern or term"
                      value={formPattern}
                      onChange={(e) => setFormPattern(e.target.value)}
                      required
                      className="w-full p-2 rounded-lg border border-slate-200"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Accepted Output</label>
                    <input
                      type="text"
                      placeholder="Preferred standardized output"
                      value={formCanonical}
                      onChange={(e) => setFormCanonical(e.target.value)}
                      required
                      className="w-full p-2.5 rounded-lg border border-slate-200 sindhi-text text-base"
                    />
                  </div>

                  <div>
                    <label className="block text-slate-700 font-semibold mb-1">Guidance</label>
                    <textarea
                      rows={2}
                      placeholder="Optional context for generation"
                      value={formGuidance}
                      onChange={(e) => setFormGuidance(e.target.value)}
                      className="w-full p-2 rounded-lg border border-slate-200"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddModal(false);
                      setEditingEntry(null);
                    }}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-zinc-900 hover:bg-zinc-700 text-white flex items-center gap-1 shadow-sm cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {editingEntry ? "Save" : "Create"}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </main>
      <LegacyFooter />
    </div>
  );
}
