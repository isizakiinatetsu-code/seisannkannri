'use client';
import { useCallback } from 'react';
import InkEditor, { type Opened } from '@/components/InkEditor';
import { askServer, strokesOf, type SavedInk } from '@/lib/inkStore';
import type { Stroke } from '@/lib/ink';
import { openPaper } from '@/lib/paper';
import type { Pens } from '@/lib/pens';

// 資料（PDF・画像）への「自分用の書き込み」。
// 書いた本人だけに見える個人用として保存する（資料1つにつき1人1つ）。共有資料の原本は変わらない。

const PENS: Pens = {
  pen: 'ball', ball: { c: '#c0392b', w: 2.8 }, pencil: { c: '#3a3a3a', w: 2.2 }, marker: { c: '#ffe14d', w: 18 },
  erase: 24, whole: false, recent: [],
};

interface Props {
  docId: number;
  url: string;   // 資料の配信パス（/slips/doc_...）
  name: string;
  onClose: () => void;
}

export default function DocumentAnnotator({ docId, url, name, onClose }: Props) {
  const api = `/api/documents/${docId}/annotation`;
  const open = useCallback(async (): Promise<Opened> => {
    const { annotation } = await askServer<{ annotation: SavedInk | null }>(api);
    return { paper: await openPaper(url), strokes: strokesOf(annotation), savedAt: annotation?.updated_at ?? null };
  }, [api, url]);
  const save = useCallback(
    async (strokes: Stroke[]) => (await askServer<{ annotation: SavedInk }>(api, { strokes })).annotation.updated_at,
    [api],
  );
  return (
    <InkEditor
      title={name}
      badge="自分用"
      note="この書き込みは自分だけに見えます。元の資料は変わりません"
      layer="z-[80]"
      canEdit
      setting="pensDoc"
      base={PENS}
      clearAsk="自分の書き込みをすべて消しますか？"
      open={open}
      save={save}
      file={`${name.replace(/\.[^.]+$/, '')}_書き込み.pdf`}
      onClose={onClose}
    />
  );
}
