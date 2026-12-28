'use client';
import { useState, useRef, useCallback, useEffect, useLayoutEffect } from 'react';
import { chipsForDate, type Plating, type PlatingChip } from '@/lib/plating';
import { dayMark } from '@/lib/holidays';
import Icon from '@/components/Icon';

type CalViewMode = '月' | '週' | '日';

// 持込＝青 / 引取＝緑 / 完了＝グレー
const DONE = '#9ca3af';
function chipColor(c: PlatingChip): string {
  if (c.status === '完了') return DONE;
  return c.kind === '持込' ? '#2563eb' : '#16a34a';
}

interface Props {
  platings: Plating[];
  onSelect: (p: Plating) => void;
  onVisibleMonthChange?: (d: Date) => void;
  canEdit?: boolean;
  onAdd?: () => void;
  onImportFile?: (file: File) => void;
  importing?: boolean;
}

export default function PlatingCalendar({ platings, onSelect, onVisibleMonthChange, canEdit = false, onAdd, onImportFile, importing = false }: Props) {
  const [mode, setMode] = useState<CalViewMode>('月');
  const [current, setCurrent] = useState(new Date());
  const today = new Date();
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => { onVisibleMonthChange?.(current); }, [current, onVisibleMonthChange]);

  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);

  const fmt = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const todayStr = fmt(today);
  const chipsOf = useCallback((dateStr: string) => chipsForDate(platings, dateStr, todayStr), [platings, todayStr]);

  const navigate = useCallback((delta: number) => {
    setCurrent(d => {
      const n = new Date(d);
      if (mode === '月') {
        const last = new Date(d.getFullYear(), d.getMonth() + delta + 1, 0).getDate();
        return new Date(d.getFullYear(), d.getMonth() + delta, Math.min(d.getDate(), last));
      } else if (mode === '週') n.setDate(n.getDate() + delta * 7);
      else n.setDate(n.getDate() + delta);
      return n;
    });
  }, [mode]);

  function onTouchStart(e: React.TouchEvent) {
    const zoomed = (window.visualViewport?.scale ?? 1) > 1.01;
    if (e.touches.length > 1 || zoomed) { touchStartX.current = null; touchStartY.current = null; return; }
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
  }
  function onTouchEnd(e: React.TouchEvent) {
    if (touchStartX.current === null || touchStartY.current === null) return;
    if (e.touches.length > 0) { touchStartX.current = null; touchStartY.current = null; return; }
    const dx = e.changedTouches[0].clientX - touchStartX.current;
    const dy = e.changedTouches[0].clientY - touchStartY.current;
    touchStartX.current = null; touchStartY.current = null;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    navigate(dx < 0 ? 1 : -1);
  }

  function getWeekStart(d: Date) {
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1);
    return new Date(d.getFullYear(), d.getMonth(), diff);
  }

  function headerLabel() {
    const y = current.getFullYear(), m = current.getMonth() + 1;
    if (mode === '月') return `${y}年${m}月`;
    if (mode === '週') {
      const start = getWeekStart(current);
      const end = new Date(start); end.setDate(end.getDate() + 6);
      return `${start.getFullYear()}年${start.getMonth() + 1}月${start.getDate()}日 – ${end.getMonth() + 1}月${end.getDate()}日`;
    }
    return `${y}年${m}月${current.getDate()}日(${['日','月','火','水','木','金','土'][current.getDay()]})`;
  }
  function shortLabel() {
    const md = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}`;
    if (mode === '月') return headerLabel();
    if (mode === '週') {
      const start = getWeekStart(current);
      const end = new Date(start); end.setDate(end.getDate() + 6);
      return `${md(start)} – ${md(end)}`;
    }
    return `${md(current)}(${['日','月','火','水','木','金','土'][current.getDay()]})`;
  }

  function pickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (f) onImportFile?.(f);
    e.target.value = ''; // 同じファイルを続けて選べるようにする
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* コントロールバー */}
      <div className="flex items-center gap-1 px-2 py-1.5 bg-white border-b flex-shrink-0">
        <div className="flex gap-1">
          {(['月','週','日'] as CalViewMode[]).map(m => (
            <button key={m} onClick={() => setMode(m)}
              className="px-2.5 py-1 rounded-lg text-sm font-medium transition-colors"
              style={mode === m ? { background: '#0d2c66', color: 'white' } : { background: '#f3f4f6', color: '#374151' }}>
              {m}
            </button>
          ))}
        </div>
        <span className="font-bold text-gray-800 text-sm ml-2 flex-1 min-w-0">
          <span className="sm:hidden">{shortLabel()}</span>
          <span className="hidden sm:inline">{headerLabel()}</span>
        </span>
        {canEdit && (
          <>
            <input ref={fileRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={pickFile} />
            <button onClick={() => fileRef.current?.click()} disabled={importing}
              title="Excel（予定入力シート）を取り込む"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-gray-300 text-xs text-gray-700 hover:bg-gray-50 font-medium whitespace-nowrap disabled:opacity-50">
              <Icon name={importing ? 'spinner' : 'download'} size={14} className={importing ? 'animate-spin' : ''} /><span className="hidden sm:inline">{importing ? '取込中...' : 'Excel取込'}</span>
            </button>
            <button onClick={onAdd} title="めっき予定を手で追加"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs text-white font-medium whitespace-nowrap" style={{ background: '#0d2c66' }}>
              <Icon name="plus" size={14} /><span className="hidden sm:inline">追加</span>
            </button>
          </>
        )}
        <button aria-label="前へ" onClick={() => navigate(-1)} className="w-8 h-8 flex items-center justify-center rounded-lg text-gray-600 text-lg">‹</button>
        <button onClick={() => setCurrent(new Date())} className="px-2 py-1 rounded-lg border border-gray-300 text-xs hover:bg-gray-50 font-medium">今日</button>
        <button aria-label="次へ" onClick={() => navigate(1)} className="w-8 h-8 flex items-center justify-center rounded-lg text-gray-600 text-lg">›</button>
      </div>

      {/* 凡例 */}
      <div className="bg-white border-b flex-shrink-0 px-3 py-1.5 flex flex-wrap gap-x-4 gap-y-1">
        <Legend color="#2563eb" label="持込（業者へ出す）" />
        <Legend color="#16a34a" label="引取（戻ってくる）" />
        <Legend color={DONE} label="完了（引取ずみ）" />
      </div>

      {mode === '月' && <WeekdayHeader />}

      <div
        className={`flex-1 relative bg-white ${mode === '日' || mode === '週' ? 'overflow-y-auto' : 'overflow-hidden'}`}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        {mode === '月' && <MonthView current={current} chipsOf={chipsOf} today={today} fmt={fmt} onSelect={onSelect} onDateClick={(d) => { setCurrent(new Date(d)); setMode('日'); }} />}
        {mode === '週' && <WeekView current={current} chipsOf={chipsOf} today={today} fmt={fmt} getWeekStart={getWeekStart} onSelect={onSelect} />}
        {mode === '日' && <DayView chips={chipsOf(fmt(current))} onSelect={onSelect} />}
      </div>
    </div>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="w-3 h-3 rounded-full flex-shrink-0" style={{ background: color }} />
      <span className="text-xs font-medium text-gray-700">{label}</span>
    </div>
  );
}

function WeekdayHeader() {
  const dayNames = ['月', '火', '水', '木', '金', '土', '日'];
  return (
    <div className="grid flex-shrink-0 bg-white border-b" style={{ gridTemplateColumns: '2fr 2fr 2fr 2fr 2fr 1fr 1fr' }}>
      {dayNames.map((d, i) => (
        <div key={d} className={`text-center text-sm py-1.5 font-semibold border-r border-gray-200 last:border-r-0 ${i === 5 ? 'text-blue-500' : i === 6 ? 'text-red-500' : 'text-gray-600'}`}>{d}</div>
      ))}
    </div>
  );
}

// 月のマスに出す1件のチップ（色＝持込/引取/完了、頭に持/取）。
function Chip({ chip, onSelect }: { chip: PlatingChip; onSelect: (p: Plating) => void }) {
  const done = chip.status === '完了';
  return (
    <button
      className="w-full text-left mb-0.5 flex items-center gap-0.5 overflow-hidden"
      style={{ fontSize: '11px' }}
      onClick={e => { e.stopPropagation(); onSelect(chip.plating); }}
    >
      <span className="flex-shrink-0 rounded-full" style={{ width: 7, height: 7, background: chipColor(chip) }} />
      <span className="truncate leading-tight" style={{ color: done ? '#9ca3af' : '#1f2937', textDecoration: done ? 'line-through' : 'none' }}>
        <span className="font-bold" style={{ color: done ? '#9ca3af' : chipColor(chip) }}>{chip.kind === '持込' ? '持' : '取'}</span>{chip.plating.project_name}
      </span>
    </button>
  );
}

function MonthView({ current, chipsOf, today, fmt, onSelect, onDateClick }: {
  current: Date; chipsOf: (d: string) => PlatingChip[]; today: Date; fmt: (d: Date) => string;
  onSelect: (p: Plating) => void; onDateClick: (d: string) => void;
}) {
  const year = current.getFullYear();
  const month = current.getMonth();
  const lastDay = new Date(year, month + 1, 0);
  let startOffset = new Date(year, month, 1).getDay() - 1;
  if (startOffset < 0) startOffset = 6;

  const cells: { date: Date; inMonth: boolean }[] = [];
  for (let i = 0; i < startOffset; i++) cells.push({ date: new Date(year, month, 1 - (startOffset - i)), inMonth: false });
  for (let d = 1; d <= lastDay.getDate(); d++) cells.push({ date: new Date(year, month, d), inMonth: true });
  let nmd = 1;
  while (cells.length % 7 !== 0 || cells.length < 42) { cells.push({ date: new Date(year, month + 1, nmd), inMonth: false }); nmd++; }
  const weeks: { date: Date; inMonth: boolean }[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));

  const gridRef = useRef<HTMLDivElement>(null);
  const [rowHeight, setRowHeight] = useState<number | null>(null);
  const [gridH, setGridH] = useState(0);
  useLayoutEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const measure = () => { setGridH(el.clientHeight); setRowHeight(Math.floor(el.clientHeight / 6)); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const DATE_HEADER_H = 28, ITEM_ROW_H = 15;
  const availableH = rowHeight == null ? null : rowHeight - DATE_HEADER_H;
  const maxFit = availableH == null ? 3 : Math.max(0, Math.floor(availableH / ITEM_ROW_H));

  return (
    <div className="flex flex-col h-full">
      <div ref={gridRef} className="flex-1 min-h-0 flex flex-col">
        {weeks.map((week, wi) => (
          <div key={wi} className="grid border-t border-gray-200 overflow-hidden flex-shrink-0"
            style={{ gridTemplateColumns: '2fr 2fr 2fr 2fr 2fr 1fr 1fr', height: rowHeight == null ? `${100 / 6}%` : (wi === 5 ? gridH - rowHeight * 5 : rowHeight) }}>
            {week.map((cell, di) => {
              const baseCellClass = 'border-r border-gray-200 last:border-r-0 overflow-hidden min-w-0';
              const { date: day, inMonth } = cell;
              if (!inMonth) {
                return (
                  <div key={di} className={`${baseCellClass} bg-gray-50/50 p-0.5`}>
                    <div className="text-sm font-bold mb-0.5 w-6 h-6 flex items-center justify-center rounded-full mx-auto text-gray-300">{day.getDate()}</div>
                  </div>
                );
              }
              const dateStr = fmt(day);
              const chips = chipsOf(dateStr);
              const isToday = dateStr === fmt(today);
              const isSat = di === 5;
              const mark = dayMark(dateStr);
              const maxShow = chips.length <= maxFit ? chips.length : Math.max(0, maxFit - 1);
              return (
                <div key={di} className={`${baseCellClass} relative p-0.5 cursor-pointer hover:bg-blue-50 transition-colors ${mark.closed ? 'bg-red-50' : ''}`} onClick={() => onDateClick(dateStr)}>
                  {mark.label && (
                    <span className={`hidden sm:block absolute left-0.5 top-1.5 truncate leading-none ${mark.closed ? 'text-red-600' : 'text-gray-500'}`} style={{ fontSize: '9px', maxWidth: 'calc(50% - 14px)' }} title={mark.label}>{mark.label}</span>
                  )}
                  <div className={`text-sm font-bold mb-0.5 w-6 h-6 flex items-center justify-center rounded-full mx-auto ${isToday ? 'bg-blue-600 text-white' : mark.red ? 'text-red-500' : isSat ? 'text-blue-500' : 'text-gray-700'}`}>{day.getDate()}</div>
                  {chips.slice(0, maxShow).map((c, i) => <Chip key={`${c.plating.id}-${c.kind}-${i}`} chip={c} onSelect={onSelect} />)}
                  {chips.length > maxShow && <div className="text-gray-400" style={{ fontSize: '11px' }}>他{chips.length - maxShow}件</div>}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

function WeekView({ current, chipsOf, today, fmt, getWeekStart, onSelect }: {
  current: Date; chipsOf: (d: string) => PlatingChip[]; today: Date; fmt: (d: Date) => string;
  getWeekStart: (d: Date) => Date; onSelect: (p: Plating) => void;
}) {
  const weekStart = getWeekStart(current);
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(weekStart); d.setDate(d.getDate() + i); return d; });
  const dayNames = ['月', '火', '水', '木', '金', '土', '日'];
  const rows = days.map((day, i) => {
    const dateStr = fmt(day);
    const chips = chipsOf(dateStr);
    const show = (i < 5) || chips.length > 0; // 土日は予定がある時だけ
    return { day, i, dateStr, chips, show };
  }).filter(r => r.show);

  return (
    <div>
      {rows.map(({ day, i, dateStr, chips }) => {
        const isToday = dateStr === fmt(today);
        const mark = dayMark(dateStr);
        return (
          <div key={i} className={`flex gap-2.5 px-3 py-2 border-t border-gray-100 ${mark.closed ? 'bg-red-50' : isToday ? 'bg-slate-50' : i >= 5 ? 'bg-gray-50/70' : 'bg-white'}`}>
            <div className="w-10 flex-shrink-0 text-center pt-0.5">
              <div className={`text-xs font-medium ${mark.red ? 'text-red-500' : i === 5 ? 'text-blue-400' : 'text-gray-500'}`}>{dayNames[i]}</div>
              <div className={`text-base font-bold mx-auto w-7 h-7 flex items-center justify-center rounded-full ${isToday ? 'text-white' : mark.red ? 'text-red-500' : i === 5 ? 'text-blue-400' : 'text-gray-800'}`} style={isToday ? { background: '#0d2c66' } : {}}>{day.getDate()}</div>
            </div>
            <div className="flex-1 min-w-0 flex flex-col gap-1">
              {mark.label && <span className={`text-xs ${mark.closed ? 'font-bold text-red-600' : 'text-gray-500'}`}>{mark.label}</span>}
              {chips.length === 0 && <span className="text-xs text-gray-300 py-1">予定なし</span>}
              {chips.map((c, idx) => <WeekRow key={`${c.plating.id}-${c.kind}-${idx}`} chip={c} onSelect={onSelect} />)}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function WeekRow({ chip, onSelect }: { chip: PlatingChip; onSelect: (p: Plating) => void }) {
  const color = chipColor(chip);
  const done = chip.status === '完了';
  const p = chip.plating;
  return (
    <button onClick={() => onSelect(p)} className="w-full text-left bg-white border border-gray-200 rounded-lg overflow-hidden flex hover:bg-gray-50 transition-colors" style={done ? { opacity: 0.9 } : undefined}>
      <div className="w-1.5 flex-shrink-0" style={{ background: color }} />
      <div className="flex-1 min-w-0 px-2.5 py-1.5 flex items-center gap-2">
        <span className="flex-shrink-0 text-[10px] font-bold text-white px-1.5 py-0.5 rounded" style={{ background: color }}>{chip.kind}</span>
        <span className={`font-bold text-sm truncate ${done ? 'text-gray-500 line-through' : 'text-gray-900'}`}>{p.project_name}</span>
        {p.galvanizer && <span className="text-xs text-gray-500 truncate">{p.galvanizer}</span>}
        <span className="ml-auto flex-shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full" style={done ? { background: '#f3f4f6', color: '#6b7280' } : { background: '#eff6ff', color: '#1d4ed8' }}>{chip.status}</span>
      </div>
    </button>
  );
}

function DayView({ chips, onSelect }: { chips: PlatingChip[]; onSelect: (p: Plating) => void }) {
  const drop = chips.filter(c => c.kind === '持込');
  const pick = chips.filter(c => c.kind === '引取');
  const section = (title: string, color: string, list: PlatingChip[]) => (
    list.length === 0 ? null : (
      <div>
        <div className="flex items-center gap-2 mb-2">
          <span className="w-3 h-3 rounded-full flex-shrink-0" style={{ background: color }} />
          <span className="text-sm font-bold text-gray-800">{title}</span>
          <span className="text-xs text-gray-400">{list.length}件</span>
        </div>
        <div className="space-y-2">
          {list.map((c, i) => <DayCard key={`${c.plating.id}-${i}`} chip={c} onSelect={onSelect} />)}
        </div>
      </div>
    )
  );
  return (
    <div className="p-3 md:p-6 space-y-4 max-w-2xl mx-auto">
      {chips.length === 0 ? (
        <div className="text-center py-16 text-gray-400">
          <div className="mb-3 flex justify-center text-gray-300"><Icon name="inbox" size={40} /></div>
          <div className="font-medium">この日のめっき予定はありません</div>
        </div>
      ) : (
        <>
          {section('持込（業者へ出す）', '#2563eb', drop)}
          {section('引取（戻ってくる）', '#16a34a', pick)}
        </>
      )}
    </div>
  );
}

function DayCard({ chip, onSelect }: { chip: PlatingChip; onSelect: (p: Plating) => void }) {
  const color = chipColor(chip);
  const done = chip.status === '完了';
  const p = chip.plating;
  const other = chip.kind === '持込' ? p.pickup_date : p.dropoff_date;
  const otherLabel = chip.kind === '持込' ? '引取' : '持込';
  return (
    <button onClick={() => onSelect(p)} className="w-full text-left bg-white border border-gray-200 rounded-xl overflow-hidden flex hover:bg-gray-50 transition-colors" style={done ? { opacity: 0.85 } : undefined}>
      <div className="w-1.5 flex-shrink-0" style={{ background: color }} />
      <div className="flex-1 min-w-0 px-3 py-2.5 leading-tight">
        <div className="flex items-center gap-2">
          <span className={`font-bold text-base truncate ${done ? 'text-gray-500 line-through' : 'text-gray-900'}`}>{p.project_name}</span>
          <span className="ml-auto flex-shrink-0 text-xs font-bold px-2 py-0.5 rounded-full" style={done ? { background: '#f3f4f6', color: '#6b7280' } : { background: '#eff6ff', color: '#1d4ed8' }}>{chip.status}</span>
        </div>
        {p.content && <div className="text-sm text-gray-500 truncate mt-0.5">{p.content}</div>}
        <div className="flex items-center gap-1.5 flex-wrap mt-1.5 text-xs">
          {p.galvanizer && <span className="inline-flex items-center gap-0.5 text-gray-600"><Icon name="factory" size={11} />{p.galvanizer}</span>}
          {other && <span className="text-gray-500">{otherLabel}：{other}</span>}
          {p.vehicle && <span className="text-gray-500">{p.vehicle}</span>}
        </div>
      </div>
    </button>
  );
}
