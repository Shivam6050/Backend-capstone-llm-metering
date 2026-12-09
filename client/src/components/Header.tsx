import { useRef } from 'react';
import { Activity, ChevronDown, KeyRound, LogIn, LogOut, Plus, Terminal } from 'lucide-react';
import { CurrencySelector } from './CurrencySelector';
import { ExportButtons } from './ExportButtons';

interface HeaderProps {
  user: { id: string; name: string; email: string } | null;
  currentCurrency: string;
  onCurrencyChange: (currency: string) => void;
  onOpenAuth: () => void;
  onOpenAddSub: () => void;
  onOpenMcp: () => void;
  onOpenApiKeyGuide?: () => void;
  onLogout: () => void;
}

export function Header({
  user, currentCurrency, onCurrencyChange, onOpenAuth, onOpenAddSub,
  onOpenMcp, onOpenApiKeyGuide, onLogout,
}: HeaderProps) {
  const menu = useRef<HTMLDetailsElement>(null);

  function closeMenu() {
    if (!menu.current?.open) return;
    menu.current.querySelector('summary')?.focus();
    menu.current.open = false;
  }

  return (
    <header className="sticky top-0 z-40 border-b border-zinc-800 bg-zinc-950/95 backdrop-blur-xl">
      <a href="#main-content" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-2 ui-button ui-primary z-10">
        Skip to content
      </a>
      <nav aria-label="Main" className="mx-auto flex min-h-16 max-w-[1440px] items-center gap-2 px-3 sm:gap-3 sm:px-8">
        <a href="#top" className="flex min-h-11 shrink-0 items-center gap-2 font-semibold tracking-tight text-white">
          <Activity className="h-8 w-8 rounded-lg bg-emerald-400/15 p-1.5 text-emerald-300" aria-hidden="true" />
          LLM Meter
        </a>

        <div className="ml-auto flex min-w-0 items-center gap-2">
          {user && <span className="hidden max-w-40 truncate text-sm text-zinc-300 lg:inline" title={user.name}>{user.name}</span>}
          <button type="button" className="ui-button ui-primary whitespace-nowrap" onClick={user ? onOpenAddSub : onOpenAuth}>
            {user ? <Plus size={16} aria-hidden="true" /> : <LogIn size={16} aria-hidden="true" />}
            <span>{user ? 'Track provider' : 'Sign in'}</span>
          </button>

          <details ref={menu} className="relative" onKeyDown={(event) => {
            if (event.key === 'Escape' && menu.current?.open) {
              event.stopPropagation();
              closeMenu();
            }
          }} onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
          }}>
            <summary className="ui-button list-none cursor-pointer [&::-webkit-details-marker]:hidden">
              <span className="sr-only sm:not-sr-only">Tools</span>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <div className="absolute right-0 top-full mt-2 grid w-60 max-w-[calc(100vw-1.5rem)] gap-1 rounded-xl border border-zinc-700 bg-zinc-900 p-2 shadow-2xl">
              {onOpenApiKeyGuide && <button type="button" className="menu-action" onClick={() => { closeMenu(); onOpenApiKeyGuide(); }}><KeyRound size={16} aria-hidden="true" /> API key guide</button>}
              <button type="button" className="menu-action" onClick={() => { closeMenu(); onOpenMcp(); }}><Terminal size={16} aria-hidden="true" /> MCP server</button>
              <CurrencySelector currentCurrency={currentCurrency} onCurrencyChange={onCurrencyChange} />
              {user && <ExportButtons />}
              {user && <button type="button" className="menu-action border-t border-zinc-700" onClick={() => { closeMenu(); onLogout(); }}><LogOut size={16} aria-hidden="true" /> Sign out</button>}
            </div>
          </details>
        </div>
      </nav>
    </header>
  );
}
