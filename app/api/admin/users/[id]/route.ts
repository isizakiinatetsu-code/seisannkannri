import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { canManageUsers, assertCanModifyTarget, ForbiddenError } from '@/lib/authz';
import {
  getUserById,
  updateUser,
  deleteUser,
  countAdmins,
  createInvite,
  DuplicateError,
  type AppRole,
  type UpdateUserPatch,
} from '@/lib/users';
import { inviteLink, inviteQrDataUrl, resolveOrigin } from '@/lib/invite';
import { sendInviteEmail } from '@/lib/email';
import { INVITE_TTL_SEC } from '@/lib/authConfig';
import { fail, jsonOf } from '@/lib/apiError';

const ROLES: AppRole[] = ['admin', 'edit', 'view'];

async function gate(req: NextRequest) {
  const me = await getCurrentUser(req);
  if (!me) return { error: NextResponse.json({ error: 'ログインが必要です' }, { status: 401 }) };
  if (!canManageUsers(me.role)) {
    return { error: NextResponse.json({ error: '管理者権限がありません' }, { status: 403 }) };
  }
  return { me };
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await gate(req);
  if ('error' in g) return g.error;
  const id = Number((await params).id);
  const target = Number.isSafeInteger(id) ? await getUserById(id) : null;
  if (!target) return NextResponse.json({ error: 'ユーザーが見つかりません' }, { status: 404 });

  const body = await jsonOf(req).catch(() => ({}));

  // パスワードのリセット＝新しい招待トークンを発行（メールあれば送信、無ければQR返却）。
  if (body.resetPassword === true) {
    const { token } = await createInvite(target.id, INVITE_TTL_SEC);
    const link = inviteLink(resolveOrigin(req), token);
    const qrDataUrl = await inviteQrDataUrl(link);
    let emailSent = false;
    if (target.email) emailSent = (await sendInviteEmail(target.email, link)).ok;
    return NextResponse.json({ inviteLink: link, qrDataUrl, emailSent });
  }

  const patch: UpdateUserPatch = {};
  if (typeof body.email === 'string' || body.email === null) patch.email = body.email || null;
  if (typeof body.displayName === 'string' || body.displayName === null) {
    patch.displayName = body.displayName || null;
  }
  if (typeof body.department === 'string' || body.department === null) {
    patch.department = body.department || null;
  }
  if (body.role !== undefined) {
    if (!ROLES.includes(body.role)) {
      return NextResponse.json({ error: '権限の指定が正しくありません' }, { status: 400 });
    }
    patch.role = body.role;
  }
  if (typeof body.disabled === 'boolean') patch.disabled = body.disabled;

  try {
    assertCanModifyTarget(g.me, target, await countAdmins(), {
      role: patch.role,
      disable: patch.disabled,
    });
  } catch (e) {
    if (e instanceof ForbiddenError) {
      return NextResponse.json({ error: e.message }, { status: 403 });
    }
    throw e;
  }

  try {
    const user = await updateUser(id, patch);
    return NextResponse.json({ user });
  } catch (e) {
    if (e instanceof DuplicateError) {
      return NextResponse.json({ error: e.message, field: e.field }, { status: 409 });
    }
    return fail(e, '更新に失敗しました');
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await gate(req);
  if ('error' in g) return g.error;
  const id = Number((await params).id);
  const target = Number.isSafeInteger(id) ? await getUserById(id) : null;
  if (!target) return NextResponse.json({ error: 'ユーザーが見つかりません' }, { status: 404 });

  try {
    assertCanModifyTarget(g.me, target, await countAdmins(), { delete: true });
  } catch (e) {
    if (e instanceof ForbiddenError) {
      return NextResponse.json({ error: e.message }, { status: 403 });
    }
    throw e;
  }

  await deleteUser(id);
  return NextResponse.json({ ok: true });
}
