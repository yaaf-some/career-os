import { createContext, useContext } from 'react';
import type { AccentId } from './accents';

export interface ShellContext {
  accent: AccentId;
  setAccent: (id: AccentId) => void;
  openYou: () => void;
}

export const Context = createContext<ShellContext | null>(null);

export function useShell(): ShellContext {
  const value = useContext(Context);
  if (!value) throw new Error('useShell must be used inside <Shell>');
  return value;
}
