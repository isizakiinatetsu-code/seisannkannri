import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth';

export async function GET(req: NextRequest) {
  const u = await getCurrentUser(req);
  if (!u) return NextResponse.json({ user: null });
  return NextResponse.json({
    user: {
      id: u.id,
      loginId: u.loginId,
      email: u.email,
      displayName: u.displayName,
      department: u.department,
      role: u.role,
    },
  });
}
