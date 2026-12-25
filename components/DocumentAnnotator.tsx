'use client';
import SheetInk from '@/components/SheetInk';

// 【ファイル】のPDF・写真への書き込み。元のファイルは変わらない。

interface Props {
  docId: number;
  url: string;   // ファイルの配信パス（/slips/doc_... など）
  name: string;
  mine: boolean; // 個人ファイルか
  canEdit: boolean;
  onClose: () => void;
}

export default function DocumentAnnotator({ docId, url, name, mine, canEdit, onClose }: Props) {
  return (
    <SheetInk
      title={name} api={`/api/documents/${docId}/annotation`} url={url}
      mayShare={canEdit} ownOnly={mine} setting="pensDoc" layer="z-[80]"
      file={`${name.replace(/\.[^.]+$/, '')}_書き込み.pdf`} onClose={onClose}
    />
  );
}
