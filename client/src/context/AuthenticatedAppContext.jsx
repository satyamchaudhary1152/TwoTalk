import { createContext, useContext } from 'react';

export const AuthenticatedAppContext = createContext(null);

export function useAuthenticatedApp() {
  const context = useContext(AuthenticatedAppContext);
  if (!context) throw new Error('useAuthenticatedApp must be used within AuthenticatedApp.');
  return context;
}
