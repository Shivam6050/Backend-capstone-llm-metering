import { useState, useRef } from 'react';
import { UploadCloud, Download, ShieldCheck } from 'lucide-react';
import { parseUsage } from '../../../shared/usage';
import { Reading } from './data';
import { api, saveLocal } from './storage';
function template() {
  const sample = [
    {
      id: 'replace-with-request-id',
      time: new Date().toISOString(),
      provider: 'OpenAI',
      model: 'your-model',
      task: 'Code review',
      input: 1250,
      output: 320,
      cached: 400,
      usd: null,
    },
  ];
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(sample, null, 2)], { type: 'application/json' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = 'usage-template.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}
export function ImportPanel({
  space,
  onSaved,
}: {
  space: string;
  onSaved: (time: string) => void;
}) {
  const [task, setTask] = useState(''),
    [review, setReview] = useState(false),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<Reading[]>([]),
    [fileName, name] = useState('');
  const file = useRef<HTMLInputElement>(null);
  function reset() {
    setRows([]);
    name('');
    setMessage('');
    if (file.current) file.current.value = '';
  }
  async function select(f?: File) {
    if (!f) return;
    setRows([]);
    setMessage('');
    name(f.name);
    setBusy(true);
    try {
      if (f.size > 32 * 1024 * 1024) throw Error('Choose a file under 32 MB.');
      setRows(parseUsage(await f.text(), task, review));
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    setBusy(true);
    let added = 0;
    try {
      if (space === 'device' || space === 'demo') added = await saveLocal(rows);
      else
        for (let i = 0; i < rows.length; i += 75) {
          const result = await api<{ added: number }>('/' + space + '/events', {
            method: 'POST',
            body: JSON.stringify(rows.slice(i, i + 75)),
          });
          added += result.added;
        }
      const latest = rows.reduce(
        (date, row) => (row.time > date ? row.time : date),
        rows[0].time,
      );
      reset();
      setMessage(
        added +
          ' events added. ' +
          (rows.length - added) +
          ' already imported.',
      );
      onSaved(latest);
    } catch (e) {
      setMessage((e as Error).message + ' You can retry this file safely.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="ux-card import-card">
      <div className="ux-card-title">
        <h2>Import a session</h2>
        <UploadCloud size={20} />
      </div>
      <p>
        Bring in a Claude Code or Codex CLI session (.jsonl), or an application
        usage export (.json).{' '}
        {space === 'demo' || space === 'device'
          ? 'Imports stay in this browser.'
          : 'Activity is attributed to your signed-in account.'}
      </p>
      <label>
        Workload{' '}
        <input
          disabled={busy}
          maxLength={100}
          value={task}
          placeholder="e.g. Customer support"
          onChange={(e) => {
            setTask(e.target.value);
            reset();
          }}
        />
      </label>
      <label className="check">
        <input
          type="checkbox"
          disabled={busy}
          checked={review}
          onChange={(e) => {
            setReview(e.target.checked);
            reset();
          }}
        />{' '}
        Analyze prompt patterns and suggest workload labels on this device
      </label>
      <p className="privacy-line">
        <ShieldCheck size={16} /> Only token counts, labels and optional pattern
        flags are saved. Prompt text stays out of storage and uploads.
      </p>
      <label className="file-drop">
        <UploadCloud size={26} />
        <strong>{fileName || 'Choose a usage file'}</strong>
        <small>JSONL or JSON · up to 32 MB</small>
        <input
          type="file"
          accept=".jsonl,.json,application/json"
          ref={file}
          disabled={busy}
          onChange={(e) => select(e.target.files?.[0])}
        />
      </label>
      {!!rows.length && (
        <div className="import-confirm">
          <span>{rows.length.toLocaleString()} usage events ready</span>
          <button className="ux-primary" disabled={busy} onClick={save}>
            Save activity
          </button>
        </div>
      )}
      {message && <p role="status">{message}</p>}
      <details>
        <summary>File locations and export format</summary>
        <p>
          Claude Code sessions are stored under <code>~/.claude/projects/</code>
          . Codex CLI sessions are under <code>~/.codex/sessions/</code>. Choose
          an individual session file. A subscription alone does not supply this
          history.
        </p>
        <button className="ux-outline" onClick={template}>
          <Download size={15} /> Download JSON template
        </button>
      </details>
    </section>
  );
}
