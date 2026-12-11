import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Film,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import { SceneRow } from "./components/SceneRow.tsx";
import { TeleprompterView } from "./components/TeleprompterView.tsx";
import { YouTubePublishView } from "./components/YouTubePublishView.tsx";
import type {
  BlogPostRecord,
  ScriptScene,
  ScriptTone,
  VideoFormat,
  VideoScript,
  YouTubeChannelInfo,
  YouTubeUploadResult,
} from "./types/script.ts";
import {
  buildMarkdownScript,
  buildShotListText,
  buildSrtContent,
  countWords,
  downloadTextFile,
  extractVoiceoverText,
  formatMmSs,
  getEstimatedSpeechSeconds,
  getSceneRanges,
  getTotalSpokenWords,
  loadBlogPosts,
  loadDrafts,
  SAMPLE_SCRIPT,
  saveBlogPosts,
  saveDrafts,
} from "./utils/scriptFormats.ts";
import { renderScriptStoryboardVideo } from "./utils/videoRenderer.ts";

type ComposerMode = "blog" | "idea" | "raw";
type SidebarTab = "compose" | "drafts";
type WorkspaceView =
  | "scenes"
  | "text"
  | "teleprompter"
  | "captions"
  | "integration"
  | "youtube";
type CaptionMode = "srt" | "shots";

const FORMAT_OPTIONS: VideoFormat[] = [
  "Tutorial / Explainer",
  "Short-Form Reel / TikTok",
  "YouTube Deep Dive",
  "Product Demo",
  "Brand Story / Ad",
  "Documentary Mini",
];

const TONE_OPTIONS: ScriptTone[] = [
  "Warm & Narrative",
  "Conversational",
  "Authoritative",
  "Cinematic",
  "Fast-Paced",
  "Technical",
];

const DURATION_PRESETS = [
  { label: "30s", seconds: 30 },
  { label: "60s", seconds: 60 },
  { label: "90s", seconds: 90 },
  { label: "3m", seconds: 180 },
  { label: "5m", seconds: 300 },
];

const STARTER_BLOG_EXAMPLE = {
  title: "5 Playful Ways to Build Early Phonics Confidence at Home",
  category: "PlayReadyLearn · Early Literacy",
  content: `Young readers build confidence fastest when letter sounds feel like play rather than drills. Here are five quick 5-minute routines parents and educators can weave into everyday moments:

1. Sound Scavenger Hunt: Pick one target sound like /b/ or /s/ before a walk and spot three objects that start with that sound.
2. Kitchen Rhyme Swap: While making breakfast, trade out the first sound in familiar food words (toast -> boast -> roast) to train phonemic awareness.
3. Magnetic Letter Builders: Keep three vowels and six consonants on the fridge so kids can snap together simple CVC words like cat, map, and sun.
4. Trace in Sand or Shaving Cream: Tactile letter tracing pairs muscle memory with spoken letter sounds.
5. Read-Aloud Echoes: Pause right before a predictable rhyming word at bedtime and let your child fill it in proudly.

Consistency beats intensity—five joyful minutes a day helps kids associate reading with curiosity and connection.`,
};

const STARTER_BRIEFS: Array<{
  title: string;
  topic: string;
  format: VideoFormat;
  tone: ScriptTone;
  seconds: number;
}> = [
  {
    title: "PlayReadyLearn Parent Explainer",
    topic:
      "How 10 minutes of guided sensory play before bedtime helps preschoolers build focus, emotional regulation, and early math vocabulary.",
    format: "Tutorial / Explainer",
    tone: "Warm & Narrative",
    seconds: 60,
  },
  {
    title: "Short-Form Classroom Tip",
    topic:
      "Three screen-free sorting games using household blocks that teach pattern recognition in under five minutes.",
    format: "Short-Form Reel / TikTok",
    tone: "Fast-Paced",
    seconds: 45,
  },
  {
    title: "Feature Walkthrough",
    topic:
      "Walk parents through PlayReadyLearn's weekly activity cards and how each game adapts to a child's age milestone.",
    format: "Product Demo",
    tone: "Conversational",
    seconds: 90,
  },
];

export default function App() {
  const [drafts, setDrafts] = useState<VideoScript[]>(() => loadDrafts());
  const [blogPosts, setBlogPosts] = useState<BlogPostRecord[]>(() =>
    loadBlogPosts()
  );
  const [activeScript, setActiveScript] = useState<VideoScript | null>(() => {
    const existing = loadDrafts();
    return existing.length > 0 ? existing[0] : null;
  });

  // Left sidebar state
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>("compose");
  const [composerMode, setComposerMode] = useState<ComposerMode>("blog");

  // Blog Post fields
  const [blogTitle, setBlogTitle] = useState("");
  const [blogCategory, setBlogCategory] = useState("");
  const [blogContent, setBlogContent] = useState("");
  const [autoPipelineYouTube, setAutoPipelineYouTube] = useState(false);

  // Idea & Rough Script fields
  const [topic, setTopic] = useState("");
  const [rawScriptInput, setRawScriptInput] = useState("");
  const [format, setFormat] = useState<VideoFormat>("Tutorial / Explainer");
  const [tone, setTone] = useState<ScriptTone>("Warm & Narrative");
  const [targetDurationSeconds, setTargetDurationSeconds] = useState(60);
  const [audience, setAudience] = useState("Parents & educators");
  const [callToAction, setCallToAction] = useState(
    "Read the full guide on PlayReadyLearn"
  );

  // Workspace state
  const [activeView, setActiveView] = useState<WorkspaceView>("scenes");
  const [captionMode, setCaptionMode] = useState<CaptionMode>("srt");
  const [refineInstruction, setRefineInstruction] = useState("");

  // Script-to-Text controls
  const [includeHeaders, setIncludeHeaders] = useState(false);
  const [includePauseMarkers, setIncludePauseMarkers] = useState(false);
  const [wpm, setWpm] = useState(145);
  const [customConvertedText, setCustomConvertedText] = useState<string | null>(
    null
  );

  // YouTube Auth & Auto-pipeline state
  const [ytConnected, setYtConnected] = useState(false);
  const [ytConfigured, setYtConfigured] = useState(true);
  const [ytChannel, setYtChannel] = useState<YouTubeChannelInfo | null>(null);
  const [pipelineStatus, setPipelineStatus] = useState<string | null>(null);
  const [pendingAutoUpload, setPendingAutoUpload] = useState<{
    script: VideoScript;
    blob: Blob;
    url: string;
    fileName: string;
    title: string;
    description: string;
    tags: string[];
  } | null>(null);
  const [stagedYouTubeVideo, setStagedYouTubeVideo] = useState<{
    blob: Blob;
    url: string;
    fileName: string;
  } | null>(null);
  const [stagedYouTubeMeta, setStagedYouTubeMeta] = useState<{
    title: string;
    description: string;
    tags: string[];
  } | null>(null);

  // Loading & error states
  const [isGenerating, setIsGenerating] = useState(false);
  const [isRefining, setIsRefining] = useState(false);
  const [isConvertingText, setIsConvertingText] = useState(false);
  const [isTestingHook, setIsTestingHook] = useState(false);
  const [isAutoUploading, setIsAutoUploading] = useState(false);
  const [hookTestResult, setHookTestResult] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const refreshYouTubeStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/youtube/auth/status", {
        credentials: "include",
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        connected: boolean;
        configured: boolean;
        channel?: YouTubeChannelInfo | null;
      };
      setYtConnected(Boolean(data.connected));
      setYtConfigured(Boolean(data.configured));
      setYtChannel(data.channel ?? null);
    } catch {
      // Ignore transient auth check errors
    }
  }, []);

  useEffect(() => {
    refreshYouTubeStatus();
  }, [refreshYouTubeStatus]);

  useEffect(() => {
    saveDrafts(drafts);
  }, [drafts]);

  useEffect(() => {
    saveBlogPosts(blogPosts);
  }, [blogPosts]);

  function upsertScript(nextScript: VideoScript) {
    setActiveScript(nextScript);
    setDrafts((prev) => {
      const filtered = prev.filter((d) => d.id !== nextScript.id);
      return [nextScript, ...filtered];
    });
  }

  function handleSelectDraft(draft: VideoScript) {
    setActiveScript(draft);
    setCustomConvertedText(draft.polishedVoiceover ?? null);
    setErrorMessage(null);
  }

  function handleDeleteDraft(id: string) {
    setDrafts((prev) => {
      const next = prev.filter((d) => d.id !== id);
      if (activeScript?.id === id) {
        setActiveScript(next[0] ?? null);
        setCustomConvertedText(next[0]?.polishedVoiceover ?? null);
      }
      return next;
    });
  }

  function handleLoadSample() {
    const sampleCopy: VideoScript = {
      ...SAMPLE_SCRIPT,
      id: `sample-${Date.now()}`,
      updatedAt: new Date().toISOString(),
    };
    setCustomConvertedText(null);
    setErrorMessage(null);
    upsertScript(sampleCopy);
    setActiveView("scenes");
  }

  function handleFillSampleBlogPost() {
    setSidebarTab("compose");
    setComposerMode("blog");
    setBlogTitle(STARTER_BLOG_EXAMPLE.title);
    setBlogCategory(STARTER_BLOG_EXAMPLE.category);
    setBlogContent(STARTER_BLOG_EXAMPLE.content);
    setFormat("Tutorial / Explainer");
    setTone("Warm & Narrative");
    setTargetDurationSeconds(60);
  }

  function handleCreateBlankScript() {
    const blank: VideoScript = {
      id: `script-${Date.now()}`,
      title: "Untitled Video Script",
      logline: "Write a one-sentence premise for your video.",
      format,
      tone,
      targetDurationSeconds,
      updatedAt: new Date().toISOString(),
      scenes: [
        {
          id: `scene-${Date.now()}-1`,
          sceneNumber: 1,
          label: "Hook",
          durationSeconds: 8,
          visualDirection: "Describe the opening visual frame.",
          cameraNote: "Medium Close-Up",
          spokenText: "Write your opening spoken line here.",
          onScreenText: "",
        },
      ],
    };
    setCustomConvertedText(null);
    setErrorMessage(null);
    upsertScript(blank);
    setActiveView("scenes");
  }

  async function handleGenerate(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (isGenerating) return;

    setErrorMessage(null);
    setPipelineStatus(null);
    setIsGenerating(true);

    try {
      if (composerMode === "blog" && autoPipelineYouTube) {
        setPipelineStatus("Step 1/3: Generating script from blog post...");
      }

      const res = await fetch("/api/scripts/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: composerMode,
          blogTitle: composerMode === "blog" ? blogTitle : undefined,
          blogCategory: composerMode === "blog" ? blogCategory : undefined,
          blogContent: composerMode === "blog" ? blogContent : undefined,
          topic: composerMode === "idea" ? topic : undefined,
          rawScript: composerMode === "raw" ? rawScriptInput : undefined,
          format,
          tone,
          targetDurationSeconds,
          audience,
          callToAction,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to generate script.");
      }

      const generatedScript: VideoScript = data.script;

      if (composerMode === "blog") {
        const postId = `post-${Date.now()}`;
        const newPost: BlogPostRecord = {
          id: postId,
          title: blogTitle.trim(),
          category: blogCategory.trim() || "PlayReadyLearn Blog",
          content: blogContent.trim(),
          createdAt: new Date().toISOString(),
          linkedScriptId: generatedScript.id,
        };
        setBlogPosts((prev) => [newPost, ...prev]);
        generatedScript.sourceBlogId = postId;
        generatedScript.sourceBlogTitle = newPost.title;
      }

      setCustomConvertedText(null);
      upsertScript(generatedScript);

      if (composerMode === "blog" && autoPipelineYouTube && ytConnected) {
        setPipelineStatus("Step 2/3: Generating YouTube title and chapters...");
        const metaRes = await fetch("/api/youtube/metadata", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ script: generatedScript }),
        });
        const metaData = await metaRes.json();
        const ytTitle = metaRes.ok
          ? metaData.title || generatedScript.title
          : generatedScript.title;
        const ytDescription = metaRes.ok
          ? metaData.description || generatedScript.logline
          : generatedScript.logline;
        const ytTags =
          metaRes.ok && Array.isArray(metaData.tags)
            ? metaData.tags
            : ["PlayReadyLearn"];

        setPipelineStatus("Step 3/3: Rendering storyboard video for YouTube...");
        const rendered = await renderScriptStoryboardVideo(generatedScript, {
          aspectRatio: format === "Short-Form Reel / TikTok" ? "9:16" : "16:9",
          compactTiming: true,
          onProgress: (pct) => {
            setPipelineStatus(`Step 3/3: Rendering storyboard video (${pct}%)...`);
          },
        });

        setPipelineStatus(null);
        const slug =
          ytTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "video";
        setStagedYouTubeVideo({
          blob: rendered.blob,
          url: rendered.url,
          fileName: `${slug}.webm`,
        });
        setStagedYouTubeMeta({
          title: ytTitle,
          description: ytDescription,
          tags: ytTags,
        });
        setPendingAutoUpload({
          script: generatedScript,
          blob: rendered.blob,
          url: rendered.url,
          fileName: `${slug}.webm`,
          title: ytTitle,
          description: ytDescription,
          tags: ytTags,
        });
        setActiveView("youtube");
      } else {
        setActiveView("scenes");
      }
    } catch (err) {
      setPipelineStatus(null);
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to generate script."
      );
    } finally {
      setIsGenerating(false);
    }
  }

  async function handleConfirmAutoUpload() {
    if (!pendingAutoUpload || isAutoUploading) return;
    setErrorMessage(null);
    setIsAutoUploading(true);

    try {
      const formData = new FormData();
      const slug =
        pendingAutoUpload.title.toLowerCase().replace(/[^a-z0-9]+/g, "-") ||
        "playreadylearn-video";
      formData.append("video", pendingAutoUpload.blob, `${slug}.webm`);
      formData.append("title", pendingAutoUpload.title.slice(0, 100));
      formData.append("description", pendingAutoUpload.description);
      formData.append("privacyStatus", "unlisted");
      formData.append("categoryId", "27");
      formData.append("tags", JSON.stringify(pendingAutoUpload.tags));
      formData.append(
        "srtCaptions",
        buildSrtContent(pendingAutoUpload.script.scenes)
      );

      const res = await fetch("/api/youtube/upload", {
        method: "POST",
        credentials: "include",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "YouTube upload failed.");
      }

      upsertScript({
        ...pendingAutoUpload.script,
        youtubeUpload: data as YouTubeUploadResult,
        updatedAt: new Date().toISOString(),
      });
      setPendingAutoUpload(null);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to upload to YouTube."
      );
      setPendingAutoUpload(null);
    } finally {
      setIsAutoUploading(false);
    }
  }

  async function handleRefine(
    instruction: string,
    targetSceneNumber?: number
  ) {
    if (!activeScript || !instruction.trim() || isRefining) return;
    setErrorMessage(null);
    setIsRefining(true);

    try {
      const res = await fetch("/api/scripts/refine", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          script: activeScript,
          instruction: instruction.trim(),
          targetSceneNumber,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to refine script.");
      }
      setCustomConvertedText(null);
      upsertScript(data.script);
      if (targetSceneNumber === undefined) {
        setRefineInstruction("");
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to refine script."
      );
    } finally {
      setIsRefining(false);
    }
  }

  async function handleAiScriptToText(
    style: "voiceover" | "teleprompter" | "summary_bullets"
  ) {
    if (!activeScript || isConvertingText) return;
    setErrorMessage(null);
    setIsConvertingText(true);

    try {
      const res = await fetch("/api/scripts/to-text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: activeScript.title,
          tone: activeScript.tone,
          scenes: activeScript.scenes,
          style,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to convert script to text.");
      }

      setCustomConvertedText(data.text);
      upsertScript({
        ...activeScript,
        polishedVoiceover: data.text,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to convert script to text."
      );
    } finally {
      setIsConvertingText(false);
    }
  }

  async function handleTestBlogWebhook() {
    if (isTestingHook) return;
    setErrorMessage(null);
    setIsTestingHook(true);
    setHookTestResult(null);

    const payloadTitle =
      blogTitle.trim() ||
      activeScript?.sourceBlogTitle ||
      STARTER_BLOG_EXAMPLE.title;
    const payloadContent = blogContent.trim() || STARTER_BLOG_EXAMPLE.content;

    try {
      const res = await fetch("/api/blog-to-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: payloadTitle,
          category: blogCategory.trim() || "PlayReadyLearn",
          content: payloadContent,
          format,
          tone,
          targetDurationSeconds,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Webhook test failed.");
      }
      setHookTestResult(JSON.stringify(data, null, 2));
      if (data.script) {
        upsertScript(data.script);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Webhook test failed."
      );
    } finally {
      setIsTestingHook(false);
    }
  }

  function handleSceneChange(index: number, updatedScene: ScriptScene) {
    if (!activeScript) return;
    const nextScenes = activeScript.scenes.map((s, i) =>
      i === index ? updatedScene : s
    );
    setCustomConvertedText(null);
    upsertScript({
      ...activeScript,
      scenes: nextScenes,
      polishedVoiceover: undefined,
      updatedAt: new Date().toISOString(),
    });
  }

  function handleAddScene() {
    if (!activeScript) return;
    const nextNum = activeScript.scenes.length + 1;
    const newScene: ScriptScene = {
      id: `scene-${Date.now()}-${nextNum}`,
      sceneNumber: nextNum,
      label: `Scene ${nextNum}`,
      durationSeconds: 10,
      visualDirection: "Describe the visual action or B-roll.",
      cameraNote: "Medium Shot",
      spokenText: "Add spoken narration for this beat.",
      onScreenText: "",
    };
    setCustomConvertedText(null);
    upsertScript({
      ...activeScript,
      scenes: [...activeScript.scenes, newScene],
      polishedVoiceover: undefined,
      updatedAt: new Date().toISOString(),
    });
  }

  function handleDeleteScene(index: number) {
    if (!activeScript || activeScript.scenes.length <= 1) return;
    const filtered = activeScript.scenes
      .filter((_, i) => i !== index)
      .map((s, idx) => ({ ...s, sceneNumber: idx + 1 }));
    setCustomConvertedText(null);
    upsertScript({
      ...activeScript,
      scenes: filtered,
      polishedVoiceover: undefined,
      updatedAt: new Date().toISOString(),
    });
  }

  function copyWithFeedback(key: string, content: string) {
    navigator.clipboard.writeText(content);
    setCopiedKey(key);
    setTimeout(() => {
      setCopiedKey((current) => (current === key ? null : current));
    }, 1800);
  }

  const sceneRanges = useMemo(
    () => (activeScript ? getSceneRanges(activeScript.scenes) : []),
    [activeScript]
  );

  const totalSceneDuration = useMemo(
    () =>
      sceneRanges.length > 0
        ? sceneRanges[sceneRanges.length - 1].endSec
        : 0,
    [sceneRanges]
  );

  const extractedRawText = useMemo(
    () =>
      activeScript
        ? extractVoiceoverText(activeScript.scenes, {
            includeHeaders,
            includePauseMarkers,
          })
        : "",
    [activeScript, includeHeaders, includePauseMarkers]
  );

  const activeVoiceoverText = customConvertedText ?? extractedRawText;
  const totalWords = useMemo(
    () =>
      customConvertedText !== null
        ? countWords(customConvertedText)
        : activeScript
          ? getTotalSpokenWords(activeScript.scenes)
          : 0,
    [activeScript, customConvertedText]
  );

  const estimatedSpeechSec = useMemo(() => {
    if (customConvertedText !== null) {
      return totalWords === 0
        ? 0
        : Math.max(1, Math.round((totalWords / wpm) * 60));
    }
    return activeScript ? getEstimatedSpeechSeconds(activeScript.scenes, wpm) : 0;
  }, [activeScript, customConvertedText, totalWords, wpm]);

  const srtOutput = useMemo(
    () => (activeScript ? buildSrtContent(activeScript.scenes) : ""),
    [activeScript]
  );

  const shotListOutput = useMemo(
    () => (activeScript ? buildShotListText(activeScript) : ""),
    [activeScript]
  );

  const originUrl =
    typeof window !== "undefined"
      ? window.location.origin
      : "https://your-studio-url";

  const playReadyLearnSnippet = `// Call this right after saving a new blog post on PlayReadyLearn
async function onBlogPostPublished(post: {
  title: string;
  content: string;
  category?: string;
}) {
  const response = await fetch("${originUrl}/api/blog-to-script", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title: post.title,
      content: post.content,
      category: post.category ?? "PlayReadyLearn",
      format: "Tutorial / Explainer",
      tone: "Warm & Narrative",
      targetDurationSeconds: 60,
    }),
  });

  if (!response.ok) {
    throw new Error("Failed to generate companion video script");
  }

  // Returns { script, voiceoverText, srtCaptions }
  return await response.json();
}`;

  function handleTopBarAction() {
    if (!activeScript) {
      handleLoadSample();
      return;
    }
    const slug = activeScript.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    downloadTextFile(
      `${slug || "video-script"}.md`,
      buildMarkdownScript(activeScript)
    );
  }

  const canSubmitComposer =
    composerMode === "blog"
      ? blogTitle.trim().length > 0 && blogContent.trim().length > 0
      : composerMode === "idea"
        ? topic.trim().length > 0
        : rawScriptInput.trim().length > 0;

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAFA] text-[#0F172A]">
      {/* Strict 3-zone Top Bar */}
      <header className="bg-white border-b border-zinc-200 sticky top-0 z-30">
        <div className="max-w-[1440px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveView("scenes");
            }}
            className="font-display text-lg font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0"
          >
            Cuepage
          </a>

          {/* Zone 2: 4 single-line nav links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-zinc-600">
            <button
              type="button"
              onClick={() => setActiveView("scenes")}
              className={`hover:text-[#0F172A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeView === "scenes" ? "text-[#0F172A] underline" : ""
              }`}
            >
              Scenes
            </button>
            <button
              type="button"
              onClick={() => setActiveView("text")}
              className={`hover:text-[#0F172A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeView === "text" ? "text-[#0F172A] underline" : ""
              }`}
            >
              Script-to-Text
            </button>
            <button
              type="button"
              onClick={() => setActiveView("teleprompter")}
              className={`hover:text-[#0F172A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeView === "teleprompter" ? "text-[#0F172A] underline" : ""
              }`}
            >
              Teleprompter
            </button>
            <button
              type="button"
              onClick={() => setActiveView("youtube")}
              className={`hover:text-[#0F172A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeView === "youtube" ? "text-[#0F172A] underline" : ""
              }`}
            >
              YouTube
            </button>
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleTopBarAction}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{activeScript ? "Export Script" : "Load Sample"}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main 1440px Studio Workspace */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-6 py-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Studio Panel: Blog Post / Idea / Rough Script + Saved Drafts */}
        <aside className="lg:col-span-4 bg-white border border-zinc-200 rounded-xl p-5 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div className="inline-flex p-1 bg-zinc-100 rounded-lg">
              <button
                type="button"
                onClick={() => setSidebarTab("compose")}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  sidebarTab === "compose"
                    ? "bg-white text-[#0F172A] shadow-xs"
                    : "text-zinc-600 hover:text-[#0F172A]"
                }`}
              >
                Create
              </button>
              <button
                type="button"
                onClick={() => setSidebarTab("drafts")}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  sidebarTab === "drafts"
                    ? "bg-white text-[#0F172A] shadow-xs"
                    : "text-zinc-600 hover:text-[#0F172A]"
                }`}
              >
                Posts & Drafts ({drafts.length})
              </button>
            </div>

            <button
              type="button"
              onClick={handleCreateBlankScript}
              className="text-xs font-medium text-zinc-600 hover:text-[#2563EB] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Blank Script
            </button>
          </div>

          {sidebarTab === "compose" ? (
            <form onSubmit={handleGenerate} className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-medium text-zinc-600">
                    Input Source
                  </span>
                  {composerMode === "blog" && (
                    <button
                      type="button"
                      onClick={handleFillSampleBlogPost}
                      className="text-xs font-medium text-[#2563EB] hover:underline cursor-pointer"
                    >
                      Fill Example Post
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-1 p-1 bg-zinc-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setComposerMode("blog")}
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      composerMode === "blog"
                        ? "bg-white text-[#0F172A] shadow-xs"
                        : "text-zinc-600 hover:text-[#0F172A]"
                    }`}
                  >
                    Blog Post
                  </button>
                  <button
                    type="button"
                    onClick={() => setComposerMode("idea")}
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      composerMode === "idea"
                        ? "bg-white text-[#0F172A] shadow-xs"
                        : "text-zinc-600 hover:text-[#0F172A]"
                    }`}
                  >
                    From Idea
                  </button>
                  <button
                    type="button"
                    onClick={() => setComposerMode("raw")}
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      composerMode === "raw"
                        ? "bg-white text-[#0F172A] shadow-xs"
                        : "text-zinc-600 hover:text-[#0F172A]"
                    }`}
                  >
                    Rough Notes
                  </button>
                </div>
              </div>

              {composerMode === "blog" && (
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="blog-title-input"
                      className="block text-xs font-medium text-zinc-700 mb-1"
                    >
                      PlayReadyLearn Blog Post Title
                    </label>
                    <input
                      id="blog-title-input"
                      type="text"
                      value={blogTitle}
                      onChange={(e) => setBlogTitle(e.target.value)}
                      placeholder="e.g., 5 Playful Phonics Routines at Home"
                      className="w-full text-sm text-[#0F172A] bg-zinc-50/70 border border-zinc-200 rounded-md px-3 py-2 placeholder:text-zinc-400 focus:bg-white focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="blog-category-input"
                      className="block text-xs font-medium text-zinc-700 mb-1"
                    >
                      Category / Age Group (Optional)
                    </label>
                    <input
                      id="blog-category-input"
                      type="text"
                      value={blogCategory}
                      onChange={(e) => setBlogCategory(e.target.value)}
                      placeholder="e.g., Early Literacy · Ages 4–6"
                      className="w-full text-xs text-[#0F172A] bg-zinc-50/70 border border-zinc-200 rounded-md px-3 py-2 placeholder:text-zinc-400 focus:bg-white focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="blog-content-input"
                      className="block text-xs font-medium text-zinc-700 mb-1"
                    >
                      Blog Post Content
                    </label>
                    <textarea
                      id="blog-content-input"
                      rows={6}
                      value={blogContent}
                      onChange={(e) => setBlogContent(e.target.value)}
                      placeholder="Write or paste your PlayReadyLearn blog article here. Publishing saves the post and generates a companion video script + voiceover text automatically..."
                      className="w-full text-sm leading-relaxed text-[#0F172A] bg-zinc-50/70 border border-zinc-200 rounded-lg px-3 py-2.5 placeholder:text-zinc-400 focus:bg-white focus:border-[#2563EB] focus:outline-none resize-y"
                    />
                  </div>
                </div>
              )}

              {composerMode === "idea" && (
                <div>
                  <label
                    htmlFor="topic-input"
                    className="block text-xs font-medium text-zinc-700 mb-1.5"
                  >
                    Video Topic or Concept
                  </label>
                  <textarea
                    id="topic-input"
                    rows={4}
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    placeholder="Describe what your video is about, key points to hit, or the main takeaway..."
                    className="w-full text-sm leading-relaxed text-[#0F172A] bg-zinc-50/70 border border-zinc-200 rounded-lg px-3 py-2.5 placeholder:text-zinc-400 focus:bg-white focus:border-[#2563EB] focus:outline-none resize-y"
                  />
                </div>
              )}

              {composerMode === "raw" && (
                <div>
                  <label
                    htmlFor="raw-script-input"
                    className="block text-xs font-medium text-zinc-700 mb-1.5"
                  >
                    Paste Rough Script, Outline, or Notes
                  </label>
                  <textarea
                    id="raw-script-input"
                    rows={5}
                    value={rawScriptInput}
                    onChange={(e) => setRawScriptInput(e.target.value)}
                    placeholder="Paste messy notes, a rough draft, or raw talking points. AI will structure it into timed scenes and clean voiceover text..."
                    className="w-full text-sm leading-relaxed text-[#0F172A] bg-zinc-50/70 border border-zinc-200 rounded-lg px-3 py-2.5 placeholder:text-zinc-400 focus:bg-white focus:border-[#2563EB] focus:outline-none resize-y"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="format-select"
                    className="block text-xs font-medium text-zinc-700 mb-1.5"
                  >
                    Format
                  </label>
                  <select
                    id="format-select"
                    value={format}
                    onChange={(e) => setFormat(e.target.value as VideoFormat)}
                    className="w-full text-xs text-[#0F172A] bg-white border border-zinc-200 rounded-md px-2.5 py-2 focus:border-[#2563EB] focus:outline-none"
                  >
                    {FORMAT_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="tone-select"
                    className="block text-xs font-medium text-zinc-700 mb-1.5"
                  >
                    Tone
                  </label>
                  <select
                    id="tone-select"
                    value={tone}
                    onChange={(e) => setTone(e.target.value as ScriptTone)}
                    className="w-full text-xs text-[#0F172A] bg-white border border-zinc-200 rounded-md px-2.5 py-2 focus:border-[#2563EB] focus:outline-none"
                  >
                    {TONE_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-medium text-zinc-700">
                    Target Length
                  </span>
                  <span className="font-mono text-xs text-zinc-500 tabular-nums">
                    {formatMmSs(targetDurationSeconds)}
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {DURATION_PRESETS.map((preset) => (
                    <button
                      key={preset.seconds}
                      type="button"
                      onClick={() => setTargetDurationSeconds(preset.seconds)}
                      className={`py-1.5 text-xs font-mono tabular-nums rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                        targetDurationSeconds === preset.seconds
                          ? "bg-[#2563EB] text-white border-[#2563EB]"
                          : "bg-white text-zinc-700 border-zinc-200 hover:border-zinc-300"
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              {composerMode !== "raw" && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label
                      htmlFor="audience-input"
                      className="block text-xs font-medium text-zinc-600 mb-1"
                    >
                      Audience (Optional)
                    </label>
                    <input
                      id="audience-input"
                      type="text"
                      value={audience}
                      onChange={(e) => setAudience(e.target.value)}
                      placeholder="e.g., Parents & educators"
                      className="w-full text-xs text-[#0F172A] bg-zinc-50/70 border border-zinc-200 rounded-md px-2.5 py-1.5 placeholder:text-zinc-400 focus:bg-white focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cta-input"
                      className="block text-xs font-medium text-zinc-600 mb-1"
                    >
                      Call to Action (Optional)
                    </label>
                    <input
                      id="cta-input"
                      type="text"
                      value={callToAction}
                      onChange={(e) => setCallToAction(e.target.value)}
                      placeholder="e.g., Read on PlayReadyLearn"
                      className="w-full text-xs text-[#0F172A] bg-zinc-50/70 border border-zinc-200 rounded-md px-2.5 py-1.5 placeholder:text-zinc-400 focus:bg-white focus:border-[#2563EB] focus:outline-none"
                    />
                  </div>
                </div>
              )}

              {composerMode === "blog" && (
                <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-3 space-y-1.5">
                  <label className="flex items-start gap-2.5 text-xs text-zinc-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoPipelineYouTube}
                      disabled={!ytConnected}
                      onChange={(e) => setAutoPipelineYouTube(e.target.checked)}
                      className="mt-0.5 accent-[#2563EB]"
                    />
                    <span>
                      Auto-render storyboard video &amp; stage YouTube upload after creating post
                    </span>
                  </label>
                  {!ytConnected && (
                    <div className="pl-6 text-xs text-zinc-500">
                      <button
                        type="button"
                        onClick={() => setActiveView("youtube")}
                        className="text-[#2563EB] hover:underline cursor-pointer"
                      >
                        Connect YouTube channel
                      </button>{" "}
                      to enable automatic YouTube staging.
                    </div>
                  )}
                </div>
              )}

              <button
                type="submit"
                disabled={isGenerating || !canSubmitComposer}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
              >
                {isGenerating ? (
                  <>
                    <Loader2
                      className="w-4 h-4 animate-spin"
                      aria-hidden="true"
                    />
                    <span>
                      {pipelineStatus ||
                        (composerMode === "blog"
                          ? "Saving Post & Writing Script..."
                          : "Writing Script...")}
                    </span>
                  </>
                ) : (
                  <>
                    <Wand2 className="w-4 h-4" aria-hidden="true" />
                    <span>
                      {composerMode === "blog"
                        ? "Create Post & Generate Script"
                        : composerMode === "idea"
                          ? "Generate Script"
                          : "Convert & Structure Script"}
                    </span>
                  </>
                )}
              </button>
            </form>
          ) : (
            <div className="space-y-5">
              {blogPosts.length > 0 && (
                <div className="space-y-2">
                  <h3 className="text-xs font-medium text-zinc-500">
                    Blog Posts Created ({blogPosts.length})
                  </h3>
                  <div className="divide-y divide-zinc-200 border-t border-b border-zinc-200">
                    {blogPosts.map((post) => {
                      const linked = drafts.find(
                        (d) => d.id === post.linkedScriptId
                      );
                      return (
                        <div key={post.id} className="py-2.5 space-y-1">
                          <div className="text-xs font-medium text-[#0F172A] truncate">
                            {post.title}
                          </div>
                          <div className="flex items-center justify-between gap-2 text-xs text-zinc-500">
                            <span className="truncate">{post.category}</span>
                            {linked && (
                              <button
                                type="button"
                                onClick={() => {
                                  handleSelectDraft(linked);
                                  setActiveView("scenes");
                                }}
                                className="text-[#2563EB] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                Open Script
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {drafts.length === 0 ? (
                <div className="py-10 text-center space-y-3">
                  <p className="text-sm text-zinc-600">
                    Created blog posts and generated video scripts are saved locally here.
                  </p>
                  <button
                    type="button"
                    onClick={handleLoadSample}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#2563EB] border border-[#2563EB]/30 hover:bg-[#2563EB]/5 rounded-md transition-colors cursor-pointer"
                  >
                    <span>Load Sample Script</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  <h3 className="text-xs font-medium text-zinc-500">
                    Generated Scripts ({drafts.length})
                  </h3>
                  <div className="divide-y divide-zinc-200">
                    {drafts.map((draft) => {
                      const isSelected = activeScript?.id === draft.id;
                      const dur = draft.scenes.reduce(
                        (sum, s) => sum + (Number(s.durationSeconds) || 0),
                        0
                      );
                      return (
                        <div
                          key={draft.id}
                          className="py-3 first:pt-1 flex items-start justify-between gap-3"
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectDraft(draft)}
                            className="text-left min-w-0 flex-1 group cursor-pointer"
                          >
                            <div
                              className={`text-sm font-medium truncate transition-colors ${
                                isSelected
                                  ? "text-[#2563EB]"
                                  : "text-[#0F172A] group-hover:text-[#2563EB]"
                              }`}
                            >
                              {draft.title}
                            </div>
                            <div className="mt-1 flex items-center gap-1.5 text-xs text-zinc-500 tabular-nums">
                              <span>{draft.scenes.length} scenes</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono">
                                {formatMmSs(dur)}
                              </span>
                              {draft.youtubeUpload && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-emerald-700">
                                    On YouTube
                                  </span>
                                </>
                              )}
                            </div>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDeleteDraft(draft.id)}
                            aria-label={`Delete ${draft.title}`}
                            className="p-1.5 text-zinc-400 hover:text-red-600 rounded-md transition-colors shrink-0 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </aside>

        {/* Right Main Canvas */}
        <section className="lg:col-span-8 bg-white border border-zinc-200 rounded-xl p-6 min-h-[600px]">
          {errorMessage && (
            <div
              role="alert"
              className="mb-5 flex items-start justify-between gap-3 bg-red-50 border border-red-200 text-red-800 rounded-lg px-4 py-3 text-sm"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle
                  className="w-4 h-4 mt-0.5 shrink-0 text-red-600"
                  aria-hidden="true"
                />
                <span>{errorMessage}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                className="text-xs font-medium text-red-700 hover:text-red-900 whitespace-nowrap cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {activeView === "integration" ? (
            <div className="space-y-6 max-w-3xl">
              <div className="space-y-2 pb-4 border-b border-zinc-200">
                <p className="text-xs font-medium text-[#2563EB]">
                  PlayReadyLearn Blog-to-Video Automation
                </p>
                <h1 className="font-display text-2xl font-bold tracking-tight text-[#0F172A] [text-wrap:balance]">
                  Auto-generate video scripts whenever a PlayReadyLearn blog post is created.
                </h1>
                <p className="text-sm leading-relaxed text-zinc-600">
                  Call the endpoint below right after your PlayReadyLearn CMS saves a new blog post. It returns the structured scenes, clean voiceover text, and ready-to-upload SRT captions in one response.
                </p>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-medium text-zinc-700">
                    Post-Publish Webhook Endpoint
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      copyWithFeedback(
                        "endpoint",
                        `${originUrl}/api/blog-to-script`
                      )
                    }
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-600 hover:text-[#2563EB] cursor-pointer"
                  >
                    {copiedKey === "endpoint" ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Copied URL</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy URL</span>
                      </>
                    )}
                  </button>
                </div>
                <div className="font-mono text-xs text-[#0F172A] bg-zinc-50 border border-zinc-200 rounded-md px-3.5 py-2.5 overflow-x-auto">
                  POST {originUrl}/api/blog-to-script
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-medium text-zinc-700">
                    Drop-In PlayReadyLearn Publish Handler (TypeScript / JS)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      copyWithFeedback("snippet", playReadyLearnSnippet)
                    }
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-600 hover:text-[#2563EB] cursor-pointer"
                  >
                    {copiedKey === "snippet" ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Copied Snippet</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy Snippet</span>
                      </>
                    )}
                  </button>
                </div>
                <pre className="font-mono text-xs leading-relaxed text-[#0F172A] bg-zinc-50 border border-zinc-200 rounded-lg p-4 overflow-x-auto">
                  {playReadyLearnSnippet}
                </pre>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  disabled={isTestingHook}
                  onClick={handleTestBlogWebhook}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  {isTestingHook ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Running Blog-to-Script Hook...</span>
                    </>
                  ) : (
                    <>
                      <Code2 className="w-3.5 h-3.5" />
                      <span>Test Hook with Sample Blog Post</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView("scenes")}
                  className="px-3.5 py-2 text-xs font-medium text-zinc-700 border border-zinc-200 hover:border-zinc-300 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  Back to Script Editor
                </button>
              </div>

              {hookTestResult && (
                <div className="space-y-2">
                  <div className="text-xs font-medium text-zinc-700">
                    Live Response Payload (also loaded into Script Editor):
                  </div>
                  <pre className="font-mono text-xs leading-relaxed text-[#0F172A] bg-zinc-50 border border-zinc-200 rounded-lg p-4 overflow-x-auto max-h-72 overflow-y-auto">
                    {hookTestResult}
                  </pre>
                </div>
              )}
            </div>
          ) : activeView === "youtube" && !activeScript ? (
            <div className="py-8 max-w-xl space-y-5">
              <div className="space-y-2">
                <p className="text-xs font-medium text-[#2563EB]">
                  YouTube Auto-Publish
                </p>
                <h1 className="font-display text-2xl font-bold tracking-tight text-[#0F172A] [text-wrap:balance]">
                  Generate or open a script first to render and upload to youtube.com.
                </h1>
                <p className="text-sm text-zinc-600 leading-relaxed">
                  Create a PlayReadyLearn blog post on the left (or open the sample script), and you can connect your YouTube channel, render a captioned video, and upload directly to YouTube.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    handleLoadSample();
                    setActiveView("youtube");
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Film className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Load Sample Script &amp; Open YouTube Setup</span>
                </button>
              </div>
            </div>
          ) : !activeScript ? (
            <div className="py-8 max-w-2xl space-y-8">
              <div className="space-y-3">
                <p className="text-xs font-medium text-[#2563EB]">
                  PlayReadyLearn Script &amp; YouTube Studio
                </p>
                <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#0F172A] [text-wrap:balance]">
                  Turn a blog post into a video script, clean spoken text, and a ready-to-upload YouTube video.
                </h1>
                <p className="text-[15px] leading-relaxed text-zinc-600 max-w-xl">
                  Write or paste your PlayReadyLearn blog post on the left to generate timed scenes, voiceover prose, teleprompter copy, SRT captions, and upload directly to youtube.com.
                </p>
              </div>

              <div className="space-y-3">
                <h2 className="font-display text-sm font-semibold text-[#0F172A]">
                  Quick Starter Prompts
                </h2>
                <div className="divide-y divide-zinc-200 border-t border-b border-zinc-200">
                  <button
                    type="button"
                    onClick={handleFillSampleBlogPost}
                    className="w-full py-3.5 flex items-center justify-between gap-4 text-left group cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[#0F172A] group-hover:text-[#2563EB] transition-colors">
                        Blog Post: {STARTER_BLOG_EXAMPLE.title}
                      </div>
                      <p className="text-xs text-zinc-500 mt-0.5 line-clamp-1">
                        {STARTER_BLOG_EXAMPLE.category} · Fills full blog post ready to generate
                      </p>
                    </div>
                    <span className="font-mono text-xs text-zinc-500 tabular-nums whitespace-nowrap shrink-0">
                      Blog Post · 01:00
                    </span>
                  </button>

                  {STARTER_BRIEFS.map((brief) => (
                    <button
                      key={brief.title}
                      type="button"
                      onClick={() => {
                        setSidebarTab("compose");
                        setComposerMode("idea");
                        setTopic(brief.topic);
                        setFormat(brief.format);
                        setTone(brief.tone);
                        setTargetDurationSeconds(brief.seconds);
                      }}
                      className="w-full py-3.5 flex items-center justify-between gap-4 text-left group cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-[#0F172A] group-hover:text-[#2563EB] transition-colors">
                          {brief.title}
                        </div>
                        <p className="text-xs text-zinc-500 mt-0.5 line-clamp-1">
                          {brief.topic}
                        </p>
                      </div>
                      <span className="font-mono text-xs text-zinc-500 tabular-nums whitespace-nowrap shrink-0">
                        {brief.format} · {formatMmSs(brief.seconds)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleLoadSample}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Film className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Open Sample Script</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView("integration")}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-zinc-700 hover:text-[#0F172A] border border-zinc-200 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>PlayReadyLearn Integration</span>
                </button>
                <button
                  type="button"
                  onClick={handleCreateBlankScript}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-zinc-700 hover:text-[#0F172A] border border-zinc-200 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Start Blank Script</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Script Title & Unboxed Metadata */}
              <div className="space-y-2 pb-5 border-b border-zinc-200">
                <input
                  type="text"
                  value={activeScript.title}
                  onChange={(e) =>
                    upsertScript({
                      ...activeScript,
                      title: e.target.value,
                      updatedAt: new Date().toISOString(),
                    })
                  }
                  aria-label="Script title"
                  className="w-full font-display text-2xl font-bold tracking-tight text-[#0F172A] bg-transparent border-b border-transparent hover:border-zinc-200 focus:border-[#2563EB] focus:outline-none pb-1"
                />
                <input
                  type="text"
                  value={activeScript.logline}
                  onChange={(e) =>
                    upsertScript({
                      ...activeScript,
                      logline: e.target.value,
                      updatedAt: new Date().toISOString(),
                    })
                  }
                  placeholder="Add a one-line premise..."
                  aria-label="Script logline"
                  className="w-full text-sm text-zinc-600 bg-transparent border-b border-transparent hover:border-zinc-200 focus:border-[#2563EB] focus:outline-none pb-1"
                />
                <div className="pt-1 flex flex-wrap items-center gap-2 text-xs text-zinc-500 tabular-nums">
                  {activeScript.sourceBlogTitle && (
                    <>
                      <span>From post: {activeScript.sourceBlogTitle}</span>
                      <span aria-hidden="true">·</span>
                    </>
                  )}
                  <span>{activeScript.scenes.length} scenes</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">
                    {formatMmSs(totalSceneDuration)} script
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">
                    {formatMmSs(estimatedSpeechSec)} est. speech
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{totalWords} words</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeScript.format}</span>
                  {activeScript.youtubeUpload && (
                    <>
                      <span aria-hidden="true">·</span>
                      <a
                        href={activeScript.youtubeUpload.watchUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[#2563EB] hover:underline"
                      >
                        <span>Watch on YouTube</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </>
                  )}
                </div>
              </div>

              {/* AI Global Refine Bar */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleRefine(refineInstruction);
                }}
                className="flex flex-col xl:flex-row xl:items-center gap-2.5 bg-zinc-50 border border-zinc-200 rounded-lg p-2.5"
              >
                <div className="flex-1 flex items-center gap-2">
                  <Sparkles
                    className="w-4 h-4 text-[#2563EB] ml-1.5 shrink-0"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={refineInstruction}
                    onChange={(e) => setRefineInstruction(e.target.value)}
                    placeholder="Ask AI to revise the whole script (e.g., Tighten pacing to 45s, make the intro bolder)..."
                    className="w-full text-sm bg-transparent text-[#0F172A] placeholder:text-zinc-400 focus:outline-none"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={isRefining}
                    onClick={() =>
                      handleRefine(
                        "Make the opening hook much sharper and higher-retention."
                      )
                    }
                    className="px-2.5 py-1.5 text-xs font-medium text-zinc-700 bg-white border border-zinc-200 hover:border-zinc-300 rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    Punchier Hook
                  </button>
                  <button
                    type="button"
                    disabled={isRefining}
                    onClick={() =>
                      handleRefine(
                        "Tighten and shorten spoken lines by ~20% without losing key meaning."
                      )
                    }
                    className="px-2.5 py-1.5 text-xs font-medium text-zinc-700 bg-white border border-zinc-200 hover:border-zinc-300 rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    Tighten 20%
                  </button>
                  <button
                    type="submit"
                    disabled={isRefining || !refineInstruction.trim()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {isRefining ? (
                      <>
                        <Loader2
                          className="w-3.5 h-3.5 animate-spin"
                          aria-hidden="true"
                        />
                        <span>Revising...</span>
                      </>
                    ) : (
                      <span>Apply Revision</span>
                    )}
                  </button>
                </div>
              </form>

              {/* Workspace View Tabs */}
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-200">
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      { id: "scenes", label: "Scene Script" },
                      { id: "text", label: "Script-to-Text" },
                      { id: "teleprompter", label: "Teleprompter" },
                      { id: "captions", label: "Captions & Shots" },
                      { id: "youtube", label: "YouTube Publish" },
                      { id: "integration", label: "PlayReadyLearn Hook" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveView(tab.id)}
                      className={`px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        activeView === tab.id
                          ? "border-[#2563EB] text-[#2563EB]"
                          : "border-transparent text-zinc-600 hover:text-[#0F172A]"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* View 1: Scene-by-Scene Script Editor */}
              {activeView === "scenes" && (
                <div>
                  <div className="divide-y divide-zinc-200">
                    {sceneRanges.map(({ scene, startSec, endSec }, index) => (
                      <SceneRow
                        key={scene.id}
                        scene={scene}
                        startSec={startSec}
                        endSec={endSec}
                        canDelete={activeScript.scenes.length > 1}
                        isRefining={isRefining}
                        onChange={(updated) => handleSceneChange(index, updated)}
                        onDelete={() => handleDeleteScene(index)}
                        onRefineScene={(sceneNumber, instruction) =>
                          handleRefine(instruction, sceneNumber)
                        }
                      />
                    ))}
                  </div>

                  <div className="pt-4 border-t border-zinc-200">
                    <button
                      type="button"
                      onClick={handleAddScene}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-zinc-700 hover:text-[#0F172A] border border-zinc-200 hover:border-zinc-300 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Add Scene</span>
                    </button>
                  </div>
                </div>
              )}

              {/* View 2: Script-to-Text Converter */}
              {activeView === "text" && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-zinc-200">
                    <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-600">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={includeHeaders}
                          disabled={customConvertedText !== null}
                          onChange={(e) => setIncludeHeaders(e.target.checked)}
                          className="accent-[#2563EB]"
                        />
                        <span>Include Section Labels</span>
                      </label>

                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={includePauseMarkers}
                          disabled={customConvertedText !== null}
                          onChange={(e) =>
                            setIncludePauseMarkers(e.target.checked)
                          }
                          className="accent-[#2563EB]"
                        />
                        <span>Pause Markers</span>
                      </label>

                      <label className="inline-flex items-center gap-2">
                        <span>Pace</span>
                        <select
                          value={wpm}
                          onChange={(e) => setWpm(Number(e.target.value))}
                          className="font-mono text-xs bg-white border border-zinc-200 rounded px-2 py-1 text-[#0F172A]"
                        >
                          <option value={130}>130 WPM (Slow)</option>
                          <option value={145}>145 WPM (Natural)</option>
                          <option value={165}>165 WPM (Brisk)</option>
                        </select>
                      </label>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          copyWithFeedback("voiceover", activeVoiceoverText)
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 border border-zinc-200 hover:border-zinc-300 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                      >
                        {copiedKey === "voiceover" ? (
                          <>
                            <Check
                              className="w-3.5 h-3.5 text-emerald-600"
                              aria-hidden="true"
                            />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Copy Text</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          downloadTextFile(
                            `${activeScript.title
                              .toLowerCase()
                              .replace(/[^a-z0-9]+/g, "-")}-voiceover.txt`,
                            activeVoiceoverText
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-md transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Download .txt</span>
                      </button>
                    </div>
                  </div>

                  {/* AI Script-to-Text Polish Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-zinc-50 border border-zinc-200 rounded-lg px-3.5 py-2.5">
                    <div className="text-xs text-zinc-600">
                      {customConvertedText !== null
                        ? "Showing AI-smoothed spoken text (editable below)."
                        : "Showing exact spoken lines extracted from your scenes."}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isConvertingText}
                        onClick={() => handleAiScriptToText("voiceover")}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 bg-white border border-zinc-200 hover:border-[#2563EB]/40 hover:text-[#2563EB] rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        {isConvertingText ? (
                          <Loader2
                            className="w-3.5 h-3.5 animate-spin"
                            aria-hidden="true"
                          />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>AI Smooth Transitions</span>
                      </button>

                      <button
                        type="button"
                        disabled={isConvertingText}
                        onClick={() => handleAiScriptToText("teleprompter")}
                        className="px-3 py-1.5 text-xs font-medium text-zinc-700 bg-white border border-zinc-200 hover:border-[#2563EB]/40 hover:text-[#2563EB] rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        Format for Teleprompter
                      </button>

                      <button
                        type="button"
                        disabled={isConvertingText}
                        onClick={() => handleAiScriptToText("summary_bullets")}
                        className="px-3 py-1.5 text-xs font-medium text-zinc-700 bg-white border border-zinc-200 hover:border-[#2563EB]/40 hover:text-[#2563EB] rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        Distill Talking Points
                      </button>

                      {customConvertedText !== null && (
                        <button
                          type="button"
                          onClick={() => setCustomConvertedText(null)}
                          className="px-2.5 py-1.5 text-xs font-medium text-zinc-500 hover:text-[#0F172A] whitespace-nowrap cursor-pointer"
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  </div>

                  <textarea
                    rows={14}
                    value={activeVoiceoverText}
                    onChange={(e) => setCustomConvertedText(e.target.value)}
                    aria-label="Converted spoken script text"
                    className="w-full text-[15px] leading-[1.7] text-[#0F172A] bg-white border border-zinc-200 rounded-lg p-5 focus:border-[#2563EB] focus:outline-none resize-y"
                  />

                  <div className="flex items-center justify-between text-xs text-zinc-500 tabular-nums">
                    <span>
                      {totalWords} words · {formatMmSs(estimatedSpeechSec)}{" "}
                      estimated read time at {wpm} WPM
                    </span>
                  </div>
                </div>
              )}

              {/* View 3: Live Teleprompter */}
              {activeView === "teleprompter" && (
                <TeleprompterView text={activeVoiceoverText} />
              )}

              {/* View 4: Captions (.SRT) & Shot List */}
              {activeView === "captions" && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-zinc-200">
                    <div className="inline-flex p-1 bg-zinc-100 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setCaptionMode("srt")}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                          captionMode === "srt"
                            ? "bg-white text-[#0F172A] shadow-xs"
                            : "text-zinc-600 hover:text-[#0F172A]"
                        }`}
                      >
                        Subtitles (.SRT)
                      </button>
                      <button
                        type="button"
                        onClick={() => setCaptionMode("shots")}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                          captionMode === "shots"
                            ? "bg-white text-[#0F172A] shadow-xs"
                            : "text-zinc-600 hover:text-[#0F172A]"
                        }`}
                      >
                        Shot List Text
                      </button>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          copyWithFeedback(
                            captionMode,
                            captionMode === "srt" ? srtOutput : shotListOutput
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 border border-zinc-200 hover:border-zinc-300 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                      >
                        {copiedKey === captionMode ? (
                          <>
                            <Check
                              className="w-3.5 h-3.5 text-emerald-600"
                              aria-hidden="true"
                            />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          downloadTextFile(
                            captionMode === "srt"
                              ? "captions.srt"
                              : "shot-list.txt",
                            captionMode === "srt" ? srtOutput : shotListOutput
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-md transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {captionMode === "srt"
                            ? "Download .srt"
                            : "Download .txt"}
                        </span>
                      </button>
                    </div>
                  </div>

                  <pre className="w-full font-mono text-xs leading-relaxed text-[#0F172A] bg-zinc-50 border border-zinc-200 rounded-lg p-5 overflow-x-auto whitespace-pre-wrap max-h-[460px] overflow-y-auto tabular-nums">
                    {captionMode === "srt" ? srtOutput : shotListOutput}
                  </pre>
                </div>
              )}

              {/* View 5: YouTube Publish */}
              {activeView === "youtube" && (
                <YouTubePublishView
                  script={activeScript}
                  connected={ytConnected}
                  configured={ytConfigured}
                  channel={ytChannel}
                  preRenderedVideo={stagedYouTubeVideo}
                  preGeneratedMetadata={stagedYouTubeMeta}
                  onAuthChange={refreshYouTubeStatus}
                  onUploadComplete={(result) => {
                    upsertScript({
                      ...activeScript,
                      youtubeUpload: result,
                      updatedAt: new Date().toISOString(),
                    });
                  }}
                />
              )}
            </div>
          )}
        </section>
      </main>

      {/* Auto-Pipeline YouTube Confirmation Dialog */}
      {pendingAutoUpload && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="auto-yt-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
        >
          <div className="bg-white border border-zinc-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <h3
              id="auto-yt-confirm-title"
              className="font-display text-lg font-bold text-[#0F172A]"
            >
              Ready to Upload to YouTube
            </h3>
            <p className="text-sm text-zinc-600 leading-relaxed">
              Your blog post script and storyboard video (
              {(pendingAutoUpload.blob.size / (1024 * 1024)).toFixed(2)} MB) are
              ready. Confirm to upload as <strong>Unlisted</strong> to{" "}
              <strong>{ytChannel?.title || "your YouTube channel"}</strong> with
              synced captions.
            </p>
            <div className="text-xs text-zinc-600 bg-zinc-50 border border-zinc-200 rounded-md px-3 py-2 space-y-1">
              <div>
                <span className="font-medium text-[#0F172A]">Title:</span>{" "}
                {pendingAutoUpload.title}
              </div>
              <div className="line-clamp-2">
                <span className="font-medium text-[#0F172A]">Description:</span>{" "}
                {pendingAutoUpload.description}
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={isAutoUploading}
                onClick={() => setPendingAutoUpload(null)}
                className="px-4 py-2 text-xs font-medium text-zinc-700 border border-zinc-200 hover:border-zinc-300 rounded-md cursor-pointer"
              >
                Review Manually
              </button>
              <button
                type="button"
                disabled={isAutoUploading}
                onClick={handleConfirmAutoUpload}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 rounded-md cursor-pointer"
              >
                {isAutoUploading ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Uploading...</span>
                  </>
                ) : (
                  <span>Confirm &amp; Upload to YouTube</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
