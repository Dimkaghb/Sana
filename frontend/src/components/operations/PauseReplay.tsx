import { Fragment, useEffect, useState } from "react";
import { Play, Square } from "lucide-react";
import type { DecisionEvidence } from "../../types";
import "./pause-replay.css";

export function PauseReplay({ item }: { item: DecisionEvidence }) {
  const value = (label: string) =>
    item.facts.find((f) => f.label === label)?.value;
  // Older cases and unavailable evidence may not have these saved facts. Never
  // substitute demo timings or interpret a partially recognized description.
  const groups = value("Digits per burst")?.match(
    /^([2-4]) \/ ([2-4]) \/ ([2-4])$/,
  );
  const gaps = value("Pauses between bursts")?.match(
    /^(\d{1,8}) ms and (\d{1,8}) ms$/,
  );
  if (item.status !== "observed" || !groups || !gaps) return null;
  return (
    <Playback
      key={`${groups[0]}:${gaps[0]}`}
      sizes={groups.slice(1).map(Number)}
      pauses={gaps.slice(1).map(Number)}
    />
  );
}

function Playback({ sizes, pauses }: { sizes: number[]; pauses: number[] }) {
  const [shown, setShown] = useState(0);
  const playing = shown > 0 && shown < sizes.length;
  const wait = pauses[shown - 1];
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => setShown((n) => n + 1), wait);
    return () => window.clearTimeout(timer);
  }, [shown, playing, wait]);
  return (
    <div className="pause-replay">
      <button
        type="button"
        onClick={() =>
          setShown(
            playing
              ? 0
              : window.matchMedia("(prefers-reduced-motion: reduce)").matches
                ? sizes.length
                : 1,
          )
        }
      >
        {playing ? (
          <Square size={12} aria-hidden />
        ) : (
          <Play size={13} aria-hidden />
        )}
        {playing ? "Stop replay" : "Replay pauses"}
      </button>
      {shown > 0 && (
        <>
          <div className="pause-sequence" aria-hidden="true">
            {sizes.map((n, i) => (
              <Fragment key={i}>
                {i > 0 && <small>{pauses[i - 1] / 1000} s</small>}
                <span data-shown={i < shown}>
                  {Array.from({ length: n }, (_, j) => (
                    <i key={j} />
                  ))}
                </span>
              </Fragment>
            ))}
          </div>
          <small>Groups shown together; only the pauses are timed.</small>
        </>
      )}
      <span className="sr-only" role="status">
        {shown
          ? `Group ${shown} of ${sizes.length}: ${sizes[shown - 1]} presses. ${playing ? `Next group after ${wait} ms.` : "Replay complete."}`
          : ""}
      </span>
    </div>
  );
}
