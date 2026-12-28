'use client';
import { useState } from 'react';
import { CERTS, coercePlatingInput, validatePlatingInput, type Plating, type PlatingInput } from '@/lib/plating';
import Icon from '@/components/Icon';

interface Props {
  initial?: Plating | null;
  projects?: string[];
  galvanizers?: string[];
  pickupTos?: string[];
  // エラーメッセージ（文字列）を返したら表示して開いたまま、null なら成功（親が閉じる）。
  onSave: (input: PlatingInput, id: number | null) => Promise<string | null>;
  onCancel: () => void;
}

type FormState = {
  project_name: string; content: string; galvanizer: string;
  dropoff_date: string; dropoff_cert: string; pickup_date: string; pickup_cert: string;
  pickup_to: string; vehicle: string; note: string;
};

function initForm(p?: Plating | null): FormState {
  return {
    project_name: p?.project_name ?? '', content: p?.content ?? '', galvanizer: p?.galvanizer ?? '',
    dropoff_date: p?.dropoff_date ?? '', dropoff_cert: p?.dropoff_cert ?? '',
    pickup_date: p?.pickup_date ?? '', pickup_cert: p?.pickup_cert ?? '',
    pickup_to: p?.pickup_to ?? '', vehicle: p?.vehicle ?? '', note: p?.note ?? '',
  };
}

function FormRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-medium text-gray-600 mb-1">{label}</label>
      {children}
    </div>
  );
}

export default function PlatingForm({ initial, projects = [], galvanizers = [], pickupTos = [], onSave, onCancel }: Props) {
  const [form, setForm] = useState<FormState>(() => initForm(initial));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (k: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm(f => ({ ...f, [k]: e.target.value }));

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const input = coercePlatingInput(form as unknown as Record<string, unknown>);
    const err = validatePlatingInput(input);
    if (err) { setError(err); return; }
    setSaving(true);
    setError('');
    try {
      const msg = await onSave(input, initial?.id ?? null);
      if (msg) setError(msg);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onCancel} />
      <div className="relative bg-white rounded-t-2xl md:rounded-2xl w-full md:max-w-lg animate-slide-up max-h-[95vh] md:max-h-[90vh] flex flex-col md:shadow-2xl">
        <div className="flex items-center justify-between p-4 border-b sticky top-0 bg-white rounded-t-2xl">
          <h2 className="font-bold text-gray-800 text-lg inline-flex items-center gap-2">
            <Icon name={initial?.id ? 'edit' : 'plus'} size={18} />
            {initial?.id ? 'めっき予定を編集' : 'めっき予定を追加'}
          </h2>
          <button onClick={onCancel} aria-label="閉じる" className="text-gray-400 hover:text-gray-600 w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 text-xl font-bold">×</button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto p-4 space-y-3 flex-1">
          <FormRow label="物件名（必須）">
            <input list="plating-projects" type="text" value={form.project_name} onChange={set('project_name')} placeholder="物件名を入力または選択" className="input" />
            <datalist id="plating-projects">{projects.map(p => <option key={p} value={p} />)}</datalist>
          </FormRow>

          <FormRow label="部材・内容">
            <input type="text" value={form.content} onChange={set('content')} placeholder="柱・梁・ブレース 等" className="input" />
          </FormRow>

          <FormRow label="めっき業者">
            <input list="plating-galvanizers" type="text" value={form.galvanizer} onChange={set('galvanizer')} placeholder="業者名を入力または選択" className="input" />
            <datalist id="plating-galvanizers">{galvanizers.map(g => <option key={g} value={g} />)}</datalist>
          </FormRow>

          <div className="grid grid-cols-[1fr_auto] gap-2">
            <FormRow label="持込日">
              <input type="date" value={form.dropoff_date} onChange={set('dropoff_date')} className="input" />
            </FormRow>
            <FormRow label="持込確度">
              <select value={form.dropoff_cert} onChange={set('dropoff_cert')} className="input">
                {CERTS.map(c => <option key={c || 'none'} value={c}>{c || '—'}</option>)}
              </select>
            </FormRow>
          </div>

          <div className="grid grid-cols-[1fr_auto] gap-2">
            <FormRow label="引取日">
              <input type="date" value={form.pickup_date} onChange={set('pickup_date')} className="input" />
            </FormRow>
            <FormRow label="引取確度">
              <select value={form.pickup_cert} onChange={set('pickup_cert')} className="input">
                {CERTS.map(c => <option key={c || 'none'} value={c}>{c || '—'}</option>)}
              </select>
            </FormRow>
          </div>
          <p className="text-xs text-gray-400 -mt-1">※ 持込日・引取日は、どちらか片方だけでも登録できます。</p>

          <FormRow label="引取先">
            <input list="plating-pickupto" type="text" value={form.pickup_to} onChange={set('pickup_to')} placeholder="引き取り先を入力または選択" className="input" />
            <datalist id="plating-pickupto">{pickupTos.map(v => <option key={v} value={v} />)}</datalist>
          </FormRow>

          <FormRow label="車両・台数">
            <input type="text" value={form.vehicle} onChange={set('vehicle')} placeholder="4t車 1台 等" className="input" />
          </FormRow>

          <FormRow label="備考">
            <textarea value={form.note} onChange={set('note')} rows={2} className="input" placeholder="メモ（任意）" />
          </FormRow>

          {error && <div className="text-sm font-medium px-3 py-2 rounded-lg" style={{ background: 'var(--warn-bg)', color: 'var(--warn-tx)' }}>{error}</div>}
        </form>

        <div className="flex gap-2 p-4 border-t bg-white">
          <button onClick={onCancel} className="px-4 py-2 rounded-lg border border-gray-300 text-sm text-gray-700 font-medium">キャンセル</button>
          <button onClick={handleSubmit} disabled={saving} className="ml-auto inline-flex items-center gap-1 px-5 py-2 rounded-lg text-sm text-white font-bold disabled:opacity-50" style={{ background: '#0d2c66' }}>
            {saving ? '保存中...' : <><Icon name="check" size={15} /> 保存</>}
          </button>
        </div>
      </div>
    </div>
  );
}
