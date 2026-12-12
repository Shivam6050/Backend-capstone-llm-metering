import { useState } from 'react';
import { Radio } from 'lucide-react';
import { api } from './storage';
export function Collector({ space }: { space: string }) {
  const [key, setKey] = useState(''),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  async function change(revoke: boolean) {
    setBusy(true);
    setMessage('');
    try {
      if (revoke) {
        await api('/' + space + '/collector', { method: 'DELETE' });
        setKey('');
        setMessage('Collector access revoked.');
      } else {
        const data = await api<{ key: string }>('/' + space + '/collector', {
          method: 'POST',
        });
        setKey(data.key);
      }
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="ux-card import-card">
      <div className="ux-card-title">
        <h2>Continuous CLI collection</h2>
        <Radio size={20} />
      </div>
      <p>
        Send new sessions from your computer as you work. The key can only
        submit activity to this workspace as you.
      </p>
      <div className="collector-actions">
        <button
          className="ux-primary"
          disabled={busy}
          onClick={() => change(false)}
        >
          Generate replacement key
        </button>
        <button
          className="ux-outline"
          disabled={busy}
          onClick={() => change(true)}
        >
          Revoke key
        </button>
      </div>
      {key && (
        <label>
          Copy your key now
          <input
            readOnly
            type="password"
            value={key}
            onFocus={(e) => e.target.select()}
          />
        </label>
      )}
      <p>
        From a local checkout, run <code>npm ci</code>, set{' '}
        <code>LLM_METER_KEY</code> in your terminal environment, then run the
        collector on a session directory you choose.
      </p>
      <code className="collector-command">
        npm run collect -- "/path/to/sessions" --watch
      </code>
      <p>
        Set <code>LLM_METER_TASK</code> for a workload label. Add{' '}
        <code>--coach</code> to analyze prompt patterns locally. Stop with
        Ctrl+C.
      </p>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
