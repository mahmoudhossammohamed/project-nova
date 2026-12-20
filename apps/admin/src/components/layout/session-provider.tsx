'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { hasPermission, type Permission, type UserRole } from '@nova/shared-contracts';

export interface SessionUserView {
  id: string;
  username: string;
  displayName: string | null;
  email: string;
  role: UserRole;
}

const SessionContext = createContext<SessionUserView | null>(null);

/** Exposes the signed-in staff member (never tokens) to client components for UI gating. */
export function SessionProvider({
  user,
  children,
}: {
  user: SessionUserView;
  children: ReactNode;
}) {
  return <SessionContext.Provider value={user}>{children}</SessionContext.Provider>;
}

export function useSessionUser(): SessionUserView {
  const user = useContext(SessionContext);
  if (!user) throw new Error('useSessionUser must be used inside <SessionProvider>');
  return user;
}

/** UI hint only: the API enforces every permission again. */
export function useCan(permission: Permission): boolean {
  const user = useContext(SessionContext);
  return user ? hasPermission(user.role, permission) : false;
}
