'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';

const MIN_LEN = 8;

export default function ChangePasswordPage() {
  const router = useRouter();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [next2, setNext2] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (next.length < MIN_LEN) {
      setError(`新しいパスワードは${MIN_LEN}文字以上にしてください`);
      return;
    }
    if (next !== next2) {
      setError('新しいパスワードが一致しません');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/account/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? '変更に失敗しました');
        return;
      }
      setDone(true);
      setCurrent('');
      setNext('');
      setNext2('');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="min-h-screen flex items-center justify-center px-4"
      style={{ background: 'var(--bg-app)' }}
    >
      <div className="auth-card">
        <h1 className="font-bold text-lg mb-4" style={{ color: 'var(--t1)' }}>
          パスワードの変更
        </h1>
        {done ? (
          <div>
            <p className="badge badge-ok" style={{ marginBottom: 12 }}>
              変更しました
            </p>
            <button onClick={() => router.push('/')} className="btn-primary">
              トップへ戻る
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <input
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              placeholder="現在のパスワード"
              className="field"
            />
            <input
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              placeholder={`新しいパスワード（${MIN_LEN}文字以上）`}
              className="field"
            />
            <input
              type="password"
              autoComplete="new-password"
              value={next2}
              onChange={(e) => setNext2(e.target.value)}
              placeholder="確認のためもう一度"
              className="field"
            />
            {error && (
              <p className="text-sm" style={{ color: 'var(--late-tx)' }}>
                {error}
              </p>
            )}
            <button type="submit" disabled={loading} className="btn-primary">
              {loading ? '変更中...' : '変更する'}
            </button>
            <button
              type="button"
              onClick={() => router.push('/')}
              style={{ color: 'var(--t2)', fontSize: 13, width: '100%' }}
            >
              キャンセル
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
