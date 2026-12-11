import { Link, Outlet } from '@tanstack/react-router';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { readAccent, saveAccent, type AccentId } from './accents';
import { Context, useShell } from './context';
import { YouSheet } from './YouSheet';
import './app.css';

/**
 * The app's root: the accent, the two places (Today and Search) in the bottom bar,
 * and the You sheet that every screen opens from its top corner.
 */
export function Shell() {
  const [accent, setAccentState] = useState<AccentId>(readAccent);
  const [youOpen, setYouOpen] = useState(false);

  const setAccent = useCallback((id: AccentId) => {
    saveAccent(id);
    setAccentState(id);
  }, []);
  const openYou = useCallback(() => setYouOpen(true), []);
  const value = useMemo(() => ({ accent, setAccent, openYou }), [accent, setAccent, openYou]);

  return (
    <Context.Provider value={value}>
      <div className="app" data-accent={accent}>
        <Outlet />
        <nav className="nav" aria-label="Places">
          <div>
            <Link to="/" activeOptions={{ exact: true }}>
              Today
            </Link>
            <Link to="/search">Search</Link>
          </div>
        </nav>
        <YouSheet open={youOpen} onClose={() => setYouOpen(false)} />
      </div>
    </Context.Provider>
  );
}

/** The date line (or `when`, said instead), the You link and the big title that every screen starts with. */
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
