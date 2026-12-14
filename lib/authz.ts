// ユーザー操作の認可ガード（純関数）。DBに触れないのでそのままテストできる。
import type { AppRole, AppUser } from './authTypes';

export class ForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ForbiddenError';
  }
}

const RANK: Record<AppRole, number> = { view: 1, edit: 2, admin: 3 };
export function roleRank(role: AppRole): number {
  return RANK[role];
}

// 編集できるか（edit 以上）。
export function canEdit(role: AppRole): boolean {
  return roleRank(role) >= roleRank('edit');
}

// ユーザー管理ができるか（admin のみ）。
export function canManageUsers(role: AppRole): boolean {
  return role === 'admin';
}

export interface ModifyChange {
  /** true=無効化 / false=再有効化 */
  disable?: boolean;
  role?: AppRole;
  delete?: boolean;
}

// actor が target に対して change を行ってよいか。違反は ForbiddenError を投げる。
export function assertCanModifyTarget(
  actor: AppUser,
  target: AppUser,
  adminCount: number,
  change: ModifyChange,
): void {
  const isSelf = actor.id === target.id;
  const demotesAdmin =
    change.role !== undefined && change.role !== 'admin' && target.role === 'admin';
  const removesAccess = change.delete === true || change.disable === true;

  if (isSelf && (removesAccess || demotesAdmin)) {
    throw new ForbiddenError('自分自身のアカウントは削除・無効化・降格できません');
  }
  if (target.role === 'admin' && adminCount <= 1 && (removesAccess || demotesAdmin)) {
    throw new ForbiddenError('最後の管理者は削除・無効化・降格できません');
  }
}
