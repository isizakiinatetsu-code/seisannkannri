'use client';
import { Suspense, useState, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { generatePassword } from '@/lib/passwordGen';

const MIN_LEN = 8;

export default function SetupPage() {
  return (
    <Suspense fallback={null}>
      <SetupForm />
    </Suspense>
  );
}

function SetupForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get('token') || '';
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [generated, setGenerated] = useState('');
  const [copied, setCopied] = useState(false);
  const [loginId, setLoginId] = useState('');

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetch(`/api/invite/info?token=${encodeURIComponent(token)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d && typeof d.loginId === 'string') setLoginId(d.loginId);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [token]);

  function handleGenerate() {
    const p = generatePassword();
    setPw(p);
    setPw2(p);
    setGenerated(p);
    setCopied(false);
    setError('');
  }

  async function copyGenerated() {
    try {
      await navigator.clipboard.writeText(generated);
      setCopied(true);
    } catch {
      /* コピー不可でも画面表示から控えられる */
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (pw.length < MIN_LEN) {
      setError(`パスワードは${MIN_LEN}文字以上にしてください`);
      return;
    }
    if (pw !== pw2) {
      setError('パスワードが一致しません');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/invite/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword: pw }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'パスワードの設定に失敗しました');
        return;
      }
      router.replace('/');
      router.refresh();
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
        <div className="flex flex-col items-center mb-6">
          <h1 className="font-bold text-lg" style={{ color: 'var(--t1)' }}>
            パスワードの設定
          </h1>
          <p className="text-sm mt-1 text-center" style={{ color: 'var(--t3)' }}>
            ご自身のパスワードを決めてください（{MIN_LEN}文字以上）
          </p>
        </div>
        {!token ? (
          <p className="text-sm" style={{ color: 'var(--late-tx)' }}>
            招待リンクが正しくありません。管理者に再発行を依頼してください。
          </p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            {loginId && (
              <div
                style={{
                  background: 'var(--card, rgba(0,0,0,0.04))',
                  border: '1px solid var(--line, rgba(0,0,0,0.15))',
                  borderRadius: 8,
                  padding: 10,
                }}
              >
                <div style={{ fontSize: 12, color: 'var(--t3)', marginBottom: 2 }}>
                  あなたのログインID（ログイン時に使います。控えてください）
                </div>
                <code style={{ fontSize: 16, fontWeight: 700, color: 'var(--t1)', wordBreak: 'break-all' }}>
                  {loginId}
                </code>
              </div>
            )}
            <input
              type="password"
              autoComplete="new-password"
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              placeholder="新しいパスワード"
              autoFocus
              className="field"
            />
            <input
              type="password"
              autoComplete="new-password"
              value={pw2}
              onChange={(e) => setPw2(e.target.value)}
              placeholder="確認のためもう一度"
              className="field"
            />
            <button
              type="button"
              onClick={handleGenerate}
              className="w-full"
              style={{
                border: '1px solid var(--line, rgba(0,0,0,0.15))',
                borderRadius: 8,
                padding: '8px 0',
                fontSize: 13,
                color: 'var(--t2)',
              }}
            >
              🎲 強力なパスワードを生成
            </button>
            {generated && (
              <div
                style={{
                  background: 'var(--card, rgba(0,0,0,0.04))',
                  border: '1px solid var(--line, rgba(0,0,0,0.15))',
                  borderRadius: 8,
                  padding: 10,
                }}
              >
                <div style={{ fontSize: 12, color: 'var(--t3)', marginBottom: 4 }}>
                  生成したパスワード（控えてから設定してください）
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <code style={{ flex: 1, wordBreak: 'break-all', fontSize: 14, color: 'var(--t1)' }}>
                    {generated}
                  </code>
                  <button
                    type="button"
                    onClick={copyGenerated}
                    style={{ fontSize: 12, color: 'var(--accent, #2563eb)', whiteSpace: 'nowrap' }}
                  >
                    {copied ? 'コピー済み' : 'コピー'}
                  </button>
                </div>
              </div>
            )}
            {error && (
              <p className="text-sm" style={{ color: 'var(--late-tx)' }}>
                {error}
              </p>
            )}
            <button type="submit" disabled={loading || !pw || !pw2} className="btn-primary">
              {loading ? '設定中...' : 'パスワードを設定してログイン'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
