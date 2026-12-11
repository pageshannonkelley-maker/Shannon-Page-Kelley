import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  ExternalLink,
  Film,
  Loader2,
  LogOut,
  Sparkles,
  Upload,
  Video,
} from "lucide-react";
import type {
  VideoScript,
  YouTubeChannelInfo,
  YouTubeMetadata,
  YouTubePrivacyStatus,
  YouTubeUploadResult,
} from "../types/script.ts";
import { renderScriptStoryboardVideo } from "../utils/videoRenderer.ts";
import { buildSrtContent, formatMmSs } from "../utils/scriptFormats.ts";

interface YouTubePublishViewProps {
  script: VideoScript;
  connected: boolean;
  configured: boolean;
  channel: YouTubeChannelInfo | null;
  preRenderedVideo?: { blob: Blob; url: string; fileName: string } | null;
  preGeneratedMetadata?: {
    title: string;
    description: string;
    tags: string[];
  } | null;
  onAuthChange: () => Promise<void>;
  onUploadComplete: (result: YouTubeUploadResult) => void;
}

export function YouTubePublishView({
  script,
  connected,
  configured,
  channel,
  preRenderedVideo,
  preGeneratedMetadata,
  onAuthChange,
  onUploadComplete,
}: YouTubePublishViewProps) {
  const [connecting, setConnecting] = useState(false);
  const [oauthError, setOauthError] = useState<string | null>(null);

  // Video asset state
  const [aspectRatio, setAspectRatio] = useState<"16:9" | "9:16">(
    script.format === "Short-Form Reel / TikTok" ? "9:16" : "16:9"
  );
  const [compactTiming, setCompactTiming] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderLabel, setRenderLabel] = useState("");
  const [videoBlob, setVideoBlob] = useState<Blob | null>(
    preRenderedVideo?.blob ?? null
  );
  const [videoUrl, setVideoUrl] = useState<string | null>(
    preRenderedVideo?.url ?? null
  );
  const [videoFileName, setVideoFileName] = useState<string>(
    preRenderedVideo?.fileName ?? "storyboard.webm"
  );

  // YouTube metadata state
  const [metadata, setMetadata] = useState<YouTubeMetadata>(() => ({
    title: (preGeneratedMetadata?.title || script.title).slice(0, 100),
    description:
      preGeneratedMetadata?.description ||
      `${script.logline}\n\nPublished with PlayReadyLearn`,
    tags: preGeneratedMetadata?.tags ?? ["PlayReadyLearn", "Education"],
    privacyStatus: "unlisted",
    categoryId: "27",
  }));
  const [tagsInput, setTagsInput] = useState(
    (preGeneratedMetadata?.tags ?? ["PlayReadyLearn", "Education"]).join(", ")
  );
  const [includeCaptions, setIncludeCaptions] = useState(true);
  const [generatingMeta, setGeneratingMeta] = useState(false);

  // Upload confirmation & progress
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setMetadata((prev) => ({
      ...prev,
      title: script.title.slice(0, 100),
    }));
  }, [script.id, script.title]);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === "OAUTH_AUTH_SUCCESS") {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setOauthError(null);
        onAuthChange();
      } else if (event.data?.type === "OAUTH_AUTH_ERROR") {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setOauthError(event.data.error || "YouTube sign-in failed.");
      }
    };
    window.addEventListener("message", handleMessage);
    return () => {
      window.removeEventListener("message", handleMessage);
      stopPolling();
    };
  }, [onAuthChange]);

  async function handleConnectYouTube() {
    setOauthError(null);
    setConnecting(true);
    try {
      const response = await fetch("/api/youtube/auth/url", {
        credentials: "include",
      });
      const data = await response.json();
      if (!response.ok || !data.url) {
        throw new Error(data.error || "Failed to start YouTube sign-in.");
      }

      const popup = window.open(
        data.url,
        "youtube_oauth_popup",
        "width=600,height=700"
      );
      if (!popup) {
        setConnecting(false);
        setOauthError("Please allow popups for this site to connect YouTube.");
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        await onAuthChange();
      }, 500);
    } catch (err) {
      setConnecting(false);
      setOauthError(
        err instanceof Error ? err.message : "Could not connect to YouTube."
      );
    }
  }

  async function handleDisconnect() {
    await fetch("/api/youtube/auth/logout", {
      method: "POST",
      credentials: "include",
    });
    await onAuthChange();
  }

  async function handleRenderVideo() {
    if (rendering) return;
    setUploadError(null);
    setRendering(true);
    setRenderProgress(0);
    setRenderLabel("Preparing canvas...");

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const rendered = await renderScriptStoryboardVideo(script, {
        aspectRatio,
        compactTiming,
        signal: controller.signal,
        onProgress: (pct, lbl) => {
          setRenderProgress(pct);
          setRenderLabel(lbl);
        },
      });
      if (videoUrl) URL.revokeObjectURL(videoUrl);
      setVideoBlob(rendered.blob);
      setVideoUrl(rendered.url);
      setVideoFileName(
        `${script.title.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "video"}.webm`
      );
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : "Video rendering failed."
      );
    } finally {
      setRendering(false);
      abortControllerRef.current = null;
    }
  }

  function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setVideoBlob(file);
    setVideoUrl(URL.createObjectURL(file));
    setVideoFileName(file.name);
    setUploadError(null);
  }

  async function handleGenerateMetadata() {
    if (generatingMeta) return;
    setUploadError(null);
    setGeneratingMeta(true);
    try {
      const res = await fetch("/api/youtube/metadata", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ script }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to generate YouTube metadata.");
      }
      const nextTags = Array.isArray(data.tags) ? data.tags : [];
      setMetadata((prev) => ({
        ...prev,
        title: data.title || prev.title,
        description: data.description || prev.description,
        tags: nextTags,
      }));
      setTagsInput(nextTags.join(", "));
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : "Could not generate metadata."
      );
    } finally {
      setGeneratingMeta(false);
    }
  }

  async function handleExecuteUpload() {
    if (!videoBlob || uploading) return;
    setConfirmOpen(false);
    setUploadError(null);
    setUploading(true);

    try {
      const formData = new FormData();
      formData.append("video", videoBlob, videoFileName);
      formData.append("title", metadata.title);
      formData.append("description", metadata.description);
      formData.append("privacyStatus", metadata.privacyStatus);
      formData.append("categoryId", metadata.categoryId);
      const parsedTags = tagsInput
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      formData.append("tags", JSON.stringify(parsedTags));
      if (includeCaptions) {
        formData.append("srtCaptions", buildSrtContent(script.scenes));
      }

      const res = await fetch("/api/youtube/upload", {
        method: "POST",
        credentials: "include",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "YouTube upload failed.");
      }
      onUploadComplete(data as YouTubeUploadResult);
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : "Failed to upload video to YouTube."
      );
    } finally {
      setUploading(false);
    }
  }

  const originUrl =
    typeof window !== "undefined" ? window.location.origin : "";
  const totalSec = script.scenes.reduce(
    (s, sc) => s + (Number(sc.durationSeconds) || 0),
    0
  );

  return (
    <div className="space-y-6">
      {/* 1. YouTube Channel Connection */}
      <div className="pb-5 border-b border-zinc-200 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[#0F172A]">
              1. YouTube Channel Connection
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Connect your Google account with permission to upload videos and captions to youtube.com.
            </p>
          </div>

          {connected ? (
            <div className="flex items-center gap-3 shrink-0">
              <div className="text-right">
                <div className="text-xs font-medium text-[#0F172A]">
                  {channel?.title || "YouTube Connected"}
                </div>
                {channel?.customUrl && (
                  <div className="text-xs text-zinc-500">{channel.customUrl}</div>
                )}
              </div>
              <button
                type="button"
                onClick={handleDisconnect}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 border border-zinc-200 hover:border-zinc-300 rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Disconnect</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={connecting}
              onClick={handleConnectYouTube}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {connecting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>Connecting...</span>
                </>
              ) : (
                <>
                  <Video className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Connect YouTube Channel</span>
                </>
              )}
            </button>
          )}
        </div>

        {!configured && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 text-xs text-amber-900 space-y-1">
            <div className="font-medium">
              Google Cloud YouTube OAuth setup required
            </div>
            <p className="leading-relaxed">
              Enable the <strong>YouTube Data API v3</strong> in Google Cloud Console, add{" "}
              <code className="font-mono bg-amber-100/80 px-1 rounded">
                {originUrl}/auth/callback
              </code>{" "}
              as an authorized redirect URI, and add{" "}
              <code className="font-mono bg-amber-100/80 px-1 rounded">
                YOUTUBE_CLIENT_ID
              </code>{" "}
              and{" "}
              <code className="font-mono bg-amber-100/80 px-1 rounded">
                YOUTUBE_CLIENT_SECRET
              </code>{" "}
              in <strong>Settings &gt; Secrets</strong>.
            </p>
          </div>
        )}

        {oauthError && (
          <div
            role="alert"
            className="flex items-center gap-2 bg-red-50 border border-red-200 text-red-800 rounded-md px-3 py-2 text-xs"
          >
            <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
            <span>{oauthError}</span>
          </div>
        )}
      </div>

      {/* 2. Video File Preparation (Render Storyboard or Attach File) */}
      <div className="pb-5 border-b border-zinc-200 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[#0F172A]">
              2. Prepare Video File
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Render a captioned storyboard video directly from this script ({formatMmSs(totalSec)}) or attach your own recorded clip.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#0F172A]">
                Render Storyboard Video (.webm)
              </span>
              <div className="inline-flex p-0.5 bg-zinc-200/70 rounded-md">
                <button
                  type="button"
                  onClick={() => setAspectRatio("16:9")}
                  className={`px-2 py-1 text-xs font-mono rounded transition-colors cursor-pointer ${
                    aspectRatio === "16:9"
                      ? "bg-white text-[#0F172A]"
                      : "text-zinc-600"
                  }`}
                >
                  16:9
                </button>
                <button
                  type="button"
                  onClick={() => setAspectRatio("9:16")}
                  className={`px-2 py-1 text-xs font-mono rounded transition-colors cursor-pointer ${
                    aspectRatio === "9:16"
                      ? "bg-white text-[#0F172A]"
                      : "text-zinc-600"
                  }`}
                >
                  9:16
                </button>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-zinc-600 cursor-pointer">
              <input
                type="checkbox"
                checked={compactTiming}
                onChange={(e) => setCompactTiming(e.target.checked)}
                className="accent-[#2563EB]"
              />
              <span>Fast highlight timing (~3s per scene)</span>
            </label>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={rendering}
                onClick={handleRenderVideo}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                {rendering ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span className="tabular-nums">Rendering {renderProgress}%</span>
                  </>
                ) : (
                  <>
                    <Film className="w-3.5 h-3.5" />
                    <span>Render from Script</span>
                  </>
                )}
              </button>

              {rendering && (
                <button
                  type="button"
                  onClick={() => abortControllerRef.current?.abort()}
                  className="px-3 py-2 text-xs font-medium text-zinc-600 hover:text-zinc-900 cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>

            {rendering && (
              <div className="space-y-1">
                <div className="w-full h-1.5 bg-zinc-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#2563EB] transition-all"
                    style={{ width: `${renderProgress}%` }}
                  />
                </div>
                <div className="text-xs text-zinc-500">{renderLabel}</div>
              </div>
            )}
          </div>

          <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-4 flex flex-col justify-between space-y-3">
            <div>
              <div className="text-xs font-semibold text-[#0F172A]">
                Or Attach Recorded Video
              </div>
              <p className="text-xs text-zinc-500 mt-1">
                Upload a `.mp4`, `.mov`, or `.webm` video you filmed with the Teleprompter.
              </p>
            </div>
            <label className="inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium text-zinc-700 bg-white border border-zinc-200 hover:border-zinc-300 rounded-md transition-colors cursor-pointer w-fit">
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Choose Video File</span>
              <input
                type="file"
                accept="video/*"
                onChange={handleFileSelected}
                className="hidden"
              />
            </label>
          </div>
        </div>

        {videoUrl && videoBlob && (
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between text-xs text-zinc-600 tabular-nums">
              <span>
                Ready: <strong>{videoFileName}</strong> (
                {(videoBlob.size / (1024 * 1024)).toFixed(2)} MB)
              </span>
              <a
                href={videoUrl}
                download={videoFileName}
                className="text-[#2563EB] hover:underline"
              >
                Download Video
              </a>
            </div>
            <video
              src={videoUrl}
              controls
              className="w-full max-h-72 rounded-lg bg-black border border-zinc-200"
            />
          </div>
        )}
      </div>

      {/* 3. YouTube Metadata & Upload */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#0F172A]">
              3. YouTube Details & Upload
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Generate SEO title, chapter timestamps, and tags before uploading to youtube.com.
            </p>
          </div>

          <button
            type="button"
            disabled={generatingMeta}
            onClick={handleGenerateMetadata}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 bg-white border border-zinc-200 hover:border-[#2563EB]/40 hover:text-[#2563EB] rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            {generatingMeta ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>AI Write Title & Chapters</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-8">
            <label
              htmlFor="yt-title"
              className="block text-xs font-medium text-zinc-700 mb-1"
            >
              YouTube Video Title
            </label>
            <input
              id="yt-title"
              type="text"
              maxLength={100}
              value={metadata.title}
              onChange={(e) =>
                setMetadata((prev) => ({ ...prev, title: e.target.value }))
              }
              className="w-full text-sm text-[#0F172A] bg-white border border-zinc-200 rounded-md px-3 py-2 focus:border-[#2563EB] focus:outline-none"
            />
          </div>

          <div className="md:col-span-4">
            <label
              htmlFor="yt-privacy"
              className="block text-xs font-medium text-zinc-700 mb-1"
            >
              Visibility
            </label>
            <select
              id="yt-privacy"
              value={metadata.privacyStatus}
              onChange={(e) =>
                setMetadata((prev) => ({
                  ...prev,
                  privacyStatus: e.target.value as YouTubePrivacyStatus,
                }))
              }
              className="w-full text-sm text-[#0F172A] bg-white border border-zinc-200 rounded-md px-3 py-2 focus:border-[#2563EB] focus:outline-none"
            >
              <option value="unlisted">Unlisted (Recommended)</option>
              <option value="private">Private</option>
              <option value="public">Public</option>
            </select>
          </div>
        </div>

        <div>
          <label
            htmlFor="yt-description"
            className="block text-xs font-medium text-zinc-700 mb-1"
          >
            Description & Timestamped Chapters
          </label>
          <textarea
            id="yt-description"
            rows={5}
            value={metadata.description}
            onChange={(e) =>
              setMetadata((prev) => ({ ...prev, description: e.target.value }))
            }
            className="w-full text-sm leading-relaxed text-[#0F172A] bg-white border border-zinc-200 rounded-md px-3 py-2 focus:border-[#2563EB] focus:outline-none resize-y"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
          <div>
            <label
              htmlFor="yt-tags"
              className="block text-xs font-medium text-zinc-700 mb-1"
            >
              Tags (comma-separated)
            </label>
            <input
              id="yt-tags"
              type="text"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              className="w-full text-xs text-[#0F172A] bg-white border border-zinc-200 rounded-md px-3 py-2 focus:border-[#2563EB] focus:outline-none"
            />
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-zinc-700 pt-4 cursor-pointer">
            <input
              type="checkbox"
              checked={includeCaptions}
              onChange={(e) => setIncludeCaptions(e.target.checked)}
              className="accent-[#2563EB]"
            />
            <span>Auto-upload synced English .SRT captions</span>
          </label>
        </div>

        {uploadError && (
          <div
            role="alert"
            className="flex items-start gap-2 bg-red-50 border border-red-200 text-red-800 rounded-md px-3.5 py-2.5 text-xs"
          >
            <AlertCircle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
            <span>{uploadError}</span>
          </div>
        )}

        {script.youtubeUpload && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-2.5">
              <Check className="w-4 h-4 text-emerald-700 mt-0.5 shrink-0" />
              <div className="text-xs text-emerald-950 space-y-0.5">
                <div className="font-semibold">
                  Uploaded to YouTube ({script.youtubeUpload.privacyStatus})
                </div>
                <div>
                  {script.youtubeUpload.title}
                  {script.youtubeUpload.captionsUploaded
                    ? " · Captions attached"
                    : ""}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <a
                href={script.youtubeUpload.watchUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-900 bg-white border border-emerald-300 rounded-md hover:bg-emerald-100/50"
              >
                <span>Open on youtube.com</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <a
                href={script.youtubeUpload.studioUrl}
                target="_blank"
                rel="noreferrer"
                className="text-xs font-medium text-emerald-900 hover:underline"
              >
                YouTube Studio
              </a>
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            type="button"
            disabled={!connected || !videoBlob || uploading || !metadata.title.trim()}
            onClick={() => setConfirmOpen(true)}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
          >
            {uploading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Uploading to youtube.com...</span>
              </>
            ) : (
              <>
                <Upload className="w-4 h-4" />
                <span>Upload Video to YouTube</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Explicit Confirmation Dialog before uploading to YouTube */}
      {confirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="yt-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
        >
          <div className="bg-white border border-zinc-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <h3
              id="yt-confirm-title"
              className="font-display text-lg font-bold text-[#0F172A]"
            >
              Confirm YouTube Upload
            </h3>
            <p className="text-sm text-zinc-600 leading-relaxed">
              This will upload <strong>{videoFileName}</strong> to{" "}
              <strong>{channel?.title || "your connected YouTube channel"}</strong>{" "}
              as <strong>{metadata.privacyStatus}</strong>
              {includeCaptions ? " along with English .SRT captions" : ""}.
            </p>
            <div className="text-xs text-zinc-500 bg-zinc-50 border border-zinc-200 rounded-md px-3 py-2">
              Title: <span className="text-[#0F172A]">{metadata.title}</span>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="px-4 py-2 text-xs font-medium text-zinc-700 border border-zinc-200 hover:border-zinc-300 rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleExecuteUpload}
                className="px-4 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-md cursor-pointer"
              >
                Confirm & Upload
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
