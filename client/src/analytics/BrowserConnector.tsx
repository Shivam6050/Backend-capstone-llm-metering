import { useEffect, useState } from 'react';
import { Laptop, PlugZap } from 'lucide-react';
import { bucketIndex, Period } from './data';
import { api, Space } from './storage';

const extensionId = 'eocaopiekmfdkejjeepgpfbbhiogbail';
type Runtime = {
  lastError?: unknown;
  sendMessage(
    id: string,
    message: unknown,
    callback: (response?: Record<string, boolean>) => void,
  ): void;
};
function connector(message: unknown) {
  const runtime = (window as Window & { chrome?: { runtime?: Runtime } }).chrome
    ?.runtime;
  return new Promise<Record<string, boolean>>((resolve, reject) => {
    const missing = () =>
      reject(
        Error(
          'Install the connector in this browser, then return here and connect again.',
        ),
      );
    if (!runtime?.sendMessage) return missing();
    runtime.sendMessage(extensionId, message, (result) => {
      if (runtime.lastError || !result) missing();
      else resolve(result);
    });
  });
}

export function BrowserConnector({
  space,
  signed,
  signIn,
}: {
  space?: Space;
  signed: boolean;
  signIn: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  async function pair(revoke = false) {
    if (!space) return;
    setBusy(true);
    try {
      if (revoke) {
        await api('/' + space.id + '/browser-key', { method: 'DELETE' });
        setMessage(
          'Browser uploads for your account in this workspace have been revoked.',
        );
      } else {
        await connector({ type: 'ping' });
        const { key } = await api<{ key: string }>(
          '/' + space.id + '/browser-key',
          { method: 'POST' },
        );
        const response = await connector({
          type: 'pair',
          key,
          workspace: space.name,
        });
        if (!response.paired)
          throw Error('Pairing failed. Try connecting again.');
        setMessage(
          'Connected. Open the extension and turn on ChatGPT or Claude to start collecting.',
        );
      }
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="ux-card import-card">
      <div className="ux-card-title">
        <h2>Browser connector</h2>
        <PlugZap size={20} />
      </div>
      <p>
        Track the prompts you send on ChatGPT and Claude. Your workspace
        receives the time, provider and character count under your account.
        Prompt text stays on your device.
      </p>
      <ol className="connector-steps">
        <li>
          <a href="/llm-meter-connector.zip" download>
            Download the desktop connector
          </a>{' '}
          and unzip it.
        </li>
        <li>
          In Chrome or Edge, open Extensions → Manage extensions. Enable
          Developer mode, choose <b>Load unpacked</b> and select the unzipped
          folder containing <code>manifest.json</code>.
        </li>
        <li>
          Select your personal or team workspace here, connect it, then enable
          the sites you want in the extension. Reload any chat tabs already
          open.
        </li>
      </ol>
      <div className="collector-actions">
        {space ? (
          <>
            <button
              className="ux-primary"
              disabled={busy}
              onClick={() => pair()}
            >
              Connect this browser
            </button>
            <button
              className="ux-outline"
              disabled={busy}
              onClick={() => pair(true)}
            >
              Revoke uploads
            </button>
          </>
        ) : signed ? (
          <p>Select an account workspace above to connect.</p>
        ) : (
          <button className="ux-primary" onClick={signIn}>
            Sign in to connect
          </button>
        )}
      </div>
      {space && (
        <small>
          Connecting replaces your previous browser key for this workspace and
          clears this extension’s local history and queued uploads.
        </small>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}

type BrowserGroup = {
  actorId: string;
  person: string;
  team: string;
  provider: string;
  prompts: number;
  characters: number;
  last: string;
};
type Bucket = { bucket: string; prompts: number };
function BrowserTrend({
  trend,
  period,
  from,
  to,
}: {
  trend: Bucket[];
  period: Period;
  from: string;
  to: string;
}) {
  const count =
    period === 'Day'
      ? 24
      : period === 'Month'
        ? (Date.parse(to) - Date.parse(from)) / 86400_000
        : 12;
  const values = Array<number>(count).fill(0);
  for (const b of trend)
    values[bucketIndex(period, new Date(b.bucket))] = b.prompts;
  const max = Math.max(1, ...values);
  const label = (i: number) =>
    period === 'Hour'
      ? from.slice(11, 14) + String(i * 5).padStart(2, '0')
      : period === 'Day'
        ? String(i).padStart(2, '0') + ':00'
        : period === 'Month'
          ? 'Day ' + (i + 1)
          : new Date(Date.UTC(2000, i, 1)).toLocaleDateString(undefined, {
              month: 'short',
              timeZone: 'UTC',
            });
  return (
    <figure className="browser-trend">
      <figcaption>
        {values.reduce((a, b) => a + b, 0).toLocaleString()} submitted prompts ·
        UTC
      </figcaption>
      <div
        className="browser-bars"
        role="img"
        aria-label={values
          .map((v, i) => label(i) + ' · ' + v + ' prompts')
          .join(', ')}
      >
        {values.map((v, i) => (
          <i
            key={i}
            title={label(i) + ' · ' + v + ' prompts'}
            style={{ height: v ? (100 * v) / max + '%' : '1px' }}
          />
        ))}
      </div>
      <div className="browser-axis">
        <span>{label(0)}</span>
        <span>{label(count - 1)}</span>
      </div>
    </figure>
  );
}
export function BrowserActivity({
  space,
  from,
  to,
  period,
}: {
  space: string;
  from: string;
  to: string;
  period: Period;
}) {
  const [rows, setRows] = useState<BrowserGroup[]>([]),
    [message, setMessage] = useState('Loading browser activity…');
  const [trend, setTrend] = useState<Bucket[]>([]);
  useEffect(() => {
    const c = new AbortController();
    let fetching = false;
    setRows([]);
    setTrend([]);
    setMessage('Loading browser activity…');
    async function refresh() {
      if (document.hidden || fetching) return;
      fetching = true;
      try {
        const report = await api<{ groups: BrowserGroup[]; trend: Bucket[] }>(
          '/' +
            space +
            '/browser-activity?' +
            new URLSearchParams({ from, to }),
          { signal: c.signal },
        );
        if (!c.signal.aborted) {
          setRows(report.groups);
          setTrend(report.trend);
          setMessage(
            report.groups.length
              ? ''
              : 'No browser prompts recorded in this period. Connect a browser in Data sources.',
          );
        }
      } catch {
        if (!c.signal.aborted)
          setMessage('Browser activity unavailable. Retrying automatically.');
      } finally {
        fetching = false;
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 20000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      c.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [space, from, to]);
  return (
    <section className="ux-card">
      <div className="ux-card-title">
        <h2>Browser prompt activity</h2>
        <Laptop size={18} />
      </div>
      <p>
        All connected people and sites in the selected period. Web chats report
        typed characters here. Token and cost charts use metered records.
      </p>
      {!!trend.length && (
        <BrowserTrend trend={trend} period={period} from={from} to={to} />
      )}
      {!!rows.length && (
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {[
                  'Person / department',
                  'Site',
                  'Sent prompts',
                  'Characters',
                  'Last sent (UTC)',
                ].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((g) => (
                <tr
                  key={JSON.stringify([
                    g.actorId,
                    g.person,
                    g.team,
                    g.provider,
                  ])}
                >
                  <td>
                    {g.person}
                    <small>{g.team}</small>
                  </td>
                  <td>{g.provider}</td>
                  <td>{g.prompts.toLocaleString()}</td>
                  <td>{g.characters.toLocaleString()}</td>
                  <td>{g.last.slice(0, 16).replace('T', ' ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
