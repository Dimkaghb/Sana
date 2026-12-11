import { useId, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  Maximize2,
  ScanLine,
  Minimize2,
} from "lucide-react";
import {
  decisionLabel,
  type DashboardData,
  type DashboardEvent,
} from "../types";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "./ui/dialog";
import { DensitySurface } from "./DensitySurface";
import { SimilarityPlot } from "./SimilarityPlot";
import "./population-map.css";

type Dot = NonNullable<DashboardData["population_map"]>["points"][number];
export type SelectedDot = Pick<
  Dot,
  "session_id" | "account_id" | "status" | "synthetic"
> &
  Partial<Pick<Dot, "operator_id">>;

const statuses = ["Normal", "Elevated", "Critical", "Unverified"] as const;
export type MapStatus = (typeof statuses)[number];

function statusFor(status: string): MapStatus {
  if (/CRITICAL|HOLD|BANNED/i.test(status)) return "Critical";
  if (/DRIFT|STRESS|WARN|STEP|ELEVATED/i.test(status)) return "Elevated";
  if (/NORMAL|SUCCESS/i.test(status)) return "Normal";
  return "Unverified";
}

export type MapSession = Dot & {
  id: string;
  label: string;
  description?: string;
  tone: MapStatus;
};

function collectSessions(data?: DashboardData) {
  const byId = new Map<string, Dot>();
  const map = data?.population_map;
  for (const [index, dot] of (map?.points ?? []).entries()) {
    byId.set(dot.session_id ?? `point-${index}`, dot);
  }
  const events = new Map(
    data?.events.map((event) => [event.session_id, event]),
  );
  for (const event of events.values()) {
    if (!event.map_point) continue;
    const stored = byId.get(event.session_id);
    if (map && "next" in map && !stored) continue;
    byId.set(event.session_id, {
      ...event.map_point,
      // Use the current model generation's position and cluster when available.
      ...stored,
      status:
        stored?.status === "BANNED" ? stored.status : event.map_point.status,
      session_id: event.session_id,
      account_id: event.account_id,
    });
  }

  return [...byId]
    .filter(([, dot]) => Number.isFinite(dot.x) && Number.isFinite(dot.y))
    .map(([id, dot]): MapSession => {
      const event = events.get(id);
      return {
        ...dot,
        id,
        label: event?.account_label ?? dot.account_id ?? dot.operator_id ?? id,
        description:
          event && (event.flags[0]?.title ?? decisionLabel[event.decision]),
        tone: statusFor(dot.status),
      };
    });
}

function sessionCount(count: number) {
  return `${count} ${count === 1 ? "session" : "sessions"}`;
}

function groupLabel(group: number) {
  return group < 0 ? "Ungrouped" : `Group ${group}`;
}

export function PopulationMap({
  data,
  selected,
  preview,
  unavailable,
  onSelect,
}: {
  data?: DashboardData;
  selected?: string;
  preview: boolean;
  unavailable: boolean;
  onSelect: (dot: SelectedDot) => void;
}) {
  const browserId = useId();
  const [expanded, setExpanded] = useState(false);
  function inspect(dot: SelectedDot) {
    setExpanded(false);
    onSelect(dot);
  }
  const sessions = useMemo(() => collectSessions(data), [data]);
  const [filter, setFilter] = useState<MapStatus>();
  const [group, setGroup] = useState<number>();
  const [stackId, setStackId] = useState<string>();
  const [projection, setProjection] = useState<"2D" | "Surface">("2D");
  const [caseId, setCaseId] = useState<string>();
  const rings = data?.rings ?? [];
  const caseRing = rings.find((r) => r.evidence_session_id === caseId);
  const caseSession =
    caseRing && sessions.find((s) => s.id === caseRing.evidence_session_id);
  const caseEvent =
    caseRing &&
    data?.events.find((e) => e.session_id === caseRing.evidence_session_id);
  function focusCase(id: string) {
    setFilter(undefined);
    openGroup();
    setProjection("2D");
    setCaseId(id);
  }

  const [highlighted, setHighlighted] = useState<number>();
  const visible = filter
    ? sessions.filter((session) => session.tone === filter)
    : sessions;
  const groups = new Map<number, MapSession[]>();
  for (const session of visible) {
    const members = groups.get(session.cluster_id) ?? [];
    members.push(session);
    groups.set(session.cluster_id, members);
  }
  const groupRows = [...groups].sort(
    ([left, a], [right, b]) =>
      Number(left < 0) - Number(right < 0) ||
      b.length - a.length ||
      left - right,
  );
  const groupSessions = group === undefined ? undefined : groups.get(group);
  const overview = !groupSessions;
  const stackSessions =
    stackId === undefined
      ? undefined
      : groupSessions?.filter((s) => [s.x, s.y].join(",") === stackId);
  const groupTotal = groupRows.filter(([id]) => id >= 0).length;
  const detail = stackSessions ?? groupSessions;
  function openGroup(next?: number) {
    setCaseId(undefined);
    setHighlighted(undefined);
    setStackId(undefined);
    setGroup(next);
  }
  function changeFilter(next?: MapStatus) {
    setCaseId(undefined);
    setHighlighted(undefined);
    setStackId(undefined);
    if (next && !groupSessions?.some((session) => session.tone === next))
      setGroup(undefined);
    setFilter(next);
  }
  const synthetic = sessions.filter((session) => session.synthetic).length;
  const ringEvidence = new Set(
    data?.rings?.map((ring) => ring.evidence_session_id),
  );
  const ringGroups = new Set(
    sessions
      .filter((session) => ringEvidence.has(session.id))
      .map((session) => session.cluster_id),
  );

  const header = (large: boolean) => (
    <header className="population-header">
      <div>
        <h2 id={large ? undefined : "population-title"}>Session similarity</h2>
        <p>
          {projection === "2D"
            ? "Each dot represents a transfer session. UMAP places sessions with similar tapping, typing or swiping patterns near one another."
            : "UMAP arranges transfer sessions by how people tap, type and swipe. The surface shows where similar sessions gather."}
        </p>
      </div>
      <div className="population-tools">
        <div
          className="population-switch"
          role="group"
          aria-label="Map projection"
        >
          {(["2D", "Surface"] as const).map((mode) => (
            <button
              type="button"
              key={mode}
              aria-pressed={projection === mode}
              onClick={() => {
                setProjection(mode);
                setCaseId(undefined);
                setStackId(undefined);
                setHighlighted(undefined);
              }}
            >
              {mode === "2D" ? "2D map" : "Density surface"}
            </button>
          ))}
        </div>
        {large ? (
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => setExpanded(false)}
          >
            <Minimize2 />
            <span className="sr-only">Collapse</span>
          </Button>
        ) : (
          <DialogTrigger asChild>
            <Button variant="ghost" size="icon-sm" title="Expand">
              <Maximize2 />
              <span className="sr-only">Expand</span>
            </Button>
          </DialogTrigger>
        )}
      </div>
    </header>
  );
  const contents = !data ? (
    <p role="status">
      {unavailable ? "Map service unavailable" : "Loading map…"}
    </p>
  ) : (
    <>
      <div className="population-layout">
        <a className="population-skip" href={`#${browserId}`}>
          Skip to behavior groups
        </a>
        <div className="population-main">
          <div className="population-plot-meta">
            <span aria-live="polite">
              {groupSessions ? (
                <>
                  <button
                    type="button"
                    className="population-back"
                    aria-label="Return to group overview"
                    onClick={() => openGroup()}
                  >
                    All groups
                  </button>
                  <ChevronRight size={13} />
                  {groupLabel(group!)}
                </>
              ) : (
                <>
                  {groupTotal} {groupTotal === 1 ? "group" : "groups"}
                </>
              )}
              <span className="population-total">
                {sessionCount((groupSessions ?? visible).length)}
              </span>
            </span>
            {!!rings.length && (
              <button
                type="button"
                className="map-case-trigger"
                aria-pressed={!!caseRing}
                onClick={() => {
                  if (caseRing) setCaseId(undefined);
                  else
                    focusCase(
                      (
                        rings.find((r) =>
                          sessions.some((s) => s.id === r.evidence_session_id),
                        ) ?? rings[0]
                      ).evidence_session_id,
                    );
                }}
              >
                <ScanLine size={15} />
                {caseRing ? "Clear case focus" : "Show linked-account case"}
              </button>
            )}
          </div>
          {projection === "2D" ? (
            <SimilarityPlot
              groups={groupRows}
              group={overview ? undefined : group}
              domain={
                overview
                  ? sessions
                  : sessions.filter((s) => s.cluster_id === group)
              }
              evidenceId={caseSession?.id}
              highlighted={caseRing ? undefined : highlighted}
              selected={selected}
              onHighlight={setHighlighted}
              onGroup={openGroup}
              onInspect={(members) => {
                if (members.length === 1) inspect(members[0]);
                else setStackId([members[0].x, members[0].y].join(","));
              }}
            />
          ) : (
            <DensitySurface
              points={groupSessions ?? visible}
              domain={sessions}
            />
          )}
          <div
            className="population-legend"
            role="group"
            aria-label="Filter by session status"
          >
            <button
              type="button"
              aria-pressed={!filter}
              onClick={() => changeFilter(undefined)}
            >
              All <b>{sessions.length}</b>
            </button>
            {statuses.map((status) => {
              const count = sessions.filter(
                (session) => session.tone === status,
              ).length;
              return (
                <button
                  type="button"
                  key={status}
                  aria-pressed={filter === status}
                  disabled={!count}
                  onClick={() =>
                    changeFilter(filter === status ? undefined : status)
                  }
                >
                  <i data-tone={status} aria-hidden="true" />
                  {status} <b>{count}</b>
                </button>
              );
            })}
          </div>
        </div>
        <aside
          id={browserId}
          tabIndex={-1}
          className="population-browser"
          aria-label="Behavior groups and sessions"
        >
          {caseRing ? (
            <div className="map-case-inspector">
              <span className="map-case-kicker">INVESTIGATION LEAD</span>
              <h3>Cross-account match</h3>
              {rings.length > 1 && (
                <label>
                  Evidence session
                  <select
                    aria-label="Choose linked-account case"
                    value={caseRing.evidence_session_id}
                    onChange={(e) => focusCase(e.target.value)}
                  >
                    {rings.map((r) => (
                      <option
                        key={r.evidence_session_id}
                        value={r.evidence_session_id}
                      >
                        {r.evidence_session_id}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="map-case-score">
                <strong>{caseRing.match_confidence.toFixed(3)}</strong>
                <span>Cosine similarity</span>
              </div>
              <p>
                {caseRing.accounts.length} linked accounts in the saved identity
                match. Map proximity alone does not establish a link.
              </p>
              <ul aria-label="Accounts linked by the identity match">
                {caseRing.accounts.map((a) => (
                  <li key={a.account_id}>{a.account_id}</li>
                ))}
              </ul>
              <small>
                {!caseSession
                  ? "Evidence position not on this page."
                  : sessions.some(
                        (s) =>
                          s.id !== caseId &&
                          s.x === caseSession.x &&
                          s.y === caseSession.y,
                      )
                    ? "The marker shares coordinates with other sessions; only the evidence session is highlighted."
                    : "The marker identifies the evidence session, not its entire group."}
              </small>
              {caseEvent && (
                <Button
                  className="map-case-open"
                  onClick={() =>
                    inspect(
                      caseSession ?? {
                        session_id: caseEvent.session_id,
                        account_id: caseEvent.account_id,
                        operator_id: caseRing.operator_id,
                        status:
                          caseEvent.map_point?.status ?? caseEvent.decision,
                      },
                    )
                  }
                >
                  Open evidence <ArrowUpRight size={15} />
                </Button>
              )}
              {!caseEvent && (
                <a
                  className="population-back"
                  href="#suspected-mule-rings"
                  onClick={() => setExpanded(false)}
                >
                  View saved ring record <ArrowUpRight size={15} />
                </a>
              )}
            </div>
          ) : (
            <>
              <div className="population-browser-head">
                {stackSessions && (
                  <button
                    type="button"
                    className="population-back"
                    onClick={() => openGroup(group)}
                  >
                    <ArrowLeft size={14} aria-hidden="true" />{" "}
                    {groupLabel(group!)}
                  </button>
                )}
                <h3>
                  {stackSessions
                    ? "Overlapping sessions"
                    : groupSessions
                      ? groupLabel(group!)
                      : "Groups"}
                </h3>
                <p aria-live="polite">
                  {detail
                    ? sessionCount(detail.length)
                    : groupRows.length
                      ? "Bars show the status mix."
                      : "No sessions match this filter."}
                </p>
                {group !== undefined && group >= 0 && ringGroups.has(group) && (
                  <a
                    className="population-back"
                    href="#suspected-mule-rings"
                    onClick={() => setExpanded(false)}
                  >
                    Suspected mule ring{" "}
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </a>
                )}
              </div>
              {detail ? (
                <ul className="population-list">
                  {detail.map((session) => (
                    <li key={session.id}>
                      <button type="button" onClick={() => inspect(session)}>
                        <i
                          className="population-status"
                          data-tone={session.tone}
                          aria-hidden="true"
                        />
                        <span>
                          <strong>
                            {session.description ?? session.label}
                          </strong>
                          {session.description && (
                            <small>{session.label}</small>
                          )}
                          <small>{session.session_id ?? session.id}</small>
                          <small
                            className="population-row-tone"
                            data-tone={session.tone}
                          >
                            {session.status === "BANNED"
                              ? "Banned"
                              : session.tone}
                            {session.synthetic ? " · Seed" : ""}
                          </small>
                        </span>
                        <ArrowUpRight size={16} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <ul className="population-list population-groups">
                  {groupRows.map(([id, members]) => (
                    <li key={id}>
                      <button
                        type="button"
                        onClick={() => openGroup(id)}
                        data-highlighted={highlighted === id}
                        onMouseEnter={() => setHighlighted(id)}
                        onMouseLeave={() => setHighlighted(undefined)}
                        onFocus={() => setHighlighted(id)}
                        onBlur={() => setHighlighted(undefined)}
                      >
                        <span>
                          <strong>{groupLabel(id)}</strong>
                          {id >= 0 && ringGroups.has(id) && (
                            <small aria-hidden="true">
                              Suspected mule ring
                            </small>
                          )}
                        </span>
                        <span
                          className="population-composition"
                          aria-hidden="true"
                        >
                          {statuses.map((tone) => {
                            const count = members.filter(
                              (s) => s.tone === tone,
                            ).length;
                            return (
                              count > 0 && (
                                <i
                                  key={tone}
                                  data-tone={tone}
                                  style={{ flexGrow: count }}
                                  title={tone + " · " + count}
                                />
                              )
                            );
                          })}
                        </span>
                        <span className="population-group-size">
                          {members.length}
                          <span className="sr-only">
                            {" "}
                            {members.length === 1 ? "session" : "sessions"}
                          </span>
                        </span>
                        <ChevronRight size={14} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </aside>
      </div>
      <footer className="population-footer">
        <details className="population-guide">
          <summary>How to read this map</summary>
          <p>
            A group can include different people with similar interactions. In
            2D, each dot represents a session. Sessions at identical coordinates
            share a dot. Select a group to inspect its sessions. Hollow dots
            have unverified status.
          </p>
          <p>
            UMAP (Uniform Manifold Approximation and Projection) turns each
            session’s behavioral profile into a point on a flat map. Neither
            direction measures a single behavior: moving right does not mean
            faster typing, for example. Nearby points suggest similar profiles,
            not necessarily the same person.
          </p>
          <p>
            The surface uses those same points. Each session adds a small bump;
            overlapping bumps form peaks, while valleys have fewer sessions
            nearby. Contours connect places with equal density. Heights are
            scaled to the highest peak on the current page after filtering, so
            they are not absolute counts or fraud scores.
          </p>
        </details>
        {(preview || synthetic > 0) && (
          <span className="population-note">
            {preview
              ? "Synthetic fixture data"
              : synthetic +
                (synthetic === 1
                  ? " synthetic session"
                  : " synthetic sessions")}
          </span>
        )}
      </footer>
    </>
  );
  return (
    <Dialog open={expanded} onOpenChange={setExpanded}>
      <section
        className="panel population-panel"
        aria-labelledby="population-title"
      >
        {header(false)}
        {!expanded && contents}
      </section>
      {expanded && (
        <DialogContent
          className="population-panel population-expanded"
          showCloseButton={false}
          aria-describedby={undefined}
        >
          <DialogTitle className="sr-only">Expanded population map</DialogTitle>
          {header(true)}
          {contents}
        </DialogContent>
      )}
    </Dialog>
  );
}

export function Waveform({ event }: { event?: DashboardEvent }) {
  const wave = event?.recoil_waveform || [];
  const times = wave.map((p) => p.t_ms),
    min = Math.min(...times),
    max = Math.max(...times);
  const scale = Math.max(0.001, ...wave.map((p) => Math.abs(p.az_delta)));
  const path = wave
    .map(
      (p, i) =>
        (i ? "L" : "M") +
        (12 + ((p.t_ms - min) / (max - min || 1)) * 286) +
        " " +
        (50 - (p.az_delta / scale) * 40),
    )
    .join(" ");
  return (
    <div className="wave">
      <div>
        <span>Z-axis recoil</span>
        <small>m/s²</small>
      </div>
      {wave.length ? (
        <svg
          viewBox="0 0 310 100"
          role="img"
          aria-label={
            "Recoil waveform across " +
            wave.length +
            " observations, peak " +
            scale.toFixed(3) +
            " meters per second squared"
          }
        >
          <path d="M0 50h310" stroke="#c1ccda" strokeDasharray="3 4" />
          <path d={path} fill="none" stroke="var(--navy)" strokeWidth="2" />
        </svg>
      ) : (
        <p>Waveform unavailable</p>
      )}
    </div>
  );
}
