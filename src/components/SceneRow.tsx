import { useState } from "react";
import { Sparkles, Trash2 } from "lucide-react";
import type { ScriptScene } from "../types/script.ts";
import { formatMmSs } from "../utils/scriptFormats.ts";

interface SceneRowProps {
  scene: ScriptScene;
  startSec: number;
  endSec: number;
  canDelete: boolean;
  isRefining: boolean;
  onChange: (updated: ScriptScene) => void;
  onDelete: () => void;
  onRefineScene: (sceneNumber: number, instruction: string) => Promise<void>;
}

export function SceneRow({
  scene,
  startSec,
  endSec,
  canDelete,
  isRefining,
  onChange,
  onDelete,
  onRefineScene,
}: SceneRowProps) {
  const [rewriteOpen, setRewriteOpen] = useState(false);
  const [rewritePrompt, setRewritePrompt] = useState("");

  async function handleRewriteSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!rewritePrompt.trim() || isRefining) return;
    await onRefineScene(scene.sceneNumber, rewritePrompt.trim());
    setRewritePrompt("");
    setRewriteOpen(false);
  }

  return (
    <div className="py-6 first:pt-2">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-3">
        <div className="flex items-center gap-3 min-w-0">
          <span className="font-mono text-xs font-medium text-[#2563EB] tabular-nums whitespace-nowrap shrink-0">
            {String(scene.sceneNumber).padStart(2, "0")}
          </span>
          <input
            type="text"
            value={scene.label}
            onChange={(e) => onChange({ ...scene, label: e.target.value })}
            aria-label={`Scene ${scene.sceneNumber} label`}
            className="font-display text-sm font-semibold text-[#0F172A] bg-transparent border-b border-transparent hover:border-zinc-300 focus:border-[#2563EB] focus:outline-none py-0.5 min-w-[100px]"
          />
          <span className="text-zinc-300" aria-hidden="true">
            ·
          </span>
          <span className="font-mono text-xs text-zinc-500 tabular-nums whitespace-nowrap shrink-0">
            {formatMmSs(startSec)} – {formatMmSs(endSec)}
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <label className="flex items-center gap-1.5 text-xs text-zinc-500 whitespace-nowrap">
            <span>Duration</span>
            <input
              type="number"
              min={2}
              max={300}
              value={scene.durationSeconds}
              onChange={(e) =>
                onChange({
                  ...scene,
                  durationSeconds: Math.max(2, Number(e.target.value) || 2),
                })
              }
              aria-label={`Scene ${scene.sceneNumber} duration in seconds`}
              className="w-14 font-mono text-xs text-right tabular-nums bg-zinc-50 border border-zinc-200 rounded-md px-2 py-1 text-[#0F172A] focus:border-[#2563EB] focus:outline-none"
            />
            <span className="font-mono text-xs text-zinc-400">s</span>
          </label>

          <button
            type="button"
            onClick={() => setRewriteOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:text-[#2563EB] border border-zinc-200 hover:border-[#2563EB]/40 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Rewrite Scene</span>
          </button>

          {canDelete && (
            <button
              type="button"
              onClick={onDelete}
              aria-label={`Remove scene ${scene.sceneNumber}`}
              className="p-1.5 text-zinc-400 hover:text-red-600 rounded-md transition-colors cursor-pointer"
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {rewriteOpen && (
        <form
          onSubmit={handleRewriteSubmit}
          className="mb-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 bg-zinc-50 border border-zinc-200 rounded-lg p-2.5"
        >
          <input
            type="text"
            value={rewritePrompt}
            onChange={(e) => setRewritePrompt(e.target.value)}
            placeholder="How should AI adjust this scene? (e.g., Make the hook sharper, cut by half)"
            className="flex-1 text-sm bg-white border border-zinc-200 rounded-md px-3 py-1.5 text-[#0F172A] placeholder:text-zinc-400 focus:border-[#2563EB] focus:outline-none"
          />
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="submit"
              disabled={isRefining || !rewritePrompt.trim()}
              className="px-3.5 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              {isRefining ? "Rewriting..." : "Apply"}
            </button>
            <button
              type="button"
              onClick={() => setRewriteOpen(false)}
              className="px-3 py-1.5 text-xs font-medium text-zinc-600 hover:text-zinc-900 whitespace-nowrap cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 space-y-3">
          <div>
            <label className="block text-xs font-medium text-zinc-500 mb-1">
              Visual Direction
            </label>
            <textarea
              rows={3}
              value={scene.visualDirection}
              onChange={(e) =>
                onChange({ ...scene, visualDirection: e.target.value })
              }
              className="w-full text-sm leading-relaxed text-zinc-700 bg-zinc-50/70 border border-zinc-200 rounded-md px-3 py-2 focus:bg-white focus:border-[#2563EB] focus:outline-none resize-y"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-zinc-500 mb-1">
                Camera Note
              </label>
              <input
                type="text"
                value={scene.cameraNote}
                onChange={(e) =>
                  onChange({ ...scene, cameraNote: e.target.value })
                }
                className="w-full text-xs text-zinc-700 bg-zinc-50/70 border border-zinc-200 rounded-md px-2.5 py-1.5 focus:bg-white focus:border-[#2563EB] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-500 mb-1">
                On-Screen Text
              </label>
              <input
                type="text"
                value={scene.onScreenText}
                placeholder="None"
                onChange={(e) =>
                  onChange({ ...scene, onScreenText: e.target.value })
                }
                className="w-full text-xs text-zinc-700 bg-zinc-50/70 border border-zinc-200 rounded-md px-2.5 py-1.5 placeholder:text-zinc-400 focus:bg-white focus:border-[#2563EB] focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="lg:col-span-7">
          <label className="block text-xs font-medium text-zinc-500 mb-1">
            Spoken Narration / Dialogue
          </label>
          <textarea
            rows={5}
            value={scene.spokenText}
            onChange={(e) => onChange({ ...scene, spokenText: e.target.value })}
            className="w-full text-[15px] leading-relaxed text-[#0F172A] bg-white border border-zinc-200 rounded-md px-3.5 py-2.5 focus:border-[#2563EB] focus:outline-none resize-y"
          />
        </div>
      </div>
    </div>
  );
}
