// 認証まわりの共有型（DB非依存。純ロジックのテストから安全に import できる）。
export type AppRole = 'admin' | 'edit' | 'view';

export interface AppUser {
  id: number;
  loginId: string;
  email: string | null;
  displayName: string | null;
  department: string | null;
  role: AppRole;
  disabled: boolean;
  lastLoginAt: string | null;
}
