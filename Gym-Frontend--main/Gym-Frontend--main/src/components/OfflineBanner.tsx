import React from 'react';
import { WifiOff, Wifi } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { useNetworkStatus } from '../hooks/useNetworkStatus';

/**
 * A small floating note: offline (with what still works) or back online.
 * Sits at the bottom, except in the member app, where the bottom tab bar lives:
 * there it sits at the top, below the safe area.
 */
export const OfflineBanner: React.FC = () => {
  const { isOnline, wasOffline } = useNetworkStatus();
  const { pathname } = useLocation();
  const inMemberApp = pathname === '/member' || pathname.startsWith('/member/');

  // If online and wasn't recently offline, do not render
  if (isOnline && !wasOffline) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-placement={inMemberApp ? 'top' : 'bottom'}
      className={`pointer-events-none fixed inset-x-0 z-50 flex justify-center px-4 ${
        inMemberApp ? 'top-[max(0.75rem,env(safe-area-inset-top))]' : 'bottom-[max(1rem,env(safe-area-inset-bottom))]'
      }`}
    >
      {!isOnline ? (
        <div className="desk-toast enter flex max-w-md items-start gap-3 px-4 py-3">
          <span className="mt-0.5 grid h-7 w-7 flex-none place-items-center rounded-full bg-rose-50 text-rose-600">
            <WifiOff className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="text-[14px] leading-snug">
            <b className="block font-semibold text-slate-900">You're offline. Reconnect to continue.</b>
            <span className="text-slate-500">Changes you make now won’t be saved until you’re back online.</span>
          </span>
        </div>
      ) : (
        <div className="desk-toast enter flex items-center gap-3 px-4 py-2.5">
          <span className="grid h-7 w-7 flex-none place-items-center rounded-full bg-emerald-50 text-emerald-600">
            <Wifi className="h-4 w-4" aria-hidden="true" />
          </span>
          <span className="text-[14px] font-semibold text-slate-900">Internet connection restored</span>
        </div>
      )}
    </div>
  );
};

export default OfflineBanner;
