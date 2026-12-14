import { useEffect, useState } from 'react';
import { api } from './storage';
import { Chart } from './Chart';
import { Period, quantity } from './data';
interface Counts {
  requests: number;
  measured: number;
  input: number | null;
  output: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
  reasoning: number | null;
  apiEstimate: number | null;
  priced: number;
}
interface Report {
  summary: Counts & { turns: number };
  people: (Counts & {
    person: string;
    team: string;
    source: string;
    model: string;
  })[];
  turns: (Counts & {
    person: string;
    source: string;
    turnId: string | null;
    time: string;
    interrupted: number;
  })[];
  trend: { time: string; input: number; output: number }[];
}
const display = (n: number | null) =>
  n === null ? 'Unavailable' : quantity(n);
export function RuntimeUsage({
  space,
  from,
  to,
  period,
  setup,
}: {
  space: string | undefined;
  from: string;
  to: string;
  period: Period;
  setup: () => void;
}) {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    setReport(null);
    setError('');
    if (!space) return;
    const c = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const data = await api<Report>(
          '/' + space + '/runtime?' + new URLSearchParams({ from, to, period }),
          { signal: c.signal },
        );
        if (!c.signal.aborted) {
          setReport(data);
          setError('');
        }
      } catch (e) {
        if (!c.signal.aborted) setError((e as Error).message);
      } finally {
        if (!c.signal.aborted) timer = setTimeout(refresh, 30000);
      }
    }
    void refresh();
    return () => {
      c.abort();
      clearTimeout(timer);
    };
  }, [space, from, to, period, retry]);
  if (!space || (!error && report?.summary.requests === 0))
    return (
      <section className="ux-card import-card">
        <h2>
          {space ? 'No runtime requests in this period' : 'Connect a runtime'}
        </h2>
        <p>
          Send request counts from Codex or Claude Code to a signed-in
          workspace. The first report appears after a model request reaches the
          collector.
        </p>
        <button className="ux-primary" onClick={setup}>
          Open data sources
        </button>
      </section>
    );
  if (error)
    return (
      <section className="ux-card" role="alert">
        <p>{error}</p>
        <button onClick={() => setRetry((v) => v + 1)} className="ux-outline">
          Retry report
        </button>
      </section>
    );
  if (!report) return <p role="status">Loading runtime usage…</p>;
  const s = report.summary;
  return (
    <div className="history-report">
      <div className="metrics">
        {[
          ['Reported input', display(s.input)],
          ['Reported output', display(s.output)],
          ['Model requests', quantity(s.requests)],
          ['Identified turns', quantity(s.turns)],
        ].map(([label, value]) => (
          <article className="metric" key={label}>
            <div>{label}</div>
            <strong>{value}</strong>
          </article>
        ))}
      </div>
      <section className="ux-card">
        <h2>Measurement coverage</h2>
        <p>
          {quantity(s.measured)} of {quantity(s.requests)} requests reported
          token counts. {quantity(s.requests - s.measured)} unavailable. The
          chart includes measured requests. Cache reads and writes are included
          in input; reported reasoning tokens are included in output.
        </p>
        <p>
          Cache reads · {display(s.cacheRead)}　 Cache writes ·{' '}
          {display(s.cacheWrite)}　 Reasoning · {display(s.reasoning)}
        </p>
        <p>
          Estimated API-equivalent cost ·{' '}
          {s.apiEstimate === null
            ? 'Unavailable'
            : new Intl.NumberFormat('en-US', {
                style: 'currency',
                currency: 'USD',
                minimumFractionDigits: 2,
                maximumFractionDigits: 6,
              }).format(s.apiEstimate)}{' '}
          · {s.priced} of {s.requests} requests supplied an estimate.
        </p>
        <small>
          Refreshes every 30 seconds. Subscription fees are tracked separately.
        </small>
      </section>
      {s.measured > 0 && (
        <Chart
          period={period}
          start={new Date(from)}
          end={new Date(to)}
          rows={report.trend}
        />
      )}
      <section className="ux-card">
        <h2>Usage by person and model</h2>
        <p>Top 50 groups by reported tokens.</p>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {[
                  'Person',
                  'Department',
                  'Runtime',
                  'Model',
                  'Requests',
                  'Input',
                  'Output',
                ].map((x) => (
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.people.map((r, i) => (
                <tr key={i}>
                  <td>{r.person}</td>
                  <td>{r.team}</td>
                  <td>{r.source}</td>
                  <td>{r.model}</td>
                  <td>{r.requests}</td>
                  <td>{display(r.input)}</td>
                  <td>{display(r.output)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="ux-card">
        <h2>Recent turns</h2>
        <p>
          Up to 30 turns. A single prompt may trigger several model requests.
        </p>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {[
                  'Last request (UTC)',
                  'Person',
                  'Turn',
                  'Requests',
                  'Failed or cancelled',
                  'Input',
                  'Output',
                ].map((x) => (
                  <th key={x}>{x}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.turns.map((r, i) => (
                <tr key={i}>
                  <td>{r.time.slice(0, 19).replace('T', ' ')}</td>
                  <td>{r.person}</td>
                  <td>{r.turnId?.slice(0, 10) ?? 'Unavailable'}</td>
                  <td>{r.requests}</td>
                  <td>{r.interrupted}</td>
                  <td>{display(r.input)}</td>
                  <td>{display(r.output)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
