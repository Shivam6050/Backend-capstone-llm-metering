import { useEffect, useState } from 'react';
import { Cable, ShieldCheck } from 'lucide-react';
import { api, Space } from './storage';

type Provider = 'chatgpt' | 'claude';
const names = { chatgpt: 'ChatGPT Enterprise', claude: 'Claude Enterprise' };
const endpoint = location.origin + '/api/v1/native/mcp';
const yesterday = () =>
  new Date(Date.now() - 86400000).toISOString().slice(0, 10);
type Row = {
  person: string;
  input: number | null;
  cached: number | null;
  output: number | null;
  usd: string | null;
  credits: string | null;
};
type Report = {
  provider: Provider;
  day: string;
  checkedAt: string;
  summary: Row | null;
  people: Row[];
};
async function nativeApi<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const res = await fetch('/api/v1/native/' + path, {
    ...options,
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw Error(body.message || 'Report service unavailable.');
  }
  return res.status === 204 ? (undefined as T) : res.json();
}
export function NativeConsent({
  signed,
  signIn,
}: {
  signed: boolean;
  signIn: () => void;
}) {
  const [spaces, setSpaces] = useState<Space[]>([]),
    [space, setSpace] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!signed) return;
    const c = new AbortController();
    api<Space[]>('', { signal: c.signal })
      .then((list) => {
        const owned = list.filter((s) => s.owner);
        setSpaces(owned);
        setSpace(owned[0]?.id || '');
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(e.message);
      });
    return () => c.abort();
  }, [signed]);
  const request = Object.fromEntries(new URLSearchParams(location.search));
  async function allow() {
    setBusy(true);
    try {
      const r = await nativeApi<{ redirect: string }>('consent', {
        method: 'POST',
        body: JSON.stringify({ spaceId: space, request }),
      });
      location.assign(r.redirect);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  return (
    <main className="ux-shell native-consent">
      <section className="ux-card import-card">
        <ShieldCheck />
        <h1>Share a workspace report</h1>
        <p>
          Your AI app will be able to read daily usage, employee identifiers and
          provider-reported spend from the selected workspace for seven days.
          Provider credentials and prompts stay private.
        </p>
        {signed ? (
          <>
            <label>
              Workspace
              <select value={space} onChange={(e) => setSpace(e.target.value)}>
                {spaces.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="ux-primary"
              disabled={!space || busy}
              onClick={allow}
            >
              Allow read access
            </button>
          </>
        ) : (
          <button className="ux-primary" onClick={signIn}>
            Sign in to continue
          </button>
        )}
        <a href="/">Cancel and return to dashboard</a>
        {error && <p role="alert">{error}</p>}
      </section>
    </main>
  );
}
export function NativeSources({
  space,
  signed,
  signIn,
}: {
  space?: Space;
  signed: boolean;
  signIn: () => void;
}) {
  const [provider, setProvider] = useState<Provider>('chatgpt'),
    [key, setKey] = useState(''),
    [externalId, setExternalId] = useState('');
  const [sources, setSources] = useState<Provider[]>([]),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  const path = 'spaces/' + space?.id;
  useEffect(() => {
    if (!space?.owner) return;
    const c = new AbortController();
    nativeApi<{ provider: Provider }[]>(path, { signal: c.signal })
      .then((rows) => setSources(rows.map((r) => r.provider)))
      .catch((e) => {
        if (!c.signal.aborted) setMessage(e.message);
      });
    return () => c.abort();
  }, [path, space?.owner]);
  async function action(type: 'save' | 'remove' | 'revoke') {
    setBusy(true);
    setMessage('');
    try {
      await nativeApi(
        path + '/' + (type === 'revoke' ? 'grants' : provider),
        type === 'save'
          ? {
              method: 'PUT',
              body: JSON.stringify({
                key,
                externalId: provider === 'chatgpt' ? externalId : '',
              }),
            }
          : { method: 'DELETE' },
      );
      if (type === 'save') {
        setSources((s) => [...new Set([...s, provider])]);
        setKey('');
      }
      if (type === 'remove') setSources((s) => s.filter((p) => p !== provider));
      setMessage(
        type === 'save'
          ? 'Reporting access verified. Open Overview to see the daily report.'
          : type === 'revoke'
            ? 'Plugin report access revoked.'
            : 'Provider disconnected.',
      );
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="ux-card import-card">
      <div className="ux-card-title">
        <h2>Native app usage</h2>
        <Cable />
      </div>
      <p>
        Connect your organization’s reporting API once to see eligible app usage
        across devices. The provider records activity even when the dashboard is
        closed. Personal Plus and Pro subscriptions do not expose this reporting
        feed.
      </p>
      {space?.owner ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void action('save');
          }}
        >
          <label>
            Reporting source
            <select
              value={provider}
              onChange={(e) => {
                setProvider(e.target.value as Provider);
                setKey('');
                setMessage('');
              }}
            >
              {Object.entries(names).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                  {sources.includes(id as Provider) ? ' · Connected' : ''}
                </option>
              ))}
            </select>
          </label>
          {provider === 'chatgpt' && (
            <label>
              ChatGPT workspace ID
              <input
                required
                value={externalId}
                autoComplete="off"
                onChange={(e) => setExternalId(e.target.value)}
              />
            </label>
          )}
          <label>
            {provider === 'chatgpt'
              ? 'Workspace admin key with enterprise.analytics.usage.read'
              : 'Enterprise Analytics key with read:analytics'}
            <input
              type="password"
              required
              autoComplete="off"
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          <div className="collector-actions">
            <button disabled={busy} className="ux-primary">
              {busy
                ? 'Working…'
                : sources.includes(provider)
                  ? 'Verify replacement key'
                  : 'Verify and connect'}
            </button>
            {sources.includes(provider) && (
              <button
                type="button"
                disabled={busy}
                className="ux-outline"
                onClick={() => action('remove')}
              >
                Disconnect provider
              </button>
            )}
          </div>
        </form>
      ) : signed ? (
        <p>Select a workspace you own to connect an organization.</p>
      ) : (
        <button className="ux-primary" onClick={signIn}>
          Sign in to connect
        </button>
      )}
      <details>
        <summary>Install the LLM Meter plugin in a supported AI app</summary>
        <p>For a selected personal exchange, ask the connector to “save this exchange to LLM Meter”. Review the selected text in chat, then open its link and confirm the estimates in Personal history.</p>
        <p><a href="/llm-meter-plugin.zip" download>Download the native plugin ZIP</a> for a workspace that supports plugin uploads.</p>
        <p>
          In ChatGPT’s custom plugin settings or Claude’s custom connectors, add
          this remote MCP URL. Choose OAuth with automatic client registration.
          Approve a workspace in LLM Meter, then ask for yesterday’s ChatGPT or
          Claude usage report. Access depends on your plan and workspace
          administrator.
        </p>
        <label>
          Remote MCP URL
          <input readOnly value={endpoint} onFocus={(e) => e.target.select()} />
        </label>
        {space?.owner && (
          <button
            className="ux-outline"
            disabled={busy}
            onClick={() => action('revoke')}
          >
            Revoke all plugin access to this workspace
          </button>
        )}
      </details>
      {message && <p role="status">{message}</p>}
    </section>
  );
}

export function NativeOverview({ space }: { space: string }) {
  const [sources, setSources] = useState<Provider[]>([]),
    [provider, setProvider] = useState<Provider>('chatgpt'),
    [day, setDay] = useState(yesterday);
  const [report, setReport] = useState<Report | null>(null),
    [message, setMessage] = useState(''),
    [page, setPage] = useState(0);
  const path = 'spaces/' + space;
  useEffect(() => {
    const c = new AbortController();
    nativeApi<{ provider: Provider }[]>(path, { signal: c.signal })
      .then((rows) => {
        setSources(rows.map((r) => r.provider));
        if (rows[0]) setProvider(rows[0].provider);
      })
      .catch((e) => {
        if (!c.signal.aborted) setMessage(e.message);
      });
    return () => c.abort();
  }, [path]);
  useEffect(() => {
    if (!sources.includes(provider)) return;
    const c = new AbortController();
    let active = false;
    setReport(null);
    setPage(0);
    setMessage('Loading provider report…');
    async function refresh() {
      if (active || document.hidden) return;
      active = true;
      try {
        const r = await nativeApi<Report>(
          path + '/' + provider + '?day=' + day,
          { signal: c.signal },
        );
        if (!c.signal.aborted) {
          setReport(r);
          setMessage('');
        }
      } catch (e) {
        if (!c.signal.aborted) setMessage((e as Error).message);
      } finally {
        active = false;
      }
    }
    void refresh();
    const t = setInterval(refresh, 300000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      c.abort();
      clearInterval(t);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [path, sources, provider, day]);
  if (!sources.length && !message) return null;
  const rows = report
    ? [
        ...(report.summary
          ? [{ ...report.summary, person: 'Organization total' }]
          : []),
        ...report.people.slice(page * 25, page * 25 + 25),
      ]
    : [];
  return (
    <section className="ux-card import-card">
      <div className="ux-card-title">
        <h2>Native app report</h2>
        <ShieldCheck />
      </div>
      <div className="collector-actions">
        <label>
          Provider
          <select
            value={provider}
            onChange={(e) => setProvider(e.target.value as Provider)}
          >
            {sources.map((p) => (
              <option value={p} key={p}>
                {names[p]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Report day (UTC)
          <input
            type="date"
            value={day}
            max={yesterday()}
            onChange={(e) => {
              if (e.target.value) setDay(e.target.value);
            }}
          />
        </label>
      </div>
      <p>
        Provider records for one completed UTC day. A dash means the provider
        did not report a value. Input includes cached tokens. Reported USD
        excludes seat fees and may change before invoicing.
      </p>
      {provider === 'claude' && (
        <p>
          Claude usage spend includes discounts before credits. Input includes
          cache writes.
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {report && (
        <>
          <small>
            Checked {new Date(report.checkedAt).toLocaleString()} · refreshes
            every five minutes while open
          </small>
          {rows.length ? (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    {[
                      'Person',
                      'Input',
                      'Cached reads',
                      'Output',
                      'Reported USD',
                      'Credits',
                    ].map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i}>
                      <td>{r.person}</td>
                      {[r.input, r.cached, r.output].map((n, k) => (
                        <td key={k}>{n?.toLocaleString() ?? '—'}</td>
                      ))}
                      <td>{r.usd ?? '—'}</td>
                      <td>{r.credits ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>No usage has been published for this day.</p>
          )}
          {report.people.length > 25 && (
            <div className="collector-actions">
              <button disabled={!page} onClick={() => setPage((p) => p - 1)}>
                Previous people
              </button>
              <button
                disabled={(page + 1) * 25 >= report.people.length}
                onClick={() => setPage((p) => p + 1)}
              >
                Next people
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
