'use client';
import { useState } from 'react';
import { Delivery } from '@/lib/types';
import { ITEM_CATEGORIES, UNLOADER_NAMES } from '@/lib/constants';
import { normalizeName, normalizeUnloadLocation } from '@/lib/textNormalize';
import Icon from '@/components/Icon';

const TIME_OPTIONS = [
  '午前中', '午後', '9:00', '10:00', '11:00', '12:00',
  '13:00', '14:00', '15:00', '16:00', '17:00',
];

const NEW_VENDOR = '__new_vendor__'; // 業者名と重ならない値

// 今日の日付を「ローカル時刻」で YYYY-MM-DD にする。
// new Date().toISOString() はUTC変換のため、日本の朝(0〜9時)は前日になってしまう。
function todayLocalYmd() {
  const d = new Date();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mo}-${da}`;
}

interface Props {
  initial?: Partial<Delivery>;
  defaultDate?: string;
  // orderFiles: 新規追加時に選んだ発注書PDF（登録後にその予定へ添付する）
  onSave: (data: Partial<Delivery>, orderFiles?: File[]) => void | Promise<void>;
  onCancel: () => void;
  onDelete?: (id: number) => void;
  vendors?: string[];
  projects?: string[];
  unloadLocations?: string[];
}

export default function DeliveryForm({ initial, defaultDate, onSave, onCancel, onDelete, vendors = [], projects = [], unloadLocations = [] }: Props) {
  const [form, setForm] = useState({
    delivery_date: initial?.delivery_date ?? defaultDate ?? todayLocalYmd(),
    delivery_time: initial?.delivery_time ?? '',
    created_by: initial?.created_by ?? '',
    project_name: initial?.project_name ?? '',
    item: initial?.item ?? '',
    specification: initial?.specification ?? '',
    vendor: normalizeName(initial?.vendor), // 選択肢と同じ表記にそろえる
    is_postal: (initial?.notes?.startsWith('[配送]') || initial?.notes?.startsWith('[郵送]')) ?? false,
    unload_location: normalizeUnloadLocation(initial?.unload_location) || '',
    storage_location: initial?.storage_location ?? '',
    quantity: initial?.quantity?.toString() ?? '',
    unit: initial?.unit ?? '',
    order_number: initial?.order_number ?? '',
    notes: (initial?.notes?.startsWith('[配送] ') || initial?.notes?.startsWith('[郵送] ')) ? initial.notes.slice(5) : (initial?.notes ?? ''),
    unloaded_by: initial?.unloaded_by ?? '',
  });

  const set = (key: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm(f => ({ ...f, [key]: e.target.value }));

  // 一覧に無い業者名を手で入力するモード
  const [newVendor, setNewVendor] = useState(false);

  const setPostal = (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm(f => ({ ...f, is_postal: e.target.checked }));

  // 発注書PDF（新規追加のときだけ選べる。編集時は予定詳細の「発注書」欄から追加する）
  const isNew = !initial?.id;
  const [orderFiles, setOrderFiles] = useState<File[]>([]);
  const [orderDragOver, setOrderDragOver] = useState(false);
  function addOrderFiles(picked: File[]) {
    const pdfs = picked.filter(f => /\.pdf$/i.test(f.name));
    if (pdfs.length < picked.length) alert('発注書はPDFだけ添付できます（PDF以外は外しました）');
    if (pdfs.length) setOrderFiles(prev => [...prev, ...pdfs]);
  }
  function pickOrderFiles(e: React.ChangeEvent<HTMLInputElement>) {
    addOrderFiles(Array.from(e.target.files ?? []));
    e.target.value = '';
  }
  function dropOrderFiles(e: React.DragEvent) {
    e.preventDefault();
    setOrderDragOver(false);
    addOrderFiles(Array.from(e.dataTransfer.files ?? []));
  }

  // 二度押し防止（通信が遅いと連打で同じ予定が2件できてしまうため）
  const [saving, setSaving] = useState(false);
  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      // 必須入力チェックは廃止（未入力でもそのまま登録できる）。
      // ただし納入予定日だけは日付型のため、空なら今日を補う（DBの日付型が空文字を受け付けないため）。
      const notesValue = form.is_postal
        ? `[配送] ${form.notes}`.trimEnd()
        : form.notes || null;
      await onSave({
        delivery_date: form.delivery_date || todayLocalYmd(),
        delivery_time: form.delivery_time || null,
        project_name: form.project_name,
        item: form.item,
        specification: form.specification || null,
        vendor: form.vendor,
        unload_location: form.unload_location,
        storage_location: form.storage_location || null,
        quantity: form.quantity ? parseFloat(form.quantity) : null,
        unit: form.unit || null,
        order_number: form.order_number || null,
        notes: notesValue,
        created_by: form.created_by,
        unloaded_by: form.unloaded_by || null,
      }, isNew ? orderFiles : undefined);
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
            {initial?.id ? '予定を編集' : '納入予定を追加'}
          </h2>
          <button onClick={onCancel} className="text-gray-400 hover:text-gray-600 w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100 text-xl font-bold">×</button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto p-4 space-y-3 flex-1">
          {/* 追加者を最上部に・目立たせる（誰が登録したかを最初に選んでもらう） */}
          <div className="rounded-lg border-2 p-3" style={{ borderColor: '#93c5fd', background: '#eff6ff' }}>
            <label className="flex items-center gap-1.5 text-sm font-bold mb-1" style={{ color: '#1e40af' }}>
              <Icon name="user" size={15} /> 追加者（あなたの部署を選択）
            </label>
            <p className="text-xs text-gray-600 mb-2">誰が登録したかを記録します（任意）。</p>
            <select value={form.created_by} onChange={set('created_by')} className="input" style={{ background: '#fff', fontWeight: 700 }}>
              <option value="">▼ 選択してください</option>
              <option value="購買課">購買課</option>
              <option value="総務部">総務部</option>
            </select>
          </div>

          <FormRow label="　 納入予定日">
            <input type="date" value={form.delivery_date} onChange={set('delivery_date')} className="input" />
          </FormRow>

          <FormRow label="　 納入予定時刻">
            <select value={form.delivery_time} onChange={set('delivery_time')} className="input">
              <option value="">未定</option>
              {TIME_OPTIONS.map(t => <option key={t} value={t}>{t}</option>)}
              <UnlistedOption value={form.delivery_time} list={TIME_OPTIONS} />
            </select>
          </FormRow>

          <FormRow label="　 物件名">
            <input list="project-list" type="text" value={form.project_name} onChange={set('project_name')} placeholder="物件名を入力または選択" className="input" />
            <datalist id="project-list">
              {projects.map(p => <option key={p} value={p} />)}
            </datalist>
          </FormRow>

          <FormRow label="　 品目">
            <select value={form.item} onChange={set('item')} className="input">
              <option value="">品目を選択...</option>
              {ITEM_CATEGORIES.map(c => (
                <option key={c} value={c}>{c}</option>
              ))}
              <UnlistedOption value={form.item} list={ITEM_CATEGORIES} />
            </select>
          </FormRow>

          <FormRow label="　 内容・規格">
            <input type="text" value={form.specification} onChange={set('specification')} placeholder="H-500x200 等" className="input" />
          </FormRow>

          <FormRow label="　 業者名">
            {newVendor ? (
              <div className="flex gap-2">
                <input type="text" autoFocus value={form.vendor} onChange={set('vendor')} placeholder="新しい業者名を入力" aria-label="新しい業者名" className="input" />
                <button type="button" onClick={() => setNewVendor(false)} className="flex-shrink-0 px-3 rounded-lg border border-gray-300 text-sm text-gray-700 whitespace-nowrap">一覧から選ぶ</button>
              </div>
            ) : (
              <select
                value={form.vendor}
                onChange={e => {
                  if (e.target.value !== NEW_VENDOR) { set('vendor')(e); return; }
                  setForm(f => ({ ...f, vendor: '' }));
                  setNewVendor(true);
                }}
                className="input"
              >
                <option value="">業者名を選択...</option>
                <option value={NEW_VENDOR}>＋ 新しい業者名を入力</option>
                {vendors.filter(v => v !== 'その他').map(v => <option key={v} value={v}>{v}</option>)}
                <UnlistedOption value={form.vendor} list={[...vendors, 'その他']} />
                <option value="その他">その他</option>
              </select>
            )}
          </FormRow>

          <div className="flex items-center gap-3 py-2">
            <label className="text-xs font-medium text-gray-600">配送</label>
            <label className="relative inline-flex items-center cursor-pointer">
              <input type="checkbox" checked={form.is_postal} onChange={setPostal} className="sr-only peer" />
              <div className="w-10 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:bg-blue-600 transition-colors after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:translate-x-4" />
            </label>
          </div>

          <FormRow label="　 降し場所">
            <select value={form.unload_location} onChange={set('unload_location')} className="input">
              <option value="">場所を選択...</option>
              {unloadLocations.map(l => (
                <option key={l} value={l}>{l}</option>
              ))}
              <UnlistedOption value={form.unload_location} list={[...unloadLocations, 'その他']} />
              <option value="その他">その他</option>
            </select>
          </FormRow>

          <FormRow label="　 荷下ろし者">
            <select value={form.unloaded_by} onChange={set('unloaded_by')} className="input">
              <option value="">（未設定）</option>
              {UNLOADER_NAMES.map(n => <option key={n} value={n}>{n}</option>)}
              <UnlistedOption value={form.unloaded_by} list={UNLOADER_NAMES} />
            </select>
          </FormRow>

          <FormRow label="　 備考">
            <textarea
              value={form.notes}
              onChange={set('notes')}
              rows={3}
              placeholder="連絡事項・分納の内容など（任意）"
              className="input resize-y"
            />
          </FormRow>

          {isNew && (
            <FormRow label="　 発注書">
              <div className="space-y-2">
                {orderFiles.map((f, i) => (
                  <div key={i} className="flex items-center gap-2 px-3 py-2 rounded-lg border border-blue-100 bg-blue-50/40 text-sm">
                    <Icon name="document" size={16} className="flex-shrink-0 text-gray-500" />
                    <span className="flex-1 truncate text-gray-700">{f.name}</span>
                    <button type="button" onClick={() => setOrderFiles(prev => prev.filter((_, k) => k !== i))}
                      className="text-gray-400 hover:text-red-500 text-lg leading-none px-1" title="外す">×</button>
                  </div>
                ))}
                <label
                  onDragOver={e => { e.preventDefault(); setOrderDragOver(true); }}
                  onDragLeave={() => setOrderDragOver(false)}
                  onDrop={dropOrderFiles}
                  className={`border-2 border-dashed rounded-lg p-3 flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${orderDragOver ? 'border-blue-500 bg-blue-50' : 'border-gray-300 hover:border-blue-400'}`}
                >
                  <Icon name={orderDragOver ? 'download' : 'paperclip'} size={20} className="text-gray-400" />
                  <span className="text-sm text-blue-900/80">{orderDragOver ? 'ここにドロップ' : orderFiles.length ? '発注書を追加 (PDF)' : '発注書を添付 (PDF・任意)'}</span>
                  <span className="text-xs text-blue-900/50">タップで選択、またはPDFをここにドラッグ＆ドロップ</span>
                  <input type="file" accept=".pdf,application/pdf" multiple className="hidden" onChange={pickOrderFiles} />
                </label>
              </div>
            </FormRow>
          )}
        </form>

        <div className="p-4 border-t flex gap-2 sticky bottom-0 bg-white">
          <button type="button" onClick={onCancel} className="flex-1 py-3 rounded-lg border border-gray-300 text-gray-700 font-bold">
            キャンセル
          </button>
          <button
            type="submit"
            onClick={handleSubmit}
            disabled={saving}
            className="flex-1 py-3 rounded-lg text-white font-bold disabled:opacity-60"
            style={{ background: '#0d2c66' }}
          >
            {saving ? '保存中…' : initial?.id ? '更新する' : '登録する'}
          </button>
        </div>

        {/* 編集時のみ：重複整理などのための削除（控えめに配置＋二重確認で誤操作を防ぐ） */}
        {initial?.id && onDelete && (
          <div className="px-4 pb-4 -mt-1 text-center">
            <button
              type="button"
              onClick={() => {
                if (confirm('この予定を削除します。よろしいですか？\n※重複した予定の整理などにお使いください。元に戻せません。')) {
                  onDelete(initial.id!);
                }
              }}
              className="text-xs text-red-500 underline hover:text-red-700"
            >
              この予定を削除する
            </button>
          </div>
        )}
      </div>

      <style jsx>{`
        .input {
          width: 100%;
          padding: 8px 12px;
          border: 1px solid #e5e7eb;
          border-radius: 8px;
          font-size: 14px;
          outline: none;
          transition: border-color 0.15s;
        }
        .input:focus {
          border-color: #2563eb;
          box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.15);
        }
      `}</style>
    </div>
  );
}

// 旧表記など、一覧に無い現在の値も選択肢に出す（無いと空欄に見え、登録済みの内容が分からなくなる）
function UnlistedOption({ value, list }: { value: string; list: readonly string[] }) {
  return value && !list.includes(value) ? <option value={value}>{value}</option> : null;
}

function FormRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-medium text-gray-600 mb-1">{label}</label>
      {children}
    </div>
  );
}
