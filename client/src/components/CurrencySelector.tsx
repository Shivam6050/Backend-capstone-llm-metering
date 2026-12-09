import React from 'react';
import { Globe } from 'lucide-react';

interface CurrencySelectorProps {
  currentCurrency: string;
  onCurrencyChange: (currency: string) => void;
}

const CURRENCIES = [
  { code: 'USD', symbol: '$', label: 'USD ($)' },
  { code: 'EUR', symbol: '€', label: 'EUR (€)' },
  { code: 'GBP', symbol: '£', label: 'GBP (£)' },
  { code: 'INR', symbol: '₹', label: 'INR (₹)' },
  { code: 'JPY', symbol: '¥', label: 'JPY (¥)' },
];

export const CurrencySelector: React.FC<CurrencySelectorProps> = ({
  currentCurrency,
  onCurrencyChange,
}) => {
  return (
    <label className="menu-action justify-between">
      <span className="flex items-center gap-2"><Globe size={16} aria-hidden="true" /> Currency</span>
      <select
        value={currentCurrency}
        onChange={(e) => onCurrencyChange(e.target.value)}
        className="rounded bg-zinc-950 px-2 py-1 text-base text-zinc-200 cursor-pointer"
      >
        {CURRENCIES.map((c) => (
          <option key={c.code} value={c.code} className="bg-zinc-900 text-zinc-200 font-mono">
            {c.label}
          </option>
        ))}
      </select>
    </label>
  );
};
