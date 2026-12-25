'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Icon from '@/components/Icon';
import { countOf, type Filter, type PartTable, type Product } from '@/lib/ifcParts';
import { DONE_COLOR } from '@/lib/ifcPick';
import { formatDateTimeJst } from '@/lib/format';
import { marksOf, matchProgress, pickLedger, type Progress } from '@/lib/progress';
import type { Ledger, LedgerRow } from '@/lib/ledger';

// 【出来高】の帯。製作台帳（Excel）を画面のどこかへドロップすると、製作済みの製品に色が付く。
// 台数は、左上で選んでいる階・種類・工区の中での数。

interface Answer {
  names: string[];
  current: { name: string; rows: LedgerRow[]; file_name: string; updated_by: string | null; updated_at: string } | null;
  all?: Ledger;
}

export default function IfcProgressBar({ project, canEdit, parts, loaded, products, filter, onResult }: {
  project: string; // 物件フォルダ（'' = 全物件共通）
  canEdit: boolean;
  parts: PartTable | null; // 3Dモデルを読み終えるまで null
  loaded: boolean; // 3Dモデルを読み終えた。それでも parts が無いのは、部材の情報が無いモデル
  products: Product[];
  filter: Filter;
  onResult: (p: Progress | null) => void;
}) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [over, setOver] = useState(false);
  const [detail, setDetail] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/ledger?project=${encodeURIComponent(project)}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error);
      setAnswer(data);
    } catch { setError('出来高を読み込めませんでした。通信環境を確認してください'); }
  }, [project]);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { load(); }, [load]);

  const marks = useMemo(() => (parts ? marksOf(parts, products) : null), [parts, products]);
  // 台帳のどの物件かがまだ決まっていなければ、符号の合い方で決める
  const guess = useMemo(() => (marks && answer?.all ? pickLedger(answer.all, marks) : null), [marks, answer]);
  const name = answer?.current?.name ?? guess;
  const rows = answer?.current?.rows ?? (guess ? answer?.all?.[guess] : undefined);
  const result = useMemo(() => (marks && rows ? matchProgress(products, marks, rows) : null), [marks, rows, products]);
  useEffect(() => { onResult(result); }, [result, onResult]);

  const choose = useCallback(async (next: string) => {
    setError('');
    try {
      const res = await fetch('/api/ledger', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ project, name: next }) });
      if (!res.ok) throw new Error();
      await load();
    } catch { setError('物件の対応を保存できませんでした'); }
  }, [project, load]);
  useEffect(() => {
    // 見つけた対応を覚えておく（次からは、この物件の分だけを読めばよい）
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (guess && canEdit) choose(guess);
  }, [guess, canEdit, choose]);

  const upload = useCallback(async (file: File | undefined) => {
    if (!file) return;
    setError(''); setNotice('');
    if (!/\.xls[xm]$/i.test(file.name)) { setError('製作台帳のExcel（.xlsx）を入れてください'); return; }
    setBusy(true);
    try {
      const body = new FormData();
      body.append('file', file);
      const res = await fetch('/api/ledger', { method: 'POST', body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data?.error || '取り込みに失敗しました'); return; }
      const linked = answer?.current?.name, names: string[] = data.names ?? [];
      if (linked && !names.includes(linked)) setError(`この台帳に「${linked}」は載っていません。出来高は前のままです`);
      else setNotice(`取り込みました（${names.length}物件分）`);
      await load();
    } catch { setError('取り込みに失敗しました。通信環境を確認してください'); }
    finally { setBusy(false); }
  }, [load, answer]);

  // 画面のどこへドロップしてもよい
  useEffect(() => {
    if (!canEdit) return;
    const hasFile = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => { if (hasFile(e)) { e.preventDefault(); setOver(true); } };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setOver(false); };
    const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); upload(e.dataTransfer?.files[0]); };
    window.addEventListener('dragover', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [canEdit, upload]);

  const count = useMemo(() => {
    const of = (state: string) => countOf(products.filter((p) => result?.status.get(p.lo)?.state === state), filter);
    return { all: countOf(products, filter), done: of('done'), held: of('held') };
  }, [products, result, filter]);
  const pct = count.all ? Math.floor((count.done / count.all) * 100) : 0;
  const n = (v: number) => v.toLocaleString('ja-JP');
  const problems = result ? result.missing.length + result.over.length : 0;

  return (
    <div className="flex-shrink-0 bg-white border-b px-3 py-2 flex flex-col gap-2 text-sm text-gray-800">
      {over && (
        <div className="fixed inset-0 z-[80] bg-blue-600/10 border-4 border-dashed border-blue-400 flex items-center justify-center pointer-events-none">
          <div className="bg-white rounded-xl shadow-lg px-5 py-3 font-bold text-blue-700">ここにドロップして、出来高を更新</div>
        </div>
      )}
      <div className="flex items-center gap-x-4 gap-y-2 flex-wrap">
        {result && (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="w-3 h-3 rounded-sm" style={{ background: DONE_COLOR }} />
            <span className="font-bold tabular-nums">製作済み {n(count.done)}台／{n(count.all)}台（{pct}%）</span>
            <span className="w-28 h-2 rounded-full bg-gray-200 overflow-hidden"><span className="block h-full" style={{ width: `${pct}%`, background: DONE_COLOR }} /></span>
            {count.held > 0 && <span className="text-xs text-gray-600 tabular-nums">保留中 {n(count.held)}台</span>}
          </div>
        )}
        {loaded && !parts && <span className="text-gray-600">この3Dモデルには部材の情報が無いため、出来高を出せません</span>}
        {parts && answer && !rows && (
          <span className="text-gray-600">
            {!answer.names.length ? (canEdit ? '製作台帳のExcelを、この画面にドロップしてください' : '製作台帳がまだ登録されていません')
              : '台帳のどの物件か分かりませんでした。右の一覧から選んでください'}
          </span>
        )}
        <div className="flex items-center gap-2 flex-wrap sm:ml-auto">
          {canEdit && parts && answer && answer.names.length > 0 && (
            <label className="inline-flex items-center gap-1.5 text-xs text-gray-600">台帳の物件
              <select value={name ?? ''} onChange={(e) => choose(e.target.value)} className="max-w-44 px-2 py-1.5 rounded-lg border border-gray-300 bg-white text-sm text-gray-800">
                {!name && <option value="">選んでください</option>}
                {answer.names.map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            </label>
          )}
          {result && (
            <button onClick={() => setDetail(!detail)} aria-expanded={detail} className={`px-2.5 py-1.5 rounded-lg border text-xs ${problems ? 'border-amber-400 bg-amber-50 text-amber-900 font-bold' : 'border-gray-300 text-gray-700'}`}>
              {problems ? `合わない符号 ${problems}件` : '照合の内容'}
            </button>
          )}
          {canEdit && (
            <label className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-white font-bold cursor-pointer" style={{ background: '#0d2c66' }}>
              <Icon name={busy ? 'spinner' : 'paperclip'} size={15} className={busy ? 'animate-spin' : ''} /> {busy ? '取り込み中...' : '製作台帳を入れる'}
              <input type="file" accept=".xlsx,.xlsm" className="hidden" disabled={busy} onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
          )}
        </div>
      </div>
      {error ? <div className="text-xs text-red-600">{error}</div> : notice && <div className="text-xs text-gray-600">{notice}</div>}
      {detail && result && (
        <div className="max-h-48 overflow-y-auto text-xs text-gray-700 grid gap-3 sm:grid-cols-3">
          <Section title={`IFCに無い符号（${result.missing.length}件）`} rows={result.missing.map((x) => `${x.mark}　${x.work} ${x.n}台`)} />
          <Section title={`IFCより台数が多い符号（${result.over.length}件）`} rows={result.over.map((x) => `${x.mark}　台帳 ${x.made}台／IFC ${x.inIfc}台`)} />
          <Section title="製品として数えていない行（部品・途中の工程）" rows={result.parts.map(([k, v]) => `${k}　${v}行`)} />
          {answer?.current && <p className="sm:col-span-3 text-gray-500">{answer.current.file_name}（{formatDateTimeJst(answer.current.updated_at)}{answer.current.updated_by && `・${answer.current.updated_by}`}）</p>}
        </div>
      )}
    </div>
  );
}

function Section({ title, rows }: { title: string; rows: string[] }) {
  return (
    <div>
      <div className="font-bold mb-1">{title}</div>
      {rows.length ? <ul className="leading-5">{rows.map((r) => <li key={r} className="break-all">{r}</li>)}</ul> : <span className="text-gray-500">なし</span>}
    </div>
  );
}
