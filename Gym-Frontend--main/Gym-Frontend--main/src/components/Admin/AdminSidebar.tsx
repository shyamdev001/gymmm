import { useBrand } from '../../hooks/useBrand';
import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { apiClient } from '../../utils/apiClient';
import { CalendarCheck, X, LogOut, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { NAV_GROUPS } from './adminNav';
import { useFeatures } from '../../hooks/useFeatures';
import { sectionAllowed } from '../../config/features';
import { useAuthStore, canOpenSection } from '../../store/useAuthStore';
import { Avatar } from './AdminPageHeader';

interface AdminSidebarProps {
  activeSection: string;
  onSelectSection: (id: string) => void;
  isOpen: boolean;
  onClose: () => void;
  /** Kept for callers: member search now lives in the top line */
  onOpenCommandPalette?: () => void;
  onLogout: () => void;
  /** Numeric badges per section id (e.g. unread inquiries) */
  counts?: Record<string, number>;
}

const COLLAPSE_KEY = 'admin_sidebar_collapsed_v1';
const ROLE_LABEL: Record<string, string> = { owner: 'Owner', receptionist: 'Front desk', trainer: 'Trainer' };

/**
 * The staff app's left rail: the gym's logo and name, the pages this person may open in three
 * groups (with counts as small pills), and who is signed in at the bottom. A drawer on phones.
 */
const AdminSidebar: React.FC<AdminSidebarProps> = ({
  activeSection,
  onSelectSection,
  isOpen,
  onClose,
  onLogout,
  counts = {},
}) => {
  const brand = useBrand();
  const staff = useAuthStore((st) => st.staff);
  const [punching, setPunching] = useState(false);
  const [punchedToday, setPunchedToday] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem(COLLAPSE_KEY) === '1'; } catch { return false; }
  });

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try { localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0'); } catch { /* ignore */ }
      return next;
    });
  };

  const handleStaffPunch = async () => {
    try {
      setPunching(true);
      const res = await apiClient('/api/staff/punch', { method: 'POST', body: JSON.stringify({}) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.status !== 'success') throw new Error(json.message || 'Failed to punch in');
      setPunchedToday(true);
      toast.success(json.alreadyPunched ? 'You were already punched in today' : 'Punched in for today');
    } catch (e: any) {
      toast.error(e.message || 'Failed to punch in');
    } finally {
      setPunching(false);
    }
  };
  const features = useFeatures();
  const navGroups = NAV_GROUPS
    .map((g) => ({ ...g, items: g.items.filter((i) => canOpenSection(staff, i.id) && sectionAllowed(i.id, features)) }))
    .filter((g) => g.items.length > 0);
  const gymName = brand.name || 'Your gym';
  const hide = collapsed ? 'lg:hidden' : '';
  const who = staff?.name || staff?.email || 'Owner';
  const role = ROLE_LABEL[staff?.role || 'owner'] || staff?.role || 'Owner';

  return (
    <>
      <aside
        aria-label="Staff menu"
        className={`st-side fixed inset-y-0 left-0 z-40 flex w-[264px] shrink-0 select-none flex-col shadow-[var(--sh-2xl)] transition-[width,transform] duration-200 ease-out lg:static lg:shadow-none ${
          collapsed ? 'lg:w-[68px]' : 'lg:w-[240px]'
        } ${isOpen ? 'translate-x-0' : '-translate-x-full'} lg:translate-x-0`}
      >
        {/* The gym */}
        <div className={`flex h-16 shrink-0 items-center gap-2 ${collapsed ? 'px-4 lg:justify-center lg:px-2' : 'px-4'}`}>
          <div className={`flex min-w-0 flex-1 items-center gap-2.5 ${collapsed ? 'lg:hidden' : ''}`}>
            {brand.logoUrl ? (
              <img src={brand.logoUrl} alt="" className="h-8 w-8 shrink-0 rounded-lg border border-[rgb(var(--surface-200))] bg-white object-contain p-0.5" />
            ) : (
              <span className="st-gym-mark" aria-hidden="true">{gymName.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()}</span>
            )}
            <span className="min-w-0 truncate text-[15px] font-semibold text-[rgb(var(--ink))]">{gymName}</span>
          </div>
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="st-icon-btn hidden lg:inline-grid"
          >
            {collapsed ? <PanelLeftOpen size={17} aria-hidden="true" /> : <PanelLeftClose size={17} aria-hidden="true" />}
          </button>
          <button type="button" onClick={onClose} aria-label="Close menu" className="st-icon-btn lg:hidden">
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {/* The pages */}
        <nav aria-label="Sections" className={`custom-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain pb-3 ${collapsed ? 'px-3 lg:px-2.5' : 'px-3'}`}>
          {navGroups.map((group, gi) => (
            <div key={group.title} className={gi > 0 && collapsed ? 'lg:mt-2 lg:border-t lg:border-[rgb(var(--surface-200))] lg:pt-2' : ''}>
              <p className={`st-group-label ${hide} ${gi === 0 ? '!pt-1' : ''}`}>{group.title}</p>
              <ul className="space-y-px">
                {group.items.map((item) => {
                  const isActive = activeSection === item.id;
                  const Icon = item.icon;
                  const count = counts[item.id] ?? 0;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSection(item.id);
                          if (window.innerWidth < 1024) onClose();
                        }}
                        title={collapsed ? item.label : undefined}
                        aria-current={isActive ? 'page' : undefined}
                        // The name stays the page's name; the number is read after it as a description
                        aria-describedby={count > 0 ? `nav-count-${item.id}` : undefined}
                        className={`st-nav-item ${collapsed ? 'lg:justify-center lg:px-0' : ''}`}
                      >
                        <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
                        <span className={`min-w-0 flex-1 truncate ${hide}`}>{item.label}</span>
                        {count > 0 && (
                          <span aria-hidden="true" className={`st-count ${hide}`}>{count > 99 ? '99+' : count}</span>
                        )}
                        {count > 0 && collapsed && (
                          <span aria-hidden="true" className="absolute right-2 top-1.5 hidden h-2 w-2 rounded-full bg-brand-500 lg:block" />
                        )}
                        {item.badge && count === 0 && (
                          <span title="Live" className={`live-dot !h-1.5 !w-1.5 ${hide}`}>
                            <span className="sr-only">{item.badge}</span>
                          </span>
                        )}
                      </button>
                      {count > 0 && (
                        <span id={`nav-count-${item.id}`} className="sr-only">
                          {count} {item.id === 'renewals' ? 'waiting' : item.id === 'members' ? 'unpaid' : 'new'}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        {/* Who is signed in */}
        <div className="shrink-0 border-t border-[rgb(var(--surface-200))] p-3" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
          {staff?.role && staff.role !== 'owner' && (
            <button
              type="button"
              disabled={punching || punchedToday}
              onClick={handleStaffPunch}
              title={punchedToday ? 'Punched in today' : 'Punch in for today'}
              className={`st-act mb-2 w-full ${collapsed ? 'lg:px-0' : ''}`}
            >
              {punching ? <span className="btn-spinner !h-3.5 !w-3.5" aria-hidden="true" /> : <CalendarCheck size={15} aria-hidden="true" />}
              <span className={hide}>{punchedToday ? 'Punched in today' : punching ? 'Punching in…' : 'Punch in for today'}</span>
            </button>
          )}
          <div className={`flex items-center gap-2.5 ${collapsed ? 'lg:flex-col lg:gap-1' : ''}`}>
            <span title={collapsed ? `${who} (${role})` : undefined}><Avatar name={who} /></span>
            <div className={`min-w-0 flex-1 leading-tight ${hide}`}>
              <p className="truncate text-[13px] font-semibold text-[rgb(var(--ink))]">{who}</p>
              <p className="truncate text-[12px] text-[rgb(var(--surface-500))]">{role}</p>
            </div>
            <button type="button" onClick={onLogout} aria-label="Sign out" title="Sign out" className="st-icon-btn is-danger">
              <LogOut size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      </aside>

      {/* Phone drawer backdrop */}
      {isOpen && (
        <div className="fixed inset-0 z-30 bg-[rgb(var(--ink)/.36)] lg:hidden" onClick={onClose} aria-hidden="true" />
      )}
    </>
  );
};

export default React.memo(AdminSidebar);
