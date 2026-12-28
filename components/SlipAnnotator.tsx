'use client';
import SheetInk from '@/components/SheetInk';

// 納入伝票（写真・PDF）への書き込み。

interface Props {
  slipId: number;
  canEdit: boolean;
  onClose: () => void;
}

export default function SlipAnnotator({ slipId, canEdit, onClose }: Props) {
  return (
    <SheetInk
      title="伝票に書き込み" api={`/api/slips/${slipId}/annotation`}
      mayShare={canEdit} setting="pensSlip" stamp layer="z-[60]"
      file={`納入伝票_書き込み_${slipId}.pdf`} onClose={onClose}
    />
  );
}
