"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import {
  Database,
  Plus,
  Search,
  Edit2,
  Trash2,
  RefreshCw,
  Save,
} from "lucide-react";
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

export default function InstitutionalMemoryPage() {
  const [memories, setMemories] = useState<MemoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingEntry, setEditingEntry] = useState<MemoryEntry | null>(null);

  // Form states for new/edit
  const [formCategory, setFormCategory] = useState<MemoryCategory>("handwriting_confusion");
  const [formTitle, setFormTitle] = useState("");
  const [formPattern, setFormPattern] = useState("");
  const [formCanonical, setFormCanonical] = useState("");
  const [formGuidance, setFormGuidance] = useState("");

  useEffect(() => {
    loadMemories();
  }, [search, selectedCategory]);

  async function loadMemories() {
    setLoading(true);
    try {
      const data = await fetchMemories(search, selectedCategory);
      setMemories(data);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }

  async function handleToggle(id: string) {
    try {
      await toggleMemoryActive(id);
      await loadMemories();
    } catch (e) {
      alert("Failed to toggle status");
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("Are you sure you want to delete this verified institutional memory?")) return;
    try {
      await deleteMemory(id);
      await loadMemories();
    } catch (e) {
      alert("Failed to delete memory");
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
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
    } catch (e: any) {
      alert(e.message || "Failed to create rule");
    }
  }

  async function handleUpdate(e: React.FormEvent) {
    e.preventDefault();
    if (!editingEntry) return;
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
    } catch (e: any) {
      alert(e.message || "Failed to update rule");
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
    { label: "All Categories", value: "all" },
    { label: "Handwriting Confusion", value: "handwriting_confusion" },
    { label: "Institution Aliases", value: "alias" },
    { label: "Spelling Preferences", value: "spelling_preference" },
    { label: "Date Formats", value: "date_format" },
    { label: "Mark Rules", value: "mark_rule" },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50">
      <LegacyHeader />
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-emerald-100 flex items-center justify-center text-emerald-700">
              <Database className="w-4 h-4" />
            </div>
            <h1 className="text-lg font-bold text-slate-900">
              Institutional Correction Memory
            </h1>
          </div>
          <p className="text-xs text-slate-500 mt-1 max-w-2xl">
            Interactive AI memory manager (ChatGPT-style). Stores verified human corrections, school
            aliases, and handwriting rules to automatically reduce recognition errors on future batches.
          </p>
        </div>

        <button
          onClick={() => {
            resetForm();
            setShowAddModal(true);
          }}
          className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1.5 shadow-sm transition"
        >
          <Plus className="w-4 h-4" />
          Add Memory Rule
        </button>
      </div>

      {/* Search and Filters Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white p-3 rounded-xl border border-slate-200 shadow-sm">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Search verified rules, Sindhi patterns, or accepted readings..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full text-xs pl-9 pr-3 py-2 rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto">
          {categories.map((c) => (
            <button
              key={c.value}
              onClick={() => setSelectedCategory(c.value)}
              className={`px-3 py-1.5 text-xs rounded-lg font-medium whitespace-nowrap transition ${
                selectedCategory === c.value
                  ? "bg-emerald-600 text-white shadow-xs"
                  : "bg-slate-50 text-slate-600 hover:bg-slate-100"
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      {/* Memory Cards Grid */}
      {loading ? (
        <div className="py-20 text-center text-slate-400 text-sm flex items-center justify-center gap-2">
          <RefreshCw className="w-4 h-4 animate-spin" />
          Loading institutional memory...
        </div>
      ) : memories.length === 0 ? (
        <div className="py-16 text-center text-slate-400 text-sm bg-white rounded-xl border border-slate-200 p-8 space-y-2">
          <Database className="w-8 h-8 mx-auto text-slate-300" />
          <p className="font-semibold text-slate-700">No memory rules found</p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            When you correct fields in the review workspace and check &quot;Save to Institutional
            Memory&quot;, verified rules appear here automatically.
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
                <div className="flex items-center justify-between">
                  <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                    {entry.category.replace("_", " ")}
                  </span>
                  <button
                    onClick={() => handleToggle(entry.id)}
                    className={`text-xs font-semibold px-2 py-0.5 rounded-full flex items-center gap-1 ${
                      entry.is_active
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-slate-200 text-slate-600"
                    }`}
                  >
                    {entry.is_active ? "Active" : "Inactive"}
                  </button>
                </div>

                <h3 className="font-bold text-sm text-slate-900">{entry.title}</h3>

                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100 space-y-1">
                  <div className="text-[11px] text-slate-400 flex items-center justify-between">
                    <span>Pattern:</span>
                    <span className="font-mono text-slate-700">{entry.key_pattern}</span>
                  </div>
                  <div className="text-[11px] text-slate-400 flex items-center justify-between">
                    <span>Accepted:</span>
                    <span className="font-bold text-emerald-700 sindhi-text text-sm">
                      {entry.canonical_value}
                    </span>
                  </div>
                </div>

                {entry.context_guidance && (
                  <p className="text-xs text-slate-600 italic">
                    &quot;{entry.context_guidance}&quot;
                  </p>
                )}
              </div>

              <div className="border-t border-slate-100 pt-2 flex items-center justify-between text-[11px] text-slate-400">
                <span>By: {entry.verified_by}</span>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => startEdit(entry)}
                    className="p-1 hover:text-slate-800 text-slate-500 rounded"
                    title="Edit Rule"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => handleDelete(entry.id)}
                    className="p-1 hover:text-red-600 text-slate-400 rounded"
                    title="Delete Rule"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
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
                {editingEntry ? "Edit Institutional Memory Rule" : "Add Institutional Memory Rule"}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowAddModal(false);
                  setEditingEntry(null);
                }}
                className="text-slate-400 hover:text-slate-600"
              >
                &times;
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
                  <option value="handwriting_confusion">Handwriting Confusion (Stroke variants)</option>
                  <option value="alias">Institution Name Alias</option>
                  <option value="spelling_preference">Spelling Preference</option>
                  <option value="date_format">Date Format Preference</option>
                  <option value="mark_rule">Marks Rubric Rule</option>
                </select>
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">Rule Title</label>
                <input
                  type="text"
                  placeholder="e.g. Distinguish ڄ from ج in Teacher Writing"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  required
                  className="w-full p-2 rounded-lg border border-slate-200"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  Key Pattern / Ambiguous Strokes
                </label>
                <input
                  type="text"
                  placeholder="e.g. ڄ vs ج or School Alias"
                  value={formPattern}
                  onChange={(e) => setFormPattern(e.target.value)}
                  required
                  className="w-full p-2 rounded-lg border border-slate-200"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  Canonical Accepted Value (Sindhi RTL)
                </label>
                <input
                  type="text"
                  placeholder="e.g. Sindhi (Compulsory)"
                  value={formCanonical}
                  onChange={(e) => setFormCanonical(e.target.value)}
                  required
                  className="w-full p-2.5 rounded-lg border border-slate-200 sindhi-text text-base"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">
                  Context Guidance for Gemini
                </label>
                <textarea
                  rows={2}
                  placeholder="e.g. When two horizontal dots are inside the loop, transcribe as ڄ"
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
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1 shadow-sm"
              >
                <Save className="w-3.5 h-3.5" />
                {editingEntry ? "Save Changes" : "Create Rule"}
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
