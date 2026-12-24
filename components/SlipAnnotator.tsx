'use client';
import { useCallback } from 'react';
import InkEditor, { type Opened } from '@/components/InkEditor';
import { askServer, strokesOf, type SavedInk } from '@/lib/inkStore';
import type { Stroke } from '@/lib/ink';
import { openPaper } from '@/lib/paper';
import type { Pens } from '@/lib/pens';

// 納入伝票（写真・PDF）への書き込み。伝票1枚につき1つで、みんなに見える。

const PENS: Pens = {
  pen: 'ball', ball: { c: '#c0392b', w: 2.8 }, pencil: { c: '#3a3a3a', w: 2.2 }, marker: { c: '#ffe14d', w: 18 },
  erase: 24, whole: false, recent: [],
};

interface Props {
  slipId: number;
  canEdit: boolean;
  onClose: () => void;
}

export default function SlipAnnotator({ slipId, canEdit, onClose }: Props) {
  const api = `/api/slips/${slipId}/annotation`;
  const open = useCallback(async (): Promise<Opened> => {
    const { slip, annotation } = await askServer<{ slip: { slip_image_path: string }; annotation: SavedInk | null }>(api);
    return { paper: await openPaper(slip.slip_image_path), strokes: strokesOf(annotation), savedAt: annotation?.updated_at ?? null };
  }, [api]);
  const save = useCallback(
    async (strokes: Stroke[]) => (await askServer<{ annotation: SavedInk }>(api, { strokes })).annotation.updated_at,
    [api],
  );
  return (
    <InkEditor
      title="伝票に書き込み"
      layer="z-[60]"
      canEdit={canEdit}
      setting="pensSlip"
      base={PENS}
      stamp
      clearAsk="書き込みをすべて消しますか？"
      open={open}
      save={save}
      file={`納入伝票_書き込み_${slipId}.pdf`}
      onClose={onClose}
    />
  );
}
