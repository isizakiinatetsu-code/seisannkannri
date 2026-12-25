// 刷新デザインの共通アイコン。絵文字を廃し、全画面でこの線画SVGに統一する。
// 値は <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"> の「内側」マークアップ。
// 表示は components/Icon.tsx が行う（この辞書は純データなのでテストから import できる）。

export type IconName =
  | 'calendar'
  | 'search'
  | 'receipt'
  | 'camera'
  | 'clock'
  | 'calendar-repeat'
  | 'phone'
  | 'bell'
  | 'repeat'
  | 'download'
  | 'refresh'
  | 'spinner'
  | 'plus'
  | 'check'
  | 'warning'
  | 'edit'
  | 'undo'
  | 'document'
  | 'paperclip'
  | 'factory'
  | 'tag'
  | 'building'
  | 'pin'
  | 'user'
  | 'worker'
  | 'inbox'
  | 'share'
  | 'palette'
  | 'close'
  | 'chevron-left'
  | 'chevron-right'
  | 'menu'
  | 'sort'
  | 'eraser'
  | 'hand'
  | 'redo'
  | 'ballpen'
  | 'pencil'
  | 'marker'
  | 'stamp'
  | 'printer'
  | 'lasso'
  | 'shapes'
  | 'text'
  | 'note'
  | 'photo'
  | 'ruler'
  | 'copy'
  | 'trash'
  | 'front'
  | 'back'
  | 'floors'
  | 'notebook'
  | 'pages'
  | 'page-add'
  | 'home'
  | 'more'
  | 'grip';

export const ICON_PATHS: Record<IconName, string> = {
  calendar: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>',
  receipt: '<path d="M6 2h12v20l-3-2-3 2-3-2-3 2z"/><path d="M9 7h6M9 11h6M9 15h4"/>',
  camera: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7l2-3h4l2 3"/><circle cx="12" cy="13" r="3.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  'calendar-repeat':
    '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4M8.5 16h5M8.5 16l1.5-1.5M8.5 16l1.5 1.5M15.5 13h-5M15.5 13l-1.5-1.5M15.5 13l-1.5 1.5"/>',
  phone: '<path d="M6 3h3l2 5-2 1a9 9 0 0 0 4 4l1-2 5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 4 5a2 2 0 0 1 2-2z"/>',
  bell: '<path d="M6 9a6 6 0 0 1 12 0c0 5 2 7 2 7H4s2-2 2-7z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5"/><path d="M5 21h14"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  spinner: '<path d="M12 3a9 9 0 1 0 9 9"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M5 12l4.5 4.5L19 7"/>',
  warning: '<path d="M12 3l9.5 17H2.5z"/><path d="M12 9v5M12 17.3v.2"/>',
  edit: '<path d="M4 20h4L20 8l-4-4L4 16z"/><path d="M14 6l4 4"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a6 6 0 0 1 0 12H9"/>',
  document: '<path d="M6 2h8l4 4v16H6z"/><path d="M14 2v4h4"/><path d="M9 13h6M9 17h6"/>',
  paperclip: '<path d="M21 11l-9 9a5 5 0 0 1-7-7l9-9a3.5 3.5 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8-8"/>',
  factory: '<path d="M3 21V10l6 4V10l6 4V7l6 4v10z"/><path d="M3 21h18"/>',
  tag: '<path d="M3 3h8l10 10-8 8L3 11z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
  building: '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M10 21v-3h4v3"/>',
  pin: '<path d="M12 22s7-7.5 7-13a7 7 0 1 0-14 0c0 5.5 7 13 7 13z"/><circle cx="12" cy="9" r="2.5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  worker: '<circle cx="12" cy="10" r="3.5"/><path d="M5 21a7 7 0 0 1 14 0"/><path d="M7 7a5 5 0 0 1 10 0z"/>',
  inbox: '<path d="M3 13l3-9h12l3 9v6H3z"/><path d="M3 13h5l1 2h6l1-2h5"/>',
  share: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.6M8.2 13.2l7.6 4.6"/>',
  palette:
    '<path d="M12 3a9 9 0 1 0 0 18c1 0 2-1 2-2s-1-2-1-3 1-2 2-2h2a4 4 0 0 0 4-4c0-3.8-4-5-9-5z"/><circle cx="7.5" cy="10.5" r="1"/><circle cx="12" cy="7.5" r="1"/><circle cx="16.5" cy="10.5" r="1"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  'chevron-left': '<path d="M15 6l-6 6 6 6"/>',
  'chevron-right': '<path d="M9 6l6 6-6 6"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  sort: '<path d="M7 4v16M7 20l-3-3M7 20l3-3"/><path d="M13 6h8M13 12h6M13 18h4"/>',
  eraser: '<path d="M4 16l9.5-10.5a2 2 0 0 1 2.9-.1l3.9 3.8a2 2 0 0 1 0 2.8L12.5 20H8z"/><path d="M8.7 10.8l6.6 6.4M12 20h9"/>',
  hand: '<path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11V4.5a1.5 1.5 0 0 1 3 0V11V6.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7c-2.6 0-4-1.2-5.2-3.2L3 14.6a1.6 1.6 0 0 1 2.6-1.8L8 15.5"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9a6 6 0 0 0 0 12h6"/>',
  ballpen: '<path d="M9.5 2.5h5V14L12 20l-2.5-6z"/><path d="M9.5 14h5M12 20v1.5M14.5 4.5H17V11"/>',
  pencil: '<path d="M7.5 2.5h9v11.3L12 21.5l-4.5-7.7z"/><path d="M7.5 13.8c1 1 2 1 3 0 1 1 2 1 3 0 1 1 2 1 3 0M10.5 2.5v11.3M13.5 2.5v11.3M10.9 19.6h2.2"/>',
  marker: '<path d="M6.5 2.5h11V11h-11z"/><path d="M8.5 11v4.5h7V11M9.8 15.5v6l4.4-2.2v-3.8M6.5 7h11"/>',
  stamp: '<path d="M10 14c0-2.6-2-3.4-2-6a4 4 0 0 1 8 0c0 2.6-2 3.4-2 6"/><path d="M4.5 18v-1.5A2.5 2.5 0 0 1 7 14h10a2.5 2.5 0 0 1 2.5 2.5V18zM5.5 21h13"/>',
  printer: '<path d="M7 8V3h10v5M7 18H5a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-2"/><path d="M7 14h10v7H7z"/>',
  lasso: '<path d="M7.6 15.4C4.9 14.4 3 12.5 3 10.2 3 6.8 7 4 12 4s9 2.8 9 6.2-4 6.2-9 6.2" stroke-dasharray="3.2 2.8"/><circle cx="9.6" cy="16.6" r="2"/><path d="M8.8 18.5c.2 1.4-.6 2.5-2.3 3"/>',
  shapes: '<rect x="3" y="10.5" width="10.5" height="10.5" rx="1"/><circle cx="15.5" cy="8.5" r="5.5"/>',
  text: '<path d="M5 7.5v-3h14v3M12 4.5V20M9 20h6"/>',
  note: '<path d="M4 4h16v10l-6 6H4z"/><path d="M20 14h-6v6"/>',
  photo: '<rect x="3" y="4.5" width="18" height="15" rx="2"/><circle cx="8.5" cy="9.5" r="1.7"/><path d="M3.5 17.5l5-4.5 3.5 3 4-4.5 4.8 5"/>',
  ruler: '<path d="M2.5 16.5l14-14 5 5-14 14z"/><path d="M6 13l2 2M9 10l3 3M12 7l2 2M15 4l3 3"/>',
  copy: '<rect x="8" y="8" width="12.5" height="12.5" rx="2"/><path d="M16 8V5.5a2 2 0 0 0-2-2H5.5a2 2 0 0 0-2 2V14a2 2 0 0 0 2 2H8"/>',
  trash: '<path d="M4 6.5h16M9 6.5V4h6v2.5M6.5 6.5l1 14h9l1-14M10 10.5v6M14 10.5v6"/>',
  front: '<rect x="9" y="9" width="12" height="12" rx="1.5" fill="currentColor"/><path d="M6 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V6"/>',
  back: '<path d="M18 9h1.5a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 9 19.5V18h7.5a1.5 1.5 0 0 0 1.5-1.5z" fill="currentColor"/><rect x="3" y="3" width="12" height="12" rx="1.5"/>',
  floors: '<path d="M12 3l9 4.5-9 4.5-9-4.5zM3 12l9 4.5 9-4.5M3 16.5L12 21l9-4.5"/>',
  notebook: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M9 3v18M5 7.5h4M5 12h4M5 16.5h4M12 8h4M12 12h4"/>',
  pages: '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
  'page-add': '<path d="M13 3H6v18h12V8z"/><path d="M13 3v5h5"/><path d="M12 12v6M9 15h6"/>',
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/><path d="M9.5 20v-6h5v6"/>',
  more: '<circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/>',
  grip: '<circle cx="9" cy="6" r="1.3" fill="currentColor"/><circle cx="15" cy="6" r="1.3" fill="currentColor"/><circle cx="9" cy="12" r="1.3" fill="currentColor"/><circle cx="15" cy="12" r="1.3" fill="currentColor"/><circle cx="9" cy="18" r="1.3" fill="currentColor"/><circle cx="15" cy="18" r="1.3" fill="currentColor"/>',
};

export const ICON_NAMES = Object.keys(ICON_PATHS) as IconName[];
