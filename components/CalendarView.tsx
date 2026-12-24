'use client';
import { useState, useRef, useCallback, useLayoutEffect, useEffect } from 'react';
import { Delivery } from '@/lib/types';
import { getCategoryColor, ITEM_CATEGORIES } from '@/lib/constants';
import { unloadLocationRank } from '@/lib/textNormalize';
import { dayMark } from '@/lib/holidays';
import Icon from '@/components/Icon';

type CalViewMode = '月' | '週' | '日';

interface Props {
  deliveries: Delivery[];
  onSelectDelivery: (d: Delivery) => void;
  onDateClick?: (date: string) => void;
  // 表示中の月が変わったら親へ通知（親はこの前後3か月だけ取得する）
  onVisibleMonthChange?: (d: Date) => void;
  onExport?: () => void; // Excel/CSVの書き出しを開く
  canEdit?: boolean;
}

export default function CalendarView({ deliveries, onSelectDelivery, onDateClick, onVisibleMonthChange, onExport, canEdit = false }: Props) {
  const [mode, setMode] = useState<CalViewMode>('月');
  const [current, setCurrent] = useState(new Date());
  const today = new Date();

  // 表示中の月が変わったら親に知らせる（データ取得範囲の更新用）
  useEffect(() => {
    onVisibleMonthChange?.(current);
  }, [current, onVisibleMonthChange]);
  const containerRef = useRef<HTMLDivElement>(null);

  // スワイプ判定用（横移動アニメーションはせず、指を離した時に瞬時に月を入れ替える。
  // 予約管理アプリと同じ挙動で、継ぎ目・揺れ・線が原理的に出ないようにする）
  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);

  function fmt(d: Date) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function deliveriesForDate(dateStr: string) {
    return deliveries.filter(d => d.delivery_date === dateStr);
  }

  const navigate = useCallback((delta: number) => {
    setCurrent(d => {
      const n = new Date(d);
      if (mode === '月') {
        // 31日に「次の月」を押すと11月31日→12月1日のように1か月飛ぶので、月末日で止める
        const last = new Date(d.getFullYear(), d.getMonth() + delta + 1, 0).getDate();
        return new Date(d.getFullYear(), d.getMonth() + delta, Math.min(d.getDate(), last));
      }
      else if (mode === '週') n.setDate(n.getDate() + delta * 7);
      else n.setDate(n.getDate() + delta);
      return n;
    });
  }, [mode]);

  function onTouchStart(e: React.TouchEvent) {
    // 2本指（拡大・縮小）や、拡大表示中の指1本の移動はスワイプとして扱わない
    // （iPadで画面を拡大したときに、勝手に月や日が切り替わるのを防ぐ）
    const zoomed = (window.visualViewport?.scale ?? 1) > 1.01;
    if (e.touches.length > 1 || zoomed) { touchStartX.current = null; touchStartY.current = null; return; }
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
  }

  function onTouchEnd(e: React.TouchEvent) {
    if (touchStartX.current === null || touchStartY.current === null) return;
    // まだ別の指が触れている（2本指の操作の途中）ならスワイプにしない
    if (e.touches.length > 0) { touchStartX.current = null; touchStartY.current = null; return; }
    const dx = e.changedTouches[0].clientX - touchStartX.current;
    const dy = e.changedTouches[0].clientY - touchStartY.current;
    touchStartX.current = null;
    touchStartY.current = null;

    // 横方向に十分動き、かつ縦移動より明確に大きい場合のみ月を切り替える
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    navigate(dx < 0 ? 1 : -1);
  }

  function headerLabel() {
    const y = current.getFullYear();
    const m = current.getMonth() + 1;
    if (mode === '月') return `${y}年${m}月`;
    if (mode === '週') {
      const start = getWeekStart(current);
      const end = new Date(start); end.setDate(end.getDate() + 6);
      return `${start.getFullYear()}年${start.getMonth() + 1}月${start.getDate()}日 – ${end.getMonth() + 1}月${end.getDate()}日`;
    }
    const mark = dayMark(fmt(current));
    return `${y}年${m}月${current.getDate()}日(${['日','月','火','水','木','金','土'][current.getDay()]})${mark.label ? ` ${mark.label}` : ''}`;
  }

  // スマホは横幅が狭いので、週・日の見出しを「12/21 – 12/27」のように短くする
  function shortLabel() {
    const md = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}`;
    if (mode === '月') return headerLabel();
    if (mode === '週') {
      const start = getWeekStart(current);
      const end = new Date(start); end.setDate(end.getDate() + 6);
      return `${md(start)} – ${md(end)}`;
    }
    const mark = dayMark(fmt(current));
    return `${md(current)}(${['日','月','火','水','木','金','土'][current.getDay()]})${mark.label ? ` ${mark.label}` : ''}`;
  }

  function getWeekStart(d: Date) {
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1);
    return new Date(d.getFullYear(), d.getMonth(), diff);
  }

  function renderPage(date: Date) {
    return (
      <>
        {mode === '月' && <MonthView current={date} deliveriesForDate={deliveriesForDate} today={today} onSelectDelivery={onSelectDelivery} onDateClick={(d) => { setCurrent(new Date(d)); setMode('日'); onDateClick?.(d); }} fmt={fmt} />}
        {mode === '週' && <WeekView current={date} deliveriesForDate={deliveriesForDate} today={today} onSelectDelivery={onSelectDelivery} fmt={fmt} getWeekStart={getWeekStart} />}
        {mode === '日' && <DayView current={date} deliveries={deliveriesForDate(fmt(date))} onSelectDelivery={onSelectDelivery} canEdit={canEdit} />}
      </>
    );
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* コントロールバー：1行に収める */}
      <div className="flex items-center gap-1 px-2 py-1.5 bg-white border-b flex-shrink-0">
        <div className="flex gap-1">
          {(['月','週','日'] as CalViewMode[]).map(m => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className="px-2.5 py-1 rounded-lg text-sm font-medium transition-colors"
              style={mode === m
                ? { background: '#0d2c66', color: 'white' }
                : { background: '#f3f4f6', color: '#374151' }
              }
            >
              {m}
            </button>
          ))}
        </div>
        <span className="font-bold text-gray-800 text-sm ml-2 flex-1 min-w-0">
          <span className="sm:hidden">{shortLabel()}</span>
          <span className="hidden sm:inline">{headerLabel()}</span>
        </span>
        {onExport && (
          <button onClick={onExport} aria-label="Excel/CSVで書き出し" title="Excel/CSVで書き出し" className="inline-flex items-center gap-1 px-2 py-1 mr-1 rounded-lg border border-gray-300 text-xs text-gray-700 hover:bg-gray-50 font-medium whitespace-nowrap">
            <Icon name="download" size={14} /><span className="hidden sm:inline">Excel書き出し</span>
          </button>
        )}
        <button aria-label="前へ" onClick={() => navigate(-1)} className="w-8 h-8 flex items-center justify-center rounded-lg text-gray-600 text-lg">‹</button>
        <button onClick={() => setCurrent(new Date())} className="px-2 py-1 rounded-lg border border-gray-300 text-xs hover:bg-gray-50 font-medium">今日</button>
        <button aria-label="次へ" onClick={() => navigate(1)} className="w-8 h-8 flex items-center justify-center rounded-lg text-gray-600 text-lg">›</button>
      </div>

      {/* 凡例 */}
      <CategoryLegend />

      {/* 曜日ヘッダー（固定）：スワイプで動かさず常に同じ位置に保つ */}
      {mode === '月' && <WeekdayHeader />}

      {/* カレンダー本体：スワイプで月を瞬時に切り替える（横移動アニメーションなし） */}
      <div
        ref={containerRef}
        className={`flex-1 relative bg-white ${mode === '日' || mode === '週' ? 'overflow-y-auto' : 'overflow-hidden'}`}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        {renderPage(current)}
      </div>
    </div>
  );
}

function MonthView({ current, deliveriesForDate, today, onSelectDelivery, onDateClick, fmt }: {
  current: Date;
  deliveriesForDate: (d: string) => Delivery[];
  today: Date;
  onSelectDelivery: (d: Delivery) => void;
  onDateClick: (d: string) => void;
  fmt: (d: Date) => string;
}) {
  const year = current.getFullYear();
  const month = current.getMonth();
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);

  let startOffset = firstDay.getDay() - 1;
  if (startOffset < 0) startOffset = 6;

  // セルには「他月の日付（グレー表示）」か「当月の日付」かを区別して保持する
  const cells: { date: Date; inMonth: boolean }[] = [];
  for (let i = 0; i < startOffset; i++) {
    cells.push({ date: new Date(year, month, 1 - (startOffset - i)), inMonth: false });
  }
  for (let d = 1; d <= lastDay.getDate(); d++) {
    cells.push({ date: new Date(year, month, d), inMonth: true });
  }
  let nextMonthDay = 1;
  while (cells.length % 7 !== 0 || cells.length < 42) {
    cells.push({ date: new Date(year, month + 1, nextMonthDay), inMonth: false });
    nextMonthDay++;
  }

  const weeks: { date: Date; inMonth: boolean }[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));

  // CSS Grid の minmax(0,1fr) はSafari実機で小数px丸めの誤差が最終行に
  // まとまり、最終週だけ明らかに低くなる場合があったため、実測したコンテナ
  // 高さをJSで6等分し、各行に整数pxの高さを明示指定する（端数は最終行に
  // 加算し、最終行が他より小さくなることがないようにする）。
  const gridRef = useRef<HTMLDivElement>(null);
  const [rowHeight, setRowHeight] = useState<number | null>(null);
  const [gridH, setGridH] = useState(0); // 描画中に ref を読まないよう、全体の高さも実測値を保持する
  useLayoutEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const measure = () => { setGridH(el.clientHeight); setRowHeight(Math.floor(el.clientHeight / 6)); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 日付丸数字（高さ約28px）を除いた残りの高さに、予定1件あたり約15pxとして
  // 何件表示できるかを実測のrowHeightから算出する（固定値だと行高が低い時に
  // 「他n件」自体がはみ出して見切れてしまうため）
  const DATE_HEADER_H = 28;
  const ITEM_ROW_H = 15;
  const availableH = rowHeight == null ? null : rowHeight - DATE_HEADER_H;
  const maxFit = availableH == null ? 3 : Math.max(0, Math.floor(availableH / ITEM_ROW_H));

  return (
    <div className="flex flex-col h-full">
      {/* 曜日ヘッダーは親側で固定表示するためここには置かない */}
      <div ref={gridRef} className="flex-1 min-h-0 flex flex-col">
      {weeks.map((week, wi) => (
        <div
          key={wi}
          className="grid border-t border-gray-200 overflow-hidden flex-shrink-0"
          style={{
            gridTemplateColumns: '2fr 2fr 2fr 2fr 2fr 1fr 1fr',
            height: rowHeight == null ? `${100 / 6}%` : (wi === 5 ? gridH - rowHeight * 5 : rowHeight),
          }}
        >
          {week.map((cell, di) => {
            // 空セルも含め全セルに同じ右罫線を引き、均一なマス目にする
            const baseCellClass = 'border-r border-gray-200 last:border-r-0 overflow-hidden min-w-0';
            const { date: day, inMonth } = cell;
            if (!inMonth) {
              // 当月外の日付は他カレンダーアプリと同様にグレーの数字だけ表示する
              return (
                <div key={di} className={`${baseCellClass} bg-gray-50/50 p-0.5`}>
                  <div className="text-sm font-bold mb-0.5 w-6 h-6 flex items-center justify-center rounded-full mx-auto text-gray-300">
                    {day.getDate()}
                  </div>
                </div>
              );
            }
            const dateStr = fmt(day);
            const items = deliveriesForDate(dateStr);
            const isToday = dateStr === fmt(today);
            const isSat = di === 5;
            const mark = dayMark(dateStr);
            // 行の高さが固定(JS実測)のため、件数表示(他n件)が入る分だけ
            // 表示件数を減らし、はみ出してoverflow-hiddenで見切れないようにする。
            // 全件がぴったり収まる場合は「他n件」自体を表示しないので減らさない。
            const maxShow = items.length <= maxFit ? items.length : Math.max(0, maxFit - 1);
            return (
              <div
                key={di}
                className={`${baseCellClass} relative p-0.5 cursor-pointer hover:bg-blue-50 transition-colors ${mark.closed ? 'bg-red-50' : ''}`}
                onClick={() => onDateClick(dateStr)}
              >
                {/* 数字の左の余白に置く（行の高さを変えない）。狭いスマホでは入らないので出さない */}
                {mark.label && (
                  <span
                    className={`hidden sm:block absolute left-0.5 top-1.5 truncate leading-none ${mark.closed ? 'text-red-600' : 'text-gray-500'}`}
                    style={{ fontSize: '9px', maxWidth: 'calc(50% - 14px)' }}
                    title={mark.label}
                  >
                    {mark.label}
                  </span>
                )}
                <div className={`text-sm font-bold mb-0.5 w-6 h-6 flex items-center justify-center rounded-full mx-auto
                  ${isToday ? 'bg-blue-600 text-white' : mark.red ? 'text-red-500' : isSat ? 'text-blue-500' : 'text-gray-700'}`}
                >
                  {day.getDate()}
                </div>
                {items.slice(0, maxShow).map(item => (
                  <button
                    key={item.id}
                    className="w-full text-left mb-0.5 flex items-center gap-0.5 overflow-hidden"
                    style={{ fontSize: '11px' }}
                    onClick={e => { e.stopPropagation(); onSelectDelivery(item); }}
                  >
                    {/* 品目カラーの●（納入済みは灰色） */}
                    <span
                      className="flex-shrink-0 rounded-full"
                      style={{
                        width: 7, height: 7,
                        background: item.status === '納入済み' ? '#9ca3af' : getCategoryColor(item.item),
                      }}
                    />
                    {/* 物件名（納入済みは打ち消し線＋薄グレー） */}
                    <span
                      className="truncate leading-tight"
                      style={{
                        color: item.status === '納入済み' ? '#9ca3af' : '#1f2937',
                        textDecoration: item.status === '納入済み' ? 'line-through' : 'none',
                      }}
                    >
                      {item.status !== '納入済み' && item.is_partial && <Icon name="warning" size={10} className="inline-block mr-0.5 align-text-bottom" />}{item.project_name}
                    </span>
                  </button>
                ))}
                {items.length > maxShow && (
                  <div className="text-gray-400" style={{ fontSize: '11px' }}>他{items.length - maxShow}件</div>
                )}
              </div>
            );
          })}
        </div>
      ))}
      </div>
    </div>
  );
}

function WeekView({ current, deliveriesForDate, today, onSelectDelivery, fmt, getWeekStart }: {
  current: Date;
  deliveriesForDate: (d: string) => Delivery[];
  today: Date;
  onSelectDelivery: (d: Delivery) => void;
  fmt: (d: Date) => string;
  getWeekStart: (d: Date) => Date;
}) {
  const weekStart = getWeekStart(current);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + i);
    return d;
  });
  const dayNames = ['月', '火', '水', '木', '金', '土', '日'];

  // 土日は予定がある時だけ表示する（無い週は隠して平日に高さを回す）。
  const rows = days
    .map((day, i) => {
      const dateStr = fmt(day);
      const items = deliveriesForDate(dateStr);
      const isSat = i === 5;
      const isSun = i === 6;
      const show = (!isSat && !isSun) || items.length > 0;
      return { day, i, dateStr, items, isSat, isSun, show };
    })
    .filter(r => r.show);

  return (
    // 内容に合わせて高さが決まる縦積み（上から詰める）。多い週は親がスクロールする。
    <div>
      {rows.map(({ day, i, dateStr, items, isSat, isSun }) => {
        const isToday = dateStr === fmt(today);
        const mark = dayMark(dateStr);
        return (
          <div key={i} className={`flex gap-2.5 px-3 py-2 border-t border-gray-100 ${mark.closed ? 'bg-red-50' : isToday ? 'bg-slate-50' : isSat || isSun ? 'bg-gray-50/70' : 'bg-white'}`}>
            <div className="w-10 flex-shrink-0 text-center pt-0.5">
              <div className={`text-xs font-medium ${mark.red ? 'text-red-500' : isSat ? 'text-blue-400' : 'text-gray-500'}`}>{dayNames[i]}</div>
              <div className={`text-base font-bold mx-auto w-7 h-7 flex items-center justify-center rounded-full
                ${isToday ? 'text-white' : mark.red ? 'text-red-500' : isSat ? 'text-blue-400' : 'text-gray-800'}`}
                style={isToday ? {background:'#0d2c66'} : {}}
              >
                {day.getDate()}
              </div>
            </div>
            <div className="flex-1 min-w-0 flex flex-col gap-1">
              {mark.label && <span className={`text-xs ${mark.closed ? 'font-bold text-red-600' : 'text-gray-500'}`}>{mark.label}{mark.closed && mark.label !== '会社休み' ? '（会社休み）' : ''}</span>}
              {items.length === 0 && <span className="text-xs text-gray-300 py-1">予定なし</span>}
              {items.map(item => {
                const done = item.status === '納入済み';
                const barColor = done ? '#9ca3af' : getCategoryColor(item.item);
                const time = timeKey(item.delivery_time) ? item.delivery_time : null;
                return (
                  <button
                    key={item.id}
                    onClick={() => onSelectDelivery(item)}
                    className="w-full text-left bg-white border border-gray-200 rounded-lg overflow-hidden flex hover:bg-gray-50 transition-colors"
                    style={done ? { opacity: 0.9 } : undefined}
                  >
                    <div className="w-1.5 flex-shrink-0" style={{ background: barColor }} />
                    <div className="flex-1 min-w-0 px-2.5 py-1.5 flex items-center gap-2">
                      {time && <span className="font-mono font-bold text-xs text-gray-700 flex-shrink-0">{time}</span>}
                      <span className={`font-bold text-sm truncate ${done ? 'text-gray-500 line-through' : 'text-gray-900'}`}>{item.project_name}</span>
                      {!done && (
                        <span className="flex-shrink-0 text-[10px] font-bold text-white px-1.5 py-0.5 rounded" style={{ background: barColor }}>{item.item}</span>
                      )}
                      <span
                        className="ml-auto flex-shrink-0 inline-flex items-center gap-0.5 text-[10px] font-bold px-2 py-0.5 rounded-full"
                        style={done ? { background: 'var(--ok-bg)', color: 'var(--ok-tx)' } : item.is_partial ? { background: 'var(--late-bg)', color: 'var(--late-tx)' } : { background: 'var(--warn-bg)', color: 'var(--warn-tx)' }}
                      >
                        {done ? <><Icon name="check" size={11} /> 納入済み</> : item.is_partial ? <><Icon name="warning" size={11} /> 一部</> : '予定'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// 日別表示のグループ化キー。既定は「場所（降し場所）」。
type DayGroupMode = 'unload' | 'item' | 'project';
const DAY_GROUP_OPTIONS: { value: DayGroupMode; label: string }[] = [
  { value: 'unload', label: '場所ごと' },
  { value: 'item', label: '種別ごと' },
  { value: 'project', label: '物件ごと' },
];
// 種別（品目）グループの並び順はカテゴリ定義の順に合わせる。
const ITEM_CATEGORY_RANK = new Map<string, number>(ITEM_CATEGORIES.map((c, i) => [c, i]));

function DayView({ current, deliveries, onSelectDelivery, canEdit = false }: {
  current: Date;
  deliveries: Delivery[];
  onSelectDelivery: (d: Delivery) => void;
  canEdit?: boolean;
}) {
  const [groupMode, setGroupMode] = useState<DayGroupMode>('unload');
  const [savingImg, setSavingImg] = useState(false);

  // グループの見出しキー（選んだ軸でまとめる）。
  const groupKeyOf = (d: Delivery): string => {
    switch (groupMode) {
      case 'unload': return d.unload_location?.trim() || '（降し場所なし）';
      case 'item': return d.item?.trim() || '（種別なし）';
      case 'project': return d.project_name?.trim() || '（物件なし）';
      default: return '';
    }
  };

  // グループ内の並び：時刻ありを時刻順で先頭、時刻なしは後ろ。次に物件名・品目。
  const within = (a: Delivery, b: Delivery): number => {
    const ta = timeKey(a.delivery_time);
    const tb = timeKey(b.delivery_time);
    if (ta && tb && ta !== tb) return ta.localeCompare(tb);
    if (!!ta !== !!tb) return ta ? -1 : 1;
    return a.project_name.localeCompare(b.project_name, 'ja') || a.item.localeCompare(b.item, 'ja') || a.id - b.id;
  };

  // グループ化して見出しの並び順を決める。
  const groupRank = (k: string): number => {
    if (groupMode === 'unload') return k === '（降し場所なし）' ? 9999 : unloadLocationRank(k);
    if (groupMode === 'item') return ITEM_CATEGORY_RANK.has(k) ? (ITEM_CATEGORY_RANK.get(k) as number) : 9999;
    return 9999; // 物件は名前順のみ
  };
  const groupMap = new Map<string, Delivery[]>();
  for (const d of deliveries) {
    const k = groupKeyOf(d);
    const a = groupMap.get(k);
    if (a) a.push(d); else groupMap.set(k, [d]);
  }
  const groups = Array.from(groupMap.entries());
  for (const [, list] of groups) list.sort(within);
  groups.sort((a, b) => (groupRank(a[0]) - groupRank(b[0])) || a[0].localeCompare(b[0], 'ja'));

  // 画像保存は画面と同じグループ化（場所/種別/物件ごと）で書き出す。
  async function handleSaveImage() {
    setSavingImg(true);
    try {
      const done = deliveries.filter(d => d.status === '納入済み').length;
      await saveDayAsImage(current, groups, groupMode, deliveries.length, done);
    }
    catch (e) { console.error(e); alert('画像の作成に失敗しました'); }
    finally { setSavingImg(false); }
  }

  return (
    <div className="p-3 md:p-6 space-y-4 max-w-2xl mx-auto">
      {deliveries.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap">
          <label className="text-xs text-gray-500">表示</label>
          <select
            value={groupMode}
            onChange={e => setGroupMode(e.target.value as DayGroupMode)}
            className="text-sm border border-gray-300 rounded-lg px-2 py-1.5 outline-none bg-white"
          >
            {DAY_GROUP_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          {canEdit && (
            <button
              onClick={handleSaveImage}
              disabled={savingImg}
              className="ml-auto inline-flex items-center gap-1 text-sm px-3 py-1.5 rounded-lg text-white font-bold disabled:opacity-50"
              style={{ background: '#0d2c66' }}
            >
              {savingImg ? '作成中...' : <><Icon name="camera" size={14} /> 画像で保存</>}
            </button>
          )}
        </div>
      )}
      {groups.map(([label, list]) => (
        <div key={label}>
          {/* グループ見出し（場所＝工場アイコン / 種別＝色ドット / 物件＝ビルアイコン） */}
          <div className="flex items-center gap-2 mb-2">
            {groupMode === 'item'
              ? <span className="w-3 h-3 rounded flex-shrink-0" style={{ background: getCategoryColor(label) }} />
              : <Icon name={groupMode === 'unload' ? 'factory' : 'building'} size={16} className="text-gray-500 flex-shrink-0" />}
            <span className="text-sm font-bold text-gray-800 truncate">{label}</span>
            <span className="text-xs text-gray-400 flex-shrink-0">{list.length}件</span>
          </div>
          <div className="space-y-2">
            {list.map(item => {
              const done = item.status === '納入済み';
              const barColor = done ? '#9ca3af' : getCategoryColor(item.item);
              const time = timeKey(item.delivery_time) ? item.delivery_time : null;
              return (
                <button
                  key={item.id}
                  onClick={() => onSelectDelivery(item)}
                  className="w-full text-left bg-white border border-gray-200 rounded-xl overflow-hidden flex hover:bg-gray-50 transition-colors"
                  style={done ? { opacity: 0.85 } : undefined}
                >
                  {/* 左の色帯＝種別色（納入済みはグレー） */}
                  <div className="w-1.5 flex-shrink-0" style={{ background: barColor }} />
                  <div className="flex-1 min-w-0 px-3 py-2.5 leading-tight">
                    <div className="flex items-center gap-2">
                      {time && <span className="font-mono font-bold text-sm text-gray-700 flex-shrink-0">{time}</span>}
                      <span className={`font-bold text-base truncate ${done ? 'text-gray-500 line-through' : 'text-gray-900'}`}>{item.project_name}</span>
                      <span
                        className="ml-auto flex-shrink-0 inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full"
                        style={done ? { background: 'var(--ok-bg)', color: 'var(--ok-tx)' } : item.is_partial ? { background: 'var(--late-bg)', color: 'var(--late-tx)' } : { background: 'var(--warn-bg)', color: 'var(--warn-tx)' }}
                      >
                        {done ? <><Icon name="check" size={12} /> 納入済み</> : item.is_partial ? <><Icon name="warning" size={12} /> 一部納入</> : '予定'}
                      </span>
                    </div>
                    {item.specification && <div className="text-sm text-gray-500 truncate mt-0.5">{item.specification}</div>}
                    <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
                      <span className="text-xs font-bold text-white px-2 py-0.5 rounded flex-shrink-0" style={{ background: barColor }}>{item.item}</span>
                      {item.vendor && <span className="text-xs text-gray-600">{item.vendor}</span>}
                      {groupMode !== 'unload' && item.unload_location && (
                        <span className="inline-flex items-center gap-0.5 text-xs text-gray-500 border border-gray-300 px-1.5 py-0.5 rounded"><Icon name="pin" size={11} />{item.unload_location}</span>
                      )}
                      {item.created_by && <span className="inline-flex items-center gap-0.5 text-xs text-gray-400"><Icon name="user" size={11} />{item.created_by}</span>}
                    </div>
                    {item.unloaded_by && <div className="inline-flex items-center gap-1 text-xs text-gray-600 font-semibold mt-1"><Icon name="worker" size={12} /> 荷下ろし者：{item.unloaded_by}</div>}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {deliveries.length === 0 && (
        <div className="text-center py-16 text-gray-400">
          <div className="mb-3 flex justify-center text-gray-300"><Icon name="inbox" size={40} /></div>
          <div className="font-medium">この日の納入予定はありません</div>
        </div>
      )}
    </div>
  );
}

function WeekdayHeader() {
  const dayNames = ['月', '火', '水', '木', '金', '土', '日'];
  return (
    <div className="grid flex-shrink-0 bg-white border-b" style={{ gridTemplateColumns: '2fr 2fr 2fr 2fr 2fr 1fr 1fr' }}>
      {dayNames.map((d, i) => (
        <div key={d} className={`text-center text-sm py-1.5 font-semibold border-r border-gray-200 last:border-r-0 ${i === 5 ? 'text-blue-500' : i === 6 ? 'text-red-500' : 'text-gray-600'}`}>
          {d}
        </div>
      ))}
    </div>
  );
}

function CategoryLegend() {
  // 画面の縦を節約するため、凡例は折りたたみ式（初期は閉じてカレンダーを広く使う）。
  const [open, setOpen] = useState(false);
  // 納入済みは打ち消し線で分かるため凡例からは省く。ボルト系は1つに統合。
  const items = [
    { label: '型板', color: '#c2453f' },
    { label: '一次加工品', color: '#cf6a3c' },
    { label: '二次部材', color: '#9c6b3f' },
    { label: '副資材', color: '#b08a2e' },
    { label: '鋼材/ロール/市中/注文', color: '#3f8f5f' },
    { label: 'スプライス', color: '#3f8c86' },
    { label: 'ブレース', color: '#4f6fb0' },
    { label: 'ボルト', color: '#6f5aa8' },
    { label: 'ハイベース', color: '#a85f9c' },
    { label: '支給材/支給品', color: '#bd6188' },
    { label: 'その他(未分類)', color: '#7b8794' },
  ];
  return (
    <div className="bg-white border-b flex-shrink-0">
      {/* スマホのみ折りたたみトグル。PC/iPad(md以上)は画面が広いので常時表示 */}
      <button
        onClick={() => setOpen(o => !o)}
        className="md:hidden w-full flex items-center gap-1 px-3 py-1 text-xs text-gray-500 hover:bg-gray-50"
      >
        <span className="inline-flex items-center gap-1"><Icon name="palette" size={13} /> 色の凡例</span>
        <span>{open ? '▲' : '▼'}</span>
      </button>
      <div className={`px-3 pb-2 md:pt-2 flex-wrap gap-x-3 gap-y-1.5 ${open ? 'flex' : 'hidden'} md:flex`}>
        {items.map(it => (
          <div key={it.label} className="flex items-center gap-1.5">
            <div className="w-3 h-3 rounded-full flex-shrink-0" style={{ background: it.color }} />
            <span className="text-xs font-medium text-gray-700">{it.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// 日表示の予定を1枚の画像(PNG)に描き出して保存する。
// 用紙はA4横（297:210）固定。画面と同じグループ化・カード見た目（白カード＋左色帯＋種別バッジ）で、
// 件数に応じて自動で複数列に振り分け、毎回A4横いっぱいに収める（社内掲示用）。
async function saveDayAsImage(
  current: Date,
  groups: [string, Delivery[]][],
  groupMode: DayGroupMode,
  total: number,
  done: number,
) {
  // A4横の論理サイズ（297:210）。描画はrenderScale倍で行い印刷してもくっきりさせる。
  const W = 1400, H = Math.round(W * 210 / 297); // = 990
  const pad = 28, headH = 80, colGap = 22, gapMin = 10, secH = 34;
  const renderScale = 2;
  // カードの高さは行数（仕様・荷下ろし者の有無）で変わる。画面のカードと同じ段構成。
  const itemBaseH = (it: Delivery) => {
    let h = 12 + 24;                 // 上余白 + 物件名
    if (it.specification) h += 20;   // 仕様
    h += 28;                         // 種別バッジ行
    if (it.unloaded_by) h += 20;     // 荷下ろし者
    h += 12;                         // 下余白
    return h;
  };
  const capVy = 1.6; // 件数が少ない日に拡大しすぎない上限
  const showLoc = groupMode !== 'unload'; // 場所ごとは見出しに場所が出るのでカードでは省く

  // 見出し／予定を順番どおりの「ブロック」に並べる（列への振り分け単位）。
  type Block = { kind: 'head'; h: number; label: string; count: number } | { kind: 'item'; h: number; item: Delivery };
  const blocks: Block[] = [];
  for (const [label, list] of groups) {
    blocks.push({ kind: 'head', h: secH, label, count: list.length });
    for (const it of list) blocks.push({ kind: 'item', h: itemBaseH(it), item: it });
  }
  const sumH = blocks.reduce((a, b) => a + b.h, 0) + Math.max(0, blocks.length - 1) * gapMin;

  const contentTop = headH + pad;
  const Hc = H - contentTop - pad; // 列エリアの高さ
  const Wc = W - pad * 2;          // 列エリアの幅

  // グループ（工場＝降し場所）単位の「セクション」に束ねる。1つの工場の見出し＋カードは必ず
  // ひとかたまりで扱い、列をまたいで分断しない（＝工場ごとに1列に並ぶ）。
  const maxCols = 6;
  type Section = { blocks: Block[]; h: number };
  const sections: Section[] = [];
  for (const b of blocks) {
    if (b.kind === 'head') {
      sections.push({ blocks: [b], h: b.h });
    } else {
      const sec = sections[sections.length - 1];
      if (sec) { sec.blocks.push(b); sec.h += gapMin + b.h; }
      else sections.push({ blocks: [b], h: b.h }); // 念のため（先頭が見出しでない場合）
    }
  }

  // セクションを列へ割り当てる。
  // ・工場数が列上限(6)以内なら「工場ごとに1列」。
  // ・上限を超える日だけ、工場を分断せずにまとめて列へ詰める（高さがそろうように）。
  const buildColumns = (): { colW: number; columns: Section[]; maxColH: number } => {
    let columns: Section[];
    if (sections.length <= maxCols) {
      columns = sections.map(s => ({ blocks: s.blocks, h: s.h }));
    } else {
      const target = sumH / maxCols;
      columns = [];
      let cur: Section = { blocks: [], h: 0 };
      for (const s of sections) {
        if (cur.blocks.length > 0 && columns.length < maxCols - 1 && cur.h >= target) {
          columns.push(cur); cur = { blocks: [], h: 0 };
        }
        const g = cur.blocks.length ? gapMin : 0;
        cur.blocks.push(...s.blocks); cur.h += g + s.h;
      }
      columns.push(cur);
    }
    const n = Math.max(1, columns.length);
    const colW = (Wc - colGap * (n - 1)) / n;
    const maxColH = Math.max(1, ...columns.map(c => c.h));
    return { colW, columns, maxColH };
  };

  const layout = buildColumns();
  // 縦方向の倍率：列を高さいっぱいまで引き伸ばす（溢れる場合は1未満に縮小）。
  const vy = layout.maxColH <= Hc ? Math.min(capVy, Hc / layout.maxColH) : Hc / layout.maxColH;

  const canvas = document.createElement('canvas');
  canvas.width = W * renderScale; canvas.height = H * renderScale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no-2d-context');
  ctx.scale(renderScale, renderScale);
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);

  const rr = (x: number, y: number, w: number, h: number, r: number) => {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  };
  const clip = (text: string, maxW: number) => {
    if (ctx.measureText(text).width <= maxW) return text;
    // サロゲートペア（絵文字等）を壊さないよう、コードポイント単位で削る
    const chars = Array.from(text);
    while (chars.length > 1 && ctx.measureText(chars.join('') + '…').width > maxW) chars.pop();
    return chars.join('') + '…';
  };

  // 見出し（日付・件数）
  const days = ['日', '月', '火', '水', '木', '金', '土'];
  const dateLabel = `${current.getFullYear()}年${current.getMonth() + 1}月${current.getDate()}日（${days[current.getDay()]}）`;
  ctx.fillStyle = '#0d2c66'; ctx.font = 'bold 30px sans-serif';
  ctx.fillText(dateLabel, pad, pad + 28);
  ctx.fillStyle = '#6b7280'; ctx.font = '17px sans-serif';
  ctx.fillText(`納入予定 ${total}件（納入済み ${done}件）`, pad, pad + 56);

  // 文字を縦中央に置いて描く小物（ピル・バッジ用）。
  const textMid = (text: string, cx: number, midY: number) => {
    ctx.textBaseline = 'middle'; ctx.fillText(text, cx, midY); ctx.textBaseline = 'alphabetic';
  };

  // 1枚のカードを(x,y,w,h)に描く。画面のカードと同じ：白地＋左の色帯＋種別バッジ＋右上ステータス。
  // fs=文字・余白の倍率（縦倍率vyに合わせる）。
  const drawCard = (it: Delivery, x: number, y: number, w: number, h: number, fs: number) => {
    const isDone = it.status === '納入済み';
    const barColor = isDone ? '#9ca3af' : getCategoryColor(it.item);
    const radius = 12 * fs;
    // 白いカード本体＋枠線
    rr(x, y, w, h, radius); ctx.fillStyle = '#ffffff'; ctx.fill();
    ctx.lineWidth = 1 * fs; ctx.strokeStyle = '#e5e7eb'; ctx.stroke();
    // 左の色帯（角丸にそろえる）
    ctx.save(); rr(x, y, w, h, radius); ctx.clip();
    ctx.fillStyle = barColor; ctx.fillRect(x, y, 6 * fs, h); ctx.restore();

    const innerX = x + 6 * fs + 12 * fs;    // 色帯＋左余白
    const innerR = x + w - 12 * fs;         // 右端（内側）
    let cy = y + 12 * fs;

    // 右上ステータス（画像では絵文字が崩れるため文字のみ）
    const st = isDone ? '納入済み' : (it.is_partial ? '一部納入' : '予定');
    ctx.font = `bold ${13 * fs}px sans-serif`;
    const stPillW = ctx.measureText(st).width + 16 * fs;
    const stPillH = 22 * fs;
    rr(innerR - stPillW, cy, stPillW, stPillH, stPillH / 2);
    ctx.fillStyle = isDone ? '#16a34a' : (it.is_partial ? '#dc2626' : '#faeeda'); ctx.fill();
    ctx.fillStyle = isDone ? '#ffffff' : (it.is_partial ? '#ffffff' : '#854f0b');
    textMid(st, innerR - stPillW + 8 * fs, cy + stPillH / 2);

    // 1行目：時刻＋物件名
    let tx = innerX;
    const titleBase = cy + 19 * fs;
    const time = timeKey(it.delivery_time) ? it.delivery_time : null;
    if (time) {
      ctx.font = `bold ${15 * fs}px monospace`; ctx.fillStyle = '#374151';
      ctx.fillText(time as string, tx, titleBase); tx += ctx.measureText(time as string).width + 8 * fs;
    }
    ctx.font = `bold ${18 * fs}px sans-serif`;
    ctx.fillStyle = isDone ? '#6b7280' : '#111827';
    const titleMaxW = (innerR - stPillW - 8 * fs) - tx;
    const title = clip(it.project_name, Math.max(10 * fs, titleMaxW));
    ctx.fillText(title, tx, titleBase);
    if (isDone) {
      const tw = ctx.measureText(title).width;
      ctx.strokeStyle = '#6b7280'; ctx.lineWidth = 1.5 * fs;
      ctx.beginPath(); ctx.moveTo(tx, titleBase - 6 * fs); ctx.lineTo(tx + tw, titleBase - 6 * fs); ctx.stroke();
    }
    cy += 24 * fs;

    // 仕様
    if (it.specification) {
      ctx.font = `${14 * fs}px sans-serif`; ctx.fillStyle = '#6b7280';
      ctx.fillText(clip(it.specification, innerR - innerX), innerX, cy + 14 * fs);
      cy += 20 * fs;
    }

    // 種別バッジ行：種別（塗り）＋取引先＋（場所ごと以外は）場所
    const badgeTop = cy + 2 * fs;
    const badgeH = 20 * fs;
    let bx = innerX;
    ctx.font = `bold ${13 * fs}px sans-serif`;
    const catText = it.item || 'その他';
    const catW = ctx.measureText(catText).width + 14 * fs;
    rr(bx, badgeTop, catW, badgeH, 4 * fs); ctx.fillStyle = barColor; ctx.fill();
    ctx.fillStyle = '#ffffff'; textMid(catText, bx + 7 * fs, badgeTop + badgeH / 2);
    bx += catW + 8 * fs;
    if (it.vendor && bx < innerR) {
      ctx.font = `${13 * fs}px sans-serif`; ctx.fillStyle = '#4b5563';
      const v = clip(it.vendor, innerR - bx);
      textMid(v, bx, badgeTop + badgeH / 2); bx += ctx.measureText(v).width + 8 * fs;
    }
    if (showLoc && it.unload_location) {
      ctx.font = `${12 * fs}px sans-serif`;
      const locW = ctx.measureText(it.unload_location).width + 12 * fs;
      if (bx + locW <= innerR) {
        rr(bx, badgeTop, locW, badgeH, 4 * fs); ctx.strokeStyle = '#d1d5db'; ctx.lineWidth = 1 * fs; ctx.stroke();
        ctx.fillStyle = '#6b7280'; textMid(it.unload_location, bx + 6 * fs, badgeTop + badgeH / 2);
      }
    }
    cy += 28 * fs;

    // 荷下ろし者
    if (it.unloaded_by) {
      ctx.font = `bold ${13 * fs}px sans-serif`; ctx.fillStyle = '#4b5563';
      ctx.fillText(clip(`荷下ろし者：${it.unloaded_by}`, innerR - innerX), innerX, cy + 12 * fs);
    }
  };

  // 各列を描画。縦倍率vyを掛け、列の中身は上そろえ（各工場の見出しが同じ高さから始まる）。
  layout.columns.forEach((col, ci) => {
    const x = pad + ci * (layout.colW + colGap);
    let y = contentTop;
    col.blocks.forEach((b, bi) => {
      if (bi > 0) y += gapMin * vy;
      const h = b.h * vy;
      if (b.kind === 'head') {
        let hx = x;
        // 種別ごとは色の四角、それ以外は見出し文字のみ（絵文字は画像で崩れるため省く）
        if (groupMode === 'item') {
          const sq = 12 * vy;
          rr(x, y + 18 * vy - sq, sq, sq, 3 * vy);
          ctx.fillStyle = getCategoryColor(b.label); ctx.fill();
          hx = x + sq + 8 * vy;
        }
        ctx.fillStyle = '#374151'; ctx.font = `bold ${16 * vy}px sans-serif`;
        ctx.fillText(b.label, hx, y + 18 * vy);
        const lw = ctx.measureText(b.label).width;
        ctx.fillStyle = '#9ca3af'; ctx.font = `${13 * vy}px sans-serif`;
        ctx.fillText(`${b.count}件`, hx + lw + 8 * vy, y + 18 * vy);
      } else {
        drawCard(b.item, x, y, layout.colW, h, vy);
      }
      y += h;
    });
  });

  const blob: Blob | null = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('toBlob-failed');
  const ymd = `${current.getFullYear()}${String(current.getMonth() + 1).padStart(2, '0')}${String(current.getDate()).padStart(2, '0')}`;
  const filename = `納入予定_${ymd}.png`;
  // iPhone/iPad は共有シートを使う（「画像を保存」で写真に入る）。ホーム画面に追加したアプリでは
  // ダウンロードのリンクがうまく動かないため。使えない・断られた場合は通常のダウンロードにする。
  const file = new File([blob], filename, { type: 'image/png' });
  const isTouch = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0;
  if (isTouch && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return; }
    catch (e) { if ((e as Error).name === 'AbortError') return; /* 共有できなければ下のダウンロードへ */ }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  // Safari は「ダウンロードしますか？」の確認後に読みに来るので、すぐに消さない
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// 時刻「9:00」「09:00」を比較用の「09:00」にそろえる。時刻でない値（午前中・午後・空）は null。
// ※アプリは「9:00」の形で保存するため、2桁固定の判定だと9時台が「時刻未定」扱いになっていた。
function timeKey(t: string | null | undefined): string | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(t ?? '');
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
}
