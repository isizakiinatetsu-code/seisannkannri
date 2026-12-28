'use client';
import { useCallback, useMemo, useSyncExternalStore } from 'react';

// 端末ごとに覚えておく表示の好み（タブをしまう・並び順・ペンの色など）。
// 保存できない環境（プライベートブラウズ等）では、開いている間だけ覚える。
const PREFIX = 'inatetsu:';
const memory = new Map<string, string>();
const listeners = new Map<string, Set<() => void>>();

function rawOf(key: string): string | null {
  try { return localStorage.getItem(PREFIX + key) ?? memory.get(key) ?? null; } catch { return memory.get(key) ?? null; }
}
function parse(raw: string | null): unknown {
  if (raw === null) return undefined;
  try { return JSON.parse(raw); } catch { return undefined; }
}

export const readSetting = (key: string): unknown => parse(rawOf(key));

export function writeSetting(key: string, value: unknown): void {
  const raw = JSON.stringify(value);
  memory.set(key, raw);
  try { localStorage.setItem(PREFIX + key, raw); } catch { /* 覚えられないだけ。動作は続ける */ }
  listeners.get(key)?.forEach((f) => f());
}

export function subscribeSetting(key: string, onChange: () => void): () => void {
  const set = listeners.get(key) ?? new Set();
  listeners.set(key, set.add(onChange));
  return () => { set.delete(onChange); };
}

/**
 * 端末の設定を読み書きする。check は保存値を確かめて使える値にする関数（無い・おかしいときは既定値を返す）。
 * サーバーで描くときと最初の表示では既定値になるので、表示の食い違いは起きない。
 */
export function useDeviceSetting<T>(key: string, check: (saved: unknown) => T): [T, (value: T) => void] {
  const raw = useSyncExternalStore(
    useCallback((onChange) => subscribeSetting(key, onChange), [key]),
    () => rawOf(key),
    () => null,
  );
  const value = useMemo(() => check(parse(raw)), [check, raw]);
  return [value, useCallback((v: T) => writeSetting(key, v), [key])];
}
