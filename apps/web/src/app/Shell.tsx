import { Outlet } from '@tanstack/react-router';
import { useCallback, useMemo, useState } from 'react';
import { type AccentId, readAccent, saveAccent } from './accents';
import { Context } from './context';
import './app.css';

/** The app's root: it holds the accent (the Lamp room in the Port cycles it) around the sea. */
export function Shell() {
  const [accent, setAccentState] = useState<AccentId>(readAccent);

  const setAccent = useCallback((id: AccentId) => {
    saveAccent(id);
    setAccentState(id);
  }, []);
  const value = useMemo(() => ({ accent, setAccent }), [accent, setAccent]);

  return (
    <Context.Provider value={value}>
      <div className="app" data-accent={accent}>
        <Outlet />
      </div>
    </Context.Provider>
  );
}
