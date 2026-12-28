'use client';
import { platingStatus, type Plating } from '@/lib/plating';
import Icon from '@/components/Icon';

interface Props {
  plating: Plating;
  onClose: () => void;
  onEdit: (p: Plating) => void;
  onDelete: (id: number) => void;
  canEdit: boolean;
}

const WD = ['日', '月', '火', '水', '木', '金', '土'];
function withWeekday(ymd: string | null): string {
  if (!ymd) return '未定';
  const d = new Date(ymd + 'T00:00:00');
  return isNaN(d.getTime()) ? ymd : `${ymd}（${WD[d.getDay()]}）`;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 py-2 border-b border-gray-100 last:border-b-0">
      <div className="w-24 flex-shrink-0 text-xs font-bold text-gray-500 pt-0.5">{label}</div>
      <div className="flex-1 min-w-0 text-sm text-gray-900 break-words">{children || <span className="text-gray-300">—</span>}</div>
    </div>
  );
}

function CertBadge({ cert }: { cert: string }) {
  if (!cert) return null;
  const fixed = cert === '確定';
  return <span className="ml-2 text-[11px] font-bold px-1.5 py-0.5 rounded-full" style={fixed ? { background: '#dcfce7', color: '#15803d' } : { background: '#fef9c3', color: '#854d0e' }}>{cert}</span>;
}

export default function PlatingModal({ plating: p, onClose, onEdit, onDelete, canEdit }: Props) {
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const status = platingStatus(p, todayStr);
  const statusStyle = status === '完了' ? { background: '#f3f4f6', color: '#6b7280' } : status === 'めっき中' ? { background: '#fff7ed', color: '#c2410c' } : { background: '#eff6ff', color: '#1d4ed8' };

  function handleDelete() {
    if (confirm(`「${p.project_name}」のめっき予定を削除します。元に戻せません。よろしいですか？`)) onDelete(p.id);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative bg-white rounded-t-2xl md:rounded-2xl w-full md:max-w-lg animate-slide-up max-h-[95vh] md:max-h-[90vh] flex flex-col md:shadow-2xl">
        <div className="flex items-center justify-between p-4 border-b sticky top-0 bg-white rounded-t-2xl">
          <h2 className="font-bold text-gray-800 text-lg inline-flex items-center gap-2 min-w-0">
            <span className="truncate">{p.project_name}</span>
            <span className="flex-shrink-0 text-xs font-bold px-2 py-0.5 rounded-full" style={statusStyle}>{status}</span>
          </h2>
          <button onClick={onClose} aria-label="閉じる" className="text-gray-400 hover:text-gray-600 w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 text-xl font-bold flex-shrink-0">×</button>
        </div>

        <div className="overflow-y-auto p-4 flex-1">
          <Row label="部材・内容">{p.content}</Row>
          <Row label="めっき業者">{p.galvanizer}</Row>
          <Row label="持込日">{withWeekday(p.dropoff_date)}<CertBadge cert={p.dropoff_cert} /></Row>
          <Row label="引取日">{withWeekday(p.pickup_date)}<CertBadge cert={p.pickup_cert} /></Row>
          <Row label="引取先">{p.pickup_to}</Row>
          <Row label="車両・台数">{p.vehicle}</Row>
          <Row label="備考"><span className="whitespace-pre-wrap">{p.note}</span></Row>
          <div className="mt-3 text-[11px] text-gray-400 flex items-center gap-2 flex-wrap">
            <span>{p.source === 'excel' ? 'Excel取込' : '手入力'}</span>
            {p.created_by && <span className="inline-flex items-center gap-0.5"><Icon name="user" size={11} />{p.created_by}</span>}
          </div>
        </div>

        {canEdit && (
          <div className="flex gap-2 p-4 border-t bg-white">
            <button onClick={handleDelete} className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-red-300 text-sm text-red-600 font-bold hover:bg-red-50">
              <Icon name="trash" size={15} /> 削除
            </button>
            <button onClick={() => onEdit(p)} className="ml-auto inline-flex items-center gap-1 px-4 py-2 rounded-lg text-sm text-white font-bold" style={{ background: '#0d2c66' }}>
              <Icon name="edit" size={15} /> 編集
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
