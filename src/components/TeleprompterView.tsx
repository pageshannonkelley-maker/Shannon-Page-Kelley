import { useEffect, useRef, useState } from "react";
import { FlipHorizontal2, Pause, Play, RotateCcw } from "lucide-react";

interface TeleprompterViewProps {
  text: string;
}

export function TeleprompterView({ text }: TeleprompterViewProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [speedPxPerSec, setSpeedPxPerSec] = useState(42);
  const [fontSizePx, setFontSizePx] = useState(34);
  const [mirrored, setMirrored] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastTimeRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      lastTimeRef.current = null;
      return;
    }

    const step = (now: number) => {
      if (lastTimeRef.current === null) {
        lastTimeRef.current = now;
      }
      const deltaSec = (now - lastTimeRef.current) / 1000;
      lastTimeRef.current = now;

      const el = containerRef.current;
      if (el) {
        el.scrollTop += speedPxPerSec * deltaSec;
        if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) {
          setIsPlaying(false);
          return;
        }
      }
      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying, speedPxPerSec]);

  function handleReset() {
    setIsPlaying(false);
    if (containerRef.current) {
      containerRef.current.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-zinc-200">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsPlaying((p) => !p)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isPlaying ? (
              <>
                <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Pause</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Start Scroll</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-700 hover:text-zinc-900 border border-zinc-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reset</span>
          </button>

          <button
            type="button"
            onClick={() => setMirrored((m) => !m)}
            aria-pressed={mirrored}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mirrored
                ? "bg-zinc-900 text-white border-zinc-900"
                : "text-zinc-700 border-zinc-200 hover:text-zinc-900"
            }`}
          >
            <FlipHorizontal2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Mirror</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-5">
          <label className="flex items-center gap-2 text-xs text-zinc-600 whitespace-nowrap">
            <span>Pace</span>
            <input
              type="range"
              min={16}
              max={110}
              value={speedPxPerSec}
              onChange={(e) => setSpeedPxPerSec(Number(e.target.value))}
              className="w-24 accent-[#2563EB]"
            />
            <span className="font-mono text-xs tabular-nums text-zinc-500 w-12">
              {speedPxPerSec}px/s
            </span>
          </label>

          <label className="flex items-center gap-2 text-xs text-zinc-600 whitespace-nowrap">
            <span>Size</span>
            <input
              type="range"
              min={22}
              max={54}
              value={fontSizePx}
              onChange={(e) => setFontSizePx(Number(e.target.value))}
              className="w-24 accent-[#2563EB]"
            />
            <span className="font-mono text-xs tabular-nums text-zinc-500 w-10">
              {fontSizePx}px
            </span>
          </label>
        </div>
      </div>

      <div className="relative rounded-xl bg-[#0B0F19] border border-zinc-800 overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-0 right-0 top-[34%] h-[1px] bg-[#2563EB]/60 z-10"
        />
        <div
          ref={containerRef}
          className="h-[440px] overflow-y-auto px-8 sm:px-14 py-28 scroll-smooth"
        >
          <div
            style={{
              fontSize: `${fontSizePx}px`,
              transform: mirrored ? "scaleX(-1)" : undefined,
            }}
            className="max-w-3xl mx-auto font-display font-semibold leading-[1.45] tracking-normal text-zinc-100 whitespace-pre-wrap pb-40"
          >
            {text || "Add spoken script lines to preview them in the teleprompter."}
          </div>
        </div>
      </div>
    </div>
  );
}
