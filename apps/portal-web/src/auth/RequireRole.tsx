import { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Result } from 'antd';
import { useAuth } from './AuthContext';
import { isReturnSuppressed } from './signOutState';
import ShellSkeleton from '../layout/ShellSkeleton';
import type { Role } from '../types';

export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <ShellSkeleton />;
  // After an intentional sign-out / account switch, don't record the page to return to: the next account logs in to the
  // dashboard, not back to a page the previous account was on (which it may not be allowed to see). A plain logged-out
  // visit to a protected link is not a sign-out, so it still carries `from` and returns there after login.
  if (!user) return <Navigate to="/login" state={isReturnSuppressed() ? undefined : { from: loc.pathname }} replace />;
  return <>{children}</>;
}

export function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { hasRole } = useAuth();
  if (!hasRole(...roles)) return <Result status="403" title="Not authorised" subTitle={`This page requires one of: ${roles.join(', ')}`} />;
  return <>{children}</>;
}
