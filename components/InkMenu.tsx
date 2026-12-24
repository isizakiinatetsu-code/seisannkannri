'use client';
import Icon, { type IconName } from '@/components/Icon';
import type { InkBoard, Picked } from '@/lib/inkBoard';

// 選んだ物のそばに出すメニュー（書き直す・複製・重なりの順・消す）。

const [ITEM, HIGH] = [52, 54]; // 1つの幅と、全体の高さ

export default function InkMenu({ picked, board }: { picked: Picked; board: InkBoard }) {
  const { items, at, room } = picked;
  const acts: { icon: IconName; name: string; run: () => void }[] = [
    ...(items.length === 1 && items[0].t === 't' ? [{ icon: 'edit' as const, name: '書き直す', run: board.edit }] : []),
    { icon: 'copy', name: '複製', run: board.copy },
    { icon: 'front', name: '前へ', run: () => board.order(true) },
    { icon: 'back', name: '後ろへ', run: () => board.order(false) },
    { icon: 'trash', name: '消す', run: board.remove },
  ];
  const wide = acts.length * ITEM + 10, below = at[3] + 16, above = at[1] - 46 - HIGH; // 46 は、上に出ている回すつまみの分
  const top = below + HIGH < room.h - 6 ? below : above > 6 ? above : room.h - HIGH - 8;
  return (
    <div
      role="toolbar"
      aria-label="選んだ物"
      className="absolute z-10 flex bg-white border border-gray-200 rounded-xl shadow-lg p-1"
      style={{ top, left: `clamp(${(room.side ?? 0) + 8}px, ${(at[0] + at[2]) / 2 - wide / 2}px, calc(100% - ${wide + 8}px))` }}
    >
      {acts.map((a) => (
        <button key={a.name} type="button" onClick={a.run} style={{ width: ITEM }} className={`h-11 flex flex-col items-center justify-center gap-0.5 rounded-lg hover:bg-gray-100 ${a.icon === 'trash' ? 'text-red-600' : 'text-gray-700'}`}>
          <Icon name={a.icon} size={19} />
          <span className="text-[10px] leading-3 whitespace-nowrap">{a.name}</span>
        </button>
      ))}
    </div>
  );
}
