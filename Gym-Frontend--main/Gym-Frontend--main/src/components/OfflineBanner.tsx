import React from 'react';
import { WifiOff, Wifi } from 'lucide-react';
import { useNetworkStatus } from '../hooks/useNetworkStatus';

export const OfflineBanner: React.FC = () => {
  const { isOnline, wasOffline } = useNetworkStatus();

  // If online and wasn't recently offline, do not render
  if (isOnline && !wasOffline) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 transition-all duration-300 pointer-events-none"
    >
      {!isOnline ? (
        <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-[6px] bg-white text-rose-800 shadow-lg border border-rose-300">
          <WifiOff className="w-4 h-4 text-rose-300 flex-shrink-0" />
          <span className="text-[13px] font-bold">
            You are currently offline. Changes will sync when reconnected.
          </span>
        </div>
      ) : (
        <div className="flex items-center gap-2 px-4 py-2 rounded-2xl bg-emerald-950/95 text-emerald-100 shadow-2xl border border-emerald-700/60 backdrop-blur-md">
          <Wifi className="w-4 h-4 text-emerald-300 flex-shrink-0" />
          <span className="text-[13px] font-bold">
            Internet connection restored
          </span>
        </div>
      )}
    </div>
  );
};

export default OfflineBanner;
