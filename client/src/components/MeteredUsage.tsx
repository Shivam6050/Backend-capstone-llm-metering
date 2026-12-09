import { FormEvent, useEffect, useState } from 'react';

interface UsageEvent {
  id: string;
  model: string | null;
  provider: string;
  source: string;
  totalTokens: number;
  costMicroCents: number;
}

const sourceLabels: Record<string, string> = {
  reported: 'Provider-reported',
  simulated: 'Simulated',
  legacy: 'Legacy',
};

export function MeteredUsage({ refreshKey, onImported }: { refreshKey: unknown; onImported: () => void }) {
  const [events, setEvents] = useState<UsageEvent[]>([]);
  const [responseId, setResponseId] = useState('');
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const [listError, setListError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/v1/usage-events', { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const data = await res.json();
        setEvents(data.events);
        setListError(false);
      })
      .catch(() => { if (!controller.signal.aborted) setListError(true); });
    return () => controller.abort();
  }, [refreshKey]);

  async function importUsage(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    setMessage('');
    try {
      const res = await fetch('/api/v1/usage-events/openai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ responseId: responseId.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Could not import usage.');
      setResponseId('');
      setMessage('OpenAI usage recorded.');
      onImported();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not import usage.');
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="glass-panel my-6 space-y-4 p-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-white">Recent metered usage</h2>
        <a href="/api/v1/user/export/usage-events.csv" className="text-zinc-300 underline">Export events CSV</a>
      </div>
      <form onSubmit={importUsage} className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-zinc-300">
          OpenAI GPT-4o response ID
          <input required value={responseId} onChange={(e) => setResponseId(e.target.value)}
            placeholder="resp_…" className="rounded border border-zinc-700 bg-zinc-950 p-2 text-white" />
        </label>
        <button disabled={pending} className="rounded bg-white px-4 py-2 text-black disabled:opacity-50">
          {pending ? 'Importing…' : 'Import usage'}
        </button>
      </form>
      {message && <p role="status" className="text-zinc-300">{message}</p>}
      {listError ? <p className="text-zinc-300">Could not load usage events.</p> : events.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-zinc-300">
            <thead><tr><th>Model</th><th>Source</th><th>Tokens</th><th>Estimated USD</th></tr></thead>
            <tbody>{events.map((event) => (
              <tr key={event.id} className="border-t border-zinc-800">
                <td className="py-2">{event.model || event.provider}</td>
                <td>{sourceLabels[event.source] || event.source}</td>
                <td>{event.totalTokens.toLocaleString()}</td>
                <td>{(event.costMicroCents / 1_000_000).toFixed(6)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : <p className="text-zinc-400">No usage events yet.</p>}
    </section>
  );
}
