import type { VideoScript } from "../types/script.ts";
import { formatMmSs, getSceneRanges } from "./scriptFormats.ts";

export interface RenderVideoOptions {
  aspectRatio: "16:9" | "9:16";
  compactTiming?: boolean;
  onProgress?: (percent: number, label: string) => void;
  signal?: AbortSignal;
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

export async function renderScriptStoryboardVideo(
  script: VideoScript,
  options: RenderVideoOptions
): Promise<{ blob: Blob; url: string; mimeType: string; durationSeconds: number }> {
  const isVertical = options.aspectRatio === "9:16";
  const width = isVertical ? 720 : 1280;
  const height = isVertical ? 1280 : 720;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not initialize 2D canvas for video rendering.");
  }

  const ranges = getSceneRanges(script.scenes);
  const sceneSlices = ranges.map(({ scene, startSec, endSec }) => {
    const rawDuration = Math.max(2, endSec - startSec);
    const duration = options.compactTiming
      ? Math.min(4, Math.max(2, Math.round(rawDuration * 0.35)))
      : rawDuration;
    return { scene, duration };
  });

  const totalDuration = sceneSlices.reduce((sum, s) => sum + s.duration, 0);

  // Set up silent stereo audio track so YouTube receives a valid audio+video container
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  const audioCtx = new AudioCtx();
  const dest = audioCtx.createMediaStreamDestination();
  const oscillator = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  gain.gain.value = 0.0001;
  oscillator.connect(gain);
  gain.connect(dest);
  oscillator.start();

  const canvasStream = canvas.captureStream(30);
  const combinedStream = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ]);

  const preferredMime = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
    ? "video/webm;codecs=vp9,opus"
    : MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus")
      ? "video/webm;codecs=vp8,opus"
      : "video/webm";

  const recorder = new MediaRecorder(combinedStream, {
    mimeType: preferredMime,
    videoBitsPerSecond: 2_500_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const stoppedPromise = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: "video/webm" }));
    };
    recorder.onerror = () => {
      reject(new Error("MediaRecorder encountered an encoding error."));
    };
  });

  const drawSceneFrame = (
    sceneIndex: number,
    elapsedTotal: number
  ) => {
    const current = sceneSlices[sceneIndex];
    const { scene } = current;

    // Clean dark editorial background
    ctx.fillStyle = "#0B0F19";
    ctx.fillRect(0, 0, width, height);

    const padX = isVertical ? 56 : 88;
    const padY = isVertical ? 88 : 68;
    const contentWidth = width - padX * 2;

    // Top metadata bar: Scene index + label + timecode
    ctx.fillStyle = "#60A5FA";
    ctx.font = `600 ${isVertical ? 22 : 20}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillText(
      `SCENE ${String(scene.sceneNumber).padStart(2, "0")}  ·  ${scene.label.toUpperCase()}`,
      padX,
      padY
    );

    ctx.fillStyle = "#94A3B8";
    ctx.font = `500 ${isVertical ? 20 : 18}px "IBM Plex Mono", monospace`;
    ctx.fillText(
      `${formatMmSs(elapsedTotal)} / ${formatMmSs(totalDuration)}`,
      padX,
      padY + 34
    );

    // Optional on-screen title badge
    let bodyStartY = isVertical ? 280 : 210;
    if (scene.onScreenText.trim()) {
      ctx.fillStyle = "#F8FAFC";
      ctx.font = `700 ${isVertical ? 44 : 46}px "Plus Jakarta Sans", sans-serif`;
      const titleLines = wrapTextLines(ctx, scene.onScreenText, contentWidth);
      for (const line of titleLines.slice(0, 3)) {
        ctx.fillText(line, padX, bodyStartY);
        bodyStartY += isVertical ? 56 : 58;
      }
      bodyStartY += 24;
    }

    // Main spoken narration text
    ctx.fillStyle = "#E2E8F0";
    ctx.font = `500 ${isVertical ? 32 : 30}px "Public Sans", sans-serif`;
    const spokenLines = wrapTextLines(ctx, scene.spokenText, contentWidth);
    const maxLines = isVertical ? 14 : 7;
    for (const line of spokenLines.slice(0, maxLines)) {
      ctx.fillText(line, padX, bodyStartY);
      bodyStartY += isVertical ? 44 : 42;
    }

    // Bottom visual direction & brand footer
    const footerY = height - (isVertical ? 96 : 64);
    ctx.fillStyle = "#64748B";
    ctx.font = `400 ${isVertical ? 20 : 17}px "Public Sans", sans-serif`;
    const visualLines = wrapTextLines(
      ctx,
      `Visual: ${scene.visualDirection}`,
      contentWidth
    );
    if (visualLines[0]) {
      ctx.fillText(visualLines[0], padX, footerY - 26);
    }

    ctx.fillStyle = "#94A3B8";
    ctx.font = `600 16px "Plus Jakarta Sans", sans-serif`;
    ctx.fillText(script.title, padX, footerY + 8);

    // Bottom progress bar
    const progress = Math.min(1, Math.max(0, elapsedTotal / totalDuration));
    ctx.fillStyle = "#1E293B";
    ctx.fillRect(0, height - 8, width, 8);
    ctx.fillStyle = "#2563EB";
    ctx.fillRect(0, height - 8, width * progress, 8);
  };

  recorder.start(250);

  let aborted = false;
  const abortListener = () => {
    aborted = true;
    if (recorder.state !== "inactive") {
      recorder.stop();
    }
  };
  options.signal?.addEventListener("abort", abortListener);

  try {
    let elapsed = 0;
    for (let idx = 0; idx < sceneSlices.length; idx++) {
      if (aborted) break;
      const slice = sceneSlices[idx];
      const steps = Math.max(1, Math.round(slice.duration * 4)); // 4 redraws/sec keeps progress smooth
      const stepMs = (slice.duration * 1000) / steps;

      for (let s = 0; s < steps; s++) {
        if (aborted) break;
        const currentElapsed = elapsed + (s * slice.duration) / steps;
        drawSceneFrame(idx, currentElapsed);
        options.onProgress?.(
          Math.min(99, Math.round((currentElapsed / totalDuration) * 100)),
          `Scene ${slice.scene.sceneNumber} of ${sceneSlices.length}: ${slice.scene.label}`
        );
        await new Promise((r) => setTimeout(r, stepMs));
      }
      elapsed += slice.duration;
    }

    if (!aborted) {
      drawSceneFrame(sceneSlices.length - 1, totalDuration);
      options.onProgress?.(100, "Finalizing video...");
      recorder.stop();
    }

    const blob = await stoppedPromise;
    if (aborted) {
      throw new Error("Video rendering was cancelled.");
    }
    const url = URL.createObjectURL(blob);
    return {
      blob,
      url,
      mimeType: "video/webm",
      durationSeconds: totalDuration,
    };
  } finally {
    options.signal?.removeEventListener("abort", abortListener);
    oscillator.stop();
    audioCtx.close().catch(() => {});
    combinedStream.getTracks().forEach((t) => t.stop());
  }
}
