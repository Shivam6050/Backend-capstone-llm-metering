import { lazy, Suspense, useState, type ComponentType } from 'react';
import { ArrowDown, ArrowRight, ArrowUpRight, FlaskConical, Layers3, UploadCloud } from 'lucide-react';

// The stage has a CSS illustration while the optional WebGL module is unavailable.
const TokenScene = lazy<ComponentType<{ mode: number }>>(async () => {
  try {
    return { default: (await import('./TokenScene')).TokenScene };
  } catch {
    return { default: () => null };
  }
});

const workflows = [
  {
    label: 'Track providers',
    detail: 'Add a provider, plan, monthly cost, and token allowance. See what you spend and how much of your allowance is left.',
    icon: Layers3,
    href: '#tracked-providers',
  },
  {
    label: 'Import OpenAI usage',
    detail: 'Connect an OpenAI API key from the response’s project. Paste a stored GPT-4o response ID to record the provider-reported tokens and estimated cost.',
    icon: UploadCloud,
    href: '#metered-usage',
  },
  {
    label: 'Simulate a cost',
    detail: 'Enter sample input and output token counts to estimate a request. Simulations are labeled in your usage history.',
    icon: FlaskConical,
    href: '#usage-simulator',
  },
];

export function WorkspaceShortcuts({ onTrack }: { onTrack: () => void }) {
  return (
    <section className="workspace-intro">
      <div className="workspace-heading">
        <div>
          <h1>Usage overview</h1>
          <p>Review token usage, manage your provider plans, or estimate a request.</p>
        </div>
        <div className="workspace-model" aria-hidden="true">
          <Suspense fallback={null}><TokenScene mode={1} /></Suspense>
        </div>
      </div>
      <nav aria-label="Workspace workflows" className="console-shortcuts">
      {workflows.map(({ label, detail, icon: Icon, href }, index) => {
        const contents = <><Icon aria-hidden="true" size={22} /><span><strong>{label}</strong><span>{detail}</span></span><ArrowUpRight aria-hidden="true" size={17} /></>;
        return index === 0
          ? <button key={label} type="button" onClick={onTrack}>{contents}</button>
          : <a key={label} href={href}>{contents}</a>;
      })}
      </nav>
    </section>
  );
}

export function MeterConsole({ onStart }: { onStart: () => void }) {
  const [selected, setSelected] = useState(0);
  const current = workflows[selected];

  return (
    <div className="console-shell">
      <section className="console-hero">
        <div className="console-copy">
          <p className="console-label">LLM usage &amp; cost tracking</p>
          <h1>Understand your<br className="hidden sm:block" /> <em>AI spend.</em></h1>
          <p className="console-summary">Track model subscriptions, bring in actual OpenAI token counts, and estimate the cost of a request before you run it.</p>
          <div className="console-actions">
            <button type="button" className="ui-button ui-primary" onClick={onStart}>Open workspace <ArrowRight size={17} aria-hidden="true" /></button>
            <a href="#workflows" className="ui-button">See how it works <ArrowDown size={16} aria-hidden="true" /></a>
          </div>
        </div>
        <figure className="console-stage" data-mode={selected}>
          <div className="stage-grid" aria-hidden="true" />
          <div className="stage-volume" aria-hidden="true"><i /><i /><i /></div>
          <Suspense fallback={null}><TokenScene mode={selected} /></Suspense>
          <figcaption>
            <current.icon size={19} aria-hidden="true" />
            <strong>{current.label}</strong>
          </figcaption>
        </figure>
      </section>
      <section id="workflows" aria-labelledby="workflow-title" className="console-workflows">
        <h2 id="workflow-title">What can you do with LLM Meter?</h2>
        <div className="console-selector" aria-label="Explore workflows" role="group">
          {workflows.map(({ label, icon: Icon }, index) => (
            <button type="button" key={label} aria-pressed={index === selected} onClick={() => setSelected(index)}>
              <Icon size={19} aria-hidden="true" /><span>{label}</span><ArrowUpRight size={17} aria-hidden="true" />
            </button>
          ))}
        </div>
        <p className="console-detail" aria-live="polite">{current.detail}</p>
      </section>
    </div>
  );
}
