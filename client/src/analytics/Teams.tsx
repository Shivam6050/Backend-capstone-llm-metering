import { useEffect, useState } from 'react';
import { UsersRound } from 'lucide-react';
import { api, Space } from './storage';
type Seat = {
  id: string;
  label: string;
  expiresAt: string;
  member: { name: string } | null;
};
export function Teams({
  signed,
  space,
  onSignIn,
  onSpace,
}: {
  signed: boolean;
  space?: Space;
  onSignIn: () => void;
  onSpace: (id: string) => Promise<void>;
}) {
  const [name, setName] = useState(''),
    [join, setJoin] = useState(''),
    [department, setDept] = useState(''),
    [code, setCode] = useState(''),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false),
    [seats, setSeats] = useState<Seat[]>([]),
    [version, refresh] = useState(0);
  const [ready, setReady] = useState<boolean | null>(null);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const c = new AbortController();
    setReady(null);
    api<{ready: boolean}>('/status', {signal: c.signal})
      .then(result => { if (!c.signal.aborted) setReady(result.ready); })
      .catch(() => { if (!c.signal.aborted) setReady(false); });
    return () => c.abort();
  }, [attempt]);
  const manage = space?.owner && !space.personal;
  useEffect(() => {
    if (!manage || !space) return;
    const c = new AbortController();
    api<Seat[]>('/' + space.id + '/seats', { signal: c.signal })
      .then(setSeats)
      .catch((e) => {
        if (!c.signal.aborted) setMessage(e.message);
      });
    return () => c.abort();
  }, [manage, space?.id, version]);
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try {
      await fn();
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="ux-card team-card">
      <div className="ux-card-title">
        <h2>Team access</h2>
        <UsersRound size={20} />
      </div>
      <p>
        Each person imports their own sessions. Owners can explore the whole
        team. Members can see their own activity.
      </p>
       {ready === null ? <p role="status">Checking team service…</p> : !ready ? <div className="notice" role="status">
        Team workspaces are currently unavailable. You can still import sessions in This device.
        {' '}<button onClick={() => retry(v => v + 1)}>Check again</button>
      </div> : !signed ? (
        <button className="ux-primary" onClick={onSignIn}>
          Sign in to create or join a team
        </button>
      ) : (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                const s = await api<{ id: string }>('', {
                  method: 'POST',
                  body: JSON.stringify({ name }),
                });
                await onSpace(s.id);
              });
            }}
          >
            <label>
              New workspace
              <input
                required
                maxLength={100}
                placeholder="Workspace name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <button disabled={busy} className="ux-outline">
              Create workspace
            </button>
          </form>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                const s = await api<{ id: string }>('/join', {
                  method: 'POST',
                  body: JSON.stringify({ code: join.trim() }),
                });
                await onSpace(s.id);
              });
            }}
          >
            <label>
              Have an invite?
              <input
                required
                placeholder="Single-use invite code"
                value={join}
                onChange={(e) => setJoin(e.target.value)}
              />
            </label>
            <button disabled={busy} className="ux-outline">
              Join team
            </button>
          </form>
          {manage && space && (
            <>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  run(async () => {
                    const r = await api<{ code: string }>(
                      '/' + space.id + '/invites',
                      {
                        method: 'POST',
                        body: JSON.stringify({ team: department }),
                      },
                    );
                    setCode(r.code);
                    refresh((v) => v + 1);
                  });
                }}
              >
                <label>
                  Invite a member to {space.name}
                  <input
                    required
                    maxLength={100}
                    value={department}
                    onChange={(e) => setDept(e.target.value)}
                    placeholder="Department or team"
                  />
                </label>
                <button disabled={busy} className="ux-outline">
                  Generate invite
                </button>
              </form>
              {code && (
                <label>
                  Share privately · expires in 7 days
                  <input
                    value={code}
                    readOnly
                    onFocus={(e) => e.target.select()}
                  />
                </label>
              )}
              {seats.map((s) => (
                <div key={s.id} className="seat">
                  <span>
                    {s.member?.name ??
                      (Date.parse(s.expiresAt) < Date.now()
                        ? 'Expired invite'
                        : 'Pending invite')}{' '}
                    · {s.label}
                  </span>
                  <button
                    className="ux-outline"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await api('/' + space.id + '/seats/' + s.id, {
                          method: 'DELETE',
                        });
                        refresh((v) => v + 1);
                        setCode('');
                      })
                    }
                  >
                    Revoke access
                  </button>
                </div>
              ))}
            </>
          )}
        </>
      )}
      {message && <p role="alert">{message}</p>}
    </section>
  );
}
