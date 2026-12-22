'use client';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

type Role = 'admin' | 'edit' | 'view';
interface User {
  id: number;
  loginId: string;
  email: string | null;
  displayName: string | null;
  department: string | null;
  role: Role;
  disabled: boolean;
  lastLoginAt: string | null;
  invitePending: boolean;
}

const ROLE_LABEL: Record<Role, string> = { admin: '管理者', edit: '編集できる', view: '見るだけ' };

export default function AdminUsersPage() {
  const router = useRouter();
  const [users, setUsers] = useState<User[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [invite, setInvite] = useState<{ link: string; qr: string; emailSent: boolean } | null>(null);

  // 招待フォーム
  const [loginId, setLoginId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [department, setDepartment] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('view');
  const [submitting, setSubmitting] = useState(false);

  // 情報編集モーダル（氏名・部署・メール）
  const [editing, setEditing] = useState<User | null>(null);
  const [editName, setEditName] = useState('');
  const [editDept, setEditDept] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editError, setEditError] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  function openEdit(u: User) {
    setEditing(u);
    setEditName(u.displayName ?? '');
    setEditDept(u.department ?? '');
    setEditEmail(u.email ?? '');
    setEditError('');
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setEditError('');
    setEditSaving(true);
    try {
      const res = await fetch(`/api/admin/users/${editing.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: editName.trim() || null,
          department: editDept.trim() || null,
          email: editEmail.trim() || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setEditError(data.error ?? '保存に失敗しました');
        return;
      }
      setEditing(null);
      await load();
    } finally {
      setEditSaving(false);
    }
  }

  const load = useCallback(async () => {
    const me = await fetch('/api/auth/me').then((r) => r.json());
    if (!me.user || me.user.role !== 'admin') {
      router.replace('/');
      return;
    }
    const res = await fetch('/api/admin/users');
    const data = await res.json();
    setUsers(data.users ?? []);
    setReady(true);
  }, [router]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  async function createUser(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ loginId, displayName, department, email, role }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? '作成に失敗しました');
        return;
      }
      setInvite({ link: data.inviteLink, qr: data.qrDataUrl, emailSent: data.emailSent });
      setLoginId('');
      setDisplayName('');
      setDepartment('');
      setEmail('');
      setRole('view');
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function changeRole(u: User, newRole: Role) {
    const res = await fetch(`/api/admin/users/${u.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: newRole }),
    });
    if (!res.ok) {
      const d = await res.json();
      alert(d.error ?? '変更できません');
    }
    await load();
  }

  async function toggleDisabled(u: User) {
    const res = await fetch(`/api/admin/users/${u.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ disabled: !u.disabled }),
    });
    if (!res.ok) {
      const d = await res.json();
      alert(d.error ?? '変更できません');
    }
    await load();
  }

  async function resetPassword(u: User) {
    const res = await fetch(`/api/admin/users/${u.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resetPassword: true }),
    });
    const data = await res.json();
    if (!res.ok) {
      alert(data.error ?? '再発行できません');
      return;
    }
    setInvite({ link: data.inviteLink, qr: data.qrDataUrl, emailSent: data.emailSent });
  }

  async function removeUser(u: User) {
    if (!confirm(`「${u.displayName || u.loginId}」を削除します。よろしいですか？`)) return;
    const res = await fetch(`/api/admin/users/${u.id}`, { method: 'DELETE' });
    if (!res.ok) {
      const d = await res.json();
      alert(d.error ?? '削除できません');
    }
    await load();
  }

  function statusLabel(u: User) {
    if (u.disabled) return <span className="badge badge-late">無効</span>;
    // 「招待中」はパスワード未設定（＝まだ招待を受諾していない）人だけ。
    // 受諾済みなら、最終ログイン日時があれば表示、無くても「利用中」とする。
    if (u.invitePending) return <span className="badge badge-warn">招待中</span>;
    return (
      <span style={{ color: 'var(--t2)', fontSize: 12 }}>
        {u.lastLoginAt
          ? `利用中 ・ ${new Date(u.lastLoginAt).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' })}`
          : '利用中'}
      </span>
    );
  }

  if (!ready) return null;

  return (
    <div style={{ background: 'var(--bg-app)', height: '100vh', overflowY: 'auto', WebkitOverflowScrolling: 'touch', padding: '20px 24px' }}>
      <div style={{ maxWidth: 1100, margin: '0 auto' }}>
        <div className="flex items-center justify-between mb-4">
          <h1 className="font-bold text-lg" style={{ color: 'var(--t1)' }}>
            ユーザー管理
          </h1>
          <button
            onClick={() => router.push('/')}
            style={{ color: 'var(--accent-blue)', fontSize: 13 }}
          >
            ← 戻る
          </button>
        </div>

        {/* 招待フォーム */}
        <form
          onSubmit={createUser}
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--line)',
            borderRadius: 10,
            padding: 16,
            marginBottom: 18,
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
            gap: 10,
            alignItems: 'end',
          }}
        >
          <label style={{ fontSize: 12, color: 'var(--t2)' }}>
            ログインID（必須）
            <input className="field" value={loginId} onChange={(e) => setLoginId(e.target.value)} />
          </label>
          <label style={{ fontSize: 12, color: 'var(--t2)' }}>
            氏名
            <input className="field" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
          </label>
          <label style={{ fontSize: 12, color: 'var(--t2)' }}>
            部署
            <input className="field" value={department} onChange={(e) => setDepartment(e.target.value)} />
          </label>
          <label style={{ fontSize: 12, color: 'var(--t2)' }}>
            メール（任意）
            <input className="field" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label style={{ fontSize: 12, color: 'var(--t2)' }}>
            権限
            <select className="field" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              <option value="view">見るだけ</option>
              <option value="edit">編集できる</option>
              <option value="admin">管理者</option>
            </select>
          </label>
          <button type="submit" disabled={submitting || !loginId} className="btn-primary" style={{ height: 42 }}>
            {submitting ? '作成中...' : '招待する'}
          </button>
          {error && (
            <p style={{ color: 'var(--late-tx)', fontSize: 13, gridColumn: '1 / -1' }}>{error}</p>
          )}
        </form>

        {/* 一覧 */}
        <div style={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 10, overflow: 'hidden' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ background: 'var(--line-2)', color: 'var(--t2)', textAlign: 'left' }}>
                <th style={th}>ログインID</th>
                <th style={th}>氏名</th>
                <th style={th}>部署</th>
                <th style={th}>メール</th>
                <th style={th}>権限</th>
                <th style={th}>ログイン情報</th>
                <th style={th}>編集</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} style={{ borderTop: '1px solid var(--line)' }}>
                  <td style={td}>{u.loginId}</td>
                  <td style={td}>{u.displayName || '—'}</td>
                  <td style={td}>{u.department || '—'}</td>
                  <td style={td}>{u.email || '—'}</td>
                  <td style={td}>
                    <select
                      value={u.role}
                      onChange={(e) => changeRole(u, e.target.value as Role)}
                      style={{ border: '1px solid var(--line)', borderRadius: 6, padding: '3px 6px', fontSize: 12 }}
                    >
                      <option value="view">{ROLE_LABEL.view}</option>
                      <option value="edit">{ROLE_LABEL.edit}</option>
                      <option value="admin">{ROLE_LABEL.admin}</option>
                    </select>
                  </td>
                  <td style={td}>{statusLabel(u)}</td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>
                    <button onClick={() => openEdit(u)} style={btn}>情報編集</button>
                    <button onClick={() => resetPassword(u)} style={btn}>再発行</button>
                    <button onClick={() => toggleDisabled(u)} style={btn}>
                      {u.disabled ? '有効化' : '無効化'}
                    </button>
                    <button onClick={() => removeUser(u)} style={{ ...btn, color: 'var(--late-tx)' }}>
                      削除
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* 情報編集モーダル */}
      {editing && (
        <div
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}
          onClick={() => setEditing(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={saveEdit}
            style={{ background: '#fff', borderRadius: 12, padding: 24, width: 360, maxWidth: '100%' }}
          >
            <h2 className="font-bold" style={{ color: 'var(--t1)', marginBottom: 4 }}>ユーザー情報の編集</h2>
            <p style={{ fontSize: 12, color: 'var(--t2)', marginBottom: 14 }}>
              ログインID「{editing.loginId}」の情報を変更します（ログインIDは変更できません）。
            </p>
            <label style={{ fontSize: 12, color: 'var(--t2)', display: 'block', marginBottom: 10 }}>
              氏名
              <input className="field" value={editName} onChange={(e) => setEditName(e.target.value)} />
            </label>
            <label style={{ fontSize: 12, color: 'var(--t2)', display: 'block', marginBottom: 10 }}>
              部署
              <input className="field" value={editDept} onChange={(e) => setEditDept(e.target.value)} />
            </label>
            <label style={{ fontSize: 12, color: 'var(--t2)', display: 'block', marginBottom: 10 }}>
              メール（任意）
              <input className="field" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} />
            </label>
            {editError && <p style={{ color: 'var(--late-tx)', fontSize: 13, marginBottom: 10 }}>{editError}</p>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 6 }}>
              <button type="button" onClick={() => setEditing(null)} style={{ ...btn, border: '1px solid var(--line)' }}>
                キャンセル
              </button>
              <button type="submit" disabled={editSaving} className="btn-primary" style={{ width: 'auto', padding: '0 16px', height: 36 }}>
                {editSaving ? '保存中...' : '保存'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 招待リンク/QR モーダル */}
      {invite && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
          onClick={() => setInvite(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ background: '#fff', borderRadius: 12, padding: 24, maxWidth: 360, textAlign: 'center' }}
          >
            <h2 className="font-bold" style={{ color: 'var(--t1)', marginBottom: 6 }}>
              招待の設定用リンク
            </h2>
            <p style={{ fontSize: 12, color: 'var(--t2)', marginBottom: 12 }}>
              {invite.emailSent
                ? 'メールを送信しました。メールが無い方には下のQRを見せてください。'
                : 'メール無しのため、下のQRを本人に読み取ってもらってください。'}
            </p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={invite.qr} alt="招待QR" width={220} height={220} style={{ margin: '0 auto' }} />
            <p style={{ fontSize: 11, color: 'var(--t3)', wordBreak: 'break-all', margin: '10px 0' }}>
              {invite.link}
            </p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
              <button
                onClick={() => navigator.clipboard?.writeText(invite.link)}
                style={{ ...btn, border: '1px solid var(--line)' }}
              >
                リンクをコピー
              </button>
              <button onClick={() => setInvite(null)} className="btn-primary" style={{ width: 'auto', padding: '0 16px', height: 36 }}>
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const th: React.CSSProperties = { padding: '10px 12px', fontWeight: 500 };
const td: React.CSSProperties = { padding: '10px 12px', color: 'var(--t1)' };
const btn: React.CSSProperties = {
  border: '1px solid var(--line)',
  background: 'var(--surface)',
  borderRadius: 6,
  padding: '4px 10px',
  fontSize: 12,
  marginRight: 6,
  cursor: 'pointer',
  color: 'var(--t1)',
};
