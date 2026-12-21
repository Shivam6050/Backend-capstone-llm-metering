import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Activity as Pulse,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Boxes,
  ChevronLeft,
  ChevronRight,
  Database,
  Layers3,
  LayoutDashboard,
  LogIn,
  LogOut,
  PanelLeft,
  ScanLine,
  Sparkles,
  UsersRound,
  Wallet,
  Waypoints,
} from 'lucide-react';
import {
  Activity,
  compact,
  demo,
  groups,
  Period,
  periodBounds,
  quantity,
  summarize,
  reconcileUsage,
} from './data';
import { RuntimeUsage } from './RuntimeUsage';
import { PersonalHistory } from './history/PersonalHistory';
import { Chart } from './Chart';
import { ImportPanel } from './ImportPanel';
import { Teams } from './Teams';
import { CostScenario } from './CostScenario';
import { NativeSources, NativeOverview } from './NativeReports';
import { BrowserConnector, BrowserActivity } from './BrowserConnector';
import { Collector } from './Collector';
import { api, readCloud, readLocal, Space } from './storage';
import './workspace.css';

const nav = [
  { label: 'Overview', icon: LayoutDashboard },
  { label: 'Attribution', icon: Waypoints },
  { label: 'Prompt coach', icon: Sparkles },
  { label: 'Runtime usage', icon: Pulse },
  { label: 'Personal history', icon: BarChart3 },
  { label: 'Data sources', icon: Database },
  { label: 'Team access', icon: UsersRound },
] as const;
type View = (typeof nav)[number]['label'];
const viewPaths: Record<View, string> = {
  Overview: '', Attribution: 'attribution', 'Prompt coach': 'prompt-coach', 'Runtime usage': 'runtime',
  'Personal history': 'personal-history', 'Data sources': 'data-sources', 'Team access': 'team-access',
};
function currentView(): View {
  const path = new URLSearchParams(location.search).get('view') ?? '';
  return nav.find(item => viewPaths[item.label] === path)?.label ?? 'Overview';
}
type Dimension = 'actorId' | 'team' | 'task' | 'provider' | 'model';
const dimensions: Record<Dimension, string> = {
  actorId: 'Person',
  team: 'Department',
  task: 'Workload',
  provider: 'Provider',
  model: 'Model',
};
const descriptions: Record<View, string> = {
  Overview: 'Follow token usage across people, models and workloads.',
  Attribution:
    'Explore who used tokens, which models they used and what the work was for.',
  'Prompt coach': 'Review patterns in the prompts you chose to analyze.',
  'Runtime usage': 'Track reported tokens across model requests, people and turns.',
  'Personal history': 'Explore the prompts and replies in your ChatGPT and Claude exports.',
  'Data sources': 'Bring your own usage records into this workspace.',
  'Team access':
    'Create a shared workspace or manage the people contributing activity.',
};
const tips = [
  {
    key: 'repeated',
    title: 'Review repeated instructions',
    text: 'An identical user prompt appeared earlier in the same file. Save a template or reuse the previous result when the task is unchanged.',
  },
  {
    key: 'long-context',
    title: 'Narrow the supplied context',
    text: 'The associated prompt contained at least 4,000 characters. Try sending a relevant excerpt and compare answer quality and token use.',
  },
  {
    key: 'vague',
    title: 'Specify the expected result',
    text: 'A short instruction such as “try again” leaves the target unclear. Include the deliverable, constraint and one acceptance check.',
  },
];
const palette = ['#137363', '#94ce9d', '#f2bd72', '#8596d7', '#ca86a1'];
const formatUsd = (n: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: n < 0.01 ? 5 : 2,
  }).format(n);
function rangeLabel(p: Period, d: Date) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    year: 'numeric',
    ...(p !== 'Year' && { month: 'short' }),
    ...(['Day', 'Hour'].includes(p) && { day: 'numeric' }),
    ...(p === 'Hour' && { hour: '2-digit', hourCycle: 'h23' }),
  }).format(d);
}
function Ranked({
  rows,
  by,
  choose,
}: {
  rows: Activity[];
  by: Dimension;
  choose: (value: string) => void;
}) {
  const table = groups(rows, by),
    total = table.reduce((n, g) => n + g.input + g.output, 0);
  return (
    <div className="ranked">
      {!table.length && <p>No activity matches this selection.</p>}
      {table.map((g, index) => (
        <button
          key={g.value}
          onClick={() => choose(g.value)}
          className="rank-row"
        >
          <span className="rank-index">
            {String(index + 1).padStart(2, '0')}
          </span>
          <span className="rank-label">
            <b>{g.name}</b>
            <span className="rank-track">
              <i
                style={{
                  width:
                    (total ? (100 * (g.input + g.output)) / total : 0) + '%',
                }}
              />
            </span>
          </span>
          <span>
            {quantity(g.input + g.output)}
            <small>{g.count} events</small>
          </span>
        </button>
      ))}
    </div>
  );
}
function Coach({
  rows,
  details = false,
}: {
  rows: Activity[];
  details?: boolean;
}) {
  const reviewed = rows.filter((r) => r.signal !== 'unreviewed'),
    flags = tips
      .map((t) => ({
        ...t,
        events: reviewed.filter((r) => r.signal === t.key),
      }))
      .filter((t) => t.events.length)
      .sort((a, b) => b.events.length - a.events.length);
  return (
    <div className="coach-body">
      <p>
        {quantity(reviewed.length)} of {quantity(rows.length)} usage events have
        prompt-pattern data.
      </p>
      {flags.length ? (
        flags.map((f) => (
          <article className="tip" key={f.key}>
            <span className="tip-icon">
              <ScanLine size={17} />
            </span>
            <div>
              <h3>{f.title}</h3>
              <small>
                {quantity(f.events.length)} linked events ·{' '}
                {compact(summarize(f.events).input)} input tokens
              </small>
              {details && <p>{f.text}</p>}
            </div>
          </article>
        ))
      ) : (
        <p>
          {reviewed.length
            ? 'No configured pattern matched this selection.'
            : 'Enable prompt analysis when importing a session to see suggestions here.'}
        </p>
      )}
    </div>
  );
}
function ProviderMix({ rows }: { rows: Activity[] }) {
  const list = groups(rows, 'provider'),
    total = list.reduce((n, g) => n + g.input + g.output, 0);
  let stop = 0;
  const segments = list.map((g, i) => {
    const start = stop;
    stop += total ? ((g.input + g.output) * 100) / total : 0;
    return palette[i % palette.length] + ' ' + start + '% ' + stop + '%';
  });
  return (
    <section className="ux-card mix">
      <div className="ux-card-title">
        <h2>Provider share</h2>
        <Layers3 size={17} />
      </div>
      <div
        className="donut"
        style={
          total
            ? { background: 'conic-gradient(' + segments.join(',') + ')' }
            : {}
        }
        aria-hidden="true"
      >
        <div>
          <strong>{list.length}</strong>
          <small>providers</small>
        </div>
      </div>
      {list.map((g, i) => (
        <div className="mix-line" key={g.value}>
          <i style={{ background: palette[i % palette.length] }} />
          <span>{g.name}</span>
          <b>
            {total ? (((g.input + g.output) * 100) / total).toFixed(1) : 0}%
          </b>
        </div>
      ))}
      {!list.length && <p>No providers in this period.</p>}
    </section>
  );
}
type User = { id: string; name: string };
export function Workspace({
  user,
  onAuth,
  onTools,
  onLogout,
}: {
  user: User | null;
  onAuth: () => void;
  onTools: () => void;
  onLogout: () => void;
}) {
  const [view, setView] = useState<View>(currentView),
    [space, setSpace] = useState(() => {
      try {
        return localStorage.getItem('llm-meter-device') === 'active' || user
          ? 'device'
          : 'demo';
      } catch {
        return user ? 'device' : 'demo';
      }
    }),
    [spaces, setSpaces] = useState<Space[]>([]),
    [spaceError, setSpaceError] = useState(''),
    [mobile, setMobile] = useState(false);
  const [period, setPeriod] = useState<Period>('Month'),
    [date, setDate] = useState(() => new Date()),
    [rows, setRows] = useState<Activity[]>([]),
    [loading, setLoading] = useState(true),
    [err, setErr] = useState(''),
    [revision, reload] = useState(0);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const menuDialog = useRef<HTMLDialogElement>(null);
  function dismissMenu() {
    menuDialog.current?.close();
    setMobile(false);
    menuToggle.current?.focus();
  }
  const [spaceAttempt, retrySpaces] = useState(0);
  const [importNotice, setImportNotice] = useState('');
  const [feed, setFeed] = useState<'combined' | 'imports' | 'runtime'>('combined');
  const [dim, setDim] = useState<Dimension>('actorId'),
    [filters, setFilters] = useState<Partial<Record<Dimension, string>>>({}),
    [page, setPage] = useState(0);
  useEffect(() => { setFeed('combined'); }, [space]);
  const [start, end] = periodBounds(period, date);
  const from = start.toISOString(),
    to = end.toISOString();
  const active = spaces.find((s) => s.id === space);
  const sample = useMemo(
    () => (space === 'demo' ? demo(new Date()) : []),
    [space],
  );
  function chooseSpace(id: string) {
    setImportNotice('');
    setSpace(id);
    if (user) {
      try { sessionStorage.setItem('llm-meter-workspace-' + user.id, id); } catch {}
    }
  }
  async function refreshSpaces(id: string) {
    const updated = await api<Space[]>('');
    setSpaces(updated);
    chooseSpace(id);
    setFilters({});
    setSpaceError('');
  }
  useEffect(() => {
    if (!user) return;
    const c = new AbortController();
    api<Space[]>('', { signal: c.signal })
      .then((list) => {
        if (!c.signal.aborted) {
          setSpaces(list);
          let previous: string | null = null;
          try { previous = sessionStorage.getItem('llm-meter-workspace-' + user.id); } catch {}
          const available = previous === 'device' || previous === 'demo' || list.some(s => s.id === previous);
          setSpace(previous && available ? previous : list.find(s => s.personal)?.id ?? 'device');
          setSpaceError('');
        }
      })
      .catch(() => {
        if (!c.signal.aborted)
          setSpaceError(
            'Account workspaces are unavailable. Device imports still work.',
          );
      });
    return () => c.abort();
  }, [user?.id, spaceAttempt]);
  useEffect(() => {
    const c = new AbortController();
    setRows([]);
    setLoading(true);
    setErr('');
    setPage(0);
    let busy = false;
    const cloud = space !== 'device' && space !== 'demo';
    async function refresh() {
      if (busy || c.signal.aborted) return;
      busy = true;
      try {
        const data = space === 'demo' ? sample.filter(r => r.time >= from && r.time < to)
          : space === 'device' ? await readLocal(from, to) : await readCloud(space, from, to, c.signal);
        if (!c.signal.aborted) { setRows(data); setErr(''); }
      } catch (error) {
        if (!c.signal.aborted) setErr((error as Error).message);
      } finally {
        busy = false;
        if (!c.signal.aborted) setLoading(false);
      }
    }
    const whenVisible = () => { if (!document.hidden) void refresh(); };
    void refresh();
    const timer = cloud ? window.setInterval(whenVisible, 30000) : undefined;
    if (cloud) document.addEventListener('visibilitychange', whenVisible);
    return () => { c.abort(); clearInterval(timer); document.removeEventListener('visibilitychange', whenVisible); };
  }, [space, from, to, revision, sample]);
  useEffect(() => {
    if (space === 'demo' || space === 'device') {
      try {
        localStorage.setItem(
          'llm-meter-device',
          space === 'device' ? 'active' : 'demo',
        );
      } catch {}
    }
  }, [space]);
  useEffect(() => {
    const restore = () => { setView(currentView()); setMobile(false); };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);
  function go(v: View) {
    setImportNotice('');
    const url = new URL(location.href);
    if (viewPaths[v]) url.searchParams.set('view', viewPaths[v]);
    else url.searchParams.delete('view');
    if (url.href !== location.href) window.history.pushState(null, '', url);
    setView(v);
    setMobile(false);
  }
  function pick(k: Dimension, value: string) {
    setFilters((f) => ({ ...f, [k]: value }));
    setPage(0);
  }
  const sources = useMemo(() => reconcileUsage(rows), [rows]);
  const selectedRows = sources.runtime.length ? sources[feed] : sources.imports;
  const visible = useMemo(
    () =>
      selectedRows.filter((r) =>
        Object.entries(filters).every(([k, v]) => r[k as Dimension] === v),
      ),
    [selectedRows, filters],
  );
  const totals = summarize(visible),
    all = totals.input + totals.output;
  const recent = useMemo(
    () => [...visible].sort((a, b) => b.time.localeCompare(a.time)),
    [visible],
  );
  const loadingReport = loading || !!err;
  const isReport =
    view === 'Overview' || view === 'Attribution' || view === 'Prompt coach';
  useLayoutEffect(() => {
    if (!mobile || !menuDialog.current) return;
    const dialog = menuDialog.current;
    dialog.showModal();
    const desktop = window.matchMedia('(min-width: 641px)');
    const onResize = () => { if (desktop.matches) setMobile(false); };
    desktop.addEventListener('change', onResize);
    return () => { desktop.removeEventListener('change', onResize); dialog.close(); };
  }, [mobile]);
  const navigation = <>
        <div className="ux-brand">
          <img src="/llm-meter.svg" alt="" width="37" height="37" />
          <span>
            LLM <b>Meter</b>
          </span>
        </div>
        <div className="side-caption">WORKSPACE</div>
        <nav aria-label="Workspace">
          {nav.map(({ label, icon: Icon }) => (
            <button
              key={label}
              title={label}
              aria-current={view === label ? 'page' : undefined}
              onClick={() => go(label)}
            >
              <Icon size={18} />
              {label}
            </button>
          ))}
        </nav>
        <div className="side-bottom">
          <button title="Billing tools" onClick={onTools}>
            <Wallet size={17} /> Billing tools <ArrowRight size={14} />
          </button>
          <button title={user ? 'Sign out' : 'Sign in'} onClick={() => { setMobile(false); if (user) onLogout(); else onAuth(); }}>
            {user ? <LogOut size={17} /> : <LogIn size={17} />}{' '}
            {user ? 'Sign out' : 'Sign in'}
          </button>
        </div>
  </>;
  return (
    <div className="ux-shell">
      <a className="ux-skip" href="#usage-main">Skip to content</a>
      <aside className="ux-side">{navigation}</aside>
      <div className="ux-body">
        <header className="ux-top">
          <button
            ref={menuToggle}
            aria-label="Toggle navigation"
            aria-haspopup="dialog"
            aria-expanded={mobile}
            className="mobile-toggle"
            onClick={() => setMobile(!mobile)}
          >
            <PanelLeft size={20} />
          </button>
          <span className="mobile-wordmark">
            <img src="/llm-meter.svg" alt="" width="23" height="23" />
            LLM Meter
          </span>
          <span className="breadcrumb">
            Workspace <ChevronRight size={13} /> <b>{view}</b>
          </span>
          {view === 'Personal history' ? <span className="space-picker">This browser</span> : <label className="space-picker">
            <Boxes size={16} />
            <span className="sr-only">Select workspace</span>
            <select
              value={space}
              onChange={(e) => {
                chooseSpace(e.target.value);
                setFilters({});
                setPage(0);
              }}
            >
              <option value="demo">Demo workspace</option>
              <option value="device">This device</option>
              {spaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>}
        </header>
        {mobile && <dialog ref={menuDialog} aria-label="Workspace navigation" className="ux-drawer"
          onCancel={event => { event.preventDefault(); dismissMenu(); }}
          onClick={event => { if (event.target === event.currentTarget) dismissMenu(); }}>
          <div className="ux-side drawer-panel">
            <button type="button" className="drawer-close" onClick={dismissMenu}>Close navigation</button>
            {navigation}
          </div>
        </dialog>}
        <main id="usage-main" className="ux-main" tabIndex={-1}>
          <div className="view-title">
            <div>
              <div className="context-label">
                <i />
                {view === 'Personal history' ? 'Private to this browser' : space === 'demo'
                  ? 'Sample data'
                  : space === 'device'
                    ? 'Device workspace'
                    : active?.personal
                      ? 'Personal workspace'
                      : active?.owner
                        ? 'Team overview'
                        : 'Your team activity'}
              </div>
              <h1>{view === 'Overview' ? 'Usage overview' : view}</h1>
              <p>{descriptions[view]}</p>
            </div>
            {isReport && (
              <button className="ux-primary" onClick={() => go('Data sources')}>
                <ArrowDownToLine size={16} /> Data sources
              </button>
            )}
          </div>
          {importNotice && <p role="status" className="notice">{importNotice}</p>}
          {view !== 'Personal history' && spaceError && (
            <p className="notice" role="status">
              {spaceError}{' '}
              <button
                onClick={() => retrySpaces(n => n + 1)}
              >
                Retry
              </button>
            </p>
          )}
          {(isReport || view === 'Personal history' || view === 'Runtime usage') && (
              <div className="filters">
                <div className="segments" aria-label="Calendar period">
                  {(['Hour', 'Day', 'Month', 'Year'] as Period[]).map((p) => (
                    <button
                      aria-pressed={period === p}
                      onClick={() => setPeriod(p)}
                      key={p}
                    >
                      {p}
                    </button>
                  ))}
                </div>
                <div className="calendar">
                  <button
                    aria-label="Previous period"
                    onClick={() => setDate(periodBounds(period, date, -1)[0])}
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <label title="Select date or hour (UTC)">
                    <span>{rangeLabel(period, start)} · UTC</span>
                    <input
                      aria-label="Jump to UTC date or hour"
                      type={period === 'Hour' ? 'datetime-local' : 'date'}
                      value={date
                        .toISOString()
                        .slice(0, period === 'Hour' ? 16 : 10)}
                      onChange={(e) => {
                        if (e.target.value) {
                          const d = new Date(
                            e.target.value +
                              (period === 'Hour' ? 'Z' : 'T00:00:00Z'),
                          );
                          if (Number.isFinite(+d)) setDate(d);
                        }
                      }}
                    />
                  </label>
                  <button aria-label="Next period" onClick={() => setDate(end)}>
                    <ChevronRight size={16} />
                  </button>
                </div>
              </div>
          )}
          {isReport && (<>
              {sources.runtime.length > 0 && <div className="ux-card">
                <label>Usage source <select value={feed} onChange={e => { setFeed(e.target.value as typeof feed); setPage(0); }}>
                  <option value="combined">Combined, runtime first</option>
                  <option value="imports">Imports only</option><option value="runtime">Runtime only</option>
                </select></label>
                {sources.unlinked > 0 && <p>{sources.unlinked} imported records share a person, provider and UTC day with runtime usage but have no matching request ID. Combined totals use runtime for that overlap. Select Imports only to review all imported records.</p>}
              </div>}
              <div className="filter-chips">
                {Object.entries(filters).map(([k, v]) => (
                  <button
                    key={k}
                    onClick={() => {
                      setFilters((f) => {
                        const copy = { ...f };
                        delete copy[k as Dimension];
                        return copy;
                      });
                      setPage(0);
                    }}
                  >
                    {dimensions[k as Dimension]} ·{' '}
                    {k === 'actorId'
                      ? (rows.find((r) => r.actorId === v)?.person ?? v)
                      : v}{' '}
                    ×
                  </button>
                ))}
              </div>
              {loadingReport ? (
                <section className="ux-card" role="status">
                  {loading ? (
                    'Loading usage…'
                  ) : (
                    <>
                      {err}{' '}
                      <button
                        className="ux-outline"
                        onClick={() => reload((v) => v + 1)}
                      >
                        Retry
                      </button>
                    </>
                  )}
                </section>
              ) : (
                <>
                  {view === 'Overview' && (
                    <>
                      <div className="metrics">
                        {[
                          {
                            label: 'Total tokens',
                            value: compact(all),
                            detail:
                              quantity(totals.input) +
                              ' in / ' +
                              quantity(totals.output) +
                              ' out',
                            icon: Pulse,
                          },
                          {
                            label: 'Usage events',
                            value: quantity(visible.length),
                            detail:
                              compact(
                                visible.length
                                  ? Math.round(all / visible.length)
                                  : 0,
                              ) + ' tokens per event',
                            icon: BarChart3,
                          },
                          {
                            label: 'Cached input',
                            value: totals.input
                              ? Math.round(
                                  (totals.cached / totals.input) * 100,
                                ) + '%'
                              : '—',
                            detail: compact(totals.cached) + ' cached tokens',
                            icon: Layers3,
                          },
                          {
                            label: 'Reported cost',
                            value: totals.priced ? formatUsd(totals.usd) : '—',
                            detail:
                              totals.priced +
                              ' of ' +
                              visible.length +
                              ' events priced',
                            icon: Wallet,
                          },
                        ].map(({ label, value, detail, icon: Icon }) => (
                          <article className="metric" key={label}>
                            <div>
                              {label}
                              <Icon size={17} />
                            </div>
                            <strong>{value}</strong>
                            <small>{detail}</small>
                          </article>
                        ))}
                      </div>
                      {active?.owner && <NativeOverview key={space} space={space} />}
                      {active && <BrowserActivity key={space + from} period={period} space={space} from={from} to={to} />}
                      <div className="chart-grid">
                        <Chart
                          key={period + from}
                          rows={visible}
                          period={period}
                          start={start}
                          end={end}
                        />
                        <ProviderMix rows={visible} />
                      </div>
                      {!visible.length && (
                        <div className="notice">
                          No usage for this selection. Import a session, clear a
                          filter, or select a different period.
                        </div>
                      )}
                      <div className="lower-grid">
                        <section className="ux-card">
                          <div className="ux-card-title">
                            <h2>Top workloads</h2>
                            <button
                              onClick={() => {
                                setDim('task');
                                go('Attribution');
                              }}
                            >
                              Explore <ArrowRight size={14} />
                            </button>
                          </div>
                          <Ranked
                            rows={visible}
                            by="task"
                            choose={(v) => {
                              pick('task', v);
                              go('Attribution');
                            }}
                          />
                        </section>
                        <section className="ux-card">
                          <div className="ux-card-title">
                            <h2>Coaching opportunities</h2>
                            <button onClick={() => go('Prompt coach')}>
                              Review <ArrowRight size={14} />
                            </button>
                          </div>
                          <Coach rows={visible} />
                        </section>
                      </div>
                    </>
                  )}
                  {view === 'Attribution' && (
                    <>
                      <section className="ux-card">
                        <div className="ux-card-title">
                          <h2>Token breakdown</h2>
                          <label>
                            <span className="sr-only">Group by</span>
                            <select
                              value={dim}
                              onChange={(e) =>
                                setDim(e.target.value as Dimension)
                              }
                            >
                              {Object.entries(dimensions).map(([k, v]) => (
                                <option key={k} value={k}>
                                  {v}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>
                        <Ranked
                          rows={visible}
                          by={dim}
                          choose={(v) => pick(dim, v)}
                        />
                      </section>
                      <section className="ux-card">
                        <div className="ux-card-title">
                          <h2>Activity ledger</h2>
                          <small>{quantity(recent.length)} events</small>
                        </div>
                        <div className="table-scroll">
                          <table>
                            <thead>
                              <tr>
                                {[
                                  'UTC time',
                                  'Person / department',
                                  'Workload',
                                  'Source / model',
                                  'Input',
                                  'Output',
                                  'Cached',
                                  'USD',
                                ].map((h) => (
                                  <th key={h}>{h}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {recent
                                .slice(page * 25, page * 25 + 25)
                                .map((r) => (
                                  <tr key={JSON.stringify([r.actorId, r.source, r.provider, r.id])}>
                                    <td>
                                      {r.time.slice(0, 16).replace('T', ' ')}
                                    </td>
                                    <td>
                                      {r.person}
                                      <small>{r.team}</small>
                                    </td>
                                    <td>{r.task}</td>
                                    <td>
                                      {r.source}
                                      <small>{r.model}</small>
                                    </td>
                                    <td>{quantity(r.input)}</td>
                                    <td>{quantity(r.output)}</td>
                                    <td>{quantity(r.cached)}</td>
                                    <td>
                                      {r.usd === null ? '—' : formatUsd(r.usd)}
                                    </td>
                                  </tr>
                                ))}
                            </tbody>
                          </table>
                        </div>
                        {!recent.length && <p>No events in this selection.</p>}
                        {recent.length > 25 && (
                          <div className="pager">
                            <button
                              disabled={!page}
                              aria-label="Previous page"
                              onClick={() => setPage((p) => p - 1)}
                            >
                              <ArrowLeft size={16} />
                            </button>
                            Page {page + 1} of {Math.ceil(recent.length / 25)}
                            <button
                              disabled={(page + 1) * 25 >= recent.length}
                              aria-label="Next page"
                              onClick={() => setPage((p) => p + 1)}
                            >
                              <ArrowRight size={16} />
                            </button>
                          </div>
                        )}
                      </section>
                    </>
                  )}
                  {view === 'Prompt coach' && (
                    <>
                      <section className="ux-card">
                        <div className="ux-card-title">
                          <h2>Prompt pattern review</h2>
                          <Sparkles size={19} />
                        </div>
                        <Coach rows={visible} details />
                        <p className="coach-foot">
                          Counts describe model events linked to a prompt. Test
                          suggestions on comparable tasks and check the result
                          before changing your workflow.
                        </p>
                      </section>
                      <section className="ux-card"><div className="ux-card-title"><h2>Rewrite a prompt before sending</h2><Sparkles size={19}/></div>
                        <p>Open the LLM Meter extension in a ChatGPT or Claude tab and choose “Suggest a rewrite”. The free Qwen model runs through Ollama on your computer. You can compare lengths and copy a suggestion after reviewing it.</p>
                        <button className="ux-outline" onClick={() => go('Data sources')}>Get the browser connector</button>
                      </section>
                      <CostScenario rows={visible} />
                    </>
                  )}
                </>
              )}
            </>
          )}
          {view === 'Runtime usage' && <RuntimeUsage key={'runtimeusage:' + space} space={user && active ? space : undefined} from={from} to={to} period={period} setup={()=>go('Data sources')} />}
          {view === 'Personal history' && <PersonalHistory from={from} to={to} period={period} onDate={setDate} />}
          {view === 'Data sources' && (user && active ? <Collector key={'collector:' + space} space={space} /> : <section className="ux-card import-card"><h2>Automatic runtime tracking</h2><p>Use your personal or team workspace to connect Codex hooks or the Claude Code telemetry bridge.</p>{!user && <button className="ux-primary" onClick={onAuth}>Sign in to connect a runtime</button>}<a className="ux-outline" href="/llm-meter-plugin.zip" download>Download plugin and setup guide</a></section>)}
          {view === 'Data sources' && <section className="ux-card import-card"><h2>Personal ChatGPT and Claude exports</h2><p>Explore visible prompt and reply estimates from your personal account, including conversations saved from mobile.</p><button className="ux-outline" onClick={() => go('Personal history')}>Import personal chat history</button></section>}
          {view === 'Data sources' && <NativeSources key={'native-'+space} space={active} signed={!!user} signIn={onAuth} />}
          {view === 'Data sources' && <BrowserConnector key={'browserconnector:' + space} space={active} signed={!!user} signIn={onAuth} />}
          {view === 'Data sources' && (
            <ImportPanel
              key={'importpanel:' + space}
              space={space}
              onSaved={(time, message) => {
                if (space === 'demo') chooseSpace('device');
                setDate(new Date(time));
                setFilters({});
                reload((v) => v + 1);
                go('Overview');
                setImportNotice(message);
              }}
            />
          )}

          {view === 'Team access' && (
            <Teams
              key={'teams:' + space}
              signed={!!user}
              space={active}
              onSignIn={onAuth}
              onSpace={refreshSpaces}
            />
          )}
        </main>
      </div>
    </div>
  );
}
