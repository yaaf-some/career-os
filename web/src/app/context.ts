import { createContext, useContext } from 'react';

export interface ShellContext {
  openYou: () => void;
}

export const Context = createContext<ShellContext | null>(null);

export function useShell(): ShellContext {
  const value = useContext(Context);
  if (!value) throw new Error('useShell must be used inside <Shell>');
  return value;
}
