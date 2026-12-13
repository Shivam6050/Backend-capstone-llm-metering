import { useState } from 'react';
import { Activity, bucketIndex, compact, Period, quantity } from './data';
const months = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
export function Chart({
  rows,
  period,
  start,
  end,
  estimated = false,
}: {
  rows: Pick<Activity, 'time' | 'input' | 'output'>[];
  estimated?: boolean;
  period: Period;
  start: Date;
  end: Date;
}) {
  const [focus, setFocus] = useState<number | null>(null);
  const n =
    period === 'Year' || period === 'Hour'
      ? 12
      : period === 'Day'
        ? 24
        : Math.round((+end - +start) / 86400000);
  const buckets = Array.from({ length: n }, () => ({ input: 0, output: 0 }));
  for (const row of rows) {
    const b = buckets[bucketIndex(period, new Date(row.time))];
    if (b) {
      b.input += row.input;
      b.output += row.output;
    }
  }
  const max = Math.max(1, ...buckets.map((b) => b.input + b.output));
  const unit = 10 ** Math.floor(Math.log10(max));
  const top = Math.ceil(max / unit) * unit;
  function label(i: number) {
    return period === 'Year'
      ? months[i]
      : period === 'Month'
        ? String(i + 1)
        : period === 'Day'
          ? String(i).padStart(2, '0') + ':00'
          : ':' + String(i * 5).padStart(2, '0');
  }
  const active = focus === null ? null : buckets[focus];
  return (
    <section className="ux-card trend">
      <div className="ux-card-title">
        <h2>{estimated ? 'Estimated token activity' : 'Token activity'}</h2>
        <div className="legend">
          <i /> Input <i /> Output
        </div>
      </div>
      <div className="plot">
        <div className="y-axis">
          {[1, 0.75, 0.5, 0.25, 0].map((v) => (
            <span key={v}>{compact(top * v)}</span>
          ))}
        </div>
        <div className="plot-inner">
          <div className="grid-lines">
            {[0, 1, 2, 3, 4].map((i) => (
              <i key={i} />
            ))}
          </div>
          <div className="columns">
            {buckets.map((b, i) => (
              <button
                key={i}
                type="button"
                aria-label={
                  label(i) +
                  ' UTC, ' +
                  quantity(b.input) +
                  ' input, ' +
                  quantity(b.output) +
                  ' output tokens'
                }
                onFocus={() => setFocus(i)}
                onBlur={() => setFocus(null)}
                onPointerEnter={() => setFocus(i)}
                onPointerLeave={() => setFocus(null)}
                onClick={() => setFocus(i)}
              >
                <span
                  className="stack"
                  style={{ height: ((b.input + b.output) / top) * 100 + '%' }}
                >
                  <i style={{ flex: b.output }} />
                  <i style={{ flex: b.input }} />
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="x-axis">
        {[
          0,
          Math.floor((n - 1) / 4),
          Math.floor((n - 1) / 2),
          Math.floor((n - 1) * 0.75),
          n - 1,
        ].map((i) => (
          <span key={i}>{label(i)}</span>
        ))}
      </div>
      <div className="plot-note">
        {active && focus !== null
          ? label(focus) +
            ' UTC · ' +
            quantity(active.input) +
            ' input · ' +
            quantity(active.output) +
            ' output'
          : rows.length
            ? estimated ? 'UTC · Select a bar for estimated counts.' : 'UTC · Select a bar for exact counts.'
            : 'No activity in this period.'}
      </div>
    </section>
  );
}
