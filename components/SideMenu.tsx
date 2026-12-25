'use client';
import { useEffect } from 'react';
import Icon from '@/components/Icon';
import type { IconName } from '@/lib/icons';

// 左のメニュー（ページのタブと、お知らせ・同期などの操作）。
// PCでは左に出したままにでき、タブをしまっているとき・スマホ・iPadでは ☰ から上に重ねて開く。中身はどちらも同じ。

// タブ（押すとページが変わる）と、操作（押すと一覧が開く＝納入遅れ・日程変更）を、大分類ごとにまとめて並べる
export type NavItem =
  | { kind: 'tab'; id: string; icon: IconName; label: string }
  | { kind: 'action'; id: string; icon: IconName; label: string; badge: number; badgeColor: string; onClick: () => void };
export interface NavGroup { label?: string; /* 無ければ見出しを出さず、細い線で区切る */ items: NavItem[] }

interface Props {
  groups: NavGroup[];
  current: string;
  onTab: (tab: string) => void;
  contact: string[];
  onContact: () => void;
  news: number;
  onNews: () => void;
  canEdit: boolean;
  isAdmin: boolean;
  syncing: boolean;
  onSync: () => void;
  onDuplicates: () => void;
  onAdd: () => void;
  onLogout: () => void;
  footer: string;
  onClose?: () => void;                 // 上に重ねて開いているときだけ渡す
}

export default function SideMenu(p: Props) {
  // 上に重ねているときは、どれかを選んだら閉じてページを画面いっぱいに見せる
  const run = (action: () => void) => () => { p.onClose?.(); action(); };
  const row = 'relative flex items-center gap-3 w-full px-3 py-2.5 lg:py-2 rounded-lg text-sm font-medium text-left transition-colors hover:bg-white/10';
  const action = 'flex items-center gap-2 px-3 py-2.5 lg:py-2 rounded-lg text-sm font-medium w-full border border-white/30 hover:bg-white/10 transition-colors';
  const small = 'flex items-center justify-center gap-2 px-4 py-2 lg:py-1 rounded-xl text-xs font-medium w-full text-white/60 hover:text-white/90 transition-colors';
  const dim = { color: 'rgba(255,255,255,0.7)' };

  return (
    <div className="flex flex-col h-full overflow-y-auto text-white" style={{ background: '#0d2c66', scrollbarWidth: 'thin', scrollbarColor: 'rgba(255,255,255,0.3) transparent' }}>
      <div className="flex items-center gap-2 px-3 py-4 border-b border-white/10">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/inatetsu-logo.jpg" alt="INATETSU" className="w-8 h-8 object-contain rounded bg-white p-0.5 flex-shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="font-bold text-xs leading-tight">INATETSU<br />管理システム</div>
          <div className="text-xs text-white/50">Delivery Management</div>
        </div>
        {p.onClose && (
          <button onClick={p.onClose} aria-label="メニューを閉じる" className="w-9 h-9 flex items-center justify-center rounded-lg hover:bg-white/10 flex-shrink-0">
            <Icon name="close" size={18} />
          </button>
        )}
      </div>

      <nav className="flex-1 p-2 space-y-2">
        {p.groups.map((g, i) => (
          <div key={i} className={`space-y-1 ${i > 0 && !g.label ? 'border-t border-white/10 pt-2' : ''}`}>
            {g.label && <div className="px-3 pt-1 pb-0.5 text-[11px] tracking-wide text-white/40">{g.label}</div>}
            {g.items.map((it) => {
              const active = it.kind === 'tab' && p.current === it.id;
              return (
                <button key={it.id} onClick={run(() => (it.kind === 'tab' ? p.onTab(it.id) : it.onClick()))}
                  aria-current={active ? 'page' : undefined}
                  className={row} style={active ? { background: 'rgba(255,255,255,0.15)', color: 'white' } : dim}>
                  {active && <span className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-r bg-white" />}
                  <Icon name={it.icon} size={18} />
                  <span className="flex-1">{it.label}</span>
                  {it.kind === 'action' && <Badge count={it.badge} color={it.badgeColor} />}
                </button>
              );
            })}
          </div>
        ))}
        {/* その日の荷下ろし担当。名前は1人1行 */}
        <button onClick={run(p.onContact)} className={`${row} !items-start`} style={dim}>
          <Icon name="phone" size={18} className="shrink-0 mt-0.5" />
          <span className="flex-1 min-w-0">
            <span className="block whitespace-nowrap">荷下ろし者</span>
            {p.contact.length > 0 && (
              <span className="block text-xs font-bold mt-1 leading-snug" style={{ color: '#fff' }}>
                {p.contact.map((c, i) => <span key={i} className="block break-words">{c}</span>)}
              </span>
            )}
          </span>
        </button>
      </nav>

      <div className="p-2 space-y-2 border-t border-white/10">
        <button onClick={run(p.onNews)} className={action}>
          <Icon name="bell" size={16} />
          <span className="flex-1 text-left">お知らせ</span>
          <Badge count={p.news} color="var(--accent-blue)" />
        </button>
        {p.canEdit && (
          <>
            <button onClick={run(p.onSync)} disabled={p.syncing} className={action}>
              <Icon name={p.syncing ? 'spinner' : 'refresh'} size={16} className={p.syncing ? 'animate-spin' : undefined} />
              <span>{p.syncing ? '同期中...' : 'Sheets 同期'}</span>
            </button>
            <button onClick={run(p.onDuplicates)} className={action}>
              <Icon name="repeat" size={16} />
              <span>重複チェック</span>
            </button>
            <button onClick={run(p.onAdd)} className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg text-sm font-bold w-full transition-colors" style={{ background: 'var(--accent-blue)', color: '#fff' }}>
              <Icon name="plus" size={16} /> 予定を追加
            </button>
          </>
        )}
        {p.isAdmin && <a href="/admin/users" className={small}>ユーザー管理</a>}
        <a href="/account/password" className={small}>パスワード変更</a>
        <button onClick={p.onLogout} className={small}>ログアウト</button>
      </div>
      <div className="px-4 py-1 text-xs text-white/40 text-center flex-shrink-0">{p.footer}</div>
    </div>
  );
}

/** ページの上に重ねて開くメニュー。外側を押す・Esc・×で閉じる */
export function MenuDrawer({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[55] flex" role="dialog" aria-modal="true" aria-label="メニュー">
      <div className="w-64 max-w-[82vw] h-full shadow-2xl" style={{ background: '#0d2c66', paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}>
        {children}
      </div>
      <button className="flex-1 bg-black/40" aria-label="メニューを閉じる" onClick={onClose} />
    </div>
  );
}

function Badge({ count, color }: { count: number; color: string }) {
  if (count === 0) return null;
  return <span className="text-xs font-bold px-2 py-0.5 rounded-full text-white" style={{ background: color }}>{count}</span>;
}
