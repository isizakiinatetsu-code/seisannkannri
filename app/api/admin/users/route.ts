import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { canManageUsers } from '@/lib/authz';
import { listUsers, createUser, createInvite, DuplicateError, type AppRole } from '@/lib/users';
import { inviteLink, inviteQrDataUrl, resolveOrigin } from '@/lib/invite';
import { sendInviteEmail } from '@/lib/email';
import { INVITE_TTL_SEC } from '@/lib/authConfig';
import { jsonOf } from '@/lib/apiError';

const ROLES: AppRole[] = ['admin', 'edit', 'view'];

async function requireAdminUser(req: NextRequest) {
  const me = await getCurrentUser(req);
  if (!me) return { error: NextResponse.json({ error: 'ログインが必要です' }, { status: 401 }) };
  if (!canManageUsers(me.role)) {
    return { error: NextResponse.json({ error: '管理者権限がありません' }, { status: 403 }) };
  }
  return { me };
}

export async function GET(req: NextRequest) {
  const gate = await requireAdminUser(req);
  if ('error' in gate) return gate.error;
  return NextResponse.json({ users: await listUsers() });
}

export async function POST(req: NextRequest) {
  const gate = await requireAdminUser(req);
  if ('error' in gate) return gate.error;

  const body = await jsonOf(req).catch(() => ({}));
  const loginId = typeof body.loginId === 'string' ? body.loginId.trim() : '';
  const role = body.role as AppRole;
  const email = typeof body.email === 'string' && body.email.trim() ? body.email.trim() : null;
  const displayName =
    typeof body.displayName === 'string' && body.displayName.trim() ? body.displayName.trim() : null;
  const department =
    typeof body.department === 'string' && body.department.trim() ? body.department.trim() : null;

  if (!loginId) {
    return NextResponse.json({ error: 'ログインIDを入力してください' }, { status: 400 });
  }
  if (!ROLES.includes(role)) {
    return NextResponse.json({ error: '権限の指定が正しくありません' }, { status: 400 });
  }

  try {
    const user = await createUser({ loginId, email, displayName, department, role });
    const { token } = await createInvite(user.id, INVITE_TTL_SEC);
    const origin = resolveOrigin(req);
    const link = inviteLink(origin, token);
    const qrDataUrl = await inviteQrDataUrl(link);

    let emailSent = false;
    if (email) {
      const r = await sendInviteEmail(email, link, user.loginId);
      emailSent = r.ok;
    }
    return NextResponse.json({ user, inviteLink: link, qrDataUrl, emailSent }, { status: 201 });
  } catch (e) {
    if (e instanceof DuplicateError) {
      return NextResponse.json({ error: e.message, field: e.field }, { status: 409 });
    }
    console.error(e);
    return NextResponse.json({ error: 'ユーザーの作成に失敗しました' }, { status: 500 });
  }
}
