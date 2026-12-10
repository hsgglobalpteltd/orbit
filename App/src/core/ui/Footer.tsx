import React from 'react';
import { LogOut } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useOrbitAppVersions } from '../../../../shared/useAppVersions';

interface FooterProps {
  showWelcome?: boolean;
  showLogout?: boolean;
  compact?: boolean;
  variant?: 'light' | 'dark';
}

export const Footer: React.FC<FooterProps> = ({
  showWelcome = true,
  showLogout = true,
  compact = false,
  variant = 'light',
}) => {
  const { currentUser, logout } = useAuth();
  const appVersions = useOrbitAppVersions();
  const isDark = variant === 'dark';

  return (
    <footer
      className={
        isDark
          ? 'pt-2 pb-[max(48px,calc(32px+env(safe-area-inset-bottom,0px)))] px-4 text-center mt-auto shrink-0'
          : `${compact ? 'pt-2' : 'pt-4'} pb-[max(48px,calc(32px+env(safe-area-inset-bottom,0px)))] bg-[#F8FAFC] px-4 text-center mt-auto shrink-0`
      }
    >
      {showWelcome && currentUser && (
        <div className="text-[11.5px] font-medium text-slate-500 mb-2 tracking-wide">
          Welcome, <span className="font-bold text-slate-800">{currentUser.name || 'User'}</span>
        </div>
      )}

      {showLogout && currentUser && (
        <button
          onClick={logout}
          className="inline-flex items-center justify-center gap-1.5 py-1.5 px-3.5 rounded-lg border border-slate-200 bg-white text-red-500 text-[11px] font-bold cursor-pointer mb-3 shadow-xs active:bg-red-50 active:border-red-200 active:scale-95 transition-all"
        >
          <LogOut className="w-3.5 h-3.5 stroke-[2.5]" />
          <span>Logout</span>
        </button>
      )}

      <div className="w-full flex items-center justify-center gap-2.5 text-left">
        <img
          src="/orbit-footer-logo.png"
          alt="Orbit"
          className={`h-[28px] w-auto object-contain shrink-0 ${
            isDark ? 'invert' : ''
          }`}
        />
        <div className="leading-[1.3]">
          <div
            className={`text-[11px] font-semibold ${
              isDark ? 'text-white/90' : 'text-slate-800'
            }`}
          >
            HSG Global Pte Ltd
          </div>
          <div
            className={`text-[10px] ${
              isDark ? 'text-white/60' : 'text-slate-500'
            }`}
          >
            {appVersions.oa_version}
          </div>
        </div>
      </div>
    </footer>
  );
};
