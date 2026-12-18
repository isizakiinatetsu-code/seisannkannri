'use client';
import { useState, useEffect } from 'react';
import { Delivery, DeliverySlip } from '@/lib/types';
import { getCategoryColor } from '@/lib/constants';
import { processToScanStyle, compressImage } from '@/lib/scanImage';
import { formatDateTimeJst } from '@/lib/format';
import Icon from '@/components/Icon';
import CheckSheetEditor from '@/components/CheckSheetEditor';
import SlipAnnotator from '@/components/SlipAnnotator';

interface Props {
  delivery: Delivery;
  onClose: () => void;
  onMarkDelivered: (id: number) => void;
  onMarkPartial?: (id: number) => void;
  onRevertDelivered: (id: number) => void;
  onEdit: (delivery: Delivery) => void;
  onSlipUploaded: (id: number, path: string) => void;
  canEdit: boolean;
}

// 左の伝票ビューアのタブ。発注書／納入伝票／荷下ろし写真を切り替える。
type ViewerTab = 'order' | 'receipt' | 'photo';
const VIEWER_TABS: { key: ViewerTab; label: string }[] = [
  { key: 'order', label: '発注書' },
  { key: 'receipt', label: '納入伝票' },
  { key: 'photo', label: '荷下ろし写真' },
];

export default function DeliveryModal({
  delivery,
  onClose,
  onMarkDelivered,
  onMarkPartial,
  onRevertDelivered,
  onEdit,
  onSlipUploaded,
  canEdit,
}: Props) {
  const [slips, setSlips] = useState<DeliverySlip[]>([]);
  const [uploading, setUploading] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [loadingSlips, setLoadingSlips] = useState(true);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [uploadingOrder, setUploadingOrder] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [orderDragOver, setOrderDragOver] = useState(false);
  const [slipDragOver, setSlipDragOver] = useState(false);
  const [photoDragOver, setPhotoDragOver] = useState(false);
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [viewerTab, setViewerTab] = useState<ViewerTab>('receipt');
  const [checkOpen, setCheckOpen] = useState(false);
  // 伝票の原本に書き込み・拡大表示（アプリ内。新しいタブにしない＝戻れる）
  const [annotateSlipId, setAnnotateSlipId] = useState<number | null>(null);
  const color = getCategoryColor(delivery.item);
  // 発注書(PDF)・荷下ろし確認写真・納入伝票は同じ表に入っており、ファイル名の頭で区別する。
  const orders = slips.filter(isOrderFile);
  const photos = slips.filter(isReceiptPhoto);
  const receipts = slips.filter(sl => !isOrderFile(sl) && !isReceiptPhoto(sl));
  const tabCount = (k: ViewerTab) => (k === 'order' ? orders.length : k === 'receipt' ? receipts.length : photos.length);

  useEffect(() => {
    fetch(`/api/deliveries/${delivery.id}/slips`, { cache: 'no-store' })
      .then(r => r.json())
      .then(data => { if (Array.isArray(data)) setSlips(data); })
      .catch(() => {})
      .finally(() => setLoadingSlips(false));
  }, [delivery.id]);

  async function uploadSlips(files: File[]) {
    // 伝票は画像(JPG/PNG/WEBP)とPDFに対応。それ以外は除外する。
    const ok = files.filter(f => /\.(jpe?g|png|webp|pdf)$/i.test(f.name));
    if (ok.length === 0) { alert('対応形式: JPG / PNG / PDF / WEBP'); return; }
    if (ok.length < files.length) alert('対応外のファイルは添付できないため外しました');
    setUploading(true);
    try {
      for (const file of ok) {
        setScanning(true);
        const processedFile = await processToScanStyle(file);
        setScanning(false);
        const fd = new FormData();
        fd.append('file', processedFile);
        const res = await fetch(`/api/deliveries/${delivery.id}/slips`, { method: 'POST', body: fd });
        const data = await res.json().catch(() => ({}));
        if (data.id) {
          setSlips(prev => [...prev, data]);
          onSlipUploaded(delivery.id, data.slip_image_path);
        } else {
          alert(data.error ?? 'アップロードに失敗しました');
          break;
        }
      }
    } catch {
      alert('アップロードに失敗しました。通信環境を確認するか、別の画像でお試しください。');
    } finally {
      setUploading(false);
      setScanning(false);
    }
  }
  function handleSlipUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length) uploadSlips(files);
  }
  function handleSlipDrop(e: React.DragEvent) {
    e.preventDefault();
    setSlipDragOver(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length) uploadSlips(files);
  }

  async function uploadOrderFiles(files: File[]) {
    const pdfs = files.filter(f => /\.pdf$/i.test(f.name));
    if (pdfs.length === 0) { alert('発注書はPDFを選んでください'); return; }
    if (pdfs.length < files.length) alert('PDF以外のファイルは添付できないため外しました');
    setUploadingOrder(true);
    try {
      for (const file of pdfs) {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('kind', 'order');
        const res = await fetch(`/api/deliveries/${delivery.id}/slips`, { method: 'POST', body: fd });
        const data = await res.json().catch(() => ({}));
        if (data.id) setSlips(prev => [...prev, data]);
        else { alert(data.error ?? 'アップロードに失敗しました'); break; }
      }
    } catch {
      alert('アップロードに失敗しました。通信環境を確認してください。');
    } finally {
      setUploadingOrder(false);
    }
  }
  function handleOrderUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length) uploadOrderFiles(files);
  }
  function handleOrderDrop(e: React.DragEvent) {
    e.preventDefault();
    setOrderDragOver(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length) uploadOrderFiles(files);
  }

  // 荷下ろし確認写真（荷受けの証拠。グレード審査用）。
  // 伝票と違いスキャン加工はせず、現物の写真をそのまま軽量化して保存する。画像のみ。
  async function uploadPhotos(files: File[]) {
    const imgs = files.filter(f => /\.(jpe?g|png|webp)$/i.test(f.name));
    if (imgs.length === 0) { alert('写真（JPG / PNG / WEBP）を選んでください'); return; }
    if (imgs.length < files.length) alert('画像以外は添付できないため外しました');
    setUploadingPhoto(true);
    try {
      for (const file of imgs) {
        const processed = await compressImage(file);
        const fd = new FormData();
        fd.append('file', processed);
        fd.append('kind', 'receipt');
        const res = await fetch(`/api/deliveries/${delivery.id}/slips`, { method: 'POST', body: fd });
        const data = await res.json().catch(() => ({}));
        if (data.id) setSlips(prev => [...prev, data]);
        else { alert(data.error ?? 'アップロードに失敗しました'); break; }
      }
    } catch {
      alert('アップロードに失敗しました。通信環境を確認するか、別の写真でお試しください。');
    } finally {
      setUploadingPhoto(false);
    }
  }
  function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length) uploadPhotos(files);
  }
  function handlePhotoDrop(e: React.DragEvent) {
    e.preventDefault();
    setPhotoDragOver(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length) uploadPhotos(files);
  }

  async function handleDownloadPdf() {
    // PDFの伝票は画像として埋め込めないので、画像の伝票だけをまとめる
    const images = receipts.filter(sl => !isPdfFile(sl));
    if (images.length === 0) { alert('画像の伝票がありません（PDFの伝票はそのまま開いて保存してください）'); return; }
    setGeneratingPdf(true);
    try {
      const { jsPDF } = await import('jspdf');

      // 遅い部分（画像のダウンロード＋サイズ取得）は全枚数まとめて並列で行う。
      // 以前は1枚ずつ順番に読み込んでいたため、枚数が多いと非常に遅かった。
      const loaded = await Promise.all(
        images.map(async slip => {
          const dataUrl = await imageUrlToDataUrl(slip.slip_image_path);
          const { width, height } = await getImageSize(dataUrl);
          return { dataUrl, width, height };
        }),
      );

      const doc = new jsPDF({ unit: 'mm', format: 'a4' });
      const pageW = doc.internal.pageSize.getWidth();
      const pageH = doc.internal.pageSize.getHeight();

      // PDFの組み立て自体は速いので、読み込み済みデータから順に並べる。
      loaded.forEach((img, i) => {
        if (i > 0) doc.addPage();
        const margin = 10;
        const maxW = pageW - margin * 2;
        const maxH = pageH - margin * 2 - 10;
        const ratio = Math.min(maxW / img.width, maxH / img.height);
        const w = img.width * ratio;
        const h = img.height * ratio;
        const x = (pageW - w) / 2;
        doc.setFontSize(11);
        doc.text(`${delivery.project_name} / ${delivery.item}（伝票 ${i + 1}/${loaded.length}）`, margin, 8);
        doc.addImage(img.dataUrl, 'JPEG', x, margin + 4, w, h);
      });

      doc.save(`納入伝票_${delivery.project_name}_${delivery.delivery_date}.pdf`);
    } catch (e) {
      console.error(e);
      alert('PDFの生成に失敗しました');
    } finally {
      setGeneratingPdf(false);
    }
  }

  async function handleDeleteSlip(slipId: number, label = 'この伝票') {
    if (!confirm(`${label}を削除しますか？`)) return;
    const res = await fetch(`/api/slips/${slipId}`, { method: 'DELETE' });
    if (res.ok) {
      setSlips(prev => prev.filter(s => s.id !== slipId));
    } else {
      alert('削除に失敗しました');
    }
  }

  // 左ビューア：発注書アップロード欄
  const orderDropzone = (
    <label
      onDragOver={e => { e.preventDefault(); setOrderDragOver(true); }}
      onDragLeave={() => setOrderDragOver(false)}
      onDrop={handleOrderDrop}
      className={`border-2 border-dashed rounded-lg p-4 flex flex-col items-center justify-center gap-1 cursor-pointer bg-white transition-colors ${orderDragOver ? 'border-blue-500 bg-blue-50' : 'border-gray-300 hover:border-blue-400'}`}
    >
      <Icon name={uploadingOrder ? 'spinner' : orderDragOver ? 'download' : 'paperclip'} size={22} className={uploadingOrder ? 'animate-spin text-gray-400' : 'text-gray-400'} />
      <span className="text-sm text-gray-600">
        {uploadingOrder ? 'アップロード中...' : orderDragOver ? 'ここにドロップ' : orders.length > 0 ? '発注書を追加 (PDF)' : '発注書を添付 (PDF)'}
      </span>
      <span className="text-xs text-gray-400">タップで選択、またはPDFをここにドラッグ＆ドロップ</span>
      <input type="file" accept=".pdf,application/pdf" multiple className="hidden" onChange={handleOrderUpload} disabled={uploadingOrder} />
    </label>
  );

  // 左ビューア：納入伝票アップロード欄
  const slipDropzone = (
    <label
      onDragOver={e => { e.preventDefault(); setSlipDragOver(true); }}
      onDragLeave={() => setSlipDragOver(false)}
      onDrop={handleSlipDrop}
      className={`border-2 border-dashed rounded-lg p-4 flex flex-col items-center gap-1 cursor-pointer bg-white transition-colors ${slipDragOver ? 'border-blue-500 bg-blue-50' : 'border-gray-300 hover:border-blue-400'}`}
    >
      <Icon name={uploading ? 'spinner' : slipDragOver ? 'download' : 'paperclip'} size={22} className={uploading ? 'animate-spin text-gray-400' : 'text-gray-400'} />
      <span className="text-sm text-gray-600">
        {scanning ? 'スキャン処理中...' : uploading ? 'アップロード中...' : slipDragOver ? 'ここにドロップ' : receipts.length > 0 ? '伝票を追加 (JPG/PNG/PDF)' : '伝票を添付 (JPG/PNG/PDF)'}
      </span>
      <span className="text-xs text-gray-400">タップで選択、または画像・PDFをここにドラッグ＆ドロップ</span>
      <input type="file" accept=".jpg,.jpeg,.png,.pdf,.webp" multiple className="hidden" onChange={handleSlipUpload} disabled={uploading} />
    </label>
  );

  // 左ビューア：荷下ろし写真アップロード欄（カメラ＝1枚ずつ / ギャラリー＝複数まとめて）
  const photoDropzone = (
    <div className="flex flex-col gap-2">
      <label
        onDragOver={e => { e.preventDefault(); setPhotoDragOver(true); }}
        onDragLeave={() => setPhotoDragOver(false)}
        onDrop={handlePhotoDrop}
        className={`border-2 border-dashed rounded-lg p-4 flex flex-col items-center justify-center gap-1 cursor-pointer bg-white transition-colors ${photoDragOver ? 'border-blue-500 bg-blue-50' : 'border-gray-300 hover:border-blue-400'}`}
      >
        <Icon name={uploadingPhoto ? 'spinner' : photoDragOver ? 'download' : 'camera'} size={22} className={uploadingPhoto ? 'animate-spin text-gray-400' : 'text-gray-400'} />
        <span className="text-sm text-gray-600">
          {uploadingPhoto ? 'アップロード中...' : photoDragOver ? 'ここにドロップ' : photos.length > 0 ? '写真を追加（カメラで撮影）' : '写真を撮る（荷受けの証拠）'}
        </span>
        <span className="text-xs text-gray-400">タップでカメラが起動。何枚でも追加できます</span>
        <input type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={handlePhotoUpload} disabled={uploadingPhoto} />
      </label>
      <label className="text-xs font-bold text-blue-600 hover:underline cursor-pointer text-center py-1">
        🖼 ファイル／ギャラリーから選ぶ（複数まとめてOK）
        <input type="file" accept="image/*" multiple className="hidden" onChange={handlePhotoUpload} disabled={uploadingPhoto} />
      </label>
    </div>
  );

  return (
    <>
    <div className="fixed inset-0 z-50 flex bg-black/50" onClick={onClose}>
      <div
        onClick={e => e.stopPropagation()}
        className="relative m-auto bg-white w-full h-full md:h-[88vh] md:max-w-5xl md:rounded-xl overflow-hidden flex flex-col md:flex-row md:shadow-2xl"
      >
        {/* 左：伝票ビューア（発注書 / 納入伝票 / 荷下ろし写真） */}
        <div className="flex flex-col min-h-0 h-[44vh] md:h-auto md:flex-[1.4] border-b md:border-b-0 md:border-r border-gray-200 bg-gray-50">
          {/* タブ */}
          <div className="flex-shrink-0 flex bg-white border-b border-gray-200">
            {VIEWER_TABS.map(t => {
              const active = viewerTab === t.key;
              const n = tabCount(t.key);
              return (
                <button
                  key={t.key}
                  onClick={() => { setViewerTab(t.key); setPreviewId(null); }}
                  className="relative flex-1 px-2 py-3 text-xs font-bold whitespace-nowrap"
                  style={{ color: active ? 'var(--navy)' : 'var(--t3)' }}
                >
                  {t.label}{n > 0 && ` (${n})`}
                  {active && <span className="absolute left-0 right-0 bottom-0 h-0.5" style={{ background: 'var(--accent-blue)' }} />}
                </button>
              );
            })}
          </div>

          {/* 本体 */}
          <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2">
            {loadingSlips ? (
              <div className="text-sm text-gray-400 text-center py-8 flex flex-col items-center gap-2">
                <Icon name="spinner" size={28} className="animate-spin text-gray-300" />
                読み込み中...
              </div>
            ) : viewerTab === 'order' ? (
              <>
                <p className="text-xs text-gray-400">納入内容の確認用（PDF）</p>
                {orders.length === 0 && !canEdit && <ViewerEmpty text="発注書はありません" />}
                {orders.map((o, i) => (
                  <AttachmentCard
                    key={o.id}
                    slip={o}
                    index={i}
                    label="発注書"
                    canEdit={canEdit}
                    isOpen={previewId === o.id}
                    onToggle={() => setPreviewId(previewId === o.id ? null : o.id)}
                    onDelete={() => handleDeleteSlip(o.id, 'この発注書')}
                    onOpen={setAnnotateSlipId}
                    openLabel="開く"
                  />
                ))}
                {canEdit && orderDropzone}
              </>
            ) : viewerTab === 'receipt' ? (
              <>
                <div className="flex items-center justify-between">
                  <p className="text-xs text-gray-400">荷受けした伝票</p>
                  {receipts.some(sl => !isPdfFile(sl)) && (
                    <button
                      onClick={handleDownloadPdf}
                      disabled={generatingPdf}
                      className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50 disabled:opacity-50"
                    >
                      <Icon name="document" size={13} /> {generatingPdf ? '生成中...' : 'PDFで保存'}
                    </button>
                  )}
                </div>
                {receipts.length === 0 && !canEdit && <ViewerEmpty text="納入伝票はありません" />}
                {receipts.map((slip, i) => (
                  <AttachmentCard
                    key={slip.id}
                    slip={slip}
                    index={i}
                    label="伝票"
                    canEdit={canEdit}
                    isOpen={previewId === slip.id}
                    onToggle={() => setPreviewId(previewId === slip.id ? null : slip.id)}
                    onDelete={() => handleDeleteSlip(slip.id)}
                    onOpen={setAnnotateSlipId}
                    openLabel="書き込み"
                  />
                ))}
                {canEdit && slipDropzone}
              </>
            ) : (
              <>
                <p className="text-xs text-gray-400">荷受けの証拠（グレード審査用）</p>
                {photos.length === 0 && !canEdit && <ViewerEmpty text="荷下ろし写真はありません" />}
                {photos.map((p, i) => (
                  <AttachmentCard
                    key={p.id}
                    slip={p}
                    index={i}
                    label="写真"
                    canEdit={canEdit}
                    isOpen={previewId === p.id}
                    onToggle={() => setPreviewId(previewId === p.id ? null : p.id)}
                    onDelete={() => handleDeleteSlip(p.id, 'この写真')}
                    onOpen={setAnnotateSlipId}
                    openLabel="開く"
                  />
                ))}
                {canEdit && photoDropzone}
              </>
            )}
          </div>
        </div>

        {/* 右：詳細ドロワー */}
        <div className="flex flex-col min-h-0 flex-1 md:w-[360px] md:flex-none bg-white">
          {/* 紺ヘッダー */}
          <div className="flex-shrink-0 flex items-center justify-between px-4 py-3 text-white" style={{ background: 'var(--navy)' }}>
            <h2 className="font-bold text-sm">納入予定詳細</h2>
            <button onClick={onClose} aria-label="閉じる" className="text-white/70 hover:text-white w-8 h-8 flex items-center justify-center rounded-full hover:bg-white/10">
              <Icon name="close" size={20} />
            </button>
          </div>

          {/* 項目 */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            <Row label="物件名">
              <span className="font-bold text-gray-900">{delivery.project_name}</span>
            </Row>
            <Row label="品目">
              <span className="px-2 py-0.5 rounded-full text-white text-sm font-medium" style={{ background: color }}>
                {delivery.item}
              </span>
            </Row>
            {delivery.specification && (
              <Row label="内容・規格">
                <span className="text-gray-700">{delivery.specification}</span>
              </Row>
            )}
            <Row label="業者名">
              <span className="text-gray-700">{delivery.vendor}</span>
            </Row>
            <Row label="降し場所">
              <span className="text-gray-700">{delivery.unload_location}</span>
            </Row>
            {delivery.unloaded_by && (
              <Row label="荷下ろし者">
                <span className="text-gray-700">{delivery.unloaded_by}</span>
              </Row>
            )}
            {delivery.storage_location && (
              <Row label="保管場所">
                <span className="text-gray-700">{delivery.storage_location}</span>
              </Row>
            )}
            <Row label="日程">
              <span className="flex items-center gap-1.5 text-gray-700">
                <Icon name="calendar" size={14} className="text-gray-400" />
                {delivery.delivery_date}
              </span>
            </Row>
            <Row label="時間帯">
              <span className="flex items-center gap-1.5 text-gray-700">
                <Icon name="clock" size={14} className="text-gray-400" />
                {delivery.delivery_time ?? '未定'}
              </span>
            </Row>
            {delivery.quantity && (
              <Row label="数量">
                <span className="text-gray-700">{delivery.quantity} {delivery.unit ?? ''}</span>
              </Row>
            )}
            {delivery.order_number && (
              <Row label="発注番号">
                <span className="text-gray-700 font-mono text-sm">{delivery.order_number}</span>
              </Row>
            )}
            {delivery.notes && (
              <Row label="備考">
                <span className="text-gray-700">{delivery.notes}</span>
              </Row>
            )}
            <Row label="ステータス">
              <span className="flex items-center gap-2 flex-wrap">
                <StatusBadge status={delivery.status} />
                {delivery.status !== '納入済み' && delivery.is_partial && (
                  <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full font-bold" style={{ background: 'var(--late-bg)', color: 'var(--late-tx)' }}>
                    <Icon name="warning" size={11} /> 一部納入（全納ではありません）
                  </span>
                )}
              </span>
            </Row>
            {delivery.status === '納入済み' && delivery.delivered_at && (
              <Row label="納入確認時刻">
                <span className="text-sm text-gray-600">{formatDateTimeJst(delivery.delivered_at)}</span>
              </Row>
            )}
            <Row label="追加者">
              {delivery.created_by
                ? <span className="inline-flex items-center gap-1.5 text-gray-700"><Icon name="user" size={14} className="text-gray-400" /> {delivery.created_by}</span>
                : <span className="text-gray-400">未登録（「編集する」から設定できます）</span>}
            </Row>
            <div className="pt-2">
              <button
                onClick={() => setCheckOpen(true)}
                className="w-full py-3 rounded-lg font-bold text-base inline-flex items-center justify-center gap-2 border-2"
                style={{ borderColor: 'var(--navy)', color: 'var(--navy)' }}
              >
                <Icon name="edit" size={16} /> 入荷チェックシート（手書き）
              </button>
            </div>
          </div>

          {/* 操作（下部固定） */}
          {canEdit && (
            <div className="flex-shrink-0 p-3 space-y-2 border-t bg-white">
              {delivery.status !== '納入済み' ? (
                <>
                  <button
                    onClick={() => { onMarkDelivered(delivery.id); onClose(); }}
                    className="w-full py-3 rounded-lg text-white font-bold text-base inline-flex items-center justify-center gap-2"
                    style={{ background: 'var(--success)' }}
                  >
                    <Icon name="check" size={18} /> 納入済みにする
                  </button>
                  {onMarkPartial && !delivery.is_partial && (
                    <button
                      onClick={() => { onMarkPartial(delivery.id); onClose(); }}
                      className="w-full py-3 rounded-lg font-bold text-base inline-flex items-center justify-center gap-2 border-2"
                      style={{ borderColor: 'var(--warn-tx)', color: 'var(--warn-tx)', background: 'var(--warn-bg)' }}
                    >
                      <Icon name="warning" size={18} /> 一部納入にする
                    </button>
                  )}
                  {onMarkPartial && delivery.is_partial && (
                    <button
                      onClick={() => { onRevertDelivered(delivery.id); onClose(); }}
                      className="w-full py-3 rounded-lg font-bold text-base inline-flex items-center justify-center gap-2 border-2"
                      style={{ borderColor: 'var(--line)', color: 'var(--t2)' }}
                    >
                      <Icon name="undo" size={16} /> 「一部納入」を解除して通常の予定に戻す
                    </button>
                  )}
                </>
              ) : (
                <button
                  onClick={() => { if (confirm('納入済みを「予定」に戻しますか？')) { onRevertDelivered(delivery.id); onClose(); } }}
                  className="w-full py-3 rounded-lg font-bold text-base inline-flex items-center justify-center gap-2 border-2"
                  style={{ borderColor: 'var(--line)', color: 'var(--t2)' }}
                >
                  <Icon name="undo" size={16} /> 予定に戻す
                </button>
              )}
              <button
                onClick={() => { onEdit(delivery); onClose(); }}
                className="w-full py-3 rounded-lg font-bold text-base inline-flex items-center justify-center gap-2 border-2"
                style={{ borderColor: 'var(--line)', color: 'var(--t2)' }}
              >
                <Icon name="edit" size={16} /> 編集する
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
    {checkOpen && (
      <CheckSheetEditor
        deliveryId={delivery.id}
        projectName={delivery.project_name}
        deliveryDate={delivery.delivery_date}
        canEdit={canEdit}
        onClose={() => setCheckOpen(false)}
      />
    )}
    {annotateSlipId != null && (
      <SlipAnnotator
        slipId={annotateSlipId}
        canEdit={canEdit}
        onClose={() => setAnnotateSlipId(null)}
      />
    )}
    </>
  );
}

async function imageUrlToDataUrl(url: string): Promise<string> {
  const res = await fetch(url);
  const blob = await res.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function getImageSize(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.width, height: img.height });
    img.onerror = () => reject(new Error('画像を読み込めませんでした')); // 無いと「生成中...」のまま止まる
    img.src = dataUrl;
  });
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 items-start">
      <span className="text-sm text-gray-500 w-24 flex-shrink-0 pt-0.5">{label}</span>
      <div className="flex-1">{children}</div>
    </div>
  );
}

function ViewerEmpty({ text }: { text: string }) {
  return <div className="text-sm text-gray-400 text-center py-8">{text}</div>;
}

function StatusBadge({ status }: { status: string }) {
  const done = status === '納入済み';
  return (
    <span
      className="px-2 py-0.5 rounded-full text-sm font-medium"
      style={done ? { background: '#f3f4f6', color: '#6b7280' } : { background: 'var(--warn-bg)', color: 'var(--warn-tx)' }}
    >
      {status}
    </span>
  );
}

// 添付（発注書・納入伝票・荷下ろし写真）を共通の見た目で表示するカード。
// 画像・PDFのどちらでも「ここで見る」（下にインライン表示）と「開く」（別タブ）に対応。
// スマホでも「ここで見る」を出す（PCのみ制限はしない）。
// ※ スマホのブラウザによってはPDFのインライン表示ができないことがあるため「開く」を併置する。
function AttachmentCard({
  slip, index, label, canEdit, isOpen, onToggle, onDelete, onOpen, openLabel,
}: {
  slip: DeliverySlip;
  index: number;
  label: string;
  canEdit: boolean;
  isOpen: boolean;
  onToggle: () => void;
  onDelete: () => void;
  onOpen: (slipId: number) => void;
  openLabel: string;
}) {
  const url = slip.slip_image_path;
  const pdf = isPdfFile(slip);
  return (
    <div className="bg-white border rounded-lg overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2">
        {pdf ? (
          <Icon name="document" size={20} className="flex-shrink-0 text-gray-500" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt="" className="w-9 h-9 rounded object-cover bg-gray-100 flex-shrink-0" />
        )}
        <span className="flex-1 text-sm font-medium text-gray-800 truncate">{label} {index + 1}</span>
        <button
          onClick={onToggle}
          className="text-xs px-2.5 py-1 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-50 flex-shrink-0"
        >
          {isOpen ? '閉じる' : 'ここで見る'}
        </button>
        <button
          type="button"
          onClick={() => onOpen(slip.id)}
          className="inline-flex items-center gap-1 text-xs font-bold px-3 py-1.5 rounded-lg text-white flex-shrink-0"
          style={{ background: '#0d2c66' }}
        >
          <Icon name="edit" size={13} /> {openLabel}
        </button>
        {canEdit && (
          <button
            onClick={onDelete}
            className="text-gray-400 hover:text-red-500 text-lg leading-none px-1 flex-shrink-0"
            title="削除"
          >
            ×
          </button>
        )}
      </div>
      {isOpen && (
        pdf ? (
          <iframe src={url} title={`${label} ${index + 1}`} className="w-full h-[60vh] border-t" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={url}
            alt={`${label} ${index + 1}`}
            className="w-full max-h-[70vh] object-contain bg-gray-50 border-t"
          />
        )
      )}
    </div>
  );
}

function isOrderFile(sl: DeliverySlip): boolean {
  return /\/order_[^/]*$/.test(sl.slip_image_path);
}
function isReceiptPhoto(sl: DeliverySlip): boolean {
  return /\/recv_[^/]*$/.test(sl.slip_image_path);
}
function isPdfFile(sl: DeliverySlip): boolean {
  return /\.pdf(\?|$)/i.test(sl.slip_image_path);
}
