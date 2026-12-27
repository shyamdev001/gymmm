import { useBrand, splitBrandWords } from '../../hooks/useBrand';
import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { apiClient } from '../../utils/apiClient';
import { CalendarCheck, X, Search, LogOut, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { NAV_GROUPS } from './adminNav';
import { useFeatures } from '../../hooks/useFeatures';
import { sectionAllowed } from '../../config/features';
import { useAuthStore, canOpenSection } from '../../store/useAuthStore';

interface AdminSidebarProps {
  activeSection: string;
  onSelectSection: (id: string) => void;
  isOpen: boolean;
  onClose: () => void;
  onOpenCommandPalette: () => void;
  onLogout: () => void;
  /** Numeric badges per section id (e.g. unread inquiries) */
  counts?: Record<string, number>;
}

const COLLAPSE_KEY = 'admin_sidebar_collapsed_v1';

const AdminSidebar: React.FC<AdminSidebarProps> = ({
  activeSection,
  onSelectSection,
  isOpen,
  onClose,
  onOpenCommandPalette,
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
      toast.success(json.alreadyPunched ? 'Already punched in today' : 'Staff attendance punched!');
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
  const [brandA, brandB] = splitBrandWords(brand.shortName);
  return (
    <>
      {/* Sidebar Container */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 w-64 ${
          collapsed ? 'lg:w-[72px]' : 'lg:w-64'
        } bg-white border-r border-slate-200 shadow-xl lg:shadow-none transform transition-[width,transform] duration-200 ease-out ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        } lg:translate-x-0 flex-shrink-0 select-none flex flex-col`}
      >
        {/* Brand Header */}
        <div className={`h-[72px] flex items-center shrink-0 ${collapsed ? 'lg:justify-center lg:px-2 px-4 justify-between' : 'px-4 justify-between gap-2'}`}>
          <div className={`flex items-center gap-3 min-w-0 ${collapsed ? 'lg:hidden' : 'flex-1'}`}>
            {brand.logoUrl ? (
              <img
                src={brand.logoUrl}
                alt={brand.shortName}
                className="w-9 h-9 rounded-[3px] object-contain border border-slate-200 bg-[rgb(var(--paper-hi))] p-1 shrink-0"
              />
            ) : (
              <div className="w-9 h-9 rounded-[3px] bg-brand-500 text-brand-contrast flex items-center justify-center shrink-0" aria-hidden="true">
                <span className="text-[17px] font-semibold leading-none">
                  {(brand.name || 'G').charAt(0).toUpperCase()}
                </span>
              </div>
            )}
            <div className="min-w-0 leading-tight">
              <p className="line-clamp-2 text-[16px] font-[820] leading-[1.05] tracking-[-0.015em] [font-stretch:78%] text-slate-900">
                {brand.name || `${brandA}${brandB ? ` ${brandB}` : ''}`}
              </p>
              <p className="label-sm text-slate-500 truncate mt-1">
                Staff app
              </p>
            </div>
          </div>

          {/* Desktop collapse / expand toggle */}
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden lg:inline-flex p-1.5 rounded-[3px] text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors shrink-0"
          >
            {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </button>

          <button
            onClick={onClose}
            aria-label="Close menu"
            className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition"
          >
            <X size={18} />
          </button>
        </div>

        {/* Quick Search Spotlight Button */}
        <div className="px-3 pt-3.5 pb-2 shrink-0">
          <button
            onClick={onOpenCommandPalette}
            title="Quick search (Ctrl+K)"
            className={`w-full flex items-center bg-[rgb(var(--paper-hi))] border border-slate-200 hover:border-slate-400 rounded-[2px] text-[13px] text-slate-500 hover:text-slate-800 transition-colors group ${
              collapsed ? 'lg:justify-center lg:px-0 lg:py-2.5 justify-between px-3 py-2' : 'justify-between px-3 py-2'
            }`}
          >
            <span className="flex items-center gap-2">
              <Search size={14} className="text-slate-500 shrink-0" />
              <span className={collapsed ? 'lg:hidden' : ''}>Find a member</span>
            </span>
            <kbd className={`text-[11px] font-mono text-slate-500 border border-slate-300 px-1.5 py-px rounded-[2px] ${collapsed ? 'lg:hidden' : ''}`}>
              Ctrl+K
            </kbd>
          </button>
        </div>

        {/* Navigation Groups */}
        <nav aria-label="Sections" className={`flex-1 min-h-0 overflow-y-auto overscroll-contain py-2 space-y-5 custom-scrollbar ${collapsed ? 'lg:pl-2 pl-3' : 'pl-3'}`}>
          {navGroups.map((group, groupIdx) => (
            <div key={group.title} className={`space-y-1 ${groupIdx > 0 && collapsed ? 'lg:pt-2 lg:border-t lg:border-[rgb(var(--ink)/.1)]' : ''}`}>
              <p className={`px-3 pb-1 label-sm text-slate-500 ${collapsed ? 'lg:hidden' : ''}`}>
                {group.title}
              </p>

              <div className="space-y-0.5 pt-0.5">
                {group.items.map((item) => {
                  const isActive = activeSection === item.id;
                  const Icon = item.icon;
                  const count = counts[item.id] ?? 0;

                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        onSelectSection(item.id);
                        if (window.innerWidth < 1024) onClose();
                      }}
                      title={collapsed ? item.label : undefined}
                      aria-current={isActive ? 'page' : undefined}
                      className={`nav-tab tab-${item.hue} w-full flex items-center min-h-[40px] py-[5px] text-[14px] group ${
                        collapsed ? 'lg:justify-center lg:px-0 justify-between pl-2 pr-3' : 'justify-between pl-2 pr-3'
                      } ${
                        isActive
                          ? 'font-semibold'
                          : 'font-medium text-slate-700 hover:text-slate-900 hover:bg-[rgb(var(--paper-lo))]'
                      }`}
                    >
                      <div className={`flex items-center truncate ${collapsed ? 'lg:gap-0 gap-3' : 'gap-3'}`}>
                        <span className="nav-tile" aria-hidden="true">
                          <Icon size={15} strokeWidth={2.25} />
                        </span>
                        <span className={`truncate ${collapsed ? 'lg:hidden' : ''}`}>{item.label}</span>
                      </div>

                      {count > 0 && (
                        <>
                          <span className={`font-mono text-xs tabular-nums ${collapsed ? 'lg:hidden' : ''} ${isActive ? '' : item.id === 'renewals' ? 'text-amber-500 font-semibold' : 'text-slate-500'}`}>
                            {count > 99 ? '99+' : count}
                          </span>
                          {collapsed && (
                            <span className="hidden lg:block absolute top-1.5 right-3 w-1.5 h-1.5 rounded-full bg-[rgb(var(--ink))]" />
                          )}
                        </>
                      )}
                      {item.badge && (
                        <span title="Live" className={`w-[7px] h-[7px] rounded-full bg-[rgb(46_138_62)] ${collapsed ? 'lg:hidden' : ''}`}>
                          <span className="sr-only">{item.badge}</span>
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Footer User Pill, Punch In & Logout Buttons */}
        <div
          className={`border-t border-[rgb(var(--ink)/.12)] shrink-0 space-y-2 ${collapsed ? 'lg:p-2 p-3' : 'p-3'}`}
          style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
        >
          {staff && (
            <div
              title={collapsed ? `${staff.name || staff.email} (${staff.role})` : undefined}
              className={`flex items-center gap-2.5 px-2 py-1.5 ${
                collapsed ? 'lg:justify-center lg:px-0' : ''
              }`}
            >
              <div className="w-7 h-7 rounded-full border border-slate-300 text-slate-700 font-bold text-xs flex items-center justify-center shrink-0" aria-hidden="true">
                {(staff.name || staff.email || 'A').charAt(0).toUpperCase()}
              </div>
              <div className={`min-w-0 flex-1 leading-tight ${collapsed ? 'lg:hidden' : ''}`}>
                <p className="text-[13px] font-semibold text-slate-900 truncate">{staff.name || staff.email}</p>
                <p className="text-xs text-slate-500 capitalize">{staff.role}</p>
              </div>
            </div>
          )}
          {staff?.role && staff.role !== 'owner' && (
            <button
              type="button"
              disabled={punching || punchedToday}
              onClick={handleStaffPunch}
              title={punchedToday ? 'Punched In Today' : 'Staff Punch In'}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-[3px] border border-slate-300 hover:border-slate-400 text-slate-800 text-[13px] font-semibold transition-colors disabled:opacity-60"
            >
              <CalendarCheck size={14} className="shrink-0" />
              <span className={collapsed ? 'lg:hidden' : ''}>{punchedToday ? 'Punched In Today' : punching ? 'Punching...' : 'Staff Punch In'}</span>
            </button>
          )}
          <button
            onClick={onLogout}
            title="Sign Out"
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-[3px] text-slate-500 hover:text-rose-600 hover:bg-rose-50 text-[13px] font-semibold transition-colors duration-150"
          >
            <LogOut size={14} className="shrink-0" />
            <span className={collapsed ? 'lg:hidden' : ''}>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer Backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 bg-slate-950/40 backdrop-blur-sm z-30 lg:hidden"
          onClick={onClose}
        />
      )}
    </>
  );
};

export default React.memo(AdminSidebar);
