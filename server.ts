import "dotenv/config";
import crypto from "node:crypto";
import express, { type Request, type Response } from "express";
import cookieParser from "cookie-parser";
import multer from "multer";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteSessionToken,
  getRedirectUri,
  getSessionToken,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  saveSessionToken,
} from "./server/oauthHelpers.ts";
import type {
  GenerateScriptRequest,
  RefineScriptRequest,
  ScriptScene,
  ScriptToTextRequest,
  ScriptTone,
  VideoFormat,
  VideoScript,
  YouTubeChannelInfo,
  YouTubePrivacyStatus,
} from "./src/types/script.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env["PORT"]) || 3000;

const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/youtube.force-ssl",
].join(" ");

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: "none" as const,
  path: "/",
};

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: "none" as const,
  path: "/auth/callback",
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 150 * 1024 * 1024, // 150 MB
  },
});

function getAiClient(): GoogleGenAI {
  const apiKey = process.env["GEMINI_API_KEY"];
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY is not configured. Please set it in Settings > Secrets."
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function getErrorStatusAndMessage(err: unknown): {
  status: number;
  message: string;
} {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes("GEMINI_API_KEY")) {
    return { status: 400, message: raw };
  }
  if (raw.includes("PERMISSION_DENIED") || raw.includes("403")) {
    return {
      status: 403,
      message:
        "Permission denied by Gemini API. Check your API key in Settings > Secrets.",
    };
  }
  if (raw.includes("API_KEY_INVALID") || raw.includes("400")) {
    return {
      status: 400,
      message:
        "Invalid Gemini API request or key. Verify your key in Settings > Secrets.",
    };
  }
  if (raw.includes("RESOURCE_EXHAUSTED") || raw.includes("429")) {
    return {
      status: 429,
      message:
        "Rate limit reached on the Gemini API. Please wait a moment and try again.",
    };
  }
  return { status: 500, message: raw || "Failed to generate script content." };
}

const scriptResponseSchema = {
  type: Type.OBJECT,
  properties: {
    title: {
      type: Type.STRING,
      description: "Concise, compelling title for the video script.",
    },
    logline: {
      type: Type.STRING,
      description: "One-sentence summary of the video's core hook and premise.",
    },
    scenes: {
      type: Type.ARRAY,
      description: "Ordered list of video scenes from hook to outro.",
      items: {
        type: Type.OBJECT,
        properties: {
          sceneNumber: {
            type: Type.INTEGER,
            description: "1-indexed scene number.",
          },
          label: {
            type: Type.STRING,
            description:
              "Short section label such as Hook, Problem, Demo, Proof, or Outro.",
          },
          durationSeconds: {
            type: Type.INTEGER,
            description: "Estimated duration of this scene in seconds.",
          },
          visualDirection: {
            type: Type.STRING,
            description: "Clear description of what appears on screen or B-roll.",
          },
          cameraNote: {
            type: Type.STRING,
            description:
              "Framing, shot type, or movement note (e.g., Medium Close-Up, Slow Push-In).",
          },
          spokenText: {
            type: Type.STRING,
            description:
              "Exact spoken voiceover or on-camera dialogue in natural rhythm.",
          },
          onScreenText: {
            type: Type.STRING,
            description:
              "Short title card, lower-third, or caption overlay text (empty string if none).",
          },
        },
        required: [
          "sceneNumber",
          "label",
          "durationSeconds",
          "visualDirection",
          "cameraNote",
          "spokenText",
          "onScreenText",
        ],
      },
    },
  },
  required: ["title", "logline", "scenes"],
};

const youtubeMetadataSchema = {
  type: Type.OBJECT,
  properties: {
    title: {
      type: Type.STRING,
      description: "Catchy, accurate YouTube video title under 90 characters.",
    },
    description: {
      type: Type.STRING,
      description:
        "YouTube description with hook, summary, timestamped chapter markers, and PlayReadyLearn call to action.",
    },
    tags: {
      type: Type.ARRAY,
      description: "5 to 10 relevant YouTube search tags.",
      items: { type: Type.STRING },
    },
  },
  required: ["title", "description", "tags"],
};

function normalizeScenes(rawScenes: Array<Partial<ScriptScene>>): ScriptScene[] {
  return rawScenes.map((scene, idx) => ({
    id: `scene-${Date.now()}-${idx + 1}`,
    sceneNumber: idx + 1,
    label: String(scene.label || `Scene ${idx + 1}`).trim(),
    durationSeconds: Math.max(2, Number(scene.durationSeconds) || 8),
    visualDirection: String(scene.visualDirection || "").trim(),
    cameraNote: String(scene.cameraNote || "Medium Shot").trim(),
    spokenText: String(scene.spokenText || "").trim(),
    onScreenText: String(scene.onScreenText || "").trim(),
  }));
}

function formatSrtTimestamp(totalSeconds: number): string {
  const safeMs = Math.max(0, Math.round(totalSeconds * 1000));
  const hours = Math.floor(safeMs / 3600000);
  const mins = Math.floor((safeMs % 3600000) / 60000);
  const secs = Math.floor((safeMs % 60000) / 1000);
  const ms = safeMs % 1000;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(
    2,
    "0"
  )}:${String(secs).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

function formatChapterMmSs(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function buildServerSrt(scenes: ScriptScene[]): string {
  let cursor = 0;
  let cueIndex = 1;
  const blocks: string[] = [];
  for (const scene of scenes) {
    const startSec = cursor;
    const duration = Math.max(1, Number(scene.durationSeconds) || 5);
    const endSec = startSec + duration;
    cursor = endSec;
    const text = scene.spokenText.trim();
    if (!text) continue;
    blocks.push(
      `${cueIndex}\n${formatSrtTimestamp(startSec)} --> ${formatSrtTimestamp(
        endSec
      )}\n${text}`
    );
    cueIndex += 1;
  }
  return blocks.join("\n\n");
}

async function generateScriptFromBlog(params: {
  title: string;
  category?: string;
  content: string;
  format: VideoFormat;
  tone: ScriptTone;
  targetDurationSeconds: number;
  audience?: string;
  callToAction?: string;
}): Promise<VideoScript> {
  const ai = getAiClient();
  const targetWordCount = Math.round((params.targetDurationSeconds / 60) * 145);

  const prompt = `Transform this published blog post into a production-ready companion video script and spoken narration.

Blog Post Title: ${params.title.trim()}
${params.category?.trim() ? `Blog Category: ${params.category.trim()}` : ""}
Video Format: ${params.format}
Tone & Delivery: ${params.tone}
Target Duration: ~${params.targetDurationSeconds} seconds (aim for roughly ${targetWordCount} spoken words total)
${params.audience?.trim() ? `Target Audience: ${params.audience.trim()}` : ""}
${params.callToAction?.trim() ? `Call to Action: ${params.callToAction.trim()}` : ""}

Blog Post Content:
"""
${params.content.trim()}
"""

Guidelines:
- Distill the core insights, examples, or steps from the blog post into a compelling video arc—never read the blog verbatim like an essay.
- Open with a strong visual and spoken Hook in the first 3–6 seconds.
- Write spokenText in crisp, natural spoken sentences ready for voiceover or teleprompter (zero stage directions inside spokenText).
- Describe clear, practical visuals in visualDirection (B-roll, demonstrations, screen/activity examples) and framing in cameraNote.
- End with a clear takeaway or CTA inviting viewers back to the full post or activity.`;

  const response = await ai.models.generateContent({
    model: "gemini-4-hydrogen",
    contents: prompt,
    config: {
      systemInstruction:
        "You are an experienced educational and brand video scriptwriter. You adapt blog articles into engaging, speakable video scripts with clear visual storytelling.",
      responseMimeType: "application/json",
      responseSchema: scriptResponseSchema,
      thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
    },
  });

  const rawJson = (response.text ?? "{}").trim();
  const parsed = JSON.parse(rawJson) as {
    title?: string;
    logline?: string;
    scenes?: Array<Partial<ScriptScene>>;
  };

  const scenes = normalizeScenes(parsed.scenes ?? []);
  if (scenes.length === 0) {
    throw new Error("The AI model returned an empty script. Please try again.");
  }

  return {
    id: `script-${Date.now()}`,
    title: (parsed.title || params.title || "Untitled Video Script").trim(),
    logline: (parsed.logline || "").trim(),
    format: params.format,
    tone: params.tone,
    targetDurationSeconds: params.targetDurationSeconds,
    updatedAt: new Date().toISOString(),
    scenes,
    sourceBlogTitle: params.title.trim(),
  };
}

async function fetchYouTubeChannel(
  accessToken: string
): Promise<YouTubeChannelInfo | null> {
  try {
    const resp = await fetch(
      "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true",
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      items?: Array<{
        id: string;
        snippet?: {
          title?: string;
          customUrl?: string;
          thumbnails?: { default?: { url?: string } };
        };
      }>;
    };
    const item = data.items?.[0];
    if (!item) return null;
    return {
      id: item.id,
      title: item.snippet?.title || "YouTube Channel",
      customUrl: item.snippet?.customUrl,
      thumbnailUrl: item.snippet?.thumbnails?.default?.url,
    };
  } catch {
    return null;
  }
}

async function startServer() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "4mb" }));
  app.use(cookieParser());

  // --- YouTube OAuth 2.0 Routes ---
  app.get("/api/youtube/auth/url", (_req: Request, res: Response) => {
    const clientId = process.env["YOUTUBE_CLIENT_ID"];
    const clientSecret = process.env["YOUTUBE_CLIENT_SECRET"];
    if (!clientId || !clientSecret) {
      res.status(500).json({
        error:
          "YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET are not configured in Settings > Secrets.",
      });
      return;
    }

    const { state, nonce, codeChallenge } = createOAuthState();
    res.cookie(STATE_COOKIE_NAME, nonce, {
      ...STATE_COOKIE_BASE,
      maxAge: 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: getRedirectUri("/auth/callback"),
      response_type: "code",
      scope: YOUTUBE_SCOPES,
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
      state,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
    });

    res.json({ url: `${GOOGLE_AUTHORIZE_URL}?${params.toString()}` });
  });

  app.get(["/auth/callback", "/auth/callback/"], async (req: Request, res: Response) => {
    const error =
      typeof req.query["error"] === "string" ? req.query["error"] : undefined;
    const code =
      typeof req.query["code"] === "string" ? req.query["code"] : undefined;
    const state =
      typeof req.query["state"] === "string" ? req.query["state"] : undefined;
    const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

    res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

    const stateCheck = consumeOAuthState(state, stateNonce);
    if (error || !code || !stateCheck.valid || !stateCheck.codeVerifier) {
      res
        .status(400)
        .type("html")
        .send(
          renderOAuthCallbackHtml(false, error || "Invalid or expired OAuth state")
        );
      return;
    }

    try {
      const tokenResp = await fetch(GOOGLE_TOKEN_URL, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: process.env["YOUTUBE_CLIENT_ID"] || "",
          client_secret: process.env["YOUTUBE_CLIENT_SECRET"] || "",
          code,
          code_verifier: stateCheck.codeVerifier,
          redirect_uri: getRedirectUri("/auth/callback"),
        }),
      });

      const tokenData = (await tokenResp.json()) as {
        access_token?: string;
        refresh_token?: string;
        error?: string;
        error_description?: string;
      };

      if (!tokenResp.ok || !tokenData.access_token) {
        throw new Error(
          tokenData.error_description || tokenData.error || "Token exchange failed"
        );
      }

      const sessionId = crypto.randomBytes(32).toString("hex");
      saveSessionToken(
        sessionId,
        tokenData.access_token,
        tokenData.refresh_token
      );
      res.cookie(SESSION_COOKIE_NAME, sessionId, {
        ...BASE_COOKIE_OPTIONS,
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });
      res.type("html").send(renderOAuthCallbackHtml(true));
    } catch (err) {
      console.error("YouTube OAuth callback error:", err);
      res
        .status(500)
        .type("html")
        .send(renderOAuthCallbackHtml(false, "YouTube token exchange failed"));
    }
  });

  app.get("/api/youtube/auth/status", async (req: Request, res: Response) => {
    const configured = Boolean(
      process.env["YOUTUBE_CLIENT_ID"] && process.env["YOUTUBE_CLIENT_SECRET"]
    );
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const token = getSessionToken(sid);
    if (!token) {
      res.json({ connected: false, configured });
      return;
    }
    const channel = await fetchYouTubeChannel(token);
    res.json({ connected: true, configured, channel });
  });

  app.post("/api/youtube/auth/logout", (req: Request, res: Response) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: "Forbidden origin" });
      return;
    }
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    deleteSessionToken(sid);
    res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
    res.json({ ok: true });
  });

  // --- YouTube Metadata & Resumable Video Upload ---
  app.post("/api/youtube/metadata", async (req: Request, res: Response) => {
    try {
      const body = req.body as { script?: VideoScript };
      if (!body.script || !Array.isArray(body.script.scenes)) {
        res.status(400).json({ error: "A valid script is required." });
        return;
      }

      const ai = getAiClient();
      let cursor = 0;
      const chapters = body.script.scenes
        .map((s) => {
          const stamp = formatChapterMmSs(cursor);
          cursor += Math.max(1, Number(s.durationSeconds) || 5);
          return `${stamp} ${s.label}`;
        })
        .join("\n");

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: `Generate YouTube upload metadata for this video script:
Title: ${body.script.title}
Logline: ${body.script.logline}
Format: ${body.script.format}
${body.script.sourceBlogTitle ? `Source Blog Post: ${body.script.sourceBlogTitle}` : ""}

Chapters:
${chapters}

Spoken Script Summary:
${body.script.scenes.map((s) => s.spokenText).join(" ")}

Include the timestamped chapters cleanly inside the YouTube description, and include a friendly PlayReadyLearn call to action.`,
        config: {
          systemInstruction:
            "You write clear, engaging YouTube titles, descriptions with chapters, and relevant search tags for educational and creator videos.",
          responseMimeType: "application/json",
          responseSchema: youtubeMetadataSchema,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const parsed = JSON.parse((response.text ?? "{}").trim()) as {
        title?: string;
        description?: string;
        tags?: string[];
      };

      res.json({
        title: (parsed.title || body.script.title).slice(0, 100),
        description: parsed.description || body.script.logline,
        tags: Array.isArray(parsed.tags) ? parsed.tags.slice(0, 12) : [],
      });
    } catch (err) {
      const { status, message } = getErrorStatusAndMessage(err);
      res.status(status).json({ error: message });
    }
  });

  app.post(
    "/api/youtube/upload",
    upload.single("video"),
    async (req: Request, res: Response) => {
      if (!isAllowedRequestOrigin(req.headers.origin)) {
        res.status(403).json({ error: "Forbidden origin" });
        return;
      }

      const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
      const accessToken = getSessionToken(sid);
      if (!accessToken) {
        res.status(401).json({
          error: "Not connected to YouTube. Please connect your YouTube account first.",
        });
        return;
      }

      const file = req.file;
      if (!file || !file.buffer || file.buffer.length === 0) {
        res.status(400).json({ error: "A video file is required for upload." });
        return;
      }

      const title = String(req.body["title"] || "PlayReadyLearn Video").slice(
        0,
        100
      );
      const description = String(req.body["description"] || "");
      const privacyRaw = String(req.body["privacyStatus"] || "unlisted");
      const privacyStatus: YouTubePrivacyStatus =
        privacyRaw === "public" || privacyRaw === "private"
          ? privacyRaw
          : "unlisted";
      const categoryId = String(req.body["categoryId"] || "27"); // 27 = Education
      const srtCaptions = String(req.body["srtCaptions"] || "").trim();

      let tags: string[] = [];
      try {
        const rawTags = req.body["tags"];
        if (typeof rawTags === "string" && rawTags.trim()) {
          tags = JSON.parse(rawTags);
        }
      } catch {
        tags = [];
      }

      try {
        // 1. Initiate resumable upload session with YouTube Data API v3
        const initResp = await fetch(
          "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json; charset=UTF-8",
              "X-Upload-Content-Length": String(file.buffer.length),
              "X-Upload-Content-Type": file.mimetype || "video/webm",
            },
            body: JSON.stringify({
              snippet: {
                title,
                description,
                tags,
                categoryId,
              },
              status: {
                privacyStatus,
                selfDeclaredMadeForKids: false,
              },
            }),
          }
        );

        if (!initResp.ok) {
          const errText = await initResp.text();
          throw new Error(
            `YouTube rejected upload initialization (${initResp.status}): ${errText}`
          );
        }

        const uploadUrl = initResp.headers.get("location");
        if (!uploadUrl) {
          throw new Error("YouTube did not return a resumable upload location.");
        }

        // 2. Upload video binary bytes
        const uploadResp = await fetch(uploadUrl, {
          method: "PUT",
          headers: {
            "Content-Length": String(file.buffer.length),
            "Content-Type": file.mimetype || "video/webm",
          },
          body: new Uint8Array(file.buffer),
        });

        if (!uploadResp.ok) {
          const errText = await uploadResp.text();
          throw new Error(
            `YouTube video upload failed (${uploadResp.status}): ${errText}`
          );
        }

        const uploadedVideo = (await uploadResp.json()) as { id?: string };
        if (!uploadedVideo.id) {
          throw new Error("YouTube upload succeeded without returning a video ID.");
        }

        const videoId = uploadedVideo.id;
        let captionsUploaded = false;

        // 3. Optionally upload SRT captions
        if (srtCaptions.length > 0) {
          try {
            const boundary = `cuepage_caption_${Date.now()}`;
            const captionMeta = JSON.stringify({
              snippet: {
                videoId,
                language: "en",
                name: "English",
                isDraft: false,
              },
            });
            const multipartBody = [
              `--${boundary}`,
              "Content-Type: application/json; charset=UTF-8",
              "",
              captionMeta,
              `--${boundary}`,
              "Content-Type: application/x-subrip; charset=UTF-8",
              "",
              srtCaptions,
              `--${boundary}--`,
              "",
            ].join("\r\n");

            const capResp = await fetch(
              "https://www.googleapis.com/upload/youtube/v3/captions?uploadType=multipart&part=snippet",
              {
                method: "POST",
                headers: {
                  Authorization: `Bearer ${accessToken}`,
                  "Content-Type": `multipart/related; boundary=${boundary}`,
                },
                body: multipartBody,
              }
            );
            captionsUploaded = capResp.ok;
          } catch {
            captionsUploaded = false;
          }
        }

        res.json({
          videoId,
          watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
          studioUrl: `https://studio.youtube.com/video/${videoId}/edit`,
          title,
          privacyStatus,
          captionsUploaded,
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to upload video to YouTube.";
        res.status(500).json({ error: message });
      }
    }
  );

  // --- PlayReadyLearn Blog-to-Script Routes ---
  app.post("/api/blog-to-script", async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        title?: string;
        content?: string;
        category?: string;
        format?: VideoFormat;
        tone?: ScriptTone;
        targetDurationSeconds?: number;
        audience?: string;
        callToAction?: string;
      };

      if (!body.title?.trim() || !body.content?.trim()) {
        res
          .status(400)
          .json({ error: "Both blog title and blog content are required." });
        return;
      }

      const format = body.format || "Tutorial / Explainer";
      const tone = body.tone || "Warm & Narrative";
      const targetDurationSeconds = Math.min(
        600,
        Math.max(15, Number(body.targetDurationSeconds) || 60)
      );

      const script = await generateScriptFromBlog({
        title: body.title,
        category: body.category,
        content: body.content,
        format,
        tone,
        targetDurationSeconds,
        audience: body.audience,
        callToAction: body.callToAction,
      });

      const voiceoverText = script.scenes
        .map((s) => s.spokenText)
        .filter(Boolean)
        .join("\n\n");
      const srtCaptions = buildServerSrt(script.scenes);

      res.json({
        script,
        voiceoverText,
        srtCaptions,
      });
    } catch (err) {
      const { status, message } = getErrorStatusAndMessage(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/scripts/generate", async (req: Request, res: Response) => {
    try {
      const body = req.body as GenerateScriptRequest;
      const mode =
        body.mode === "raw" ? "raw" : body.mode === "blog" ? "blog" : "idea";
      const format = body.format || "YouTube Deep Dive";
      const tone = body.tone || "Conversational";
      const targetDurationSeconds = Math.min(
        600,
        Math.max(15, Number(body.targetDurationSeconds) || 60)
      );

      if (mode === "blog") {
        if (!body.blogTitle?.trim() || !body.blogContent?.trim()) {
          res.status(400).json({
            error: "Please provide both a blog post title and blog post content.",
          });
          return;
        }
        const script = await generateScriptFromBlog({
          title: body.blogTitle,
          category: body.blogCategory,
          content: body.blogContent,
          format,
          tone,
          targetDurationSeconds,
          audience: body.audience,
          callToAction: body.callToAction,
        });
        res.json({ script });
        return;
      }

      if (mode === "idea" && (!body.topic || !body.topic.trim())) {
        res.status(400).json({ error: "Please enter a video topic or concept." });
        return;
      }
      if (mode === "raw" && (!body.rawScript || !body.rawScript.trim())) {
        res
          .status(400)
          .json({ error: "Please paste a rough script or notes to structure." });
        return;
      }

      const ai = getAiClient();
      const targetWordCount = Math.round((targetDurationSeconds / 60) * 145);

      const prompt =
        mode === "idea"
          ? `Create a production-ready video script based on this brief:
Topic / Concept: ${body.topic?.trim()}
Video Format: ${format}
Tone & Delivery: ${tone}
Target Total Duration: ~${targetDurationSeconds} seconds (aim for roughly ${targetWordCount} spoken words total across all scenes)
${body.audience?.trim() ? `Target Audience: ${body.audience.trim()}` : ""}
${body.callToAction?.trim() ? `Call to Action: ${body.callToAction.trim()}` : ""}

Guidelines:
- Open with an attention-grabbing first 3–5 seconds ("Hook").
- Write spokenText in natural, human-sounding speech ready for a teleprompter or voiceover actor—no stage directions inside spokenText.
- Put shot visuals in visualDirection and framing/motion in cameraNote.
- Keep onScreenText concise (3–7 words max when used, or empty string if none).
- Ensure scene durations sum close to ${targetDurationSeconds} seconds.`
          : `Convert and structure the following rough script, transcript, or notes into a clean, production-ready scene-by-scene video script:

Rough Input:
"""
${body.rawScript?.trim()}
"""

Target Format: ${format}
Tone & Delivery: ${tone}
Target Total Duration: ~${targetDurationSeconds} seconds

Guidelines:
- Preserve the user's key ideas, facts, and narrative intent while sharpening spokenText for smooth natural delivery.
- Separate spoken narration cleanly into spokenText (no visual cues or brackets inside spokenText).
- Infer fitting visualDirection, cameraNote, and concise onScreenText for each beat.
- Organize into logical scenes starting with a strong Hook.`;

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: prompt,
        config: {
          systemInstruction:
            "You are an experienced video director and scriptwriter. You write crisp, engaging, speakable video scripts with clear visual storytelling and accurate pacing.",
          responseMimeType: "application/json",
          responseSchema: scriptResponseSchema,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        },
      });

      const rawJson = (response.text ?? "{}").trim();
      const parsed = JSON.parse(rawJson) as {
        title?: string;
        logline?: string;
        scenes?: Array<Partial<ScriptScene>>;
      };

      const scenes = normalizeScenes(parsed.scenes ?? []);
      if (scenes.length === 0) {
        throw new Error("The AI model returned an empty script. Please try again.");
      }

      const script: VideoScript = {
        id: `script-${Date.now()}`,
        title: (parsed.title || "Untitled Video Script").trim(),
        logline: (parsed.logline || "").trim(),
        format,
        tone,
        targetDurationSeconds,
        updatedAt: new Date().toISOString(),
        scenes,
      };

      res.json({ script });
    } catch (err) {
      const { status, message } = getErrorStatusAndMessage(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/scripts/refine", async (req: Request, res: Response) => {
    try {
      const body = req.body as RefineScriptRequest;
      if (!body.script || !Array.isArray(body.script.scenes)) {
        res.status(400).json({ error: "A valid script is required." });
        return;
      }
      if (!body.instruction || !body.instruction.trim()) {
        res.status(400).json({ error: "Please enter a refinement instruction." });
        return;
      }

      const ai = getAiClient();
      const targetScene =
        typeof body.targetSceneNumber === "number"
          ? body.script.scenes.find(
              (s) => s.sceneNumber === body.targetSceneNumber
            )
          : undefined;

      const prompt = targetScene
        ? `Refine ONLY Scene ${targetScene.sceneNumber} of this video script according to the instruction, while keeping continuity with the surrounding script.
Return the FULL updated script JSON (keeping all other scenes intact and updating Scene ${targetScene.sceneNumber}).

Instruction: ${body.instruction.trim()}

Current Script JSON:
${JSON.stringify({
  title: body.script.title,
  logline: body.script.logline,
  scenes: body.script.scenes.map((s) => ({
    sceneNumber: s.sceneNumber,
    label: s.label,
    durationSeconds: s.durationSeconds,
    visualDirection: s.visualDirection,
    cameraNote: s.cameraNote,
    spokenText: s.spokenText,
    onScreenText: s.onScreenText,
  })),
})}`
        : `Revise this entire video script according to the user's instruction.

Instruction: ${body.instruction.trim()}
Format: ${body.script.format}
Tone: ${body.script.tone}

Current Script JSON:
${JSON.stringify({
  title: body.script.title,
  logline: body.script.logline,
  scenes: body.script.scenes.map((s) => ({
    sceneNumber: s.sceneNumber,
    label: s.label,
    durationSeconds: s.durationSeconds,
    visualDirection: s.visualDirection,
    cameraNote: s.cameraNote,
    spokenText: s.spokenText,
    onScreenText: s.onScreenText,
  })),
})}`;

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: prompt,
        config: {
          systemInstruction:
            "You are a senior video script editor. Apply the requested edits accurately while preserving speakable cadence and clean visual directions.",
          responseMimeType: "application/json",
          responseSchema: scriptResponseSchema,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const rawJson = (response.text ?? "{}").trim();
      const parsed = JSON.parse(rawJson) as {
        title?: string;
        logline?: string;
        scenes?: Array<Partial<ScriptScene>>;
      };

      const scenes = normalizeScenes(parsed.scenes ?? []);
      if (scenes.length === 0) {
        throw new Error("Refinement returned no scenes. Please try again.");
      }

      const updated: VideoScript = {
        ...body.script,
        title: (parsed.title || body.script.title).trim(),
        logline: (parsed.logline || body.script.logline).trim(),
        updatedAt: new Date().toISOString(),
        scenes,
        polishedVoiceover: undefined,
      };

      res.json({ script: updated });
    } catch (err) {
      const { status, message } = getErrorStatusAndMessage(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/scripts/to-text", async (req: Request, res: Response) => {
    try {
      const body = req.body as ScriptToTextRequest;
      if (!Array.isArray(body.scenes) || body.scenes.length === 0) {
        res.status(400).json({ error: "No scenes provided to convert." });
        return;
      }

      const ai = getAiClient();
      const styleInstructions =
        body.style === "teleprompter"
          ? "Format as clean teleprompter-ready spoken prose with short, easy-to-scan lines and natural paragraph breaks between beats. Include NO stage directions, NO scene numbers, and NO camera cues."
          : body.style === "summary_bullets"
            ? "Distill the script into a clear spoken talking-points outline with concise bullet points per beat so a presenter can speak naturally without reading verbatim."
            : "Convert the script into a seamless, polished voiceover narration script. Smooth any abrupt transitions between scenes, ensure natural spoken cadence, and include zero visual/camera brackets.";

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: `Video Title: ${body.title || "Untitled"}
Tone: ${body.tone || "Conversational"}

Scenes:
${body.scenes
  .map(
    (s) =>
      `Scene ${s.sceneNumber} (${s.label}, ${s.durationSeconds}s): ${s.spokenText}`
  )
  .join("\n\n")}

Task: ${styleInstructions}`,
        config: {
          systemInstruction:
            "You convert structured video scripts into clean, speakable text. Output only the converted text with no preamble or commentary.",
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const text = (response.text ?? "").trim();
      if (!text) {
        throw new Error("Could not convert script to text.");
      }

      res.json({ text });
    } catch (err) {
      const { status, message } = getErrorStatusAndMessage(err);
      res.status(status).json({ error: message });
    }
  });

  if (process.env["NODE_ENV"] !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get(/.*/, (_req: Request, res: Response) => {
      const indexPath = path.join(distDir, "index.html");
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send("Application build not found.");
      }
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
