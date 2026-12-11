import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Layers3, RotateCcw, ChevronLeft, ChevronRight } from "lucide-react";
import { buildAtlas, home, paintAtlas, type Camera } from "./density-atlas";
import type { MapSession } from "./PopulationMap";
import "./density-surface.css";

export function DensitySurface({
  points,
  domain,
}: {
  points: MapSession[];
  domain: MapSession[];
}) {
  const atlas = useMemo(() => buildAtlas(points, domain), [points, domain]);
  const [cam, setCam] = useState<Camera>(home),
    [contours, setContours] = useState(true);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0, ratio: 1 });
  const [unsupported, setUnsupported] = useState(false);
  const drag = useRef<{ x: number; y: number; cam: Camera; id: number } | null>(
    null,
  );
  const orbit = (d: number) => setCam((c) => ({ ...c, yaw: c.yaw + d }));
  const tilt = (v: number) => Math.max(0.22, Math.min(0.88, v));
  const hasMesh = !!atlas;
  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const resize = () => {
      const w = el.clientWidth,
        h = el.clientHeight,
        ratio = Math.min(2, window.devicePixelRatio || 1);
      setSize((old) =>
        old.w === w && old.h === h && old.ratio === ratio
          ? old
          : { w, h, ratio },
      );
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    window.addEventListener("resize", resize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, [hasMesh]);
  useEffect(() => {
    const el = canvas.current;
    if (!atlas || !el || !size.w || !size.h) return;
    const ctx = el.getContext("2d");
    if (!ctx) {
      setUnsupported(true);
      return;
    }
    // Coalesce rapid pointer moves. No animation loop, timers or GPU dependency when idle.
    const frame = requestAnimationFrame(() => {
      const { w, h, ratio } = size;
      if (el.width !== Math.round(w * ratio)) el.width = Math.round(w * ratio);
      if (el.height !== Math.round(h * ratio))
        el.height = Math.round(h * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      paintAtlas(ctx, w, h, atlas, cam, contours);
    });
    return () => cancelAnimationFrame(frame);
  }, [atlas, cam, contours, size]);
  return (
    <section className="density-surface" aria-label="Density atlas">
      <header className="density-head">
        <h3>Session density</h3>
        <span className="density-count">
          {points.length} visible {points.length === 1 ? "session" : "sessions"}
        </span>
      </header>
      <div className="density-stage">
        {atlas ? (
          <canvas
            ref={canvas}
            className="density-canvas"
            role="img"
            tabIndex={0}
            aria-label={`Relative session density for ${points.length} visible sessions. Peaks show where sessions cluster, not fraud risk. Drag to orbit or use arrow keys. Home resets the view.`}
            onKeyDown={(e) => {
              if (
                ![
                  "ArrowLeft",
                  "ArrowRight",
                  "ArrowUp",
                  "ArrowDown",
                  "Home",
                ].includes(e.key)
              )
                return;
              e.preventDefault();
              if (e.key === "Home") setCam(home);
              else if (e.key === "ArrowLeft" || e.key === "ArrowRight")
                orbit(e.key === "ArrowLeft" ? -0.18 : 0.18);
              else
                setCam((c) => ({
                  ...c,
                  tilt: tilt(c.tilt + (e.key === "ArrowUp" ? 0.06 : -0.06)),
                }));
            }}
            onPointerDown={(e) => {
              if (!e.isPrimary || e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = {
                x: e.clientX,
                y: e.clientY,
                cam,
                id: e.pointerId,
              };
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (d?.id !== e.pointerId || !d) return;
              setCam({
                yaw: d.cam.yaw + (e.clientX - d.x) * 0.009,
                tilt: tilt(d.cam.tilt + (e.clientY - d.y) * 0.005),
              });
            }}
            onPointerCancel={() => {
              drag.current = null;
            }}
            onLostPointerCapture={() => {
              drag.current = null;
            }}
          />
        ) : (
          <p className="density-empty">No sessions to plot in this view.</p>
        )}
        {unsupported && (
          <p className="density-empty">
            Terrain rendering unavailable. Use the 2D map to explore sessions.
          </p>
        )}
      </div>
      <div className="density-deck">
        <div className="density-key">
          <span>Low</span>
          <span className="density-scale" />
          <span>Peak</span>
        </div>
        <div className="density-tools">
          <button
            type="button"
            aria-pressed={contours}
            disabled={!atlas}
            onClick={() => setContours((v) => !v)}
          >
            <Layers3 size={14} />
            Contours
          </button>
          <button
            type="button"
            aria-label="Rotate terrain left"
            disabled={!atlas}
            onClick={() => orbit(-0.26)}
          >
            <ChevronLeft size={16} />
          </button>
          <button
            type="button"
            aria-label="Rotate terrain right"
            disabled={!atlas}
            onClick={() => orbit(0.26)}
          >
            <ChevronRight size={16} />
          </button>
          <button
            type="button"
            aria-label="Reset terrain view"
            disabled={!atlas}
            onClick={() => setCam(home)}
          >
            <RotateCcw size={14} />
          </button>
        </div>
      </div>
      <p className="density-hint">
        Drag to rotate. Peaks show where more of the visible sessions cluster,
        not where fraud is more likely.
      </p>
    </section>
  );
}
