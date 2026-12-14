import { useEffect, useMemo, useRef, useState } from 'react';
import { FileArchive, Upload, X } from 'lucide-react';
import { Chart } from '../Chart';
import { quantity, type Period } from '../data';
import type { HistoryRow, Source } from './parse';
import { exchangePreview } from './exchange';
import { clearHistory, loadHistory, saveHistory } from './store';

interface Preview {
  rows: HistoryRow[];
  skipped: number;
}
type Report = Awaited<ReturnType<typeof loadHistory>>;
const empty: Report = { rows: [], total: 0, latest: undefined };
export function PersonalHistory({
  from,
  to,
  period,
  onDate,
}: {
  from: string;
  to: string;
  period: Period;
  onDate: (date: Date) => void;
}) {
  const worker = useRef<Worker | null>(null);
  const [preview, setPreview] = useState<Preview | null>(() => {
    const rows = exchangePreview(location.hash);
    return rows ? { rows, skipped: 0 } : null;
  });
  const [collection,setCollection] = useState<'export'|'exchange'>(preview ? 'exchange' : 'export');
  function clearExchangeLink() {
    if (new URLSearchParams(location.hash.slice(1)).has('exchange'))
      window.history.replaceState(null, '', location.pathname + location.search);
  }
  useEffect(() => {
    const review = () => {
      const rows = exchangePreview(location.hash);
      if (rows) { setPreview({rows, skipped:0}); setCollection('exchange'); setStatus(''); }
    };
    window.addEventListener('hashchange', review);
    return () => window.removeEventListener('hashchange', review);
  }, []);
  const [phase, setPhase] = useState<'idle' | 'reading' | 'writing'>('idle');
  const [status, setStatus] = useState('');
  const [report, setReport] = useState<Report>(empty);
  const [revision, reload] = useState(0);
  const [storageError, setStorageError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [source, setSource] = useState<Source | 'Both'>('Both');
  const [shown, setShown] = useState(10);
  const [sort, setSort] = useState<'total' | 'input' | 'output'>('total');
  useEffect(
    () => () => {
      worker.current?.terminate();
    },
    [],
  );
  useEffect(() => {
    let active = true;
    setReport(empty);
    setStorageError('');
    loadHistory(from, to)
      .then((r) => {
        if (active) setReport(r);
      })
      .catch(() => {
        if (active)
          setStorageError(
            'Your browser could not open local history storage. Check site storage permissions and try again.',
          );
      });
    return () => {
      active = false;
    };
  }, [from, to, revision]);
  useEffect(() => {
    setShown(10);
  }, [source, sort, from, to]);
  function stop() {
    worker.current?.terminate();
    worker.current = null;
    setPreview(null);
    setPhase('idle');
  }
  function select(files: File[]) {
    stop();
    setStatus('');
    setConfirm(false);
    if (!files.length) return;
    clearExchangeLink();
    try {
      const reader = new Worker(
        new URL('./history.worker.ts', import.meta.url),
        { type: 'module' },
      );
      worker.current = reader;
      setPhase('reading');
      reader.onmessage = (event: MessageEvent<Preview | { error: string }>) => {
        stop();
        if ('error' in event.data) setStatus(event.data.error);
        else setPreview(event.data);
      };
      reader.onerror = () => {
        stop();
        setStatus(
          'Could not start the local reader. Reload the page and try again.',
        );
      };
      reader.postMessage(files);
    } catch {
      stop();
      setStatus('This browser could not start the local reader.');
    }
  }
  async function save() {
    if (!preview || phase !== 'idle') return;
    setPhase('writing');
    try {
      const result = await saveHistory(preview.rows);
      const latest = preview.rows.reduce(
        (date, row) => (row.time > date ? row.time : date),
        '',
      );
      onDate(new Date(latest));
      clearExchangeLink();
      setCollection(preview.rows[0].collection ?? 'export');
      setSource('Both');
      setPreview(null);
      reload((n) => n + 1);
      setStatus(
        quantity(result.added) +
          ' added · ' +
          quantity(result.updated) +
          ' updated · ' +
          quantity(result.unchanged) +
          ' already saved.',
      );
    } catch {
      setStatus(
        'Could not save this import. Check available browser storage and try again.',
      );
    } finally {
      setPhase('idle');
    }
  }
  async function erase() {
    setPhase('writing');
    try {
      await clearHistory();
      setConfirm(false);
      setPreview(null);
      reload((n) => n + 1);
      setStatus('Local personal history cleared.');
    } catch {
      setStatus('Could not clear local history. Try again.');
    } finally {
      setPhase('idle');
    }
  }
  const rows = useMemo(
    () => report.rows.filter((r) => (r.collection ?? 'export') === collection && (source === 'Both' || r.provider === source)),
    [source, report, collection],
  );
  const stats = useMemo(() => {
    let input = 0,
      output = 0;
    const conversations = new Map<
      string,
      {
        key: string;
        provider: Source;
        title: string;
        input: number;
        output: number;
        total: number;
        messages: number;
      }
    >();
    for (const row of rows) {
      input += row.input;
      output += row.output;
      const key = JSON.stringify([row.provider, row.conversationId]);
      const c = conversations.get(key) ?? {
        key,
        provider: row.provider,
        title: row.title,
        input: 0,
        output: 0,
        total: 0,
        messages: 0,
      };
      c.input += row.input;
      c.output += row.output;
      c.total += row.input + row.output;
      c.messages++;
      c.title = row.title;
      conversations.set(key, c);
    }
    return {
      input,
      output,
      chats: [...conversations.values()].sort(
        (a, b) => b[sort] - a[sort] || a.title.localeCompare(b.title),
      ),
    };
  }, [rows, sort]);
  return (
    <div className="history-report">
      <section className="ux-card import-card">
        <div className="ux-card-title">
          <h2>Import chat history</h2>
          <FileArchive size={19} />
        </div>
        <p>
          Choose your ChatGPT or Claude account export. LLM Meter reads it on
          this device and saves conversation titles, IDs, dates and counts in
          this browser. Prompts and replies stay out of storage.
        </p>
        <div className="collector-actions">
          <label className="file-drop">
            <Upload size={17} /> Choose ZIP or JSON
            <input
              aria-label="Choose chat export files"
              type="file"
              accept=".zip,.json"
              multiple
              disabled={phase !== 'idle'}
              onChange={(e) => {
                select(Array.from(e.target.files ?? []));
                e.target.value = '';
              }}
            />
          </label>
          {phase === 'reading' && (
            <button
              className="ux-outline"
              onClick={() => {
                stop();
                setStatus('Import canceled.');
              }}
            >
              <X size={15} /> Cancel
            </button>
          )}
        </div>
        <details>
          <summary>How to get your export</summary>
          <p>
            Request your account data using the{' '}
            <a
              href="https://help.openai.com/en/articles/7260999-how-do-i-export-my-chatgpt-history-and-data"
              target="_blank"
              rel="noreferrer"
            >
              ChatGPT export instructions
            </a>{' '}
            or{' '}
            <a
              href="https://support.claude.com/en/articles/9450526-how-can-i-export-my-claude-data"
              target="_blank"
              rel="noreferrer"
            >
              Claude export instructions
            </a>
            . Chats saved to the same account can include mobile conversations.
            Select the downloaded ZIP or its conversations JSON files. Import a
            newer export to refresh the report.
          </p>
        </details>
        {preview && (
          <div className="history-preview">
            <strong>
              {preview.rows[0].collection ? 'Review selected exchange' : 'Preview · '+quantity(preview.rows.length)+' visible messages'}
            </strong>
            {preview.rows[0].collection ? <p>{preview.rows[0].provider} · {quantity(preview.rows[0].input)} estimated input · {quantity(preview.rows[1].output)} estimated output. Saving keeps these counts in this browser.</p> : <p>
              {[...new Set(preview.rows.map((r) => r.provider))].join(' and ')}{' '}
              · {quantity(preview.skipped)} records skipped (hidden, unsupported
              or missing data).
            </p>}
            <div className="collector-actions">
              <button
                className="ux-primary"
                disabled={phase !== 'idle'}
                onClick={save}
              >
                Save to this browser
              </button>
              <button
                className="ux-outline"
                disabled={phase !== 'idle'}
                onClick={() => {clearExchangeLink(); setPreview(null);}}
              >
                Discard
              </button>
            </div>
          </div>
        )}
        <div role="status" aria-live="polite">
          {phase === 'reading'
            ? 'Reading and counting locally…'
            : phase === 'writing'
              ? 'Saving changes…'
              : status}
        </div>
        {storageError && <p role="alert">{storageError}</p>}
      </section>
      <div className="history-filter">
        <label>History source <select aria-label="History source" value={collection} onChange={e=>setCollection(e.target.value as typeof collection)}><option value="export">Account exports</option><option value="exchange">Saved exchanges</option></select></label>
        <label>
          Provider{' '}
          <select
            aria-label="Provider"
            value={source}
            onChange={(e) => setSource(e.target.value as typeof source)}
          >
            <option value="Both">All providers</option>
            <option>ChatGPT</option>
            <option>Claude</option>
          </select>
        </label>
        {report.latest && !report.rows.length && (
          <button
            className="ux-outline"
            onClick={() => onDate(new Date(report.latest!))}
          >
            Go to latest activity
          </button>
        )}
      </div>
      <div className="metrics">
        {[
          ['Estimated input', stats.input, 'Visible prompts'],
          ['Estimated output', stats.output, 'Visible replies'],
          ['Conversations', stats.chats.length, 'In this period'],
          ['Messages', rows.length, 'In this period'],
        ].map(([label, value, detail]) => (
          <article className="metric" key={label}>
            <div>{label}</div>
            <strong>{quantity(Number(value))}</strong>
            <small>{detail}</small>
          </article>
        ))}
      </div>
      <Chart
        key={period + from}
        rows={rows}
        period={period}
        start={new Date(from)}
        end={new Date(to)}
        estimated
      />
      <section className="ux-card">
        <div className="ux-card-title">
          <h2>Usage by conversation</h2>
          <label>
            <span className="sr-only">Sort conversations</span>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as typeof sort)}
            >
              <option value="total">Most tokens</option>
              <option value="input">Most input</option>
              <option value="output">Most output</option>
            </select>
          </label>
        </div>
        {stats.chats.length ? (
          <>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Conversation</th>
                    <th>Provider</th>
                    <th>Messages</th>
                    <th>Est. input</th>
                    <th>Est. output</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.chats.slice(0, shown).map((c) => (
                    <tr key={c.key}>
                      <td>{c.title}</td>
                      <td>{c.provider}</td>
                      <td>{quantity(c.messages)}</td>
                      <td>{quantity(c.input)}</td>
                      <td>{quantity(c.output)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {stats.chats.length > shown && (
              <button
                className="ux-outline"
                onClick={() => setShown((n) => n + 25)}
              >
                Show more conversations
              </button>
            )}
          </>
        ) : (
          <p>
            {report.total
              ? 'No messages match this period and provider.'
              : 'Import an export to see which conversations used the most text.'}
          </p>
        )}
      </section>
      <section className="ux-card">
        <h2>What these estimates include</h2>
        <p>
          Both providers use the same reference tokenizer (o200k_base) here.
          Each visible message, including exported alternative replies, counts
          once. Reused context, hidden reasoning, tools and attachments are
          excluded. These estimates cannot measure subscription limits or
          per-chat charges.
        </p>
        {report.total > 0 &&
          (confirm ? (
            <div className="history-preview">
              <p>Delete all imported titles and counts from this browser?</p>
              <div className="collector-actions">
                <button
                  className="ux-outline"
                  disabled={phase !== 'idle'}
                  onClick={erase}
                >
                  Delete personal history
                </button>
                <button
                  className="ux-outline"
                  onClick={() => setConfirm(false)}
                >
                  Keep history
                </button>
              </div>
            </div>
          ) : (
            <button
              className="ux-outline"
              disabled={phase !== 'idle'}
              onClick={() => setConfirm(true)}
            >
              Clear imported history
            </button>
          ))}
      </section>
    </div>
  );
}
