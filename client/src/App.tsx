import React, { useState, useEffect, useRef } from 'react';
import { NativeConsent } from './analytics/NativeReports';
import { Workspace } from './analytics/Workspace';
import { Header } from './components/Header';
import { AuthModal } from './components/AuthModal';
import { ForgotPasswordModal } from './components/ForgotPasswordModal';
import { AddSubscriptionModal } from './components/AddSubscriptionModal';
import { ApiKeyGuideModal } from './components/ApiKeyGuideModal';
import { McpModal } from './components/McpModal';
import { UsageAnalyticsGraph } from './components/UsageAnalyticsGraph';
import { CostDistributionChart } from './components/CostDistributionChart';
import { ExhaustionPredictorCard } from './components/ExhaustionPredictorCard';
import { MeteredUsage } from './components/MeteredUsage';
import { BillableSimulator } from './components/BillableSimulator';
import { BrandLogo } from './components/BrandLogos';
import { PrivacyPolicyModal } from './components/PrivacyPolicyModal';
import { TermsOfServiceModal } from './components/TermsOfServiceModal';
import { MeterConsole, WorkspaceShortcuts } from './components/MeterConsole';
import { Trash2, Layers, CheckCircle2, Terminal, Shield, CreditCard, Activity, RefreshCw } from 'lucide-react';

interface Subscription {
  id: string;
  providerId: string;
  providerName: string;
  planName: string;
  monthlyCostUsd: string;
  monthlyCostConverted: string;
  currencySymbol: string;
  monthlyCostCents: number;
  monthlyTokenAllowance: number;
  tokensUsed: number;
  tokensRemaining: number;
  percentUtilized: number;
  hasApiKey?: boolean;
  lastSyncedAt?: string | null;
  syncStatus?: string | null;
  balanceCents?: number | null;
  balanceUsd?: string | null;
  prediction?: any;
  renewalDate: string;
}

interface UserSubsData {
  userId: string;
  currency: string;
  totalMonthlySpendUsd: string;
  totalMonthlySpendConverted: string;
  totalTokensAllowance: number;
  totalTokensUsed: number;
  totalTokensRemaining: number;
  exhaustionPredictions: any[];
  subscriptions: Subscription[];
}

function isBillingLocation() {
  const params = new URLSearchParams(location.search);
  return params.get('panel') === 'billing' && !params.has('native_consent') && location.pathname === '/';
}

export function App() {
  const [billingTools, setBillingTools] = useState(isBillingLocation);
  const [sessionAttempt, retrySession] = useState(0);
  const [sessionError, setSessionError] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  const [user, setUser] = useState<{ id: string; name: string; email: string } | null>(null);
  const [sessionReady, setSessionReady] = useState(false);
  const [currentCurrency, setCurrentCurrency] = useState<string>('USD');
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [resetToken, setResetToken] = useState(() =>
    window.location.pathname === '/reset-password'
      ? new URLSearchParams(window.location.search).get('token') || ''
      : '',
  );
  const [isForgotPasswordOpen, setIsForgotPasswordOpen] = useState(() => Boolean(resetToken));
  const [providerPreset, setProviderPreset] = useState<string>();

  const [isAddSubOpen, setIsAddSubOpen] = useState(false);
  const [isMcpOpen, setIsMcpOpen] = useState(false);
  const [syncingSubs, setSyncingSubs] = useState(false);
  const [singleSyncingId, setSingleSyncingId] = useState<string | null>(null);
  const [syncToast, setSyncToast] = useState<string | null>(null);
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);
  const [isTermsOpen, setIsTermsOpen] = useState(false);
  const [isApiKeyGuideOpen, setIsApiKeyGuideOpen] = useState(false);

  const [subsData, setSubsData] = useState<UserSubsData | null>(null);
  const [subscriptionError, setSubscriptionError] = useState(false);
  const subscriptionRequest = useRef<AbortController | null>(null);
  const [loadingSubs, setLoadingSubs] = useState(false);
  const [loadingAction, setLoadingAction] = useState(false);
  const [lastResponse, setLastResponse] = useState<{ status: number; body: any } | null>(null);

  function openBilling(open: boolean) {
    const url = new URL(location.href);
    if (open) url.searchParams.set('panel', 'billing');
    else url.searchParams.delete('panel');
    url.hash = '';
    window.history.pushState(null, '', url);
    setBillingTools(open);
    window.scrollTo(0, 0);
  }

  useEffect(() => {
    const restore = () => setBillingTools(isBillingLocation());
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);

  const fetchUserSubscriptions = async (currency: string = 'USD') => {
    subscriptionRequest.current?.abort();
    const request = new AbortController();
    subscriptionRequest.current = request;
    setLoadingSubs(true);
    setSubscriptionError(false);
    try {
      const res = await fetch(`/api/v1/user/subscriptions?currency=${currency}`, {
        cache: 'no-store', signal: request.signal,
      });
      if (!res.ok) throw new Error('Could not load subscriptions');
      const data = await res.json();
      if (!data.success) throw new Error('Could not load subscriptions');
      if (!request.signal.aborted) setSubsData(data.data);
    } catch {
      if (!request.signal.aborted) setSubscriptionError(true);
    } finally {
      if (!request.signal.aborted) setLoadingSubs(false);
    }
  };

  useEffect(() => {
    if (resetToken) window.history.replaceState(null, '', '/');
  }, [resetToken]);

  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    async function restoreSession() {
      try {
        const res = await fetch('/api/v1/auth/me', {signal: controller.signal, cache: 'no-store'});
        if (res.status === 401) {
          if (current) setUser(null);
        } else {
          if (!res.ok) throw Error('Session unavailable');
          const data = await res.json();
          if (!data.success || !data.user?.id) throw Error('Invalid session response');
          if (current) setUser(data.user);
        }
        if (current) setSessionError(false);
      } catch {
        if (current) setSessionError(true);
      } finally {
        clearTimeout(timeout);
        if (current) setSessionReady(true);
      }
    }
    void restoreSession();
    return () => { current = false; clearTimeout(timeout); controller.abort(); };
  }, [sessionAttempt]);

  useEffect(() => {
    if (user && billingTools) {
      fetchUserSubscriptions(currentCurrency);
    }
    return () => subscriptionRequest.current?.abort();
  }, [currentCurrency, user, billingTools]);

  const handleLogout = async () => {
    try {
      const res = await fetch('/api/v1/auth/logout', { method: 'POST' });
      if (!res.ok) throw new Error();
    } catch {
      setLogoutError(true);
      return;
    }
    subscriptionRequest.current?.abort();
    setLastResponse(null);
    setSyncToast(null);
    setLogoutError(false);
    setUser(null);
    setSubsData(null);
  };

  // Execute Proxy Gateway Request (Method 2)
  const handleExecuteAction = async (params: {
    provider: string;
    prompt: string;
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
    reasoningTokens: number;
  }) => {
    setLoadingAction(true);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'Idempotency-Key': `idem_gw_${Date.now()}`,
      };

      const res = await fetch('/api/v1/generate', {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({
          provider: params.provider,
          prompt: params.prompt,
          inputTokens: params.inputTokens,
          cachedInputTokens: params.cachedInputTokens,
          outputTokens: params.outputTokens,
          reasoningTokens: params.reasoningTokens,
        }),
      });

      let body: any = {};
      if (res.headers.get('content-type')?.includes('application/json')) {
        body = await res.json();
      } else {
        const text = await res.text();
        body = { success: false, message: text || `Server error (${res.status}).` };
      }
      setLastResponse({ status: res.status, body });
      await fetchUserSubscriptions(currentCurrency);
      if (!res.ok) return body;
      setSyncToast(`Simulation recorded (${params.provider.toUpperCase()} · ${body.data.metrics.totalTokens.toLocaleString()} Tokens Metered)`);
      setTimeout(() => setSyncToast(null), 4000);
      return body;
    } catch (err: any) {
      setLastResponse({
        status: 500,
        body: { success: false, error: 'CLIENT_ERROR', message: err.message },
      });
    } finally {
      setLoadingAction(false);
    }
  };

  const handleDeleteSub = async (id: string) => {
    if (!window.confirm('Are you sure you want to remove this subscription?')) return;
    try {
      const res = await fetch(`/api/v1/user/subscriptions/${id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error();
      await fetchUserSubscriptions(currentCurrency);
    } catch {
      setSyncToast('Could not remove the subscription. Try again.');
    }
  };

  const handleSyncAll = async () => {
    setSyncingSubs(true);
    setSyncToast(null);
    try {
      const res = await fetch('/api/v1/user/subscriptions/sync-all', { method: 'POST' });
      const result = await res.json();
      if (!res.ok || !result.success) throw Error('Sync failed');
      await fetchUserSubscriptions(currentCurrency);
      setSyncToast(`Synced ${result.synced} of ${result.total} providers. ${result.failed} failed.`);
      setTimeout(() => setSyncToast(null), 5000);
    } catch (err) {
      setSyncToast('Could not sync providers. Try again.');
    } finally {
      setSyncingSubs(false);
    }
  };

  const handleSyncSingle = async (subId: string) => {
    setSingleSyncingId(subId);
    try {
      const res = await fetch(`/api/v1/user/subscriptions/${subId}/sync`, { method: 'POST' });
      if (res.headers.get('content-type')?.includes('application/json')) {
        const data = await res.json();
        if (res.ok && data.success) {
          await fetchUserSubscriptions(currentCurrency);
          setSyncToast(`✓ ${data.message || 'Provider telemetry synchronized'}`);
          setTimeout(() => setSyncToast(null), 5000);
        } else {
          setSyncToast(`⚠ Sync note: ${data.message || 'Verification complete'}`);
          setTimeout(() => setSyncToast(null), 5000);
        }
      }
    } catch (err: any) {
      setSyncToast(`⚠ Sync error: ${err.message}`);
      setTimeout(() => setSyncToast(null), 5000);
    } finally {
      setSingleSyncingId(null);
    }
  };

  if (!sessionReady) return <main className="p-6" role="status">Opening your workspace…</main>;

  function openProvider(providerId?: string) {
    if (!user) {
      setIsAuthOpen(true);
      return;
    }
    setProviderPreset(providerId);
    setIsAddSubOpen(true);
  }

  return (
    <div id="top" className="min-h-screen bg-background text-on-surface flex flex-col font-sans relative selection:bg-primary-container/30 selection:text-white">
      {sessionError && <div className="account-notice" role="alert">
        <span>Could not check your sign-in status. Your device data is still available.</span>
        <button type="button" onClick={() => { setSessionReady(false); retrySession(n => n + 1); }}>Retry connection</button>
      </div>}
      {logoutError && <div className="account-notice" role="alert">
        <span>Sign-out could not be confirmed.</span>
        <button type="button" onClick={handleLogout}>Retry sign-out</button>
      </div>}
      {new URLSearchParams(location.search).get('native_consent')==='1' ? <NativeConsent signed={!!user} signIn={()=>setIsAuthOpen(true)}/> : !billingTools && <Workspace key={user?.id ?? 'guest'} user={user} onAuth={() => setIsAuthOpen(true)} onLogout={handleLogout} onTools={() => openBilling(true)} />}
      {billingTools && <><button className="ui-button self-start m-2" onClick={()=>openBilling(false)}>← Usage analytics</button>
      {/* Navigation Header */}
      <Header
        user={user}
        currentCurrency={currentCurrency}
        onCurrencyChange={setCurrentCurrency}
        onOpenAuth={() => setIsAuthOpen(true)}
        onOpenAddSub={() => openProvider()}
        onOpenMcp={() => setIsMcpOpen(true)}
        onOpenApiKeyGuide={() => setIsApiKeyGuideOpen(true)}
        onLogout={handleLogout}
      />

      {/* Main Content Canvas */}
      <main id="main-content" tabIndex={-1} className="min-w-0 flex-grow scroll-mt-20">
        {!user ? (
          <MeterConsole onStart={() => setIsAuthOpen(true)} />
        ) : (
          /* Authenticated Dashboard */
          <div className="max-w-[1440px] mx-auto px-3 sm:px-8 py-5 sm:py-8 space-y-6 sm:space-y-8">

            <WorkspaceShortcuts onTrack={() => openProvider()} />
            {subscriptionError && (
              <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-800 bg-amber-950/30 p-3 text-sm text-amber-200">
                Could not load subscriptions.
                <button type="button" className="ui-button" onClick={() => fetchUserSubscriptions(currentCurrency)}>Retry</button>
              </div>
            )}

            {/* Top Summary Metrics Banner with Real-Time ISO Currency Converter */}
            {subsData && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="glass-panel p-5 rounded-xl border border-zinc-800 space-y-1 relative overflow-hidden card-3d-hover">
                  <div className="flex items-center justify-between text-xs font-mono text-zinc-400">
                    <span>Total Monthly Cost ({subsData.currency || currentCurrency})</span>
                    <CreditCard className="w-4 h-4 text-emerald-400" />
                  </div>
                  <div className="text-2xl font-extrabold text-white font-mono tracking-tight">
                    {subsData.totalMonthlySpendConverted || '$0.00'}
                  </div>
                  <p className="text-[11px] font-mono text-zinc-500">
                    Converted from USD using reference rates
                  </p>
                </div>

                <div className="glass-panel p-5 rounded-xl border border-zinc-800 space-y-1 relative overflow-hidden card-3d-hover">
                  <div className="flex items-center justify-between text-xs font-mono text-zinc-400">
                    <span>Total Token Allowance</span>
                    <Layers className="w-4 h-4 text-zinc-300" />
                  </div>
                  <div className="text-2xl font-extrabold text-white font-mono tracking-tight">
                    {subsData.totalTokensAllowance?.toLocaleString() || '0'}
                  </div>
                  <p className="text-[11px] font-mono text-zinc-500">
                    Combined across {subsData.subscriptions.length} provider(s)
                  </p>
                </div>

                <div className="glass-panel p-5 rounded-xl border border-zinc-800 space-y-1 relative overflow-hidden card-3d-hover">
                  <div className="flex items-center justify-between text-xs font-mono text-zinc-400">
                    <span>Tokens Metered</span>
                    <Activity className="w-4 h-4 text-zinc-300" />
                  </div>
                  <div className="text-2xl font-extrabold text-white font-mono tracking-tight">
                    {subsData.totalTokensUsed?.toLocaleString() || '0'}
                  </div>
                  <p className="text-[11px] font-mono text-zinc-500">
                    {subsData.totalTokensAllowance ? Math.round((subsData.totalTokensUsed / subsData.totalTokensAllowance) * 100) : 0}% total quota burned
                  </p>
                </div>

                <div className="glass-panel p-5 rounded-xl border border-zinc-800 space-y-1 relative overflow-hidden card-3d-hover">
                  <div className="flex items-center justify-between text-xs font-mono text-zinc-400">
                    <span>Tracked providers</span>
                    <Layers className="h-4 w-4 text-emerald-300" aria-hidden="true" />
                  </div>
                  <div className="text-2xl font-extrabold text-white font-mono tracking-tight">
                    {subsData.subscriptions.length.toLocaleString()}
                  </div>
                  <p className="text-[11px] font-mono text-zinc-400">Subscriptions in this workspace</p>
                </div>
              </div>
            )}

            {/* Live Toast Notification Banner */}
            {syncToast && (
              <div className="bg-emerald-950/70 border border-emerald-500/50 text-emerald-300 px-4 py-2.5 rounded-lg font-mono text-xs flex items-center justify-between shadow-[0_0_20px_rgba(52,211,153,0.3)] animate-in fade-in duration-300">
                <span className="flex items-center space-x-2">
                  <RefreshCw className="w-4 h-4 animate-spin text-emerald-400" />
                  <span role="status">{syncToast}</span>
                </span>
                <button onClick={() => setSyncToast(null)} className="text-emerald-400 hover:text-white font-bold ml-4">
                  ✕
                </button>
              </div>
            )}

            {/* Smart Quota Exhaustion Alerts */}
            {subsData && subsData.exhaustionPredictions && subsData.exhaustionPredictions.length > 0 && (
              <ExhaustionPredictorCard predictions={subsData.exhaustionPredictions} />
            )}

            {/* Graphs Row */}
            {subsData && subsData.subscriptions.length > 0 && (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-6">
                <UsageAnalyticsGraph subscriptions={subsData.subscriptions} />
                <CostDistributionChart
                  subscriptions={subsData.subscriptions}
                  totalMonthlySpendConverted={subsData.totalMonthlySpendConverted}
                />
              </div>
            )}

            <div id="metered-usage" className="scroll-mt-20">
              <MeteredUsage refreshKey={subsData} onImported={() => fetchUserSubscriptions(currentCurrency)} />
            </div>

            {/* Gateway Playground & Subscriptions Grid */}
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-6">
              {/* Secure Gateway Studio */}
              <div id="usage-simulator" className="min-w-0 scroll-mt-20">
              <BillableSimulator
                onExecuteAction={handleExecuteAction}
                loading={loadingAction}
                lastResponse={lastResponse}
              />
              </div>

              {/* Tracked Subscriptions List */}
              <div id="tracked-providers" className="min-w-0 scroll-mt-20 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
                  <h3 className="text-base font-bold text-white flex items-center space-x-2">
                    <Layers className="w-4 h-4 text-zinc-300" />
                    <span>Tracked providers</span>
                  </h3>
                  <div className="flex items-center space-x-2">
                    <button
                      onClick={handleSyncAll}
                      disabled={syncingSubs}
                      className={`flex items-center space-x-1.5 text-xs font-mono font-semibold px-3 py-1.5 rounded transition-all duration-300 shadow-md ${
                        syncingSubs
                          ? 'bg-emerald-950/80 text-emerald-300 border border-emerald-500/60 shadow-[0_0_15px_rgba(52,211,153,0.5)] animate-pulse'
                          : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-200 hover:text-white border border-zinc-800 hover:border-zinc-700 active:scale-95'
                      }`}
                      title="Fetch real-time usage metrics and balances directly from upstream LLM provider APIs"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${syncingSubs ? 'animate-spin text-emerald-400' : 'text-zinc-400 group-hover:rotate-180 transition-transform duration-300'}`} />
                      <span>{syncingSubs ? 'Syncing...' : 'Sync providers'}</span>
                    </button>
                    <button
                      onClick={() => openProvider()}
                      className="text-xs font-mono font-semibold text-white hover:text-zinc-300 transition-colors bg-white/10 hover:bg-white/20 px-2.5 py-1.5 rounded border border-zinc-700"
                    >
                      + Track Provider
                    </button>
                  </div>
                </div>

                {loadingSubs && !subsData ? (
                  <div className="space-y-3 animate-pulse">
                    {[1, 2].map((i) => (
                      <div key={i} className="glass-panel h-36 rounded-xl border border-zinc-800"></div>
                    ))}
                  </div>
                ) : subsData && subsData.subscriptions.length > 0 ? (
                  <div className="space-y-4">
                    {subsData.subscriptions.map((sub) => (
                      <div
                        key={sub.id}
                        className="glass-panel rounded-xl p-5 space-y-4 relative group transition-all duration-200 card-3d-hover border border-zinc-800"
                      >
                        <div className="flex justify-end gap-1">
                          <button
                            onClick={() => handleSyncSingle(sub.id)}
                            disabled={singleSyncingId === sub.id}
                            className="ui-button text-zinc-400 hover:text-emerald-400 hover:bg-zinc-800 transition-all duration-300 active:scale-90"
                            aria-label={`Sync ${sub.providerName}`}
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${singleSyncingId === sub.id ? 'animate-spin text-emerald-400' : 'hover:rotate-180 transition-transform duration-300'}`} />
                          </button>
                          <button
                            onClick={() => handleDeleteSub(sub.id)}
                            className="ui-button text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
                            aria-label={`Remove ${sub.providerName}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="flex items-center space-x-3.5">
                          <div className="w-10 h-10 rounded-lg bg-zinc-900 border border-zinc-800 flex items-center justify-center text-white shadow-sm">
                            <BrandLogo providerId={sub.providerId} className="w-5 h-5 text-white" />
                          </div>
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <h4 className="text-sm font-bold text-white break-all">{sub.providerName}</h4>
                              {sub.syncStatus === 'SYNCED' ? (
                                <span className="inline-flex items-center text-[10px] font-mono text-emerald-400 bg-emerald-950/40 border border-emerald-800/60 px-1.5 py-0.2 rounded">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 mr-1 animate-pulse"></span>
                                  SYNC CHECKED
                                </span>
                              ) : sub.hasApiKey ? (
                                <span className="inline-flex items-center text-[10px] font-mono text-zinc-400 bg-zinc-900 border border-zinc-700 px-1.5 py-0.2 rounded">
                                  KEY LINKED
                                </span>
                              ) : (
                                <span className="inline-flex items-center text-[10px] font-mono text-zinc-500 bg-zinc-900 border border-zinc-800 px-1.5 py-0.2 rounded">
                                  MANUAL
                                </span>
                              )}
                            </div>
                            <span className="text-xs text-zinc-400 font-mono">{sub.planName}</span>
                          </div>
                        </div>

                        {/* Live Telemetry Info Bar if available */}
                        {sub.balanceUsd && (
                          <div className="bg-zinc-950 p-2 rounded border border-zinc-800/80 flex items-center justify-between text-[11px] font-mono">
                            <span className="text-zinc-400">Upstream Account Balance:</span>
                            <span className="text-emerald-400 font-bold">{sub.balanceUsd}</span>
                          </div>
                        )}

                        {/* Token Progress Bar */}
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap justify-between items-center gap-1 text-xs font-medium">
                            <span className="text-zinc-400">Tokens Metered</span>
                            <span className="text-white font-mono font-semibold">
                              {sub.tokensUsed.toLocaleString()} / {sub.monthlyTokenAllowance.toLocaleString()}
                            </span>
                          </div>

                          <div className="w-full bg-zinc-900 rounded-full h-2 overflow-hidden border border-zinc-800">
                            <div
                              className={`h-2 rounded-full transition-all duration-500 ${
                                sub.percentUtilized >= 100
                                  ? 'bg-red-400'
                                  : sub.percentUtilized >= 80
                                  ? 'bg-amber-300'
                                  : 'bg-white'
                              }`}
                              style={{ width: `${Math.min(sub.percentUtilized, 100)}%` }}
                            ></div>
                          </div>

                          <div className="flex flex-wrap justify-between items-center gap-1 text-[11px] font-mono pt-0.5">
                            <span className="text-zinc-400">{sub.percentUtilized}% utilized</span>
                            <span className="text-zinc-200 font-semibold">
                              {sub.tokensRemaining.toLocaleString()} tokens remaining
                            </span>
                          </div>
                        </div>

                        <div className="pt-3 border-t border-zinc-800 flex items-center justify-between text-xs font-mono">
                          <span className="text-zinc-400">Plan Cost:</span>
                          <span className="font-semibold text-white">
                            {sub.monthlyCostConverted} / mo
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="glass-panel p-8 rounded-xl text-center text-zinc-400 space-y-3 border border-zinc-800">
                    <p className="text-xs font-mono">No AI subscriptions connected yet.</p>
                    <button
                      onClick={() => openProvider()}
                      className="inline-flex items-center space-x-1.5 bg-white text-black font-mono text-xs font-semibold px-4 py-2 rounded hover:bg-zinc-200 transition-all shadow-sm"
                    >
                      <span>+ Track Your First AI Model</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      <footer className="border-t border-zinc-800 px-3 sm:px-8">
        <div className="mx-auto flex max-w-[1376px] flex-wrap items-center justify-between gap-x-4 py-2 text-sm">
          <a href="#top" className="flex min-h-11 items-center gap-2 font-medium text-zinc-200"><img src="/llm-meter.svg" width={25} height={25} alt="" /> LLM Meter</a>
          <div className="flex flex-wrap gap-x-4 text-zinc-300">
            <button className="min-h-11 hover:text-white" onClick={() => setIsApiKeyGuideOpen(true)}>API key guide</button>
            <button className="min-h-11 hover:text-white" onClick={() => setIsPrivacyOpen(true)}>Privacy</button>
            <button className="min-h-11 hover:text-white" onClick={() => setIsTermsOpen(true)}>Terms</button>
          </div>
        </div>
      </footer></>}

      {!user && syncToast && <p role="status" className="mx-3 my-2 text-sm text-amber-200">{syncToast}</p>}

      {/* Modals */}
      {isAuthOpen && <AuthModal
        isOpen
        onClose={() => setIsAuthOpen(false)}
        onLoginSuccess={(u) => {
          setSessionError(false);
          setUser(u);
        }}
        onOpenForgotPassword={() => { setIsAuthOpen(false); setIsForgotPasswordOpen(true); }}
        onOpenTerms={() => setIsTermsOpen(true)}
        onOpenPrivacy={() => setIsPrivacyOpen(true)}
      />}

      {isForgotPasswordOpen && (
        <ForgotPasswordModal
          isOpen
          initialToken={resetToken}
          onClose={() => { setResetToken(''); setIsForgotPasswordOpen(false); }}
          onSignIn={() => { setResetToken(''); setIsForgotPasswordOpen(false); setIsAuthOpen(true); }}
        />
      )}

      {isAddSubOpen && <AddSubscriptionModal
        key={providerPreset ?? "default"}
        isOpen
        initialProvider={providerPreset}
        onClose={() => setIsAddSubOpen(false)}
        onAdded={() => fetchUserSubscriptions(currentCurrency)}
        onOpenApiKeyGuide={() => setIsApiKeyGuideOpen(true)}
      />}

      <ApiKeyGuideModal
        isOpen={isApiKeyGuideOpen}
        onClose={() => setIsApiKeyGuideOpen(false)}
        onSelectProvider={(providerId) => {
          setIsApiKeyGuideOpen(false);
          openProvider(providerId);
        }}
        onOpenTerms={() => {
          setIsApiKeyGuideOpen(false);
          setIsTermsOpen(true);
        }}
        onOpenPrivacy={() => {
          setIsApiKeyGuideOpen(false);
          setIsPrivacyOpen(true);
        }}
      />

      <PrivacyPolicyModal isOpen={isPrivacyOpen} onClose={() => setIsPrivacyOpen(false)} />
      <TermsOfServiceModal isOpen={isTermsOpen} onClose={() => setIsTermsOpen(false)} />
      <McpModal isOpen={isMcpOpen} onClose={() => setIsMcpOpen(false)} />
    </div>
  );
}
