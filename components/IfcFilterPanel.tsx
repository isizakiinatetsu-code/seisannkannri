'use client';
import Icon from '@/components/Icon';
import { countProducts, type Filter, type Product } from '@/lib/ifcParts';

export type Panel = 'floor' | 'kind';

// 3Dモデルの「階」と「種類・工区」の一覧。押すとその製品だけを表示し、台数を出す。
// 台数は、ほかの一覧で選んだものの中での数（いくつか選べば、その組み合わせだけが残る）。
export default function IfcFilterPanel({ panel, products, floors, filter, onChange, onClose }: {
  panel: Panel;
  products: Product[];
  floors: string[]; // 上の階から順
  filter: Filter;
  onChange: (f: Filter) => void;
  onClose: () => void;
}) {
  const rows = countProducts(products, filter, floors), title = panel === 'floor' ? '階' : '種類と台数';
  const areaName = filter.area === '' ? '工区なし' : filter.area && `工区 ${filter.area}`;
  const others = [panel === 'kind' && filter.floor, panel === 'floor' && filter.kind, panel === 'floor' && areaName].filter(Boolean).join('・');
  const list = (name: string, items: [string, number][], key: keyof Filter) => (
    <div>
      {name && <div className="text-[11px] font-bold text-gray-500 px-1 mb-1">{name}</div>}
      <Row name="すべて" on={filter[key] === null} onClick={() => onChange({ ...filter, [key]: null })} />
      {items.map(([value, n]) => (
        <Row key={value} name={value || '工区なし'} count={n} on={filter[key] === value} onClick={() => onChange({ ...filter, [key]: value })} />
      ))}
    </div>
  );
  return (
    <div className="w-44 sm:w-52 max-h-full overflow-y-auto bg-white text-gray-800 rounded-xl shadow-lg border border-gray-200 p-2 flex flex-col gap-2">
      <div className="flex items-center justify-between px-1">
        <span className="font-bold text-sm">{title}{others && <span className="font-normal text-xs text-gray-500">（{others}の中）</span>}</span>
        <button onClick={onClose} aria-label={`${title}を閉じる`} className="p-1 text-gray-400 hover:text-gray-700"><Icon name="close" size={15} /></button>
      </div>
      {panel === 'floor' ? list('', rows.floors, 'floor') : (
        <>
          {list('種類', rows.kinds, 'kind')}
          {rows.areas.length > 0 && list(filter.kind ? `工区（${filter.kind}の台数）` : '工区', rows.areas, 'area')}
        </>
      )}
      {panel === 'floor' && products.some((p) => p.floors.length > 1) && (
        <p className="text-[11px] leading-4 text-gray-500 px-1">柱はエレクションピースで区切られた1本ごとに出し、通っている階ごとに数えています。</p>
      )}
    </div>
  );
}

function Row({ name, count, on, onClick }: { name: string; count?: number; on: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={on}
      className={`w-full flex items-baseline gap-2 px-2 py-1.5 rounded-lg text-sm text-left ${on ? 'text-white font-bold' : count === 0 ? 'text-gray-400' : 'hover:bg-gray-100'}`}
      style={on ? { background: '#0d2c66' } : undefined}
    >
      <span className="flex-1 break-all">{name}</span>
      {count !== undefined && <span className="tabular-nums whitespace-nowrap">{count.toLocaleString('ja-JP')}台</span>}
    </button>
  );
}
