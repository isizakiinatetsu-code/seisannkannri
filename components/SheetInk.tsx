'use client';
import { useCallback, useRef, useState } from 'react';
import InkEditor, { type Opened } from '@/components/InkEditor';
import { askServer, firstSheet, saveSheet, strokesOf, type Sheet, type Sheets } from '@/lib/inkStore';
import type { Stroke } from '@/lib/ink';
import { openPaper } from '@/lib/paper';
import { startPens } from '@/lib/pens';

// ファイル・伝票への書き込み。「共有」（みんなに見える）と「個人」（自分だけに見える）の2枚があり、
// 上のボタンで見るほうを切り替え、保存するときにどちらへ入れるかを選ぶ。

const PENS = startPens({ c: '#c0392b', w: 2.8 });

interface Props {
  title: string;
  api: string;
  /** 紙にする画像・PDFの場所。無ければ、伝票としてサーバーの答えから取る */
  url?: string;
  /** 共有保存できる人か */
  mayShare: boolean;
  /** 個人ファイルか（ほかの人には開けないので、いつも個人保存） */
  ownOnly?: boolean;
  setting: string;
  stamp?: boolean;
  layer: string;
  file: string;
  onClose: () => void;
}

export default function SheetInk({ title, api, url, mayShare, ownOnly = false, setting, stamp, layer, file, onClose }: Props) {
  const [sheets, setSheets] = useState<Sheets>({ shared: null, own: null });
  const [at, setAt] = useState<Sheet>('own');
  const latest = useRef({ sheets, at });
  const put = useCallback((next: Sheets, sheet: Sheet) => { latest.current = { sheets: next, at: sheet }; setSheets(next); setAt(sheet); }, []);

  const open = useCallback(async (): Promise<Opened> => {
    const { shared, own, slip } = await askServer<Sheets & { slip?: { slip_image_path: string } }>(api);
    const got = { shared, own }, first = ownOnly ? 'own' : firstSheet(got, mayShare);
    const paper = await openPaper(url ?? slip!.slip_image_path);
    put(got, first);
    return { paper, strokes: strokesOf(got[first]), savedAt: got[first]?.updated_at ?? null };
  }, [api, url, mayShare, ownOnly, put]);

  const save = useCallback(async (strokes: Stroke[], to: Sheet = 'own') => {
    const now = latest.current, saved = await saveSheet(api, now.sheets, now.at, to, strokes);
    put({ ...now.sheets, [to]: saved }, to);
    return { at: saved.updated_at, strokes: saved.strokes };
  }, [api, put]);

  return (
    <InkEditor
      title={title}
      badge={ownOnly ? '個人' : undefined}
      note={ownOnly ? '個人ファイルの書き込みは、自分だけに見えます' : '保存するときに「共有」か「個人」を選べます。元のファイルは変わりません'}
      layer={layer}
      canEdit
      setting={setting}
      base={PENS}
      stamp={stamp}
      clearAsk="いま見えている書き込みをすべて消しますか？"
      sheets={ownOnly ? undefined : {
        at, mayShare,
        has: { shared: strokesOf(sheets.shared).length > 0, own: strokesOf(sheets.own).length > 0 },
        by: sheets[at]?.updated_by ?? undefined,
        go: (to) => { put(latest.current.sheets, to); const s = latest.current.sheets[to]; return { strokes: strokesOf(s), at: s?.updated_at ?? null }; },
      }}
      open={open}
      save={save}
      file={file}
      onClose={onClose}
    />
  );
}
