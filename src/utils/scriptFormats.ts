import type { BlogPostRecord, ScriptScene, VideoScript } from "../types/script.ts";

const STORAGE_KEY = "cuepage_drafts_v1";
const BLOG_STORAGE_KEY = "cuepage_blog_posts_v1";

export function loadDrafts(): VideoScript[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveDrafts(drafts: VideoScript[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(drafts.slice(0, 25)));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadBlogPosts(): BlogPostRecord[] {
  try {
    const raw = localStorage.getItem(BLOG_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveBlogPosts(posts: BlogPostRecord[]): void {
  try {
    localStorage.setItem(BLOG_STORAGE_KEY, JSON.stringify(posts.slice(0, 25)));
  } catch {
    // Ignore storage quota errors
  }
}

export function formatMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatSrtTimestamp(totalSeconds: number): string {
  const safeMs = Math.max(0, Math.round(totalSeconds * 1000));
  const hours = Math.floor(safeMs / 3600000);
  const mins = Math.floor((safeMs % 3600000) / 60000);
  const secs = Math.floor((safeMs % 60000) / 1000);
  const ms = safeMs % 1000;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(
    secs
  ).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

export function getSceneRanges(
  scenes: ScriptScene[]
): Array<{ scene: ScriptScene; startSec: number; endSec: number }> {
  let cursor = 0;
  return scenes.map((scene) => {
    const startSec = cursor;
    const duration = Math.max(1, Number(scene.durationSeconds) || 5);
    const endSec = startSec + duration;
    cursor = endSec;
    return { scene, startSec, endSec };
  });
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function getTotalSpokenWords(scenes: ScriptScene[]): number {
  return scenes.reduce((sum, s) => sum + countWords(s.spokenText), 0);
}

export function getEstimatedSpeechSeconds(
  scenes: ScriptScene[],
  wpm = 145
): number {
  const words = getTotalSpokenWords(scenes);
  if (words === 0) return 0;
  return Math.max(1, Math.round((words / wpm) * 60));
}

export function extractVoiceoverText(
  scenes: ScriptScene[],
  options: { includeHeaders: boolean; includePauseMarkers: boolean }
): string {
  const parts = scenes
    .filter((s) => s.spokenText.trim().length > 0)
    .map((s) => {
      const spoken = s.spokenText.trim();
      if (options.includeHeaders) {
        return `[${s.label}]\n${spoken}`;
      }
      return spoken;
    });

  return parts.join(options.includePauseMarkers ? "\n\n...\n\n" : "\n\n");
}

export function buildSrtContent(scenes: ScriptScene[]): string {
  const ranges = getSceneRanges(scenes);
  const blocks: string[] = [];
  let cueIndex = 1;

  for (const { scene, startSec, endSec } of ranges) {
    const text = scene.spokenText.trim();
    if (!text) continue;

    // Split long scene spoken text into readable subtitle chunks (~14 words max)
    const words = text.split(/\s+/);
    const chunkSize = 14;
    if (words.length <= chunkSize) {
      blocks.push(
        `${cueIndex}\n${formatSrtTimestamp(startSec)} --> ${formatSrtTimestamp(
          endSec
        )}\n${text}`
      );
      cueIndex += 1;
    } else {
      const numChunks = Math.ceil(words.length / chunkSize);
      const totalDur = Math.max(1, endSec - startSec);
      for (let i = 0; i < numChunks; i++) {
        const chunkWords = words.slice(i * chunkSize, (i + 1) * chunkSize);
        const cStart = startSec + (totalDur * i) / numChunks;
        const cEnd = startSec + (totalDur * (i + 1)) / numChunks;
        blocks.push(
          `${cueIndex}\n${formatSrtTimestamp(cStart)} --> ${formatSrtTimestamp(
            cEnd
          )}\n${chunkWords.join(" ")}`
        );
        cueIndex += 1;
      }
    }
  }

  return blocks.join("\n\n");
}

export function buildMarkdownScript(script: VideoScript): string {
  const ranges = getSceneRanges(script.scenes);
  const header = [
    `# ${script.title}`,
    script.logline ? `> ${script.logline}` : "",
    `Format: ${script.format} | Tone: ${script.tone} | Scenes: ${script.scenes.length}`,
    "",
  ]
    .filter(Boolean)
    .join("\n");

  const body = ranges
    .map(({ scene, startSec, endSec }) => {
      const lines = [
        `## Scene ${scene.sceneNumber}: ${scene.label} (${formatMmSs(
          startSec
        )} - ${formatMmSs(endSec)})`,
        `- Camera: ${scene.cameraNote}`,
        `- Visual: ${scene.visualDirection}`,
      ];
      if (scene.onScreenText) {
        lines.push(`- On-Screen Text: "${scene.onScreenText}"`);
      }
      lines.push("", scene.spokenText, "");
      return lines.join("\n");
    })
    .join("\n---\n\n");

  return `${header}\n${body}`;
}

export function buildShotListText(script: VideoScript): string {
  const ranges = getSceneRanges(script.scenes);
  return ranges
    .map(
      ({ scene, startSec, endSec }) =>
        `${String(scene.sceneNumber).padStart(2, "0")}. [${formatMmSs(
          startSec
        )}-${formatMmSs(endSec)}] ${scene.label}\n    Camera: ${
          scene.cameraNote
        }\n    Visual: ${scene.visualDirection}${
          scene.onScreenText ? `\n    Overlay: ${scene.onScreenText}` : ""
        }`
    )
    .join("\n\n");
}

export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const SAMPLE_SCRIPT: VideoScript = {
  id: "sample-script-1",
  title: "Why Your Morning Light Changes Everything",
  logline:
    "A crisp 60-second science-backed explainer on how 10 minutes of outdoor morning light anchors focus and sleep.",
  format: "Short-Form Reel / TikTok",
  tone: "Conversational",
  targetDurationSeconds: 60,
  updatedAt: new Date().toISOString(),
  scenes: [
    {
      id: "sample-scene-1",
      sceneNumber: 1,
      label: "Hook",
      durationSeconds: 7,
      visualDirection:
        "Host steps onto a sunlit balcony with a coffee mug, squinting slightly into warm morning light.",
      cameraNote: "Handheld Medium Close-Up",
      spokenText:
        "Before you touch caffeine tomorrow morning, there is a free two-minute habit that resets your energy clock faster than espresso.",
      onScreenText: "Before your first coffee",
    },
    {
      id: "sample-scene-2",
      sceneNumber: 2,
      label: "The Mechanism",
      durationSeconds: 18,
      visualDirection:
        "Cut to clean B-roll of sunlight filtering through trees, then a tight shot of an eye pupil adjusting to daylight.",
      cameraNote: "Macro Cutaway + Smooth Pan",
      spokenText:
        "Even on an overcast morning, outdoor daylight is fifty times brighter than indoor office bulbs. When that blue-yellow sky light hits your eyes, it triggers a timed cortisol pulse that wakes your brain up now and starts a sixteen-hour countdown for melatonin tonight.",
      onScreenText: "50x brighter than indoor light",
    },
    {
      id: "sample-scene-3",
      sceneNumber: 3,
      label: "Practical Protocol",
      durationSeconds: 20,
      visualDirection:
        "Split-frame: window glass crossed out on the left, open porch or sidewalk walk highlighted on the right.",
      cameraNote: "Locked Waist-Up",
      spokenText:
        "Here is the catch: glass filters out most of the signal, so looking through a window does not count. Step outside within thirty minutes of waking up for five to ten minutes on a sunny day, or fifteen if it is cloudy. Never stare directly at the sun—just face the open sky.",
      onScreenText: "5–10 min outdoors, no glass",
    },
    {
      id: "sample-scene-4",
      sceneNumber: 4,
      label: "Outro",
      durationSeconds: 10,
      visualDirection:
        "Host walks down a quiet tree-lined street, smiling casually toward camera as ambient audio fades in.",
      cameraNote: "Tracking Medium Shot",
      spokenText:
        "Try it for three mornings straight and notice how fast your afternoon slump disappears. Save this for tomorrow morning.",
      onScreenText: "Try the 3-morning test",
    },
  ],
};
