export type VideoFormat =
  | "YouTube Deep Dive"
  | "Short-Form Reel / TikTok"
  | "Product Demo"
  | "Brand Story / Ad"
  | "Tutorial / Explainer"
  | "Documentary Mini";

export type ScriptTone =
  | "Conversational"
  | "Authoritative"
  | "Cinematic"
  | "Fast-Paced"
  | "Warm & Narrative"
  | "Technical";

export interface ScriptScene {
  id: string;
  sceneNumber: number;
  label: string;
  durationSeconds: number;
  visualDirection: string;
  cameraNote: string;
  spokenText: string;
  onScreenText: string;
}

export interface BlogPostRecord {
  id: string;
  title: string;
  category: string;
  content: string;
  createdAt: string;
  linkedScriptId?: string;
}

export type YouTubePrivacyStatus = "private" | "unlisted" | "public";

export interface YouTubeMetadata {
  title: string;
  description: string;
  tags: string[];
  privacyStatus: YouTubePrivacyStatus;
  categoryId: string;
}

export interface YouTubeChannelInfo {
  id: string;
  title: string;
  customUrl?: string;
  thumbnailUrl?: string;
}

export interface YouTubeUploadResult {
  videoId: string;
  watchUrl: string;
  studioUrl: string;
  title: string;
  privacyStatus: YouTubePrivacyStatus;
  captionsUploaded: boolean;
}

export interface VideoScript {
  id: string;
  title: string;
  logline: string;
  format: VideoFormat;
  tone: ScriptTone;
  targetDurationSeconds: number;
  updatedAt: string;
  scenes: ScriptScene[];
  polishedVoiceover?: string;
  sourceBlogId?: string;
  sourceBlogTitle?: string;
  youtubeUpload?: YouTubeUploadResult;
}

export interface GenerateScriptRequest {
  mode: "idea" | "raw" | "blog";
  topic?: string;
  rawScript?: string;
  blogTitle?: string;
  blogCategory?: string;
  blogContent?: string;
  format: VideoFormat;
  tone: ScriptTone;
  targetDurationSeconds: number;
  audience?: string;
  callToAction?: string;
}

export interface RefineScriptRequest {
  script: VideoScript;
  instruction: string;
  targetSceneNumber?: number;
}

export interface ScriptToTextRequest {
  title: string;
  tone: ScriptTone;
  scenes: ScriptScene[];
  style: "voiceover" | "teleprompter" | "summary_bullets";
}
