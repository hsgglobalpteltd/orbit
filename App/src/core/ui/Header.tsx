import React, { useState } from 'react';
import { RefreshCw } from 'lucide-react';

interface HeaderProps {
  title?: React.ReactNode;
  showBack?: boolean;
  backLabel?: string;
  onBack?: () => void;
  leftAction?: React.ReactNode;
  rightAction?: React.ReactNode;
  onRefresh?: () => void | Promise<void>;
  showRefresh?: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  title = "Orbit Apps",
  showBack = false,
  backLabel = "Back",
  onBack,
  leftAction,
  rightAction,
  onRefresh,
  showRefresh = true,
}) => {
  const [isSpinning, setIsSpinning] = useState<boolean>(false);

  const handleRefresh = async () => {
    if (isSpinning) return;
    setIsSpinning(true);
    try {
      if (onRefresh) {
        await onRefresh();
      }
      // Broadcast in-app refresh events for all active modules
      window.dispatchEvent(new CustomEvent('app-refresh'));
      window.dispatchEvent(new CustomEvent('db-refresh'));
    } catch (err) {
      console.error('Refresh error:', err);
    } finally {
      setTimeout(() => setIsSpinning(false), 600);
    }
  };

  return (
    <header className="h-[44px] w-full shrink-0 bg-[#1C2818] text-white border-0 border-none outline-none shadow-none flex items-center justify-center z-50 select-none relative px-3">
      {/* Left Action: Back Button or Custom Left Action */}
      {showBack && onBack ? (
        <button
          onClick={onBack}
          className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 text-white/80 hover:text-white active:opacity-60 flex items-center gap-1 text-xs font-semibold cursor-pointer"
          aria-label="Back"
        >
          <svg
            className="w-5 h-5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="15 18 9 12 15 6"></polyline>
          </svg>
          <span>{backLabel}</span>
        </button>
      ) : leftAction ? (
        <div className="absolute left-2 top-1/2 -translate-y-1/2 flex items-center">
          {leftAction}
        </div>
      ) : null}

      {/* Center: Title */}
      <span className="text-[15px] font-bold tracking-tight text-white max-w-[230px] truncate text-center">
        {title}
      </span>

      {/* Right Action: Custom Action + Always Present Fresh (Refresh) Button */}
      <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
        {rightAction}
        {showRefresh && (
          <button
            type="button"
            onClick={handleRefresh}
            disabled={isSpinning}
            className="p-1.5 text-white hover:text-white active:scale-90 transition-all rounded-lg cursor-pointer"
            aria-label="Refresh page or data"
            title="Refresh"
          >
            <RefreshCw
              strokeWidth={2.5}
              className={`w-[18px] h-[18px] transition-transform ${
                isSpinning ? 'animate-spin text-blue-400' : ''
              }`}
            />
          </button>
        )}
      </div>
    </header>
  );
};
