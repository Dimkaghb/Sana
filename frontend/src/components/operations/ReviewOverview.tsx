import { decisionLabel, type DashboardEvent } from "../../types";

const outcomes = [
  "SUCCESS",
  "STEP_UP_LIVENESS",
  "MIRAGE_HOLD",
  "STEALTH_HOLD",
] as const;

// A breakdown of the loaded feed, not a database-wide fraud rate.
export function ReviewOverview({
  events,
  ready,
  range,
  onFilter,
}: {
  events: DashboardEvent[];
  ready: boolean;
  range: string;
  onFilter: (key: string) => void;
}) {
  const counts = outcomes.map(
    (key) => events.filter((e) => e.decision === key).length,
  );
  return (
    <section className="op-mix" aria-label="Recent decision mix">
      <header>
        <h2>Decision mix</h2>
        <small>{ready ? `${events.length} recent` : "Awaiting feed"}</small>
      </header>
      <div className="op-mix-track" aria-hidden="true">
        {outcomes.map(
          (key, i) =>
            counts[i] > 0 && (
              <span key={key} data-outcome={key} style={{ flex: counts[i] }} />
            ),
        )}
      </div>
      <div className="op-mix-keys">
        {outcomes.map((key, i) => (
          <button
            key={key}
            disabled={!ready}
            aria-label={`Filter queue: ${decisionLabel[key]}`}
            aria-pressed={range === key}
            onClick={() => onFilter(range === key ? "all" : key)}
          >
            <i data-outcome={key} />
            {decisionLabel[key]} <b>{ready ? counts[i] : "—"}</b>
          </button>
        ))}
      </div>
    </section>
  );
}
