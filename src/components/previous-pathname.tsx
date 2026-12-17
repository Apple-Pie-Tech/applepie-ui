import { usePathname } from 'expo-router';
import React, { createContext, useContext, useState } from 'react';

const PreviousPathnameContext = createContext<string | null>(null);

/**
 * Remembers the route the user was on before the current one, for screens
 * whose entrance depends on where the user came from. Lives above the tab
 * group, so a tab screen mounted for the first time still sees it.
 */
export function PreviousPathnameProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [history, setHistory] = useState<{ current: string; previous: string | null }>({
    current: pathname,
    previous: null,
  });

  // Adjusting state while rendering (React's "storing information from
  // previous renders" pattern): the new value is visible in this render,
  // before any child effect runs.
  const changed = history.current !== pathname;
  if (changed) {
    setHistory({ current: pathname, previous: history.current });
  }

  return (
    <PreviousPathnameContext.Provider value={changed ? history.current : history.previous}>
      {children}
    </PreviousPathnameContext.Provider>
  );
}

/** The route before the current one, or null on a cold start or without a provider. */
export function usePreviousPathname() {
  return useContext(PreviousPathnameContext);
}
