'use client';
import Icon from '@/components/Icon';
import { countProducts, type Filter, type Product } from '@/lib/ifcParts';

// 3Dモデルの「種類・工区」の一覧。押すとその製品だけを表示し、台数を出す。
// 種類の台数は選んだ工区の中の数、工区の台数は選んだ種類の数（両方選べば、その組み合わせだけが残る）。
export default function IfcFilterPanel({ products, filter, onChange, onClose }: {
  products: Product[];
  filter: Filter;
  onChange: (f: Filter) => void;
  onClose: () => void;
}) {
  const { kinds, areas } = countProducts(products, filter);
  const list = (title: string, rows: [string, number][], key: keyof Filter) => (
    <div>
      <div className="text-[11px] font-bold text-gray-500 px-1 mb-1">{title}</div>
      <Row name="すべて" on={filter[key] === null} onClick={() => onChange({ ...filter, [key]: null })} />
      {rows.map(([name, n]) => (
        <Row key={name} name={name || '工区なし'} count={n} on={filter[key] === name} onClick={() => onChange({ ...filter, [key]: name })} />
      ))}
    </div>
  );
  return (
    <div className="w-44 sm:w-52 max-h-full overflow-y-auto bg-white text-gray-800 rounded-xl shadow-lg border border-gray-200 p-2 flex flex-col gap-2">
      <div className="flex items-center justify-between px-1">
        <span className="font-bold text-sm">種類と台数</span>
        <button onClick={onClose} aria-label="種類と台数を閉じる" className="p-1 text-gray-400 hover:text-gray-700"><Icon name="close" size={15} /></button>
      </div>
      {list('種類', kinds, 'kind')}
      {areas.length > 0 && list(filter.kind ? `工区（${filter.kind}の台数）` : '工区', areas, 'area')}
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
