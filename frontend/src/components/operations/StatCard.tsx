import type { LucideIcon } from "lucide-react";
import { money } from "../../types";

// Read-only adaptation of Bencho's Rolling counter: a clipped strip per digit.
// Separators and the accessible value retain the application's own formatting.
function RollingValue({ text }: { text: string }) {
  return (
    <>
      <span className="sr-only">{text}</span>
      <span className="op-digits" aria-hidden="true">
        {Array.from(text, (ch, i) =>
          /[0-9]/.test(ch) ? (
            <span className="op-digit" key={text.length - i}>
              <span
                className="op-strip"
                style={{ transform: `translateY(-${Number(ch)}em)` }}
              >
                {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => (
                  <span key={d}>{d}</span>
                ))}
              </span>
            </span>
          ) : (
            <span key={text.length - i}>{ch}</span>
          ),
        )}
      </span>
    </>
  );
}

// Adapted from BoardUI's FooterStatCard (see the adjacent MIT notices).
// The footer names the underlying measure rather than inventing a trend.
export function StatCard({
  icon: Icon,
  label,
  value,
  unit,
  sub,
  color,
}: {
  icon: LucideIcon;
  label: string;
  value?: number | null;
  unit: string;
  sub: string;
  color: string;
}) {
  return (
    <section
      className="op-stat flex min-w-0 flex-col rounded-2xl p-2"
      aria-label={label}
    >
      <div className="flex items-center gap-2.5 px-2 pt-1">
        <span className="op-tile" data-tone={color}>
          <Icon aria-hidden size={17} />
        </span>
        <h2>{label}</h2>
      </div>
      <div className="op-value px-2">
        {value == null ? (
          <span aria-label="Unavailable">—</span>
        ) : (
          <RollingValue text={money(value)} />
        )}
        {value != null && unit && <small>{unit}</small>}
      </div>
      <div className="op-caption mt-auto rounded-lg px-2.5 py-1.5">{sub}</div>
    </section>
  );
}
