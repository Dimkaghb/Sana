import { Label } from "../components/ui/label";
import { Checkbox } from "../components/ui/checkbox";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "../components/ui/collapsible";
import { ReviewOverview } from "../components/operations/ReviewOverview";
import { SignalGraphs } from "../components/operations/SignalGraphs";
import { StatCard } from "../components/operations/StatCard";
import "../components/operations/workspace.css";
import { Badge } from "../components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../components/ui/table";
import {
  NativeSelect,
  NativeSelectOption,
} from "../components/ui/native-select";
import { Input } from "../components/ui/input";
import { Button } from "../components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "../components/ui/dialog";
import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  UsersRound,
  ChevronLeft,
  ChevronRight,
  LogOut,
  ArrowDownToLine,
  ArrowRight,
  ArrowUpRight,
  Ban,
  CircleDot,
  Coins,
  Fingerprint,
  Layers3,
  ListFilter,
  LockKeyhole,
  FolderSearch,
  Network,
  ShieldCheck,
  Smartphone,
  Search,
  X,
  Zap,
} from "lucide-react";
import { DecisionExplanation } from "../components/DecisionExplanation";
import { FraudRings } from "../components/FraudRings";
import { AccountDirectory } from "../components/AccountDirectory";
import { Signals } from "../components/Signals";
import { TelemetryXRay } from "../components/TelemetryXRay";
import { Theme } from "../components/Theme";
import { signOut } from "../components/WorkspaceAccess";
import { Brand } from "../components/Brand";
import {
  PopulationMap,
  Waveform,
  type SelectedDot,
} from "../components/PopulationMap";
import { fixtureData, fixtureIdentities } from "../demo";
import {
  decisionLabel,
  money,
  type DashboardData,
  type DashboardEvent,
} from "../types";

function useFeed(
  preview: boolean,
  map: boolean,
  account: string,
  cursor: string,
) {
  const [data, setData] = useState<DashboardData>();
  const [status, setStatus] = useState("Connecting");
  const [refreshKey, setRefreshKey] = useState(0);
  const refresh = useCallback(() => setRefreshKey((v) => v + 1), []);
  useEffect(() => {
    if (preview) {
      setStatus("Fixture preview");
      return;
    }
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout>,
      refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let socket: WebSocket | undefined,
      loading = false,
      dirty = false,
      failed = false;
    // A response may have been sampled before a socket event. Keep only the
    // arrivals during that request, not an unbounded history of past cases.
    const arrivals = new Map<string, DashboardEvent>();
    const limit = 200;
    function schedule() {
      if (refreshTimer !== undefined || controller.signal.aborted) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = undefined;
        void load();
      }, 100);
    }
    async function load() {
      if (loading) {
        dirty = true;
        return;
      }
      loading = true;
      arrivals.clear();
      try {
        const params = new URLSearchParams({ include_map: String(map) });
        if (map) params.set("map_page", cursor);
        if (account) params.set("account", account);
        const response = await fetch("/api/v1/dashboard/init?" + params, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) throw Error();
        const next: DashboardData = await response.json();
        if (!Array.isArray(next.events) || !next.kpis) throw Error();
        if (controller.signal.aborted) return;
        const stored = new Set(next.events.map((e) => e.session_id));
        const missing = [...arrivals.values()]
          .reverse()
          .filter((e) => !stored.has(e.session_id));
        setData({
          ...next,
          events: [...missing, ...next.events].slice(0, limit),
        });
        failed = false;
        if (socket?.readyState === WebSocket.OPEN) setStatus("Connected");
      } catch {
        failed = true;
        if (!controller.signal.aborted) setStatus("Service unavailable");
      } finally {
        loading = false;
        arrivals.clear();
        if (dirty) {
          dirty = false;
          schedule();
        }
      }
    }
    function connect(attempt = 0) {
      if (controller.signal.aborted) return;
      socket = new WebSocket(
        (location.protocol === "https:" ? "wss://" : "ws://") +
          location.host +
          "/ws/dashboard",
      );
      socket.onopen = () => {
        attempt = 0;
        setStatus("Connected");
        void load();
      };
      socket.onmessage = ({ data: raw }) => {
        try {
          const event = JSON.parse(raw);
          if (
            event.type === "SESSION_SCORED" &&
            (!account || event.account_id === account)
          ) {
            if (loading) {
              arrivals.set(event.session_id, event);
              if (arrivals.size > limit)
                arrivals.delete(arrivals.keys().next().value!);
            }
            setData((prev) =>
              !prev ||
              prev.events.some((e) => e.session_id === event.session_id)
                ? prev
                : {
                    ...prev,
                    events: [event, ...prev.events].slice(0, limit),
                  },
            );
          }
          // Recover totals, identity details and active phones from the server.
          schedule();
        } catch {
          setStatus("Invalid update");
        }
      };
      socket.onclose = () => {
        if (controller.signal.aborted) return;
        setStatus("Reconnecting");
        retry = setTimeout(
          () => connect(attempt + 1),
          Math.min(12000, 800 * 2 ** attempt),
        );
      };
    }
    setData(undefined);
    setStatus("Connecting");
    connect();
    void load();
    // The queue remains usable even when the proxy temporarily loses WebSockets.
    function resume() {
      if (document.visibilityState === "visible") schedule();
    }
    document.addEventListener("visibilitychange", resume, {
      signal: controller.signal,
    });
    window.addEventListener("online", schedule, { signal: controller.signal });
    const recovery = setInterval(() => {
      if (failed || socket?.readyState !== WebSocket.OPEN) void load();
    }, 3000);
    return () => {
      controller.abort();
      clearInterval(recovery);
      clearTimeout(retry);
      clearTimeout(refreshTimer);
      if (socket) {
        socket.onopen = socket.onmessage = socket.onclose = null;
        socket.close();
      }
    };
  }, [preview, refreshKey, map, account, cursor]);
  return { data: preview ? fixtureData : data, status, refresh };
}
const time = (s: string) =>
  new Date(s).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
export function Dashboard({ alias }: { alias?: string }) {
  const preview =
    new URLSearchParams(location.search).get("mode") === "fixtures";
  const views = [
    ["queue", "Transfer review", ListFilter],
    ["map", "Population map", Network],
    ["signals", "Signal windows", Activity],
    ["accounts", "Accounts", UsersRound],
  ] as const;
  const view =
    views.find(([path]) => path === location.pathname.split("/")[2])?.[0] ||
    "queue";
  const [accountFilter, setAccountFilter] = useState(
    new URLSearchParams(location.search).get("account") || "",
  );

  const [pages, setPages] = useState(["first"]);
  const { data, status, refresh } = useFeed(
    preview,
    view === "map",
    accountFilter,
    pages.at(-1)!,
  );
  const [selected, setSelected] = useState<string>();
  const [dot, setDot] = useState<SelectedDot>();
  const [token, setToken] = useState("");
  const [target, setTarget] = useState("");
  const [notice, setNotice] = useState("");
  const [ownerVerified, setOwnerVerified] = useState(false);
  const [working, setWorking] = useState(false);
  const [dossier, setDossier] = useState<Record<string, unknown>>();
  const [range, setRange] = useState("all");
  const [credentials, setCredentials] = useState(false);

  const events = data?.events || [];
  const priority = {
    STEALTH_HOLD: -1,
    MIRAGE_HOLD: 0,
    STEP_UP_LIVENESS: 1,
    SUCCESS: 2,
  };
  const scoped = events.filter(
    (e) => !accountFilter || e.account_id === accountFilter,
  );
  const visible = scoped.filter((e) => range === "all" || e.decision === range);
  // Live service order is newest first. Keep the curated order in the static preview.
  if (preview)
    visible.sort((a, b) => priority[a.decision] - priority[b.decision]);
  const caseIndex = Math.max(
    0,
    visible.findIndex((e) => e.session_id === selected),
  );
  const current = visible[caseIndex];
  const active = data?.active_sessions || [];
  const liveTarget = active.includes(target) ? target : active[0];
  const selectedEvent = events.find((e) => e.session_id === dot?.session_id);
  const sessionIdentity =
    selectedEvent && data?.session_identity?.[selectedEvent.session_id];
  const canEnroll =
    !preview &&
    data?.ml_mode === "live" &&
    dot?.status !== "BANNED" &&
    !dot?.synthetic &&
    sessionIdentity?.eligible_for_enrollment;
  const fixtureIdentity =
    preview && selectedEvent
      ? fixtureIdentities[selectedEvent.session_id]
      : undefined;
  const confidence =
    fixtureIdentity?.match_confidence ?? sessionIdentity?.match_confidence;
  const linked =
    fixtureIdentity?.linked_account_ids ||
    sessionIdentity?.linked_account_ids ||
    (Array.isArray(dossier?.linked_account_ids)
      ? dossier.linked_account_ids.filter(
          (id): id is string => typeof id === "string",
        )
      : undefined);
  const visibleAccounts = dot?.operator_id
    ? Array.from(
        new Set([
          ...events
            .filter((e) => e.map_point?.operator_id === dot.operator_id)
            .map((e) => e.account_id),
          ...(data?.population_map?.points || [])
            .filter((p) => p.operator_id === dot.operator_id)
            .map((p) => p.account_id)
            .filter((id): id is string => !!id),
        ]),
      )
    : [];
  function close() {
    setCredentials(false);
    setDot(undefined);
    setDossier(undefined);
    setOwnerVerified(false);
  }
  async function action(endpoint: string, body?: unknown, download = false) {
    if (!token && !alias) {
      setNotice("Enter an analyst access token to continue.");
      setCredentials(true);
      return;
    }
    setWorking(true);
    setNotice("");
    try {
      const res = await fetch(endpoint, {
        method: download ? "GET" : "POST",
        headers: {
          ...(token ? { Authorization: "Bearer " + token } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!res.ok)
        throw Error(
          res.status === 401 || res.status === 403
            ? "Access denied. Check the analyst token."
            : "Service returned " + res.status,
        );
      if (download) {
        setDossier(await res.json());
        setNotice("");
      } else {
        if (endpoint.endsWith("/enroll")) {
          const result = await res.json();
          setOwnerVerified(false);
          setNotice(
            "Owner enrollment confirmed. Baseline sessions for future scoring: " +
              result.baseline_sessions_count +
              ".",
          );
        } else setNotice("Command accepted.");
        refresh();
      }
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Request failed.");
    } finally {
      setWorking(false);
    }
  }
  function selectCase(id: string) {
    setSelected(id);
    if (window.matchMedia("(max-width: 900px)").matches)
      document.getElementById("case-evidence")?.focus();
  }
  function inspect(e: DashboardEvent) {
    setSelected(e.session_id);
    const projection = data?.population_map?.points.find(
      (p) => p.session_id === e.session_id,
    );
    setDot({
      operator_id: e.map_point?.operator_id,
      synthetic: projection?.synthetic,
      status:
        projection?.status === "BANNED"
          ? "BANNED"
          : e.map_point?.status || e.decision,
      session_id: e.session_id,
      account_id: e.account_id,
    });
  }
  const metrics = [
    {
      icon: Activity,
      label: "Monitored sessions",
      value: data?.kpis.sessions,
      unit: "",
      sub: "All scored transfers",
      color: "mint",
    },
    {
      icon: Coins,
      label: "Held transfer value",
      value: data?.kpis.held_amount_kzt,
      unit: "₸",
      sub: "Simulated transfers on hold",
      color: "sand",
    },
  ];
  return (
    <div className="console operations-workspace">
      <aside className="workrail">
        <a className="rail-brand" href={"/dashboard" + location.search}>
          <Brand />
        </a>
        <form className="op-lookup" action="/dashboard/accounts" role="search">
          <Search size={15} />
          <input
            name="q"
            aria-label="Find account by alias"
            placeholder="Find account…"
            autoComplete="off"
          />
          {preview && <input type="hidden" name="mode" value="fixtures" />}
          <button type="submit" aria-label="Search accounts">
            ↵
          </button>
        </form>
        <nav aria-label="Investigation views">
          {views.map(([path, title, Icon]) => (
            <Button
              key={path}
              aria-pressed={view === path}
              onClick={() => {
                const url = new URL(location.href);
                url.pathname =
                  path === "queue" ? "/dashboard" : "/dashboard/" + path;
                url.searchParams.delete("account");
                location.assign(url);
              }}
            >
              <Icon size={17} />
              {title}
              {path === "queue" && data && (
                <small className="op-nav-count">{data.kpis.sessions}</small>
              )}
            </Button>
          ))}
        </nav>
        <div className="rail-foot">
          <Fingerprint />
          <div>
            <strong>Analyst workspace</strong>
            <span>SANA Shield · Risk desk</span>
          </div>
        </div>
      </aside>
      <header className="topbar">
        <div className="crumb">
          <i className="op-avatar">S</i> SANA team <ChevronRight size={14} />{" "}
          Analyst <ChevronRight size={14} />{" "}
          <b>{views.find((v) => v[0] === view)?.[1]}</b>
        </div>
        <div className="env" data-state={preview ? "preview" : status}>
          <i />
          {preview ? "Fixture preview" : status}
        </div>
        <div className="toplinks">
          <Theme />
          <a href={preview ? "/mobile?mode=fixtures" : "/mobile"}>
            <Smartphone size={16} /> Mobile
          </a>
          <a href={preview ? "/guardian?mode=fixtures" : "/guardian"}>
            <ShieldCheck size={16} /> Guardian
          </a>
          {alias ? (
            <Button
              onClick={() =>
                signOut("analyst").catch(() =>
                  setNotice("Sign-out failed. Try again."),
                )
              }
            >
              <LogOut size={16} />
              {alias}
            </Button>
          ) : (
            <Button
              onClick={() => {
                setCredentials(true);
                setNotice("");
              }}
            >
              <LockKeyhole size={16} />
              <span>Analyst access</span>
            </Button>
          )}
        </div>
      </header>
      <main className="desk">
        <div className="overview">
          <div>
            <h1>
              {view === "queue"
                ? "Transfer operations"
                : view === "map"
                  ? "Population map"
                  : view === "signals"
                    ? "Signal windows"
                    : "Account directory"}
            </h1>
            <p className="op-intro">
              {view === "queue"
                ? preview
                  ? "Prerecorded examples. Phone actions do not update this preview."
                  : "Confirmed phone transfers appear here automatically, newest first."
                : view === "map"
                  ? "Explore similar sessions and review linked accounts."
                  : view === "signals"
                    ? "Watch Telemetry X-Ray or inspect a recorded session."
                    : "Find an account and review its transfer history."}
            </p>
          </div>
          <div className="op-actions">
            {preview && (
              <Button asChild variant="outline">
                <a href="/dashboard">Open live dashboard</a>
              </Button>
            )}
            <Label className="source">
              <Layers3 size={15} />
              <NativeSelect
                aria-label="Data source"
                value={preview ? "fixtures" : "live"}
                onChange={(e) => {
                  const url = new URL(location.href);
                  if (e.target.value === "fixtures")
                    url.searchParams.set("mode", "fixtures");
                  else url.searchParams.delete("mode");
                  location.assign(url);
                }}
              >
                <NativeSelectOption value="live">
                  Service feed
                </NativeSelectOption>
                <NativeSelectOption value="fixtures">
                  Fixture preview
                </NativeSelectOption>
              </NativeSelect>
            </Label>
            {view === "queue" && (
              <Button
                className="op-primary"
                disabled={!current}
                onClick={() => current && inspect(current)}
              >
                <FolderSearch size={16} /> Review case
              </Button>
            )}
          </div>
        </div>
        {view === "queue" && (
          <div className="op-metrics">
            {metrics.map((metric) => (
              <StatCard key={metric.label} {...metric} />
            ))}
            <ReviewOverview
              events={scoped}
              ready={!!data}
              range={range}
              onFilter={setRange}
            />
          </div>
        )}
        {view === "queue" && !preview && (
          <TelemetryXRay
            active={active}
            events={events}
            preview={false}
            liveOnly
          />
        )}
        {view === "signals" && (
          <TelemetryXRay active={active} events={events} preview={preview} />
        )}
        {view === "map" ? (
          <>
            <PopulationMap
              key={pages.at(-1)}
              preview={preview}
              unavailable={status === "Service unavailable"}
              data={data}
              selected={selected}
              onSelect={(d) => {
                setDot(d);
                setSelected(d.session_id);
              }}
            />
            {data &&
              !preview &&
              data.ml_mode === "live" &&
              !data.population_map && (
                <p role="status">
                  Population service unavailable. Showing recent scored
                  transfers.
                </p>
              )}
            {(pages.length > 1 || data?.population_map?.next) && (
              <div className="page-buttons">
                <Button
                  disabled={pages.length === 1}
                  onClick={() => setPages((p) => p.slice(0, -1))}
                >
                  Previous points
                </Button>
                <span>Page {pages.length}</span>
                <Button
                  disabled={!data?.population_map?.next}
                  onClick={() =>
                    setPages((p) => [...p, data!.population_map!.next!])
                  }
                >
                  Next points
                </Button>
              </div>
            )}
            {!!data?.rings?.length && (
              <FraudRings
                rings={data.rings}
                preview={preview}
                token={token}
                refresh={refresh}
              />
            )}
          </>
        ) : view === "signals" ? (
          <Signals events={events} preview={preview} />
        ) : view === "accounts" ? (
          <AccountDirectory events={events} preview={preview} />
        ) : (
          <div id="review" className="analysis-grid review-grid">
            <div className="op-queue-column">
              <section className="panel ledger">
                <header className="panel-head">
                  <div>
                    <h2>Transfer queue</h2>
                    {!preview && selected && (
                      <Button
                        variant="ghost"
                        onClick={() => setSelected(undefined)}
                      >
                        Follow latest
                      </Button>
                    )}
                    {accountFilter && (
                      <Button
                        onClick={() => {
                          setAccountFilter("");
                          const url = new URL(location.href);
                          url.searchParams.delete("account");
                          history.replaceState(null, "", url);
                        }}
                      >
                        {accountFilter} ×
                      </Button>
                    )}
                  </div>
                  <NativeSelect
                    aria-label="Filter decisions"
                    value={range}
                    onChange={(e) => setRange(e.target.value)}
                  >
                    <NativeSelectOption value="all">
                      All decisions
                    </NativeSelectOption>
                    {Object.entries(decisionLabel).map(([k, v]) => (
                      <NativeSelectOption key={k} value={k}>
                        {v}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </header>
                <div className="table-scroll">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Time · local</TableHead>
                        <TableHead>Account</TableHead>

                        <TableHead>Risk</TableHead>
                        <TableHead>Decision</TableHead>
                        <TableHead />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visible.map((e) => (
                        <TableRow
                          key={e.session_id}
                          className={
                            current?.session_id === e.session_id ? "chosen" : ""
                          }
                        >
                          <TableCell>
                            {time(e.timestamp)}
                            {e.transfer && (
                              <small className="receipt-meta">
                                {money(e.transfer.amount_kzt)} ₸<br />
                                {e.transfer.reference_code}
                              </small>
                            )}
                          </TableCell>
                          <TableCell>
                            <Button
                              variant="ghost"
                              className="case-select"
                              aria-pressed={
                                current?.session_id === e.session_id
                              }
                              onClick={() => selectCase(e.session_id)}
                            >
                              {e.account_label}
                              <small>
                                {e.decision_explanation?.reasons[0]?.title ||
                                  e.flags.find((f) => f.severity !== "INFO")
                                    ?.title ||
                                  e.session_id}
                              </small>
                            </Button>
                          </TableCell>

                          <TableCell>{e.overall_risk_score ?? "—"}</TableCell>
                          <TableCell>
                            <Badge className={"badge " + e.decision}>
                              {decisionLabel[e.decision]}
                            </Badge>
                          </TableCell>
                          <TableCell>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={"Inspect " + e.session_id}
                              onClick={() => inspect(e)}
                            >
                              <ArrowUpRight size={16} />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {!visible.length && (
                  <div className="empty-row">
                    <CircleDot size={17} /> No matching sessions
                  </div>
                )}
              </section>
              <SignalGraphs
                events={visible}
                selected={current?.session_id}
                onSelect={selectCase}
              />
            </div>
            <section
              className="panel signal"
              id="case-evidence"
              tabIndex={-1}
              aria-label="Selected transfer evidence"
            >
              <header className="panel-head">
                <div>
                  <h2>Transfer evidence</h2>
                  <p className="case-name">
                    {current?.account_label || "No transfer selected"}
                  </p>
                </div>
                <a className="op-back" href="#review">
                  Back to queue
                </a>
                {current && (
                  <div
                    className="case-pager"
                    role="group"
                    aria-label="Navigate filtered cases"
                  >
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Previous case"
                      disabled={caseIndex === 0}
                      onClick={() =>
                        setSelected(visible[caseIndex - 1].session_id)
                      }
                    >
                      <ChevronLeft />
                    </Button>
                    <span aria-live="polite">
                      {caseIndex + 1} / {visible.length}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Next case"
                      disabled={caseIndex === visible.length - 1}
                      onClick={() =>
                        setSelected(visible[caseIndex + 1].session_id)
                      }
                    >
                      <ChevronRight />
                    </Button>
                  </div>
                )}
              </header>
              <div className="signal-body">
                {current && (
                  <DecisionExplanation
                    compact
                    event={current}
                    preview={preview}
                  />
                )}
                {current && (
                  <details key={current.session_id} className="op-details">
                    <summary>Component scores and waveform</summary>{" "}
                    <div className="score-head">
                      <span>Highest component score</span>
                      <strong>
                        {current?.overall_risk_score ?? "—"}
                        <small>/100</small>
                      </strong>
                    </div>
                    {(
                      [
                        ["anti_rat_physics_risk", "Touch physics"],
                        ["coercion_stress_risk", "Coercion signals"],
                        ["operator_mismatch_risk", "Operator mismatch"],
                      ] as const
                    ).map(([key, label]) => {
                      const score = current?.scores[key];
                      return (
                        <div className="bar" key={key}>
                          <div>
                            <span>{label}</span>
                            <b>{score ?? "Unavailable"}</b>
                          </div>
                          <i>
                            <b
                              style={{
                                width: (score ?? 0) + "%",
                              }}
                            />
                          </i>
                        </div>
                      );
                    })}
                    <Waveform event={current} />
                  </details>
                )}
                {current && (
                  <>
                    {!current.decision_explanation?.evidence && (
                      <div className="evidence-operator">
                        <span>Matched operator</span>
                        <code>
                          {current.map_point?.operator_id || "Unavailable"}
                        </code>
                      </div>
                    )}
                    <Button
                      className="dossier-link"
                      onClick={() => inspect(current)}
                    >
                      Open dossier <ArrowUpRight size={15} />
                    </Button>
                  </>
                )}
              </div>
            </section>
          </div>
        )}
        {view === "queue" && (
          <details className="op-demo-tools">
            <summary>Demo controls</summary>
            <section className="toolbar">
              <a href={preview ? "/guardian?mode=fixtures" : "/guardian"}>
                {preview ? "Preview Guardian" : "Open Guardian"}
              </a>
              {preview && (
                <Button
                  onClick={() => {
                    setRange("all");
                    setSelected(undefined);
                    close();
                    setNotice("Fixture preview reset.");
                  }}
                >
                  Reset preview
                </Button>
              )}
              <NativeSelect
                aria-label="Active mobile session"
                value={liveTarget || ""}
                onChange={(e) => setTarget(e.target.value)}
              >
                {!active.length && (
                  <NativeSelectOption value="">
                    No mobile session connected
                  </NativeSelectOption>
                )}
                {active.map((s) => (
                  <NativeSelectOption key={s}>{s}</NativeSelectOption>
                ))}
              </NativeSelect>
              <Button
                disabled={preview || working || !liveTarget}
                onClick={() =>
                  void action("/api/v1/demo/inject-rat-click", {
                    session_id: liveTarget,
                  })
                }
              >
                <Zap size={15} /> Simulate remote click
              </Button>
            </section>
          </details>
        )}
        {notice && (
          <p role="status" className="notice">
            {notice}
          </p>
        )}
        <footer className="console-foot">
          <span>
            <ShieldCheck size={14} /> SANA Shield
          </span>
          <span>
            {preview
              ? "Synthetic fixture data"
              : data
                ? "Identity service · " + data.ml_mode
                : "Waiting for service"}
          </span>
        </footer>
      </main>
      <Dialog
        open={!!dot || credentials}
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogContent
          className="dossier-dialog"
          showCloseButton={false}
          aria-describedby={undefined}
        >
          <Button className="dialog-close" onClick={close} aria-label="Close">
            <X size={20} />
          </Button>
          {credentials ? (
            <>
              <LockKeyhole className="dialog-symbol" />
              <DialogTitle>Analyst access</DialogTitle>
              <p>Enter the demo operator token for this tab.</p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  close();
                  setNotice("Analyst token saved for this tab.");
                }}
              >
                <Input
                  type="password"
                  autoComplete="off"
                  aria-label="Analyst token"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                />
                <Button className="primary">
                  Continue <ArrowRight size={16} />
                </Button>
              </form>
            </>
          ) : (
            dot && (
              <>
                <Fingerprint className="dialog-symbol" />
                <p className="eyebrow">OPERATOR DOSSIER</p>
                <DialogTitle>
                  {dot.operator_id || "Session evidence"}
                </DialogTitle>
                <p className="mono">{dot.account_id}</p>
                {dot.synthetic && <p>Synthetic seed session</p>}
                {(dot.status === "BANNED" || dot.status === "UNVERIFIED") && (
                  <p>Operator status · {dot.status.toLowerCase()}</p>
                )}
                {dot.operator_id && (
                  <div className="flag">
                    <b>{linked ? "Linked accounts" : "Accounts in view"}</b>
                    <p>
                      {(linked || visibleAccounts).join(" · ") || "Unavailable"}
                    </p>
                    {confidence != null && (
                      <p>
                        {preview || data?.ml_mode === "mock"
                          ? "Fixture match"
                          : "Operator match"}{" "}
                        · {confidence.toFixed(4)} cosine similarity
                      </p>
                    )}
                  </div>
                )}
                {selectedEvent && (
                  <DecisionExplanation
                    event={selectedEvent}
                    preview={preview}
                  />
                )}
                {!!selectedEvent?.recoil_waveform.length && (
                  <Waveform event={selectedEvent} />
                )}
                {!!selectedEvent?.flags.length && (
                  <details className="decision-support">
                    <summary>Recorded flags</summary>
                    {selectedEvent.flags.map((f) => (
                      <div className="flag" key={f.code}>
                        <b>{f.title}</b>
                        <p>{f.detail}</p>
                      </div>
                    ))}
                  </details>
                )}
                {!selectedEvent?.flags.length && (
                  <p>No session flags available.</p>
                )}
                <div className="dialog-actions">
                  <Button
                    disabled={preview || working || !dot.operator_id}
                    onClick={() =>
                      void action(
                        "/api/v1/operators/" +
                          encodeURIComponent(dot.operator_id!) +
                          "/ban",
                      )
                    }
                  >
                    <Ban size={16} /> Ban operator
                  </Button>
                  <Button
                    disabled={preview || working || !selectedEvent}
                    onClick={() =>
                      void action(
                        "/api/v1/cases/" +
                          encodeURIComponent(selectedEvent!.session_id) +
                          "/export-antifraud",
                        undefined,
                        true,
                      )
                    }
                  >
                    <ArrowDownToLine size={16} /> Preview dossier
                  </Button>
                </div>
                {canEnroll && (
                  <div className="enrollment">
                    <Label>
                      <Checkbox
                        checked={ownerVerified}
                        onCheckedChange={(value) =>
                          setOwnerVerified(value === true)
                        }
                      />{" "}
                      I independently verified this account owner for this
                      session.
                    </Label>
                    <Button
                      className="primary"
                      disabled={working || !ownerVerified}
                      onClick={() =>
                        void action(
                          "/api/v1/sessions/" +
                            encodeURIComponent(selectedEvent!.session_id) +
                            "/enroll",
                          { owner_verified: true },
                        )
                      }
                    >
                      Enroll verified session
                    </Button>
                  </div>
                )}
                {dossier && (
                  <Collapsible defaultOpen className="export-preview">
                    <CollapsibleTrigger asChild>
                      <Button variant="ghost">Case export preview</Button>
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <pre>{JSON.stringify(dossier, null, 2)}</pre>
                      <Button
                        className="primary"
                        onClick={() => {
                          const url = URL.createObjectURL(
                            new Blob([JSON.stringify(dossier, null, 2)], {
                              type: "application/json",
                            }),
                          );
                          const link = document.createElement("a");
                          link.href = url;
                          link.download =
                            "sana-case-" +
                            (dossier.case_id || "demo") +
                            ".json";
                          link.click();
                          setTimeout(() => URL.revokeObjectURL(url), 1000);
                        }}
                      >
                        Download JSON <ArrowDownToLine size={16} />
                      </Button>
                    </CollapsibleContent>
                  </Collapsible>
                )}
                {notice && <p role="status">{notice}</p>}
              </>
            )
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
