import { Fingerprint } from "lucide-react";
import { decisionLabel, type DashboardEvent } from "../../types";
import "./signal-graphs.css";

const channels = [
  ["anti_rat_physics_risk", "Touch"],
  ["coercion_stress_risk", "Coercion"],
  ["operator_mismatch_risk", "Identity"],
] as const;
const describe = (e: DashboardEvent) =>
  channels
    .map(([key, name]) => `${name}: ${e.scores[key] ?? "unavailable"}`)
    .join(", ");

// Each ring has the same 270-degree scale regardless of its radius.
function SignalDial({ event }: { event: DashboardEvent }) {
  return (
    <figure className="sg-figure">
      <figcaption>
        Signal dial <small>Selected case</small>
      </figcaption>
      <div className="sg-dial-body">
        <svg
          viewBox="0 0 116 106"
          role="img"
          aria-label={`Signal dial, scores out of 100. ${describe(event)}`}
        >
          {channels.map(([key], i) => {
            const value = event.scores[key],
              r = 46 - i * 11,
              d = r / Math.sqrt(2);
            const arc = `M ${58 - d} ${51 + d} A ${r} ${r} 0 1 1 ${58 + d} ${51 + d}`;
            return (
              <g key={key} fill="none" strokeWidth="7">
                <path
                  d={arc}
                  pathLength="100"
                  className="sg-track"
                  strokeDasharray={value === null ? "2 3" : undefined}
                />
                {value !== null && value > 0 && (
                  <path
                    d={arc}
                    pathLength="100"
                    className={"sg-ring sg-c" + i}
                    strokeDasharray={`${value} 100`}
                  />
                )}
              </g>
            );
          })}
          <text x="58" y="55" textAnchor="middle">
            /100
          </text>
        </svg>
        <dl>
          {channels.map(([key, name], i) => (
            <div key={key}>
              <dt>
                <i className={"sg-c" + i} />
                {name}
              </dt>
              <dd>{event.scores[key] ?? "—"}</dd>
            </div>
          ))}
        </dl>
      </div>
    </figure>
  );
}

const axes = [36, 141, 246];
const y = (score: number) => 98 - score * 0.76;
function QueuePaths({
  events,
  selected,
}: {
  events: DashboardEvent[];
  selected: DashboardEvent;
}) {
  // Paint the active case last; break the path entirely at unavailable scores.
  const ordered = [
    ...events.filter((e) => e.session_id !== selected.session_id),
    selected,
  ];
  return (
    <figure className="sg-figure">
      <figcaption>
        Case paths <small>Queue comparison</small>
      </figcaption>
      <svg
        viewBox="0 0 278 122"
        role="img"
        aria-label={`Each path joins one transfer's component scores on three axes. Selected case: ${describe(selected)}.`}
      >
        {[0, 50, 100].map((value) => (
          <g key={value} className="sg-grid">
            <line x1="27" x2="255" y1={y(value)} y2={y(value)} />
            <text x="20" y={y(value) + 3} textAnchor="end">
              {value}
            </text>
          </g>
        ))}
        {channels.map(([key, name], i) => (
          <g key={key} className="sg-axis">
            <line x1={axes[i]} x2={axes[i]} y1="20" y2="98" />
            <text x={axes[i]} y="116" textAnchor="middle">
              {name}
            </text>
          </g>
        ))}
        {ordered.map((e) => {
          const values = channels.map(([key]) => e.scores[key]);
          return (
            <g
              key={e.session_id}
              className="sg-path"
              data-active={e.session_id === selected.session_id}
            >
              {values.map((v, i) => {
                if (v === null) return null;
                const next = values[i + 1];
                return (
                  <g key={i}>
                    {next != null && (
                      <line
                        x1={axes[i]}
                        y1={y(v)}
                        x2={axes[i + 1]}
                        y2={y(next)}
                      />
                    )}
                    <circle
                      cx={axes[i]}
                      cy={y(v)}
                      r={e.session_id === selected.session_id ? 3.5 : 2}
                    />
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

export function SignalGraphs({
  events,
  selected,
  onSelect,
}: {
  events: DashboardEvent[];
  selected: string | undefined;
  onSelect: (id: string) => void;
}) {
  if (!events.length) return null;
  const index = Math.max(
    0,
    events.findIndex((e) => e.session_id === selected),
  );
  const current = events[index],
    start = Math.floor(index / 8) * 8,
    batch = events.slice(start, start + 8);
  return (
    <section className="signal-graphs" aria-label="Signal profiles">
      <header>
        <h2>
          <Fingerprint size={17} aria-hidden />
          Signal profiles
        </h2>
        <small>
          Cases {start + 1}–{start + batch.length} of {events.length}
        </small>
      </header>
      <div className="sg-plots">
        <SignalDial event={current} />
        <QueuePaths events={batch} selected={current} />
      </div>
      <footer>
        <div className="sg-selector" role="group" aria-label="Highlight a case">
          <span>Case</span>
          {batch.map((e, i) => (
            <button
              key={e.session_id}
              aria-pressed={e === current}
              aria-label={`Select case ${start + i + 1}: ${decisionLabel[e.decision]}. ${describe(e)}`}
              onClick={() => onSelect(e.session_id)}
            >
              {String(start + i + 1).padStart(2, "0")}
            </button>
          ))}
        </div>
        <p>
          <i />
          Selected path · Gaps mean unavailable, not zero.
        </p>
      </footer>
    </section>
  );
}
