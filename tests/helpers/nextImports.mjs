// アプリの本物のコード（proxy.ts や app/**/route.ts）を node のテストから読み込めるようにする。
// Next.js が解決してくれる書き方（'@/lib/x'・拡張子なしの './x'・'next/server'）を node 向けに読み替えるだけ。
// 使い方: この行を先頭で import し、アプリ側は await import(...) で読み込む。
import { AsyncLocalStorage } from 'node:async_hooks';
import { registerHooks } from 'node:module';

globalThis.AsyncLocalStorage ??= AsyncLocalStorage; // Next.js が起動時に用意しているもの

const ROOT = new URL('../../', import.meta.url);

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('@/')) return next(new URL(`${specifier.slice(2)}.ts`, ROOT).href, context);
    if (specifier === 'next/server') return next('next/server.js', context);
    // 自分たちの .ts どうしの './x' だけ。node_modules の中は触らない
    const own = context.parentURL?.startsWith(ROOT.href) && !context.parentURL.includes('/node_modules/');
    if (own && /^\.\.?\//.test(specifier) && !/\.\w+$/.test(specifier)) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});
