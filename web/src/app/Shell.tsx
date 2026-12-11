import { Outlet } from '@tanstack/react-router';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Context, useShell } from './context';
import { YouSheet } from './YouSheet';
import './app.css';

/**
 * The app's root (ADR-029): one body of water and no tabs. The home screen is the water itself,
 * the session dives from it, and the You sheet opens from the top corner of either.
 */
export function Shell() {
  const [youOpen, setYouOpen] = useState(false);
  const openYou = useCallback(() => setYouOpen(true), []);
  const value = useMemo(() => ({ openYou }), [openYou]);

  return (
    <Context.Provider value={value}>
      <div className="app">
        <Outlet />
        <YouSheet open={youOpen} onClose={() => setYouOpen(false)} />
      </div>
    </Context.Provider>
  );
}

/** The day line (or `when`, said instead), the You link and the big title the screen starts with. */
export function ScreenHead({ children, when }: { children: ReactNode; when?: string }) {
  const { openYou } = useShell();
  const date = when ?? new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <>
      <div className="top">
        <span>{date}</span>
        <button type="button" className="link" onClick={openYou}>
          You
        </button>
      </div>
      <h1 className="big">{children}</h1>
    </>
  );
}
