import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import toast from 'react-hot-toast';
import { Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { User } from '../../types/user';
import { apiClient, listTrainers } from '../../utils/apiClient';
import { useAuthStore, useHasAction, canOpenSection } from '../../store/useAuthStore';
import { uiConfirm, useDialogStore } from '../../store/useDialogStore';
import { firstName } from '../../utils/dashboardWork';
import { LIMITS, intError, moneyError, parseMoney } from '../../utils/validate';

interface PTPackage {
  _id: string;
  user?: { _id: string; name: string; phone?: string; plan?: string } | null;
  trainer?: { _id: string; name: string; email?: string } | null;
  packageName: string;
  totalSessions: number;
  usedSessions: number;
  price: number;
  commissionPct: number;
  paymentMode: 'cash' | 'online';
  status: 'active' | 'completed' | 'cancelled';
  startedAt: string;
  lastPunchAt?: string | null;
}

interface CommissionRow {
  trainerId: string;
  trainerName: string;
  packagesSold: number;
  totalRevenue: number;
  totalCommission: number;
  sessionsUsed: number;
}

type Load = 'loading' | 'ready' | 'error';
type Tab = 'active' | 'finished';

/** The server refuses a second punch on the same package within 2 minutes. */
const PUNCH_GUARD_MS = 2 * 60 * 1000;

const LINK = 'font-semibold text-brand-700 underline decoration-brand-500/30 decoration-1 underline-offset-4 hover:decoration-brand-500';
const TOOL = 'inline-flex min-h-11 min-w-11 items-center justify-center rounded-[10px] text-slate-600 transition-colors hover:bg-slate-200 hover:text-slate-900';
const INPUT = 'input-field h-11 w-full min-w-0 px-3 text-base sm:text-[14px] aria-[invalid=true]:border-rose-500';
const LABEL = 'desk-label';

const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const dayMonth = (iso?: string | null) => {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const year = (ms: number) => new Date(ms + 5.5 * 3600 * 1000).getUTCFullYear();
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata',
    ...(year(d.getTime()) !== year(Date.now()) ? { year: 'numeric' } : {}),
  }).format(d);
};
const istMonthKey = (ms: number) => { const d = new Date(ms + 5.5 * 3600 * 1000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
/** The API returns the newest packages only; past this the totals are partial. */
const LIST_CAP = 200;
const ago = (iso: string | null | undefined, now: number) => {
  const t = iso ? new Date(iso).getTime() : NaN;
  if (Number.isNaN(t)) return '';
  const mins = Math.floor((now - t) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 24 * 60) return `${Math.floor(mins / 60)} hr ago`;
  return dayMonth(iso);
};
const noteClock = (r: Response) => {
  const d = Date.parse(r.headers?.get?.('date') || '');
  return Number.isNaN(d) ? null : d - Date.now();
};
const readJson = async (res: Response) => res.json().catch(() => ({}));

// ---------------------------------------------------------------- punch card

/** One tick per session, used ones filled. Long packages fall back to a bar. */
const PunchCard: React.FC<{ used: number; total: number }> = ({ used, total }) => {
  const u = Math.min(used, total);
  if (total > 40) {
    return (
      <span aria-hidden="true" className="relative block h-1.5 w-full max-w-[15rem] rounded-full bg-slate-200">
        <span className="absolute inset-y-0 left-0 rounded-full bg-brand-500" style={{ width: `${(u / total) * 100}%` }} />
      </span>
    );
  }
  return (
    <span aria-hidden="true" className="flex max-w-[15rem] flex-wrap gap-[3px]">
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={`h-3.5 w-[7px] rounded-[3px] ${i < u ? 'bg-brand-500' : 'border border-slate-300'}`} />
      ))}
    </span>
  );
};

// ---------------------------------------------------------------- the page

const PTSection: React.FC<{ users: User[] }> = ({ users }) => {
  const staff = useAuthStore((s) => s.staff);
  const role = staff?.role;
  const isOwner = !role || role === 'owner';
  const isTrainer = role === 'trainer';
  const canViewRevenue = useHasAction('viewRevenue');
  const canViewCommissions = canViewRevenue || canOpenSection(staff, 'revenue');

  const [packages, setPackages] = useState<PTPackage[]>([]);
  const [load, setLoad] = useState<Load>('loading');
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [commissions, setCommissions] = useState<CommissionRow[] | null>(null);
  const [commissionError, setCommissionError] = useState(false);
  const [trainers, setTrainers] = useState<Array<{ id: string; name: string }> | null>(null);
  const [trainerError, setTrainerError] = useState(false);
  const [tab, setTab] = useState<Tab>('active');
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const seq = useRef(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const punchRefs = useRef(new Map<string, HTMLElement>());
  /** Server clock minus this device's clock, so a wrong PC clock can't break the 2-minute lock. */
  const skew = useRef(0);
  const [commMonth, setCommMonth] = useState<{ month: number; year: number } | null>(null);
  const serverNow = now + skew.current;
  const [focusAfterPunch, setFocusAfterPunch] = useState<string | null>(null);

  // The "punched just now" lock lifts on its own after 2 minutes
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(t);
  }, []);

  const fetchAll = useCallback(async () => {
    const id = ++seq.current;
    setRefreshing(true);
    const [pkgRes, commRes, trainerRes] = await Promise.allSettled([
      apiClient('/api/pt').then(async (r) => ({ ok: r.ok, clock: noteClock(r), body: await readJson(r) })),
      canViewCommissions ? apiClient('/api/pt/commissions').then(async (r) => ({ ok: r.ok, body: await readJson(r) })) : Promise.resolve(null),
      isTrainer ? Promise.resolve(null) : listTrainers(),
    ]);
    if (id !== seq.current) return;

    if (pkgRes.status === 'fulfilled' && pkgRes.value.ok && pkgRes.value.body.status === 'success' && Array.isArray(pkgRes.value.body.data)) {
      if (pkgRes.value.clock !== null) skew.current = pkgRes.value.clock;
      setPackages(pkgRes.value.body.data);
      setLoad('ready');
      setRefreshFailed(false);
    } else {
      setLoad((prev) => (prev === 'ready' ? prev : 'error'));
      setRefreshFailed(true);
    }
    if (canViewCommissions) {
      const ok = commRes.status === 'fulfilled' && commRes.value && commRes.value.ok && Array.isArray(commRes.value.body.data);
      if (ok) {
        const b = commRes.value!.body;
        setCommissions(b.data);
        setCommMonth(Number.isInteger(b.month) && Number.isInteger(b.year) ? { month: b.month, year: b.year } : null);
      }
      setCommissionError(!ok);
    }
    if (!isTrainer) {
      const ok = trainerRes.status === 'fulfilled' && trainerRes.value && Array.isArray(trainerRes.value.data);
      if (ok) setTrainers(trainerRes.value!.data);
      setTrainerError(!ok);
    }
    setRefreshing(false);
  }, [canViewCommissions, isTrainer]);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  useEffect(() => {
    if (!focusAfterPunch) return;
    (punchRefs.current.get(focusAfterPunch) ?? headingRef.current)?.focus();
    setFocusAfterPunch(null);
  }, [focusAfterPunch, packages]);

  const replace = (updated: PTPackage) => setPackages((prev) => prev.map((p) => (p._id === updated._id ? updated : p)));

  const handlePunch = async (pkg: PTPackage, locked: boolean) => {
    if (busyId || locked) return;
    setBusyId(pkg._id);
    try {
      const res = await apiClient(`/api/pt/${pkg._id}/punch`, { method: 'POST', body: JSON.stringify({}) });
      const body = await readJson(res);
      if (!res.ok || body.status !== 'success' || !body.data) throw new Error(body.message || "Couldn't punch the session.");
      const clock = noteClock(res);
      if (clock !== null) skew.current = clock;
      replace(body.data);
      setNow(Date.now());
      setFocusAfterPunch(pkg._id);
      fetchAll(); // supersedes any refresh already in flight, which would bring back the old count
      const name = firstName(pkg.user?.name || 'the member');
      toast.success(body.data.status === 'completed'
        ? `Last session punched. ${name}'s package is finished.`
        : `Session ${body.data.usedSessions} of ${body.data.totalSessions} punched for ${name}.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't punch the session.");
      setFocusAfterPunch(pkg._id);
      fetchAll(); // someone else may have punched it: show the real count
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (pkg: PTPackage) => {
    if (busyId) return;
    const started = new Date(pkg.startedAt).getTime();
    const thisMonth = !Number.isNaN(started) && istMonthKey(started) === istMonthKey(serverNow);
    const name = pkg.user?.name || 'this member';
    const left = Math.max(0, pkg.totalSessions - pkg.usedSessions);
    const ok = await uiConfirm({
      title: 'Delete PT package',
      subtitle: name,
      message: `Delete ${name}'s ${pkg.packageName} package${left ? ` with ${left} ${left === 1 ? 'session' : 'sessions'} left` : ''}?${pkg.status !== 'cancelled' ? ` It also comes off ${thisMonth ? "this month's" : 'its month\'s'} commission totals.` : ''} This can't be undone.`,
      confirmLabel: 'Delete',
      tone: 'danger',
      icon: 'danger',
    });
    if (!ok) return;
    setBusyId(pkg._id);
    try {
      const res = await apiClient(`/api/pt/${pkg._id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error((await readJson(res)).message || "Couldn't delete the package.");
      setPackages((prev) => prev.filter((p) => p._id !== pkg._id));
      toast.success('Package deleted');
      headingRef.current?.focus();
      fetchAll();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't delete the package.");
      fetchAll(); // it may already be gone
    } finally {
      setBusyId(null);
    }
  };

  const active = useMemo(() => packages.filter((p) => p.status === 'active'), [packages]);
  const finished = useMemo(() => packages.filter((p) => p.status !== 'active'), [packages]);
  const sessionsLeft = active.reduce((n, p) => n + Math.max(0, p.totalSessions - p.usedSessions), 0);
  const q = query.trim().toLowerCase();
  const shown = (tab === 'active' ? active : finished).filter((p) =>
    !q || (p.user?.name || '').toLowerCase().includes(q) || (p.trainer?.name || '').toLowerCase().includes(q) || (p.user?.phone || '').includes(q));

  const monthName = commMonth
    ? new Intl.DateTimeFormat('en-IN', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(commMonth.year, commMonth.month, 1)))
    : 'This month’s';
  const capped = packages.length >= LIST_CAP;
  const commissionTotals = (commissions || []).reduce(
    (t, c) => ({ sold: t.sold + c.packagesSold, used: t.used + (c.sessionsUsed || 0), sales: t.sales + c.totalRevenue, share: t.share + c.totalCommission }),
    { sold: 0, used: 0, sales: 0, share: 0 },
  );

  return (
    <>
    <div className="space-y-6 pb-12 enter">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 ref={headingRef} tabIndex={-1} className="text-[22px] font-semibold text-slate-900 outline-none">Personal training</h1>
          <p className="mt-1 text-[13.5px] text-slate-500">
            {load === 'loading' ? 'Loading…' : load === 'error' ? 'Not loaded' : active.length === 0
              ? (isTrainer ? 'No active clients' : 'No active packages')
              : <><span className="font-mono text-slate-900">{active.length}</span> active {active.length === 1 ? 'package' : 'packages'}, <span className="font-mono text-slate-900">{sessionsLeft}</span> {sessionsLeft === 1 ? 'session' : 'sessions'} left{isTrainer ? ' with your clients' : ''}</>}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={fetchAll} disabled={refreshing} className="btn-outline min-h-11">
            <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} aria-hidden="true" />
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
          {!isTrainer && (
            <button type="button" onClick={() => setShowAdd(true)} className="btn-primary min-h-11">
              <Plus size={16} aria-hidden="true" /> Assign package
            </button>
          )}
        </div>
      </header>

      <div className="flex flex-col gap-3 border-b border-slate-200 sm:flex-row sm:items-end sm:justify-between">
        <div className="desk-tabs border-b-0" role="group" aria-label="Show">
          {([['active', 'Active', active.length], ['finished', 'Finished', finished.length]] as const).map(([id, label, n]) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
              className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 border-b text-[14px] transition-colors focus-visible:-outline-offset-2 ${
                tab === id ? 'border-brand-500 font-semibold text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              {label}
              {load === 'ready' && n > 0 && <span className="font-mono text-[12.5px] text-slate-500">{n}</span>}
            </button>
          ))}
        </div>
        <label className="relative mb-3 block w-full sm:w-72">
          <span className="sr-only">Search packages</span>
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" aria-hidden="true" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={isTrainer ? 'Client name' : 'Member or trainer'} className={`${INPUT} pl-9`} />
        </label>
      </div>

      {refreshFailed && load === 'ready' && (
        <p role="status" className="flex flex-wrap items-center gap-x-3 text-[13px] text-amber-500">
          Couldn't refresh. Showing the last list.
          <button type="button" onClick={fetchAll} className={`min-h-11 ${LINK}`}>Try again</button>
        </p>
      )}

      {capped && load === 'ready' && (
        <p className="text-[13px] text-amber-500">Showing the newest {LIST_CAP} packages. Older ones and their sessions aren't counted above.</p>
      )}

      {/* Packages */}
      {load === 'loading' ? (
        <div role="status" className="desk-card space-y-3 p-4">
          <span className="sr-only">Loading PT packages</span>
          {[0, 1, 2].map((i) => <span key={i} aria-hidden="true" className="skeleton block h-[64px]" />)}
        </div>
      ) : load === 'error' ? (
        <div className="desk-card empty">
          <p className="text-[15px] font-semibold text-slate-900">Couldn't load PT packages.</p>
          <p className="mx-auto mt-1 max-w-xs text-[13px] text-slate-500">Check the connection, then try again.</p>
          <button type="button" onClick={fetchAll} className={`mt-3 min-h-11 text-[13.5px] ${LINK}`}>Try again</button>
        </div>
      ) : shown.length === 0 ? (
        <div className="desk-card empty">
          <p className="text-[15px] font-semibold text-slate-900">
            {q ? `No packages match “${query.trim()}”.` : tab === 'active' ? 'No active PT packages.' : 'No finished packages yet.'}
          </p>
          {!q && tab === 'active' && (
            <p className="mx-auto mt-1 max-w-sm text-[13px] text-slate-500">
              {isTrainer ? 'Packages assigned to you show up here.' : 'Sell a PT package with Assign package, then punch each session here.'}
            </p>
          )}
          {!q && tab === 'active' && !isTrainer && (
            <button type="button" onClick={() => setShowAdd(true)} className="btn-outline press mt-3 inline-flex min-h-11 items-center gap-2 px-4 text-[14px]">
              <Plus size={16} aria-hidden="true" /> Assign the first package
            </button>
          )}
        </div>
      ) : (
        <ol className="desk-card divide-y divide-slate-100 overflow-hidden">
          {shown.map((pkg) => {
            const name = pkg.user?.name || 'Member removed';
            const left = Math.max(0, pkg.totalSessions - pkg.usedSessions);
            const lastAt = pkg.lastPunchAt ? new Date(pkg.lastPunchAt).getTime() : NaN;
            const sinceLast = serverNow - lastAt;
            const locked = !Number.isNaN(lastAt) && sinceLast < PUNCH_GUARD_MS && sinceLast > -PUNCH_GUARD_MS;
            const canPunch = pkg.status === 'active' && left > 0;
            return (
              <li key={pkg._id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 px-4 py-4 transition-colors hover:bg-slate-50 sm:px-5 md:gap-x-8 md:grid-cols-[minmax(0,1fr)_minmax(0,15rem)_11.5rem] md:items-center">
                <div className="col-span-2 min-w-0 md:col-span-1">
                  <p className="truncate text-[15px] font-semibold text-slate-900">{name}</p>
                  <p className="mt-0.5 truncate text-[13px] text-slate-500">
                    {pkg.packageName}{!isTrainer && <> with <span className="text-slate-700">{pkg.trainer?.name || 'no trainer'}</span></>}
                  </p>
                  <p className="mt-1 text-[13px] text-slate-500">
                    {canViewRevenue && (
                      <><span className="font-mono text-slate-800">{rupees(pkg.price)}</span> {pkg.paymentMode}, <span className="font-mono">{pkg.commissionPct}%</span> to trainer · </>
                    )}
                    {pkg.status === 'active' ? `Started ${dayMonth(pkg.startedAt)}` : pkg.status === 'cancelled' ? `Started ${dayMonth(pkg.startedAt)}` : `Finished ${dayMonth(pkg.lastPunchAt || pkg.startedAt)}`}
                    {pkg.lastPunchAt && pkg.status === 'active' && !locked && <> · last session {ago(pkg.lastPunchAt, serverNow)}</>}
                  </p>
                </div>

                <div className="min-w-0">
                  <PunchCard used={pkg.usedSessions} total={pkg.totalSessions} />
                  <p className="mt-1.5 text-[13px] text-slate-600">
                    {pkg.status === 'cancelled' ? 'Cancelled' : left === 0
                      ? <>All <span className="font-mono">{pkg.totalSessions}</span> sessions used</>
                      : <><span className="font-mono text-slate-900">{left}</span> of <span className="font-mono">{pkg.totalSessions}</span> left</>}
                  </p>
                </div>

                <div className="flex items-center justify-end gap-1">
                  {canPunch && (
                    <button
                      ref={(el) => { if (el) punchRefs.current.set(pkg._id, el); else punchRefs.current.delete(pkg._id); }}
                      type="button"
                      onClick={() => handlePunch(pkg, locked)}
                      aria-disabled={locked || busyId === pkg._id}
                      aria-label={locked ? `Session punched just now for ${name}, ${pkg.packageName}` : `Punch session for ${name}, ${pkg.packageName}`}
                      className={locked
                        ? 'inline-flex min-h-11 cursor-default items-center whitespace-nowrap px-1 text-[13px] text-emerald-500'
                        : 'inline-flex min-h-11 items-center whitespace-nowrap rounded-[10px] border border-slate-200 px-4 text-[13.5px] font-semibold text-brand-700 transition-colors hover:bg-brand-500/10 aria-disabled:opacity-60'}
                    >
                      {locked ? 'Punched just now' : busyId === pkg._id ? 'Punching…' : 'Punch session'}
                    </button>
                  )}
                  {isOwner && (
                    <button type="button" onClick={() => handleDelete(pkg)} aria-disabled={busyId === pkg._id}
                      className={`${TOOL} hover:text-rose-600 aria-disabled:opacity-40`} aria-label={`Delete ${name}'s ${pkg.packageName} package`}>
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {/* This month's commissions */}
      {canViewCommissions && (
        <section aria-labelledby="ptCommH" className="pt-4">
          <div className="flex min-h-11 flex-wrap items-center gap-x-3 border-b border-slate-200">
            <h2 id="ptCommH" className="text-[16px] font-semibold text-slate-900">{monthName} commissions</h2>
            <p className="text-[13px] text-slate-500">packages sold this month, by trainer</p>
          </div>
          {commissionError && !commissions ? (
            <p className="flex flex-wrap items-center gap-x-3 py-3 text-[13.5px] text-rose-600">
              Couldn't load commissions.
              <button type="button" onClick={fetchAll} className={`min-h-11 ${LINK}`}>Try again</button>
            </p>
          ) : !commissions ? (
            <span role="status" className="skeleton mt-3 block h-16"><span className="sr-only">Loading commissions</span></span>
          ) : commissions.length === 0 ? (
            <p className="py-3 text-[13.5px] text-slate-500">No PT packages sold yet this month.</p>
          ) : (
            <div className="overflow-x-auto">
              {commissionError && (
                <p role="status" className="flex flex-wrap items-center gap-x-3 pt-2 text-[13px] text-amber-500">
                  Couldn't refresh. Showing the last totals.
                  <button type="button" onClick={fetchAll} className={`min-h-11 ${LINK}`}>Try again</button>
                </p>
              )}
              <table className="desk-table min-w-[36rem]">
                <thead>
                  <tr>
                    <th scope="col">Trainer</th>
                    <th scope="col" className="num">Packages</th>
                    <th scope="col" className="num">Sessions done</th>
                    <th scope="col" className="num">Sales</th>
                    <th scope="col" className="num">Trainer's share</th>
                  </tr>
                </thead>
                <tbody>
                  {commissions.map((c) => (
                    <tr key={c.trainerId}>
                      <th scope="row" className="px-4 py-3 text-left font-semibold text-slate-900">{c.trainerName}</th>
                      <td className="num">{c.packagesSold}</td>
                      <td className="num">{c.sessionsUsed || 0}</td>
                      <td className="num">{rupees(c.totalRevenue)}</td>
                      <td className="num font-semibold text-brand-700">{rupees(c.totalCommission)}</td>
                    </tr>
                  ))}
                </tbody>
                {commissions.length > 1 && (
                  <tfoot>
                    <tr className="text-[13.5px]">
                      <th scope="row" className="py-3 pr-4 text-left font-normal text-slate-500">All trainers</th>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums text-slate-900">{commissionTotals.sold}</td>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums text-slate-900">{commissionTotals.used}</td>
                      <td className="py-3 pr-4 text-right font-mono tabular-nums text-slate-900">{rupees(commissionTotals.sales)}</td>
                      <td className="py-3 text-right font-mono tabular-nums font-semibold text-slate-900">{rupees(commissionTotals.share)}</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
        </section>
      )}

    </div>
      {showAdd && (
        <AssignDialog
          users={users}
          trainers={trainers}
          trainerError={trainerError}
          onRetryTrainers={fetchAll}
          onClose={() => setShowAdd(false)}
          onCreated={(created) => {
            setShowAdd(false);
            setTab('active');
            toast.success(`Package assigned to ${created.user?.name || 'the member'}`);
            fetchAll();
          }}
        />
      )}
    </>
  );
};

// ---------------------------------------------------------------- assign a package

type Field = 'member' | 'trainer' | 'sessions' | 'name' | 'price' | 'commission';

interface AssignProps {
  users: User[];
  trainers: Array<{ id: string; name: string }> | null;
  trainerError: boolean;
  onRetryTrainers: () => void;
  onClose: () => void;
  onCreated: (pkg: PTPackage) => void;
}

const AssignDialog: React.FC<AssignProps> = ({ users, trainers, trainerError, onRetryTrainers, onClose, onCreated }) => {
  const uid = useId();
  const blank = useRef({ memberText: '', userId: '', trainerId: '', sessions: '12', name: '', price: '', commission: '40', paymentMode: 'cash' as 'cash' | 'online' }).current;
  const [form, setForm] = useState(blank);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [serverError, setServerError] = useState('');
  const [saving, setSaving] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [activeOpt, setActiveOpt] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const memberRef = useRef<HTMLInputElement>(null);
  const backdropDown = useRef(false);
  const blurTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(blurTimer.current), []);

  const sessionCount = Number(form.sessions);
  const autoName = Number.isInteger(sessionCount) && sessionCount > 0 ? `${sessionCount} ${sessionCount === 1 ? 'session' : 'sessions'}` : '';
  const packageName = form.name || autoName;

  const matches = useMemo(() => {
    const q = form.memberText.trim().toLowerCase();
    if (!q || form.userId) return [];
    const digits = q.replace(/\D/g, '');
    return users
      .filter((u) => u.name.toLowerCase().includes(q) || (digits.length >= 3 && (u.phone || '').replace(/\D/g, '').includes(digits)))
      .slice(0, 8);
  }, [users, form.memberText, form.userId]);

  const dirty = (Object.keys(blank) as (keyof typeof blank)[]).some((k) => form[k] !== blank[k]);
  const state = useRef({ dirty, saving, onClose });
  state.current = { dirty, saving, onClose };

  const requestClose = useCallback(async () => {
    const s = state.current;
    if (s.saving) return;
    if (s.dirty) {
      const ok = await uiConfirm({ title: 'Discard this package?', message: "It hasn't been assigned yet.", confirmLabel: 'Discard', tone: 'danger' });
      if (!ok) return;
    }
    s.onClose();
  }, []);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    memberRef.current?.focus();
    return () => { opener?.focus?.(); };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const box = boxRef.current;
      if (!box || useDialogStore.getState().active) return;
      const activeEl = document.activeElement;
      if (activeEl && activeEl !== document.body && !box.contains(activeEl)) return;
      if (e.key === 'Escape') {
        if (e.defaultPrevented) return; // the member list closed itself first
        e.preventDefault();
        requestClose();
        return;
      }
      if (e.key !== 'Tab') return;
      const stops = [...box.querySelectorAll<HTMLElement>('input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])')]
        .filter((el) => !(el instanceof HTMLInputElement && el.type === 'radio' && !el.checked));
      if (!stops.length) return;
      const first = stops[0];
      const last = stops[stops.length - 1];
      if (!box.contains(activeEl)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && activeEl === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && activeEl === last) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [requestClose]);

  const set = <K extends keyof typeof blank>(k: K, v: (typeof blank)[K], clears?: Field) => {
    setForm((f) => ({ ...f, [k]: v }));
    setServerError('');
    if (clears) setErrors((prev) => { const n = { ...prev }; delete n[clears]; return n; });
  };

  const pickMember = (u: User) => {
    setForm((f) => ({ ...f, userId: u._id, memberText: u.name }));
    setErrors((prev) => { const n = { ...prev }; delete n.member; return n; });
    setListOpen(false);
  };

  const onMemberKey = (e: React.KeyboardEvent) => {
    if (!matches.length) return;
    const open = listOpen;
    if (e.key === 'ArrowDown') { e.preventDefault(); setListOpen(true); if (open) setActiveOpt((i) => Math.min(matches.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setListOpen(true); if (open) setActiveOpt((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Enter' && open) { e.preventDefault(); const u = matches[Math.min(activeOpt, matches.length - 1)]; if (u) pickMember(u); }
    else if (e.key === 'Escape' && listOpen) { e.preventDefault(); setListOpen(false); }
  };

  const validate = () => {
    const e: Partial<Record<Field, string>> = {};
    if (!form.userId) e.member = 'Choose the member from the list.';
    if (!form.trainerId) e.trainer = 'Choose a trainer.';
    const sessionsBad = intError(form.sessions, { min: 1, max: LIMITS.ptSessions, label: 'the number of sessions' });
    if (sessionsBad) e.sessions = sessionsBad === 'Enter the number of sessions.' ? sessionsBad : 'Use a whole number from 1 to 500.';
    if (!packageName.trim()) e.name = 'Give the package a name.';
    else if (packageName.trim().length > LIMITS.ptPackageName) e.name = `Keep the name under ${LIMITS.ptPackageName} characters.`;
    if (form.price.trim() === '') e.price = 'Enter the price.';
    else if (form.price.trim().startsWith('-')) e.price = "The price can't be negative.";
    else if (moneyError(form.price)) e.price = 'Enter the price in numbers only, like 6000.';
    const c = Number(form.commission);
    if (form.commission.trim() === '' || !/^\d+(\.\d+)?$/.test(form.commission.trim()) || c < 0 || c > 100) e.commission = 'Use a share from 0 to 100.';
    return e;
  };

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (saving) return;
    const e = validate();
    setErrors(e);
    const firstBad = (['member', 'trainer', 'sessions', 'name', 'price', 'commission'] as Field[]).find((k) => e[k]);
    if (firstBad) {
      const target = document.getElementById(`${uid}-${firstBad}`) as HTMLInputElement | HTMLSelectElement | null;
      if (target && !target.disabled) window.requestAnimationFrame(() => target.focus());
      return;
    }
    setSaving(true);
    try {
      const res = await apiClient('/api/pt', {
        method: 'POST',
        body: JSON.stringify({
          userId: form.userId,
          trainerId: form.trainerId,
          packageName: packageName.trim(),
          totalSessions: Number(form.sessions),
          price: parseMoney(form.price),
          commissionPct: Number(form.commission),
          paymentMode: form.paymentMode,
        }),
      });
      const body = await readJson(res);
      if (!res.ok || body.status !== 'success') throw new Error(body.message || "Couldn't assign the package.");
      onCreated(body.data);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Couldn't assign the package.");
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!listOpen) return;
    document.getElementById(`${uid}-opt-${activeOpt}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeOpt, listOpen, uid]);

  const err = (k: Field) => (errors[k] ? <p id={`${uid}-${k}-err`} className="mt-1 text-[12.5px] text-rose-600">{errors[k]}</p> : null);
  const a11y = (k: Field, hint?: string) => ({
    'aria-invalid': errors[k] ? true : undefined,
    'aria-describedby': [errors[k] && `${uid}-${k}-err`, hint].filter(Boolean).join(' ') || undefined,
  });

  const trainerName = trainers?.find((t) => t.id === form.trainerId)?.name;
  const price = Number(form.price);
  const pct = Number(form.commission);
  const share = form.price !== '' && Number.isFinite(price) && price >= 0 && form.commission !== '' && Number.isFinite(pct) && pct >= 0 && pct <= 100
    ? Math.round((price * pct) / 100) : null;
  const expanded = listOpen && matches.length > 0;
  const shownOpt = Math.min(activeOpt, Math.max(0, matches.length - 1));

  return createPortal(
    <div
      className="desk-backdrop fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
      onPointerDown={(e) => { backdropDown.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (e.target === e.currentTarget && backdropDown.current) requestClose(); }}
    >
      <div ref={boxRef} role="dialog" aria-modal="true" aria-labelledby={`${uid}-title`}
        className="flex max-h-[94dvh] w-full flex-col overflow-hidden desk-modal sm:max-w-lg">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 pb-3 pt-4 sm:px-6">
          <div>
            <h2 id={`${uid}-title`} className="text-[20px] font-semibold text-slate-900">Assign a PT package</h2>
            <p className="mt-0.5 text-[13px] text-slate-500">Sessions, price and the trainer's share.</p>
          </div>
          <button type="button" onClick={requestClose} disabled={saving} className={`${TOOL} -mr-2 disabled:opacity-40`} aria-label="Close">
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 sm:px-6">
            {/* Member: type to find */}
            <div className="relative">
              <label htmlFor={`${uid}-member`} className={LABEL}>Member</label>
              <input
                id={`${uid}-member`}
                ref={memberRef}
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={expanded}
                aria-controls={expanded ? `${uid}-list` : undefined}
                aria-activedescendant={expanded ? `${uid}-opt-${shownOpt}` : undefined}
                className={INPUT}
                value={form.memberText}
                placeholder="Type a name or phone number"
                autoComplete="off"
                onChange={(e) => {
                  window.clearTimeout(blurTimer.current);
                  setForm((f) => ({ ...f, memberText: e.target.value, userId: '' }));
                  setActiveOpt(0);
                  setListOpen(true);
                  setServerError('');
                }}
                onKeyDown={onMemberKey}
                onFocus={() => window.clearTimeout(blurTimer.current)}
                onBlur={() => { blurTimer.current = window.setTimeout(() => setListOpen(false), 120); }}
                {...a11y('member')}
              />
              {expanded && (
                <ul id={`${uid}-list`} role="listbox" aria-label="Matching members"
                  className="absolute inset-x-0 top-full z-10 mt-1 max-h-64 overflow-y-auto rounded-[10px] border border-slate-300 bg-white py-1 shadow-xl">
                  {matches.map((u, i) => (
                    <li
                      key={u._id}
                      id={`${uid}-opt-${i}`}
                      role="option"
                      aria-selected={i === shownOpt}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => pickMember(u)}
                      onMouseEnter={() => setActiveOpt(i)}
                      className={`flex min-h-11 cursor-pointer items-center justify-between gap-3 px-3 text-[14px] ${i === shownOpt ? 'bg-slate-200 text-slate-900' : 'text-slate-700'}`}
                    >
                      <span className="truncate">{u.name}{u.isGuest && <span className="ml-1.5 text-[12px] text-slate-500">guest</span>}</span>
                      {u.phone && <span className="shrink-0 font-mono text-[12.5px] text-slate-500">{u.phone}</span>}
                    </li>
                  ))}
                </ul>
              )}
              {!expanded && form.memberText.trim() && !form.userId && matches.length === 0 && (
                <p className="mt-1 text-[12.5px] text-slate-500">No member matches that.</p>
              )}
              {err('member')}
            </div>

            <div>
              <label htmlFor={`${uid}-trainer`} className={LABEL}>Trainer</label>
              {trainers && trainers.length === 0 ? (
                <p className="text-[13.5px] text-slate-600">No trainers yet. Add one under Staff first.</p>
              ) : (
                <select id={`${uid}-trainer`} className={INPUT} value={form.trainerId} disabled={!trainers}
                  onChange={(e) => set('trainerId', e.target.value, 'trainer')} {...a11y('trainer')}>
                  <option value="">{trainers ? 'Choose a trainer' : 'Loading trainers…'}</option>
                  {(trainers || []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              )}
              {trainerError && !trainers && (
                <p className="mt-1 flex flex-wrap items-center gap-x-3 text-[12.5px] text-rose-600">
                  Couldn't load trainers.
                  <button type="button" onClick={onRetryTrainers} className={`min-h-11 ${LINK}`}>Try again</button>
                </p>
              )}
              {err('trainer')}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor={`${uid}-sessions`} className={LABEL}>Sessions</label>
                <input id={`${uid}-sessions`} type="number" inputMode="numeric" min={1} max={LIMITS.ptSessions} step={1} className={`${INPUT} font-mono`}
                  value={form.sessions} onChange={(e) => set('sessions', e.target.value, 'sessions')} {...a11y('sessions')} />
                {err('sessions')}
              </div>
              <div>
                <label htmlFor={`${uid}-name`} className={LABEL}>Package name</label>
                <input id={`${uid}-name`} className={INPUT} maxLength={100} value={form.name} placeholder={autoName}
                  onChange={(e) => set('name', e.target.value, 'name')} {...a11y('name')} />
                {err('name')}
              </div>
              <div>
                <label htmlFor={`${uid}-price`} className={LABEL}>Price (₹)</label>
                <input id={`${uid}-price`} type="number" inputMode="decimal" min={0} step="any" className={`${INPUT} font-mono`}
                  value={form.price} onChange={(e) => set('price', e.target.value, 'price')} {...a11y('price')} />
                {err('price')}
              </div>
              <div>
                <label htmlFor={`${uid}-commission`} className={LABEL}>Commission (%)</label>
                <input id={`${uid}-commission`} type="number" inputMode="decimal" min={0} max={100} step="any" className={`${INPUT} font-mono`}
                  value={form.commission} onChange={(e) => set('commission', e.target.value, 'commission')} {...a11y('commission', `${uid}-share`)} />
                {err('commission')}
              </div>
            </div>
            <p id={`${uid}-share`} className="text-[13px] text-slate-600">
              {share === null
                ? "The trainer's share of the price."
                : <>{trainerName ? firstName(trainerName) : 'The trainer'} gets <span className="font-mono text-brand-700">{rupees(share)}</span> of <span className="font-mono">{rupees(price)}</span>.</>}
            </p>

            <fieldset>
              <legend className={LABEL}>Paid by</legend>
              <div className="inline-flex overflow-hidden rounded-[10px] border border-slate-300">
                {(['cash', 'online'] as const).map((m, i) => (
                  <label key={m} className={`relative inline-flex min-h-11 cursor-pointer items-center px-4 text-[13.5px] has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-brand-600 ${i ? 'border-l border-slate-300' : ''} ${
                    form.paymentMode === m ? 'bg-slate-200 font-semibold text-slate-900' : 'text-slate-600 hover:bg-slate-100'
                  }`}>
                    <input type="radio" name={`${uid}-pay`} value={m} checked={form.paymentMode === m} onChange={() => set('paymentMode', m)} className="sr-only" />
                    {m === 'cash' ? 'Cash' : 'Online'}
                  </label>
                ))}
              </div>
            </fieldset>

            {serverError && <p role="alert" className="text-[13.5px] text-rose-600">{serverError}</p>}
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-200 px-5 py-4 sm:px-6">
            <button type="button" onClick={requestClose} disabled={saving} className="btn-outline min-h-11">Cancel</button>
            <button type="submit" aria-disabled={saving} className="btn-primary min-h-11 aria-disabled:opacity-60">{saving ? 'Assigning…' : 'Assign package'}</button>
          </div>
        </form>
      </div>
    </div>
  , document.body);
};

export default PTSection;
