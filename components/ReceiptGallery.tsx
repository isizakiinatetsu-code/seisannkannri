'use client';
import { useEffect, useMemo, useState } from 'react';
import { normalizeName } from '@/lib/textNormalize';
import { UNLOAD_LOCATIONS } from '@/lib/constants';
import Icon from '@/components/Icon';
import SlipAnnotator from '@/components/SlipAnnotator';

// 荷下ろし確認写真ギャラリー。/api/slips?kind=receipt から「荷下ろし写真だけ」を取得し、
// 降し場所（工場）ごとに見出しを付けてサムネイルを並べる。
// - 上部のフィルタ（月・物件・キーワード）で、取得済み一覧を画面側でAND絞り込み
// - 画像サムネイルをタップ → その画像を新しいタブで開く
// - 「詳細を開く」→ その予定の詳細（親から渡す onOpenDelivery）を開く

interface ReceiptItem {
  id: number;
  delivery_id: number;
  slip_image_path: string;
  created_at: string;
  delivery_date: string;
  delivery_time: string | null;
  project_name: string;
  item: string;
  specification: string | null;
  vendor: string;
  unload_location: string | null;
  status: string;
}

const isPdf = (url: string) => /\.pdf(\?|$)/i.test(url);
const NO_LOCATION = '（降し場所なし）';

// YYYY-MM-DD → "M/D（曜）"
const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
function formatDate(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd);
  if (!m) return ymd;
  const [, y, mo, d] = m;
  const wd = new Date(Number(y), Number(mo) - 1, Number(d)).getDay();
  return `${Number(mo)}/${Number(d)}（${WEEK[wd]}）`;
}

function formatMonthLabel(ym: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!m) return ym;
  return `${m[1]}年${Number(m[2])}月`;
}

// 降し場所の並び順（固定リストの順。リストに無いものは後ろ・名前順）。
const LOCATION_ORDER = new Map<string, number>(UNLOAD_LOCATIONS.map((l, i) => [l, i]));
function locationRank(loc: string): number {
  return LOCATION_ORDER.has(loc) ? (LOCATION_ORDER.get(loc) as number) : 1000;
}

const norm = (v: string | null | undefined) => normalizeName(v).toLowerCase();

export default function ReceiptGallery({
  onOpenDelivery,
  canEdit = false,
}: {
  onOpenDelivery: (id: number) => void;
  canEdit?: boolean;
}) {
  const [items, setItems] = useState<ReceiptItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const [month, setMonth] = useState('');
  const [project, setProject] = useState('');
  const [vendor, setVendor] = useState('');
  const [item, setItem] = useState('');
  const [factory, setFactory] = useState('');
  const [keyword, setKeyword] = useState('');
  // 写真をアプリ内で開く（新しいタブにしない＝戻れる）
  const [annotateId, setAnnotateId] = useState<number | null>(null);

  async function load() {
    setLoading(true);
    setError(false);
    try {
      const res = await fetch('/api/slips?kind=receipt', { cache: 'no-store' });
      if (res.status === 401) {
        window.location.href = '/login';
        return;
      }
      if (!res.ok) throw new Error('failed');
      const data = await res.json();
      setItems(Array.isArray(data) ? data : []);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, []);

  const monthOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of items ?? []) {
      const m = /^(\d{4})-(\d{2})/.exec(s.delivery_date);
      if (m) set.add(`${m[1]}-${m[2]}`);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [items]);

  const projectOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of items ?? []) if (s.project_name) set.add(s.project_name);
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ja'));
  }, [items]);

  const vendorOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of items ?? []) if (s.vendor) set.add(s.vendor);
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ja'));
  }, [items]);

  const itemOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of items ?? []) if (s.item) set.add(s.item);
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ja'));
  }, [items]);

  const factoryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of items ?? []) if (s.unload_location && s.unload_location.trim()) set.add(s.unload_location);
    return Array.from(set).sort((a, b) => locationRank(a) - locationRank(b) || a.localeCompare(b, 'ja'));
  }, [items]);

  const filtered = useMemo(() => {
    const kw = norm(keyword);
    return (items ?? []).filter((s) => {
      if (month && !s.delivery_date.startsWith(month)) return false;
      if (project && s.project_name !== project) return false;
      if (vendor && s.vendor !== vendor) return false;
      if (item && s.item !== item) return false;
      if (factory && (s.unload_location ?? '') !== factory) return false;
      if (kw) {
        const hay = norm(
          `${s.project_name} ${s.item} ${s.specification ?? ''} ${s.vendor} ${s.unload_location ?? ''}`,
        );
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [items, month, project, vendor, item, factory, keyword]);

  // 降し場所（工場）ごとにまとめる。固定リストの順 → それ以外は名前順。
  const groups = useMemo(() => {
    const map = new Map<string, ReceiptItem[]>();
    for (const s of filtered) {
      const loc = s.unload_location && s.unload_location.trim() ? s.unload_location : NO_LOCATION;
      const list = map.get(loc);
      if (list) list.push(s);
      else map.set(loc, [s]);
    }
    const entries = Array.from(map.entries());
    // 各グループ内は納入日の新しい順
    for (const [, list] of entries) {
      list.sort(
        (a, b) =>
          b.delivery_date.localeCompare(a.delivery_date) ||
          b.created_at.localeCompare(a.created_at) ||
          b.id - a.id,
      );
    }
    entries.sort((a, b) => {
      const ra = a[0] === NO_LOCATION ? 2000 : locationRank(a[0]);
      const rb = b[0] === NO_LOCATION ? 2000 : locationRank(b[0]);
      return ra - rb || a[0].localeCompare(b[0], 'ja');
    });
    return entries;
  }, [filtered]);

  const total = items?.length ?? 0;
  const shown = filtered.length;
  const hasFilter = !!(month || project || vendor || item || factory || keyword);
  const clearFilters = () => {
    setMonth('');
    setProject('');
    setVendor('');
    setItem('');
    setFactory('');
    setKeyword('');
  };

  if (loading && !items) {
    return (
      <div className="flex items-center justify-center flex-1 text-gray-400">
        <div className="text-center">
          <div className="mb-3 flex justify-center text-gray-300 animate-pulse"><Icon name="camera" size={40} /></div>
          <div className="text-sm">読み込み中...</div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center text-gray-400 gap-3">
        <div className="flex justify-center text-gray-300"><Icon name="warning" size={36} /></div>
        <div className="text-sm">読み込みに失敗しました</div>
        <button
          onClick={load}
          className="inline-flex items-center gap-1 text-xs font-bold px-3 py-1.5 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-100"
        >
          <Icon name="refresh" size={13} /> 再読み込み
        </button>
      </div>
    );
  }

  if (total === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center text-gray-400 gap-2">
        <div className="flex justify-center text-gray-300"><Icon name="camera" size={48} /></div>
        <div className="font-medium text-base">荷下ろし写真はまだありません</div>
        <div className="text-xs">予定の詳細から荷下ろし写真を撮って貼り付けると、ここに並びます</div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* フィルタバー（常設） */}
      <div className="flex-shrink-0 border-b bg-white px-3 md:px-5 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[160px]">
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="キーワード（物件・品目・業者など）"
              className="w-full pl-8 pr-7 py-1.5 text-sm rounded-lg border border-gray-300 focus:outline-none focus:ring-2 focus:ring-blue-200"
            />
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400"><Icon name="search" size={14} /></span>
            {keyword && (
              <button
                onClick={() => setKeyword('')}
                aria-label="キーワードをクリア"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 text-sm"
              >
                ×
              </button>
            )}
          </div>
          <select
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="py-1.5 px-2 text-sm rounded-lg border border-gray-300 bg-white text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-200"
          >
            <option value="">月：すべて</option>
            {monthOptions.map((m) => (
              <option key={m} value={m}>
                {formatMonthLabel(m)}
              </option>
            ))}
          </select>
          <select
            value={project}
            onChange={(e) => setProject(e.target.value)}
            className="py-1.5 px-2 text-sm rounded-lg border border-gray-300 bg-white text-gray-700 max-w-[46vw] md:max-w-[200px] focus:outline-none focus:ring-2 focus:ring-blue-200"
          >
            <option value="">物件：すべて</option>
            {projectOptions.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <select
            value={vendor}
            onChange={(e) => setVendor(e.target.value)}
            className="py-1.5 px-2 text-sm rounded-lg border border-gray-300 bg-white text-gray-700 max-w-[46vw] md:max-w-[180px] focus:outline-none focus:ring-2 focus:ring-blue-200"
          >
            <option value="">業者：すべて</option>
            {vendorOptions.map((v) => (
              <option key={v} value={v}>{v}</option>
            ))}
          </select>
          <select
            value={item}
            onChange={(e) => setItem(e.target.value)}
            className="py-1.5 px-2 text-sm rounded-lg border border-gray-300 bg-white text-gray-700 max-w-[46vw] md:max-w-[160px] focus:outline-none focus:ring-2 focus:ring-blue-200"
          >
            <option value="">品目：すべて</option>
            {itemOptions.map((it) => (
              <option key={it} value={it}>{it}</option>
            ))}
          </select>
          <select
            value={factory}
            onChange={(e) => setFactory(e.target.value)}
            className="py-1.5 px-2 text-sm rounded-lg border border-gray-300 bg-white text-gray-700 max-w-[46vw] md:max-w-[180px] focus:outline-none focus:ring-2 focus:ring-blue-200"
          >
            <option value="">工場：すべて</option>
            {factoryOptions.map((f) => (
              <option key={f} value={f}>{f}</option>
            ))}
          </select>

          {hasFilter && (
            <button
              onClick={clearFilters}
              className="text-xs font-bold px-2.5 py-1.5 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-100"
            >
              条件をクリア
            </button>
          )}
          <button
            onClick={load}
            className="ml-auto inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1.5 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-100"
          >
            <Icon name="refresh" size={13} /> 更新
          </button>
        </div>
        <div className="mt-1.5 text-xs text-gray-500">
          {hasFilter ? (
            <span>
              該当 <span className="font-bold text-gray-700">{shown}</span>枚 / 全{total}枚
            </span>
          ) : (
            <span>荷下ろし写真 {total}枚・{groups.length}工場</span>
          )}
        </div>
      </div>

      {/* 一覧（降し場所ごと） */}
      <div className="flex-1 overflow-y-auto min-h-0">
        {shown === 0 ? (
          <div className="flex flex-col items-center justify-center text-gray-400 gap-2 py-16">
            <div className="flex justify-center text-gray-300"><Icon name="search" size={36} /></div>
            <div className="text-sm">条件に合う写真がありません</div>
            <button
              onClick={clearFilters}
              className="text-xs font-bold px-3 py-1.5 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-100"
            >
              条件をクリア
            </button>
          </div>
        ) : (
          <div className="px-3 md:px-5 py-3">
            {groups.map(([location, list]) => (
              <section key={location} className="mb-5">
                {/* 降し場所（工場）の見出し */}
                <div className="sticky top-0 z-10 -mx-3 md:-mx-5 px-3 md:px-5 py-1.5 bg-gray-100/95 backdrop-blur border-b border-gray-200 flex items-center gap-2">
                  <Icon name="factory" size={16} className="text-gray-500" />
                  <span className="text-sm font-bold text-gray-800">{location}</span>
                  <span className="text-xs text-gray-400">{list.length}枚</span>
                </div>

                {/* サムネイル */}
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2 mt-2">
                  {list.map((s) => (
                    <div
                      key={s.id}
                      className="border border-gray-200 rounded-xl overflow-hidden bg-white flex flex-col"
                    >
                      <button
                        type="button"
                        onClick={() => setAnnotateId(s.id)}
                        className="block w-full aspect-square bg-gray-50 relative"
                        title="開く"
                      >
                        {isPdf(s.slip_image_path) ? (
                          <span className="absolute inset-0 flex flex-col items-center justify-center text-gray-500 gap-1">
                            <Icon name="document" size={28} />
                            <span className="text-[10px] font-medium">PDF（タップで開く）</span>
                          </span>
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={s.slip_image_path}
                            alt={`${s.project_name} の荷下ろし写真`}
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                        )}
                      </button>

                      <div className="px-2 py-1.5 flex-1 flex flex-col gap-0.5">
                        <div className="text-[11px] font-bold text-white self-start px-1.5 py-0.5 rounded" style={{ background: '#0d2c66' }}>
                          {formatDate(s.delivery_date)}
                        </div>
                        <div className="text-xs font-bold text-gray-800 truncate mt-0.5" title={s.project_name}>
                          {s.project_name}
                        </div>
                        <div className="text-[11px] text-gray-500 truncate" title={s.item}>
                          {s.item}
                          {s.specification ? `・${s.specification}` : ''}
                        </div>
                        <button
                          onClick={() => onOpenDelivery(s.delivery_id)}
                          className="mt-1 text-[11px] font-bold text-blue-600 hover:underline text-left"
                        >
                          詳細を開く →
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      {annotateId != null && (
        <SlipAnnotator slipId={annotateId} canEdit={canEdit} onClose={() => setAnnotateId(null)} />
      )}
    </div>
  );
}
