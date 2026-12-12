import { useState } from 'react';
import { Calculator } from 'lucide-react';
import { Activity, groups, quantity } from './data';
export function CostScenario({ rows }: { rows: Activity[] }) {
  const models = groups(rows, 'model'),
    [selection, select] = useState(''),
    [rate, setRate] = useState(''),
    [reduction, setReduction] = useState(10);
  const model = models.find((m) => m.value === selection) ?? models[0];
  if (!model) return null;
  const tokens = Math.round(((model.input - model.cached) * reduction) / 100);
  const money = (Number(rate) * tokens) / 1e6;
  return (
    <section className="ux-card scenario">
      <div className="ux-card-title">
        <h2>Model a smaller prompt</h2>
        <Calculator size={18} />
      </div>
      <p>
        Explore the effect of reducing uncached input for one model. Use your
        own USD rate per million tokens. A flat seat fee can stay the same even
        when usage falls.
      </p>
      <div className="scenario-fields">
        <label>
          Model
          <select
            value={model.value}
            onChange={(e) => {
              select(e.target.value);
              setRate('');
            }}
          >
            {models.map((m) => (
              <option key={m.value}>{m.value}</option>
            ))}
          </select>
        </label>
        <label>
          Input rate (USD / 1M)
          <input
            type="number"
            min="0"
            step="any"
            placeholder="Your rate"
            value={rate}
            onChange={(e) => setRate(e.target.value)}
          />
        </label>
        <label>
          Input reduction
          <select
            value={reduction}
            onChange={(e) => setReduction(Number(e.target.value))}
          >
            {[5, 10, 15, 20, 25, 50].map((v) => (
              <option value={v} key={v}>
                {v}%
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="scenario-result">
        <strong>{quantity(tokens)} fewer tokens</strong>
        {rate.trim() !== '' && Number(rate) >= 0
          ? ' · $' +
            money.toLocaleString('en-US', { maximumFractionDigits: 5 }) +
            ' estimated usage-cost reduction'
          : ''}
      </p>
    </section>
  );
}
