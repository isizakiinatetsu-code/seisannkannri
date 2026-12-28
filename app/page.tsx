'use client';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Delivery } from '@/lib/types';
import CalendarView from '@/components/CalendarView';
import ListView from '@/components/ListView';
import DeliveryModal from '@/components/DeliveryModal';
import DuplicateCheck from '@/components/DuplicateCheck';
import DeliveryForm from '@/components/DeliveryForm';
import SearchPanel from '@/components/SearchPanel';
import NotificationPanel from '@/components/NotificationPanel';
import ContactPanel, { formatContact, formatContactParts } from '@/components/ContactPanel';
import SlipGallery from '@/components/SlipGallery';
import ReceiptGallery from '@/components/ReceiptGallery';
import ResourcePanel from '@/components/ResourcePanel';
import NotebookPanel from '@/components/NotebookPanel';
import PlatingCalendar from '@/components/PlatingCalendar';
import PlatingModal from '@/components/PlatingModal';
import PlatingForm from '@/components/PlatingForm';
import type { Plating, PlatingInput } from '@/lib/plating';
import SideMenu, { MenuDrawer, type NavGroup } from '@/components/SideMenu';
import { UNLOAD_LOCATIONS } from '@/lib/constants';
import { normalizeName } from '@/lib/textNormalize';
import Icon from '@/components/Icon';
import type { IconName } from '@/lib/icons';

type Tab = 'calendar' | 'list' | 'slips' | 'receipts' | 'resources' | 'ifc' | 'note';

interface SearchFilters {
  q: string;
  project_name: string;
  item: string;
  vendor: string;
  unload_location: string;
  date_from: string;
  date_to: string;
  status: string;
  has_slip: string; // '' | 'yes' | 'no'（納入伝票の有無）
}


const emptyFilters: SearchFilters = {
  q: '',
  project_name: '',
  item: '',
  vendor: '',
  unload_location: '',
  date_from: '',
  date_to: '',
  status: '',
  has_slip: '',
};

export default function HomePage() {
  const [tab, setTab] = useState<Tab>('calendar');
  const [trail, setTrail] = useState<Tab[]>([]); // 【戻る】で戻る先（通ってきたタブ）
  const stowed: boolean = false; // 以前の「タブをしまう」機能は廃止。タブは常に表示する
  const [menuOpen, setMenuOpen] = useState(false);
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedDelivery, setSelectedDelivery] = useState<Delivery | null>(null);
  const [editDelivery, setEditDelivery] = useState<Delivery | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [showDuplicates, setShowDuplicates] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showContact, setShowContact] = useState(false);
  const [showOverdue, setShowOverdue] = useState(false);
  // 納入日が過ぎたのに未納入/一部納入のままの予定（表示月に関わらず全件）
  const [overdue, setOverdue] = useState<Delivery[] | null>(null);
  const [overdueLoading, setOverdueLoading] = useState(false);
  const [overdueFailed, setOverdueFailed] = useState(false); // 直近の読み込みに失敗した（「遅れなし」と区別する）
  const [overdueAt, setOverdueAt] = useState(0); // 一覧を取得した時刻（超過日数の計算に使う）
  const [showReschedule, setShowReschedule] = useState(false);
  const [rescheduleFailed, setRescheduleFailed] = useState(false);
  const [allVendors, setAllVendors] = useState<string[]>([]); // 全期間の業者名（入力・検索の選択肢）
  const [allProjects, setAllProjects] = useState<string[]>([]); // 全期間の物件名（納入日の新しい順）
  const [reschedules, setReschedules] = useState<Delivery[] | null>(null); // 当初予定日から日程が動いた予定
  const [rescheduleLoading, setRescheduleLoading] = useState(false);
  const [todayContact, setTodayContact] = useState<string | null>(null);
  const [addDefaultDate, setAddDefaultDate] = useState<string | undefined>();
  const [filters, setFilters] = useState<SearchFilters>(emptyFilters);
  // 検索パネルの入力中(未検索)フラグ。trueの間は古い検索結果を表示せず、
  // 検索ボタンを押すまで結果が変わらないことが分かるようにする。
  const [searchDirty, setSearchDirty] = useState(false);
  // スマホ: 検索ボタンを押したらパネルを閉じて結果を画面いっぱいに表示する
  // （パネルの下にスクロールしないと結果が見えない状態を解消するため）
  const [mobileSearchOpen, setMobileSearchOpen] = useState(true);
  // スマホの予定表タブ: 既定は「今日」の納入一覧、切替で月カレンダー。
  // PC/iPad は常にカレンダー（この切替は md 未満だけに効く）。
  const [mobileCalView, setMobileCalView] = useState<'today' | 'calendar'>('today');
  const [importMsg, setImportMsg] = useState('');
  const [gsSyncing, setGsSyncing] = useState(false);
  const [role, setRole] = useState<'edit' | 'view' | 'admin' | null>(null);
  // カレンダーで表示中の月（この前後3か月だけ取得するために使う）
  const [calendarMonth, setCalendarMonth] = useState(() => new Date());
  const canEdit = role === 'edit' || role === 'admin';
  const isAdmin = role === 'admin';
  // 予定表の表示切替（納入予定 / めっき予定）と、めっきのデータ・モーダル
  const [calKind, setCalKind] = useState<'納入' | 'めっき'>('納入');
  const [platings, setPlatings] = useState<Plating[]>([]);
  const [platingsLoaded, setPlatingsLoaded] = useState(false);
  const [selectedPlating, setSelectedPlating] = useState<Plating | null>(null);
  const [showPlatingForm, setShowPlatingForm] = useState(false);
  const [editPlating, setEditPlating] = useState<Plating | null>(null);
  const [platingImporting, setPlatingImporting] = useState(false);
  const platingMode = tab === 'calendar' && calKind === 'めっき';

  useEffect(() => {
    fetch('/api/auth/me').then(r => r.json()).then(d => setRole(d.user?.role ?? null)).catch(() => {});
  }, []);

  function goTab(next: Tab) {
    if (next === tab) return;
    setTrail((t) => [...t.slice(-9), tab]);
    setTab(next);
  }
  function goBack() {
    setTab(trail.at(-1) ?? 'calendar');
    setTrail((t) => t.slice(0, -1));
  }

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    window.location.href = '/login';
  }

  // CSV書き出し。<a href>で直接遷移するとスマホ（特にホーム画面追加のPWA）では
  // アプリ画面から離れて戻れなくなるため、Blobでダウンロードして画面はそのまま保つ。
  // 物件・日付で絞って書き出す。opts 未指定なら全件。
  async function handleExport(opts?: { project_name?: string; date_from?: string; date_to?: string }) {
    try {
      const params = new URLSearchParams();
      if (opts?.project_name) params.set('project_name', opts.project_name);
      if (opts?.date_from) params.set('date_from', opts.date_from);
      if (opts?.date_to) params.set('date_to', opts.date_to);
      const qs = params.toString();
      const res = await fetch(`/api/deliveries/export${qs ? `?${qs}` : ''}`);
      if (!res.ok) throw new Error('export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const now = new Date();
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
      // ファイル名に絞り込み内容を反映（物件名／日付範囲）。ファイル名に使えない文字は _ に。
      const safe = (s: string) => s.replace(/[\\/:*?"<>|]/g, '_');
      const nameParts = ['nouhin'];
      if (opts?.project_name) nameParts.push(safe(opts.project_name));
      if (opts?.date_from || opts?.date_to) {
        nameParts.push(`${(opts.date_from ?? '').replace(/-/g, '')}-${(opts.date_to ?? '').replace(/-/g, '')}`);
      } else {
        nameParts.push(stamp);
      }
      const a = document.createElement('a');
      a.href = url;
      a.download = `${nameParts.join('_')}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000); // Safari の確認ダイアログ後に読まれるので長めに残す
    } catch {
      alert('書き出しに失敗しました。通信環境を確認してもう一度お試しください。');
    }
  }

  const buildQuery = useCallback((f: SearchFilters) => {
    const params = new URLSearchParams();
    if (f.q) params.set('q', f.q);
    if (f.project_name) params.set('project_name', f.project_name);
    if (f.item) params.set('item', f.item);
    if (f.vendor) params.set('vendor', f.vendor);
    if (f.unload_location) params.set('unload_location', f.unload_location);
    if (f.date_from) params.set('date_from', f.date_from);
    if (f.date_to) params.set('date_to', f.date_to);
    if (f.status) params.set('status', f.status);
    if (f.has_slip) params.set('has_slip', f.has_slip);
    return params.toString();
  }, []);

  // 検索条件が1つでも指定されているか（指定時は全期間、未指定時はカレンダー周辺3か月だけ取得）
  const hasActiveFilters = useMemo(() => Object.values(filters).some(v => v !== ''), [filters]);

  const ymd = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  // 納入日が過ぎたのに未納入/一部納入のままの予定を全件取得する（表示月に依存しない）。
  const loadOverdue = useCallback(async () => {
    setOverdueLoading(true);
    try {
      const yesterday = ymd(new Date(Date.now() - 86400000));
      const res = await fetch(`/api/deliveries?date_to=${yesterday}&status=予定`, { cache: 'no-store' });
      if (!res.ok) throw new Error('取得に失敗');
      const data: Delivery[] = await res.json();
      // 念のため納入済みは除外し、古い順（遅延が長い順）に並べる。
      const list = (Array.isArray(data) ? data : [])
        .filter(d => d.status !== '納入済み')
        .sort((a, b) => a.delivery_date.localeCompare(b.delivery_date) || a.project_name.localeCompare(b.project_name, 'ja'));
      setOverdue(list);
      setOverdueAt(Date.now());
      setOverdueFailed(false);
    } catch {
      setOverdueFailed(true); // 前に読めた一覧は残す
    } finally {
      setOverdueLoading(false);
    }
  }, []);
  // 起動時に一度読み込んでバッジ件数を出す。
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { loadOverdue(); }, [loadOverdue]);

  // 当初の予定日から日程が動いた予定（早まった/遅くなった）を全件取得する。
  const loadReschedules = useCallback(async () => {
    setRescheduleLoading(true);
    try {
      const res = await fetch('/api/deliveries', { cache: 'no-store' });
      if (!res.ok) throw new Error('取得に失敗');
      const data: Delivery[] = await res.json();
      const list = (Array.isArray(data) ? data : [])
        // 当初予定日が記録されていて、現在の予定日と違うものだけ（＝日程が動いた予定）
        .filter(d => d.original_delivery_date && d.original_delivery_date !== d.delivery_date)
        // 現在の予定日の新しい順
        .sort((a, b) => a.delivery_date.localeCompare(b.delivery_date) || a.project_name.localeCompare(b.project_name, 'ja'));
      setReschedules(list);
      setRescheduleFailed(false);
    } catch {
      setRescheduleFailed(true);
    } finally {
      setRescheduleLoading(false);
    }
  }, []);
  // 起動時に一度読み込んでバッジ件数を出す。
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { loadReschedules(); }, [loadReschedules]);

  // 業者名・物件名の選択肢。取れなくても、表示中の予定から作った分で続けられる。
  const loadNames = useCallback(() => {
    const load = (url: string, set: (names: string[]) => void) => fetch(url, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(v => { if (Array.isArray(v)) set(v); })
      .catch(() => {});
    load('/api/deliveries/vendors', setAllVendors);
    load('/api/deliveries/projects', setAllProjects);
  }, []);
  useEffect(() => { loadNames(); }, [loadNames]);

  // 実際に取得するクエリ。検索中は条件そのまま、そうでなければ
  // 表示中の月の前後（前月・当月・翌月）だけに絞って軽くする。
  const effectiveQuery = useMemo(() => {
    // 検索条件は検索タブだけに効かせる（カレンダーに戻ったら、その月の全予定を出す）
    if (hasActiveFilters && tab === 'list') return buildQuery(filters);
    const y = calendarMonth.getFullYear();
    const m = calendarMonth.getMonth();
    const from = new Date(y, m - 1, 1);      // 前月1日
    const to = new Date(y, m + 2, 0);        // 翌月末日
    const p = new URLSearchParams();
    p.set('date_from', ymd(from));
    p.set('date_to', ymd(to));
    return p.toString();
  }, [hasActiveFilters, filters, calendarMonth, buildQuery, tab]);

  // 月スワイプ・30秒間隔・フォーカス復帰が同時に走ると、遅れて返った古い応答が
  // 新しい一覧を上書きしてしまう。リクエスト番号で最新の応答だけを採用する。
  const fetchSeqRef = useRef(0);
  const fetchDeliveries = useCallback(async (query: string) => {
    const seq = ++fetchSeqRef.current;
    try {
      // 常に最新を取得（ブラウザ/モバイルのHTTPキャッシュで古い一覧が返るのを防ぐ）
      const res = await fetch(`/api/deliveries${query ? `?${query}` : ''}`, { cache: 'no-store' });
      if (res.status === 401) { window.location.href = '/login'; return; } // ログインの期限切れ
      const data = await res.json();
      if (seq !== fetchSeqRef.current) return; // より新しい取得が始まっていれば破棄
      // 取得に失敗したとき（電波が弱い等）は前の表示を残す。空にすると「予定が無い」ように見えてしまう。
      if (res.ok && Array.isArray(data)) setDeliveries(data);
    } catch {
      /* 通信失敗：前の表示を残す（30秒ごと・画面に戻ったときに再取得される） */
    } finally {
      if (seq === fetchSeqRef.current) setLoading(false);
    }
  }, []);

  // 今日の予定サマリー（表示中の月に関係なく、常に「今日」の件数を出すため専用取得）
  const [todayItems, setTodayItems] = useState<Delivery[]>([]);
  const [todayFailed, setTodayFailed] = useState(false);
  const fetchToday = useCallback(async () => {
    const t = ymd(new Date());
    try {
      const res = await fetch(`/api/deliveries?date_from=${t}&date_to=${t}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('取得に失敗');
      const data = await res.json();
      setTodayItems(Array.isArray(data) ? data : []);
      setTodayFailed(false);
    } catch { setTodayFailed(true); /* 前に読めた件数は残す */ }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchDeliveries(effectiveQuery);
    fetchToday();
  }, [effectiveQuery, fetchDeliveries, fetchToday]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { fetchToday(); }, [fetchToday]);

  // 本日の荷下ろし連絡先を取得
  const fetchTodayContact = useCallback(async () => {
    try {
      const res = await fetch(`/api/daily-contact?date=${ymd(new Date())}`, { cache: 'no-store' });
      const d = await res.json();
      setTodayContact(d?.contact ?? null);
    } catch { /* 失敗は本体に影響させない */ }
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { fetchTodayContact(); }, [fetchTodayContact]);

  // ---- アプリ内お知らせ（新着：他の人が追加した予定）----
  const lastSeenRef = useRef<string>('');
  const [newItems, setNewItems] = useState<{ id: number; project_name: string; delivery_date: string; item: string; created_by: string | null; created_at: string }[]>([]);

  const fetchNotifications = useCallback(async () => {
    const since = lastSeenRef.current;
    if (!since) return;
    try {
      const res = await fetch(`/api/deliveries/recent?since=${encodeURIComponent(since)}`, { cache: 'no-store' });
      const data = await res.json();
      if (Array.isArray(data)) setNewItems(data);
    } catch { /* お知らせ取得失敗は本体に影響させない */ }
  }, []);

  function markNotificationsSeen() {
    const now = new Date().toISOString();
    lastSeenRef.current = now;
    if (typeof window !== 'undefined') localStorage.setItem('inatetsu_last_seen', now);
    setNewItems([]);
  }

  // お知らせ一覧を開く（開いた時点で新着バッジは既読にする）
  function openNotifications() {
    setShowNotifications(true);
    markNotificationsSeen();
  }

  // お知らせ一覧で予定を選んだら、その詳細を開く
  async function openDeliveryById(id: number) {
    const found = deliveries.find(d => d.id === id) ?? todayItems.find(d => d.id === id);
    if (found) {
      setSelectedDelivery(found);
    } else {
      try {
        const res = await fetch(`/api/deliveries/${id}`, { cache: 'no-store' });
        if (res.ok) setSelectedDelivery(await res.json());
      } catch { /* 取得失敗時は何もしない */ }
    }
    setShowNotifications(false);
  }

  useEffect(() => {
    // 新着お知らせは「1日分」。日付が変わったらリセットし、前日の通知を翌日に持ち越さない。
    // JSTの「今日の0時」より前の既読時刻は、今日の0時まで引き上げる（＝昨日以前の新着は消える）。
    const jstTodayStartISO = () => {
      const ymd = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit',
      }).format(new Date());
      return new Date(`${ymd}T00:00:00+09:00`).toISOString();
    };
    const todayStart = jstTodayStartISO();
    const stored = typeof window !== 'undefined' ? localStorage.getItem('inatetsu_last_seen') : null;
    // 初回は「今」を基準にし、過去の全予定を新着扱いしない。保存済みでも今日の0時より前なら今日の0時に。
    let base = stored || new Date().toISOString();
    if (base < todayStart) base = todayStart;
    lastSeenRef.current = base;
    if (typeof window !== 'undefined') localStorage.setItem('inatetsu_last_seen', base);
    fetchNotifications();
  }, [fetchNotifications]);

  // 自動更新：アプリ再表示/フォーカス時と、30秒ごとに最新化する。
  // これにより「アプリを閉じ直さないと反映されない」「他の人の変更が見えない」を解消。
  useEffect(() => {
    // 開きっぱなしでも「納入遅れ」件数・今日の荷下ろし担当が古くならないよう一緒に更新する
    const refetch = () => { fetchDeliveries(effectiveQuery); fetchToday(); fetchNotifications(); loadOverdue(); fetchTodayContact(); };
    const onVisible = () => { if (document.visibilityState === 'visible') refetch(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', refetch);
    const timer = setInterval(refetch, 30000);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', refetch);
      clearInterval(timer);
    };
  }, [effectiveQuery, fetchDeliveries, fetchToday, fetchNotifications, loadOverdue, fetchTodayContact]);

  const todaySummary = useMemo(() => {
    const total = todayItems.length;
    const done = todayItems.filter(d => d.status === '納入済み').length;
    return { total, done, pending: total - done };
  }, [todayItems]);

  // 対象IDの updated_at を現在の表示状態から探す（楽観ロック用）。
  // お知らせ一覧から開いた予定は deliveries に無いことがあるため selectedDelivery も見る。
  function findUpdatedAt(id: number): string | undefined {
    if (selectedDelivery?.id === id) return selectedDelivery.updated_at;
    const d = deliveries.find(x => x.id === id) ?? todayItems.find(x => x.id === id);
    return d?.updated_at;
  }

  // 保存系の共通後処理：失敗・競合時はメッセージを出して最新状態に戻す（楽観更新の巻き戻し）。
  // 保存用の fetch。通信そのものが失敗（電波が弱い等）しても「失敗した応答」として返す。
  // これが無いと、画面は先に「納入済み」等に変わったのに保存されず、何の表示も出ないままになる。
  function saveFetch(url: string, init: RequestInit): Promise<Response> {
    return fetch(url, init).catch(() => new Response(
      JSON.stringify({ error: '通信できませんでした。電波の良い場所で、もう一度お試しください' }),
      { status: 503, headers: { 'Content-Type': 'application/json' } },
    ));
  }

  async function finalizeMutation(res: Response, failMsg: string) {
    if (res.status === 409) {
      // 楽観ロックの競合：他の人が先に更新していた
      alert('他の人が先にこの予定を更新していました。\n画面を最新の内容に更新します。あなたの操作は反映されていません。もう一度ご確認ください。');
    } else if (!res.ok) {
      let detail = '';
      try { detail = (await res.json())?.error ?? ''; } catch { /* noop */ }
      alert(`${failMsg}${detail ? `\n（${detail}）` : ''}`);
    } else {
      // 成功時：サーバーが返した最新行（特に updated_at）でローカルを更新する。
      // これをしないと、続けて素早く操作したときに古い updated_at を送って
      // 誤って「他の人が更新」と競合扱いになることがある。
      try {
        const saved = await res.json();
        if (saved?.id && saved.updated_at) {
          setDeliveries(prev => prev.map(d => d.id === saved.id ? { ...d, ...saved } as Delivery : d));
          setSelectedDelivery(prev => (prev && prev.id === saved.id ? { ...prev, ...saved } as Delivery : prev));
        }
      } catch { /* 応答が無い/JSONでない場合は無視 */ }
    }
    fetchDeliveries(effectiveQuery);
    fetchToday();
    loadOverdue();
    loadReschedules();
    loadNames();
  }

  async function handleMarkDelivered(id: number) {
    // timestamptz列にはISO(UTC)で保存する。ロケール文字列("2026/7/9 10:30")だと
    // 解析に失敗したり時差がずれる。表示側でJSTに整形する。
    const now = new Date().toISOString();
    // 全納なので一部納入フラグは解除する
    setDeliveries(prev => prev.map(d => d.id === id ? { ...d, status: '納入済み', delivered_at: now, is_partial: false } : d));
    const res = await saveFetch(`/api/deliveries/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: '納入済み', delivered_at: now, is_partial: false, expected_updated_at: findUpdatedAt(id) }),
    });
    await finalizeMutation(res, '「納入済み」への変更を保存できませんでした。');
  }

  // 一部納入：まだ全部は届いていないことを示す（ステータスは「予定」のまま＝未納入として扱う）
  async function handleMarkPartial(id: number) {
    setDeliveries(prev => prev.map(d => d.id === id ? { ...d, status: '予定', delivered_at: null, is_partial: true } : d));
    const res = await saveFetch(`/api/deliveries/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: '予定', delivered_at: null, is_partial: true, expected_updated_at: findUpdatedAt(id) }),
    });
    await finalizeMutation(res, '「一部納入」への変更を保存できませんでした。');
  }

  async function handleRevertDelivered(id: number) {
    // 即時反映（納入済み・一部納入のどちらからも通常の「予定」に戻す）
    setDeliveries(prev => prev.map(d => d.id === id ? { ...d, status: '予定', delivered_at: null, is_partial: false } : d));
    const res = await saveFetch(`/api/deliveries/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: '予定', delivered_at: null, is_partial: false, expected_updated_at: findUpdatedAt(id) }),
    });
    await finalizeMutation(res, '「予定に戻す」を保存できませんでした。');
  }

  async function handleAdd(data: Partial<Delivery>, orderFiles: File[] = []) {
    const res = await saveFetch('/api/deliveries', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...data, status: '予定' }),
    });
    // 二重登録の警告：同じ内容が既にある場合は確認してから登録する
    let finalRes = res;
    if (res.status === 409) {
      const ok = confirm('同じ内容の予定が既に登録されています。\n（日付・物件名・品目・業者・内容規格が同じ）\n\n他の人が既に入力しているかもしれません。それでも追加しますか？');
      if (!ok) return; // フォームは開いたまま
      finalRes = await saveFetch('/api/deliveries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...data, status: '予定', force: true }),
      });
    }
    // 失敗したときはフォームを開いたままにして、入力内容を失わないようにする
    if (finalRes.ok) {
      setShowAddForm(false);
      markNotificationsSeen(); // 自分が登録した分は「新着お知らせ」に出さないよう、既読時刻を進める
    }
    // 発注書PDFが選ばれていれば、できた予定に添付する（本文は finalizeMutation が読むので複製して読む）
    if (finalRes.ok && orderFiles.length) {
      const created = await finalRes.clone().json().catch(() => null) as { id?: number } | null;
      if (created?.id) {
        let failed = 0;
        for (const f of orderFiles) {
          const fd = new FormData();
          fd.append('file', f);
          fd.append('kind', 'order');
          const r = await saveFetch(`/api/deliveries/${created.id}/slips`, { method: 'POST', body: fd }).catch(() => null);
          if (!r || !r.ok) failed++;
        }
        if (failed) alert(`予定は登録しましたが、発注書 ${failed} 件の添付に失敗しました。予定を開いて「発注書を添付」からもう一度追加してください。`);
      }
    }
    await finalizeMutation(finalRes, '予定の登録に失敗しました。もう一度お試しください。');
  }

  async function handleEdit(data: Partial<Delivery>) {
    if (!editDelivery) return;
    const id = editDelivery.id;
    const expectedUpdatedAt = editDelivery.updated_at;
    // 即時反映：編集内容を先に画面へ反映
    setDeliveries(prev => prev.map(d => d.id === id ? { ...d, ...data } as Delivery : d));
    const res = await saveFetch(`/api/deliveries/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...data, expected_updated_at: expectedUpdatedAt }),
    });
    // 通信の失敗などで保存できなかったときは、フォームを開いたままにして入力内容を失わないようにする
    if (res.ok || res.status === 409 || res.status === 404) setEditDelivery(null);
    await finalizeMutation(res, '編集内容を保存できませんでした。');
  }

  async function handleDelete(id: number) {
    // 即時反映：先に画面から消す
    setDeliveries(prev => prev.filter(d => d.id !== id));
    setEditDelivery(null);
    const res = await saveFetch(`/api/deliveries/${id}`, { method: 'DELETE' });
    await finalizeMutation(res, '削除できませんでした。');
  }

  async function handleGsSync() {
    setGsSyncing(true);
    setImportMsg('');
    try {
      const res = await fetch('/api/gsheets', { method: 'POST' });
      const data = await res.json();
      if (data.error) {
        setImportMsg(`❌ ${data.error}`);
      } else {
        const s = data.sheetSetup;
        let extra = '';
        if (s && s.ok === false) {
          extra = `\n※ シートへの書き込み失敗：${s.reason ?? ''}（サービスアカウントに編集者権限があるか確認してください）`;
        } else if (s && (s.migrated || s.numbered || (s.tabs?.length))) {
          const parts: string[] = [];
          if (s.tabs?.length) parts.push(`年タブ：${s.tabs.join('・')}`);
          if (typeof s.collected === 'number') parts.push(`シートから${s.collected}件読取`);
          if (s.moved) parts.push(`${s.moved}行を正しい年タブへ移動`);
          if (s.migrated) parts.push(`${s.migrated}行を年タブへ振り分け`);
          if (s.numbered) parts.push(`${s.numbered}行に番号を採番`);
          extra = `\nシート整備：${parts.join('、')}`;
        }
        const coloredMsg = data.colored ? ` / ${data.colored}件着色` : '';
        setImportMsg(`✅ Sheets同期完了: ${data.imported}件追加${data.updated ? ` / ${data.updated}件更新` : ''}${coloredMsg} (スキップ: ${data.skipped}件)${extra}`);
        fetchDeliveries(effectiveQuery);
      }
    } catch {
      setImportMsg('❌ 同期に失敗しました');
    } finally {
      setGsSyncing(false);
      setTimeout(() => setImportMsg(''), 12000);
    }
  }

  function handleSlipUploaded(id: number, path: string) {
    setDeliveries(prev => prev.map(d => d.id === id ? { ...d, slip_image_path: path } : d));
    if (selectedDelivery?.id === id) {
      setSelectedDelivery(prev => prev ? { ...prev, slip_image_path: path } : null);
    }
  }

  // 半角/全角・空白差を無視して同じ名前はまとめる（正規化キーで重複排除・表示は正規化後の形）。
  const vendorOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const v of [...allVendors, ...deliveries.map(d => d.vendor)]) {
      const name = normalizeName(v);
      if (!name || seen.has(name)) continue;
      seen.add(name); out.push(name);
    }
    return out.sort((a, b) => a.localeCompare(b, 'ja'));
  }, [allVendors, deliveries]);
  const unloadLocationOptions = UNLOAD_LOCATIONS as unknown as string[];
  const projectOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    // 表示中の予定だけから作ると、検索した後や別の月を見ているときに、ほかの物件を選べなくなる
    const shown = deliveries.slice().sort((a, b) => b.delivery_date.localeCompare(a.delivery_date)).map(d => d.project_name);
    for (const p of [...allProjects, ...shown]) {
      const name = normalizeName(p);
      if (!name || seen.has(name)) continue;
      seen.add(name); out.push(name);
    }
    return out;
  }, [allProjects, deliveries]);

  // ---- めっき予定 ----
  const loadPlatings = useCallback(async () => {
    try {
      const res = await fetch('/api/platings', { cache: 'no-store' });
      const data = await res.json();
      if (Array.isArray(data)) { setPlatings(data); setPlatingsLoaded(true); }
    } catch { /* noop */ }
  }, []);
  const platingGalvanizers = useMemo(() => [...new Set(platings.map(p => p.galvanizer).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja')), [platings]);
  const platingPickupTos = useMemo(() => [...new Set(platings.map(p => p.pickup_to).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja')), [platings]);
  const platingProjects = useMemo(() => {
    const s = new Set<string>(platings.map(p => p.project_name));
    for (const p of projectOptions) s.add(p);
    return [...s];
  }, [platings, projectOptions]);

  async function savePlating(input: PlatingInput, id: number | null): Promise<string | null> {
    const res = await saveFetch(id ? `/api/platings/${id}` : '/api/platings', {
      method: id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      let msg = '保存できませんでした。もう一度お試しください';
      try { msg = (await res.json())?.error || msg; } catch { /* noop */ }
      return msg;
    }
    await loadPlatings();
    setShowPlatingForm(false);
    setEditPlating(null);
    return null;
  }

  async function deletePlating(id: number) {
    const res = await saveFetch(`/api/platings/${id}`, { method: 'DELETE' });
    if (!res.ok) { alert('削除できませんでした。もう一度お試しください'); return; }
    setSelectedPlating(null);
    await loadPlatings();
  }

  async function importPlating(file: File) {
    setPlatingImporting(true);
    setImportMsg('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await saveFetch('/api/platings/import', { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) setImportMsg(`❌ ${data.error || '取り込みに失敗しました'}`);
      else {
        setImportMsg(`✅ めっき予定を取り込みました：追加${data.added}件 / 更新${data.updated}件${data.skipped ? `（スキップ${data.skipped}件）` : ''}`);
        await loadPlatings();
      }
    } catch {
      setImportMsg('❌ 取り込みに失敗しました');
    } finally {
      setPlatingImporting(false);
      setTimeout(() => setImportMsg(''), 12000);
    }
  }

  const hasFilters = Object.values(filters).some(v => v !== '');

  const tabItems: { id: Tab; icon: IconName; label: string }[] = [
    { id: 'calendar', icon: 'calendar', label: '予定表' },
    { id: 'list',     icon: 'search',   label: '検索' },
    { id: 'slips',    icon: 'receipt',  label: '伝票' },
    { id: 'resources', icon: 'inbox',   label: 'ファイル' },
    { id: 'ifc',      icon: 'building', label: 'IFC' },
    { id: 'note',     icon: 'notebook', label: 'ノート' },
    { id: 'receipts', icon: 'camera',   label: '荷下ろし写真' },
  ];

  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const openAdd = () => { setShowAddForm(true); setAddDefaultDate(undefined); };
  const openOverdue = () => { setShowOverdue(true); loadOverdue(); };
  const openReschedule = () => { setShowReschedule(true); loadReschedules(); };
  // タブの並び：大分類「カレンダー」に 予定表・伝票・荷下ろし写真・納入遅れ・日程変更、その下に ファイル・IFC・ノート。
  // 検索は予定表の中のボタン（納入・めっき・検索）から開く。開いている間も、メニューでは予定表を選んだ見た目にする。
  // 納入遅れ・日程変更は押すと一覧が開く操作（タブではない）。PC左・iPad上・スマホ下の3か所でこの並びを使う。
  const find = (id: Tab) => tabItems.find((t) => t.id === id)!;
  const navTab = (id: Tab): NavGroup['items'][number] => ({ kind: 'tab', id, icon: find(id).icon, label: find(id).label });
  const navGroups: NavGroup[] = [
    { label: 'カレンダー', items: [
      navTab('calendar'), navTab('slips'), navTab('receipts'),
      { kind: 'action', id: 'overdue', icon: 'clock', label: '納入遅れ', badge: overdue?.length ?? 0, badgeColor: '#dc2626', onClick: openOverdue },
      { kind: 'action', id: 'reschedule', icon: 'calendar-repeat', label: '日程変更', badge: reschedules?.length ?? 0, badgeColor: '#2563eb', onClick: openReschedule },
    ] },
    { items: [navTab('resources'), navTab('ifc'), navTab('note')] },
  ];
  const navTabNow: Tab = tab === 'list' ? 'calendar' : tab;
  const menu = (onClose?: () => void) => (
    <SideMenu
      groups={navGroups} current={navTabNow} onTab={(id) => goTab(id as Tab)}
      contact={formatContactParts(todayContact)} onContact={() => setShowContact(true)}
      news={newItems.length} onNews={openNotifications}
      canEdit={canEdit} isAdmin={isAdmin}
      syncing={gsSyncing} onSync={handleGsSync}
      onDuplicates={() => setShowDuplicates(true)} onAdd={openAdd} onLogout={handleLogout}
      footer={`${role === 'view' ? '閲覧のみ' : '編集可'}　|　${deliveries.length}件のデータ`}
      onClose={onClose}
    />
  );
  const page = tabItems.find((t) => t.id === tab)!;
  const wide = stowed && tab !== 'calendar'; // しまっているとき、カレンダー以外は上の帯もページ名だけにする

  return (
    <div className="flex h-full bg-gray-100 overflow-hidden">

      {/* ============ PC: 左サイドバー (lg以上)。しまっているときは ☰ から開く ============ */}
      {!stowed && <aside className="hidden lg:block w-52 xl:w-56 flex-shrink-0">{menu()}</aside>}
      {menuOpen && <MenuDrawer onClose={closeMenu}>{menu(closeMenu)}</MenuDrawer>}

      {/* ============ メインエリア ============ */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">

        {/* ---- スマホ用ヘッダー (md未満) ---- */}
        {!stowed && <header className="md:hidden flex items-center justify-between gap-2 px-3 py-3 text-white flex-shrink-0" style={{ background: '#0d2c66' }}>
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button onClick={() => setMenuOpen(true)} aria-label="メニュー" className="flex items-center justify-center w-9 h-9 -ml-1 rounded-lg hover:bg-white/10 flex-shrink-0">
              <Icon name="menu" size={22} />
            </button>
            <h1 className="font-bold text-sm truncate">INATETSU管理システム</h1>
          </div>
          {/* お知らせ・重複チェックはメニュー（左上 ☰ / 下の「メニュー」）に集約し、
              携帯ヘッダーは「追加」だけにして見やすくする */}
          <div className="flex items-center gap-1.5 flex-shrink-0">
            {canEdit && (
              <button
                onClick={openAdd}
                aria-label="予定を追加"
                className="flex items-center justify-center w-9 h-9 rounded-lg text-xl font-bold border border-white/40"
                style={{ background: 'var(--accent-blue)', color: '#fff' }}
              >
                <Icon name="plus" size={20} />
              </button>
            )}
          </div>
        </header>}

        {/* ---- iPad用 上部タブバー (md以上 lg未満) ---- */}
        {/* 1段だと縦持ち(768〜1023px)でボタンが画面の外に出るため、上=操作・下=タブの2段にする */}
        {!stowed && <header className="hidden md:flex lg:hidden flex-wrap items-center text-white flex-shrink-0 px-4 gap-x-2" style={{ background: '#0d2c66' }}>
          <div className="flex items-center gap-2 py-2 mr-auto">
            <button onClick={() => setMenuOpen(true)} aria-label="メニュー" title="メニュー" className="flex items-center justify-center w-9 h-9 -ml-1 rounded-lg hover:bg-white/10">
              <Icon name="menu" size={22} />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/inatetsu-logo.jpg" alt="INATETSU" className="w-7 h-7 object-contain rounded bg-white p-0.5" />
            <span className="font-bold text-sm whitespace-nowrap">INATETSU管理システム</span>
          </div>
          {/* タブ（大分類ごと。納入遅れ・日程変更は押すと一覧が開く操作） */}
          <div className="order-last w-full flex items-center overflow-x-auto">
            {navGroups.map((g, gi) => (
              <div key={gi} className="flex items-center">
                {gi > 0 && <span className="mx-2 h-6 w-px bg-white/20 flex-shrink-0" />}
                {g.label && <span className="px-2 text-[11px] text-white/40 whitespace-nowrap">{g.label}</span>}
                {g.items.map((it) => {
                  const active = it.kind === 'tab' && navTabNow === it.id;
                  return (
                    <button
                      key={it.id}
                      onClick={() => (it.kind === 'tab' ? goTab(it.id as Tab) : it.onClick())}
                      className="flex items-center gap-1.5 px-3 py-3 text-sm font-medium transition-colors border-b-2 whitespace-nowrap"
                      style={active
                        ? { borderColor: 'white', color: 'white' }
                        : { borderColor: 'transparent', color: 'rgba(255,255,255,0.6)' }
                      }
                    >
                      <Icon name={it.icon} size={16} />
                      <span>{it.label}</span>
                      {it.kind === 'action' && it.badge > 0 && (
                        <span className="text-[10px] font-bold rounded-full px-1.5 text-white" style={{ background: it.badgeColor }}>{it.badge}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          {/* アクションボタン（iPad縦向き：PCのサイドバーにある操作をここに集める） */}
          <div className="flex items-center gap-2 py-2">
            <button onClick={openNotifications} aria-label="お知らせ" title="お知らせ" className="relative flex items-center justify-center w-9 h-9 rounded-lg text-base bg-white/20 hover:bg-white/30 border border-white/30 disabled:opacity-60">
              <Icon name="bell" size={18} />
              {newItems.length > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 flex items-center justify-center text-[10px] font-bold text-white rounded-full" style={{ background: 'var(--accent-blue)' }}>
                  {newItems.length}
                </span>
              )}
            </button>
            {canEdit && (
              <button onClick={() => setShowDuplicates(true)} aria-label="重複チェック" title="重複チェック" className="relative flex items-center justify-center w-9 h-9 rounded-lg text-base bg-white/20 hover:bg-white/30 border border-white/30 disabled:opacity-60"><Icon name="repeat" size={18} /></button>
            )}
            {canEdit && (
              <button onClick={handleGsSync} disabled={gsSyncing} aria-label="Sheets 同期" title="Sheets 同期" className="relative flex items-center justify-center w-9 h-9 rounded-lg text-base bg-white/20 hover:bg-white/30 border border-white/30 disabled:opacity-60">
                <Icon name={gsSyncing ? 'spinner' : 'refresh'} size={18} className={gsSyncing ? 'animate-spin' : undefined} />
              </button>
            )}
            <button onClick={handleLogout} className="px-2 py-1.5 rounded-lg text-xs text-white/70 hover:text-white whitespace-nowrap">ログアウト</button>
            {canEdit && (
              <button
                onClick={openAdd}
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-bold bg-white/20 hover:bg-white/30 border border-white/30 whitespace-nowrap"
              >
                <Icon name="plus" size={16} /> 追加
              </button>
            )}
          </div>
        </header>}

        {/* スマホ用 検索タブは検索パネルを常時上部に表示するため個別バー不要。
            PC/iPadは検索パネルを右側に常時表示するため、ここに切替バーは不要。 */}

        {/* インポートメッセージ */}
        {importMsg && (
          <div className={`px-4 py-2 text-sm font-medium text-center flex-shrink-0 whitespace-pre-line ${importMsg.startsWith('✅') ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
            {importMsg}
          </div>
        )}

        {/* 新着お知らせ（他の人が追加した予定） */}
        {newItems.length > 0 && (
          <div className="flex-shrink-0 px-4 py-2 bg-blue-50 border-b border-blue-200 flex items-start gap-2">
            <Icon name="bell" size={16} className="text-blue-600 mt-0.5 flex-shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-bold text-blue-900">新しく追加された予定が {newItems.length}件 あります</div>
              <div className="text-xs text-blue-700 mt-0.5 truncate">
                {newItems.slice(0, 3).map(n => `${n.delivery_date.slice(5)} ${n.project_name}`).join(' / ')}
                {newItems.length > 3 ? ' ほか' : ''}
              </div>
            </div>
            <button
              onClick={markNotificationsSeen}
              className="flex-shrink-0 text-xs font-bold text-white px-3 py-1.5 rounded-lg"
              style={{ background: 'var(--accent-blue)' }}
            >
              確認
            </button>
          </div>
        )}

        {/* 今日の予定サマリー（タブをしまっているときは、左端の ☰ がメニューの入口になる） */}
        <div className={`flex-shrink-0 px-4 py-1.5 bg-white border-b flex items-center gap-2 flex-wrap ${stowed ? 'pt-[calc(0.375rem_+_env(safe-area-inset-top))]' : ''}`}>
          {stowed && (
            <button onClick={() => setMenuOpen(true)} className="relative inline-flex items-center gap-1.5 -ml-1.5 mr-1 px-2.5 py-1.5 rounded-lg text-white text-sm font-bold" style={{ background: '#0d2c66' }}>
              <Icon name="menu" size={18} /> メニュー
              {newItems.length > 0 && <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full border border-white" style={{ background: 'var(--accent-blue)' }} />}
            </button>
          )}
          {navTabNow === 'calendar' && (
            <div className="flex gap-1 mr-1">
              {(['納入', 'めっき'] as const).map(k => (
                <button key={k} onClick={() => { setTab('calendar'); setCalKind(k); if (k === 'めっき' && !platingsLoaded) loadPlatings(); }} className="px-2.5 py-1 rounded-lg text-sm font-bold transition-colors" style={tab === 'calendar' && calKind === k ? { background: '#0d2c66', color: 'white' } : { background: '#f3f4f6', color: '#374151' }}>{k}</button>
              ))}
              <button onClick={() => setTab('list')} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-sm font-bold transition-colors" style={tab === 'list' ? { background: '#0d2c66', color: 'white' } : { background: '#f3f4f6', color: '#374151' }}><Icon name="search" size={14} />検索</button>
            </div>
          )}
          {platingMode ? (
            <>
              <Icon name="calendar" size={16} className="text-gray-500" />
              <span className="text-sm font-bold text-gray-800">めっき予定</span>
              <span className="hidden sm:inline text-xs text-gray-400">Excel取込・手入力で管理</span>
            </>
          ) : (
          <>
          <Icon name={wide ? page.icon : 'calendar'} size={16} className="text-gray-500" />
          <span className="text-sm font-bold text-gray-800">{wide ? page.label : '今日の納入'}</span>
          {wide ? null : todaySummary.total === 0 ? (
            <span className="text-sm text-gray-400">{todayFailed ? '読み込めませんでした' : '予定はありません'}</span>
          ) : (
            <span className="flex items-center gap-1.5 text-sm">
              <span className="font-bold text-gray-800">{todaySummary.total}件</span>
              <span className="px-2 py-0.5 rounded-full text-xs font-medium" style={{ background: 'var(--warn-bg)', color: 'var(--warn-tx)' }}>未納入 {todaySummary.pending}</span>
              <span className="px-2 py-0.5 rounded-full text-xs font-medium" style={{ background: 'var(--ok-bg)', color: 'var(--ok-tx)' }}>納入済み {todaySummary.done}</span>
            </span>
          )}
          {/* 納入遅れ（過ぎたのに未納入）が有ればチップ表示。タップで一覧。 */}
          {overdue && overdue.length > 0 && (
            <button
              onClick={openOverdue}
              className="flex items-center gap-1 px-2 py-0.5 rounded-full text-white text-xs font-bold hover:opacity-90"
              style={{ background: '#dc2626' }}
              title="納入日が過ぎた未納入・一部納入の一覧"
            >
              <Icon name="clock" size={13} /><span>納入遅れ {overdue.length}</span>
            </button>
          )}
          {overdueFailed && !overdue?.length && (
            <button
              onClick={openOverdue}
              className="flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold"
              style={{ background: 'var(--warn-bg)', color: 'var(--warn-tx)' }}
            >
              <Icon name="warning" size={13} /><span>納入遅れ 確認できません</span>
            </button>
          )}
          {/* 日程変更（当初予定日から早まった/遅くなった）が有ればチップ表示。タップで一覧。 */}
          {reschedules && reschedules.length > 0 && (
            <button
              onClick={openReschedule}
              className="flex items-center gap-1 px-2 py-0.5 rounded-full text-white text-xs font-bold hover:opacity-90"
              style={{ background: '#2563eb' }}
              title="当初の予定日から早まった/遅くなった予定の一覧"
            >
              <Icon name="calendar-repeat" size={13} /><span>日程変更 {reschedules.length}</span>
            </button>
          )}
          </>
          )}
          {/* 本日の荷下ろし連絡先（タップで変更） */}
          {!wide && !platingMode && <button
            onClick={() => setShowContact(true)}
            className="ml-auto flex items-center gap-1 text-sm px-2 py-0.5 rounded-lg hover:bg-gray-100"
            title="荷下ろし連絡先"
          >
            <Icon name="phone" size={14} className="text-gray-500" />
            <span className="text-xs text-gray-500">連絡先</span>
            <span className="font-bold text-gray-800">{formatContact(todayContact) || '未設定'}</span>
          </button>}
        </div>

        {/* ---- コンテンツ本体 ---- */}
        {/* ホーム画面追加(standalone PWA)時はホームインジケータ分のsafe-area-inset-bottomが
            加わり、固定フッターナビの実際の高さがpb-16(64px)より高くなる。その差分を
            考慮しないとフッターがカレンダー最終行に重なって見える（Safariタブでは
            safe-area-inset-bottomが0のため発生しない）ため、ここでも同じ分だけ確保する。 */}
        <main className={`flex-1 overflow-hidden flex min-h-0 ${stowed ? 'pb-[env(safe-area-inset-bottom)]' : 'pb-[calc(4rem_+_env(safe-area-inset-bottom))]'} md:pb-0`}>
          <div className="flex-1 overflow-hidden flex flex-col relative min-w-0">
            {loading ? (
              <div className="flex items-center justify-center flex-1">
                <div className="text-gray-400 text-center">
                  <div className="mb-3 flex justify-center text-gray-300"><Icon name="spinner" size={36} className="animate-spin" /></div>
                  <div className="text-sm">読み込み中...</div>
                </div>
              </div>
            ) : (
              <>
                {tab === 'calendar' && calKind === 'めっき' && (
                  <PlatingCalendar
                    platings={platings}
                    onSelect={setSelectedPlating}
                    canEdit={canEdit}
                    onAdd={() => { setEditPlating(null); setShowPlatingForm(true); }}
                    onImportFile={importPlating}
                    importing={platingImporting}
                  />
                )}
                {tab === 'calendar' && calKind === '納入' && (
                  <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
                    {/* スマホのみ：今日 / カレンダー の切替。既定は「今日」 */}
                    <div className="md:hidden flex-shrink-0 flex gap-1.5 px-3 py-2 bg-white border-b border-gray-200">
                      {(['today', 'calendar'] as const).map((v) => (
                        <button
                          key={v}
                          onClick={() => setMobileCalView(v)}
                          className="flex-1 py-1.5 rounded-lg text-sm font-bold transition-colors"
                          style={mobileCalView === v ? { background: '#0d2c66', color: '#fff' } : { background: '#f3f4f6', color: '#374151' }}
                        >
                          {v === 'today' ? '今日' : 'カレンダー'}
                        </button>
                      ))}
                    </div>
                    {/* スマホ：今日の納入一覧（「今日」を選んだとき）。一覧表示を使い回す */}
                    <div className={`md:hidden flex-1 min-h-0 overflow-y-auto bg-gray-100 ${mobileCalView === 'today' ? '' : 'hidden'}`}>
                      {todayItems.length === 0 ? (
                        <div className="text-center py-16 text-gray-400">
                          <div className="mb-3 flex justify-center text-gray-300"><Icon name="calendar" size={40} /></div>
                          <div className="font-medium">{todayFailed ? '読み込めませんでした' : '今日の納入予定はありません'}</div>
                          <div className="text-xs text-gray-400 mt-1">先の予定は「カレンダー」から見られます</div>
                        </div>
                      ) : (
                        <ListView deliveries={todayItems} onSelectDelivery={setSelectedDelivery} />
                      )}
                    </div>
                    {/* カレンダー本体：PC/iPad は常に表示。スマホは「カレンダー」を選んだときだけ */}
                    <div className={`flex-1 min-h-0 flex-col ${mobileCalView === 'today' ? 'hidden md:flex' : 'flex'}`}>
                      <CalendarView
                        deliveries={deliveries}
                        onSelectDelivery={setSelectedDelivery}
                        onDateClick={(date) => setAddDefaultDate(date)}
                        onVisibleMonthChange={setCalendarMonth}
                        onExport={() => setShowExport(true)}
                        canEdit={canEdit}
                      />
                    </div>
                  </div>
                )}
                {/* 納入伝票ギャラリー（納入日の新しい順・伝票だけ） */}
                {tab === 'slips' && (
                  <SlipGallery onOpenDelivery={openDeliveryById} canEdit={canEdit} />
                )}
                {/* ファイル（個人・物件ごと＋全物件共通のPDF/DXF/画像） */}
                {tab === 'resources' && (
                  <ResourcePanel canEdit={canEdit} projectSuggestions={projectOptions} scope="docs" onBack={goBack} />
                )}
                {/* IFC（物件ごと＋全物件共通のBIM 3Dモデル） */}
                {tab === 'ifc' && (
                  <ResourcePanel canEdit={canEdit} projectSuggestions={projectOptions} scope="ifc" onBack={goBack} />
                )}
                {/* ノート（GoodNotes風・本人だけに見える単体のノート） */}
                {tab === 'note' && (
                  <NotebookPanel onBack={goBack} />
                )}
                {/* 荷下ろし写真ギャラリー（降し場所＝工場ごと） */}
                {tab === 'receipts' && (
                  <ReceiptGallery onOpenDelivery={openDeliveryById} canEdit={canEdit} />
                )}
                {/* PC/iPad: 検索結果（検索パネルは右側に常時表示） */}
                {tab === 'list' && (
                  <div className="hidden md:flex flex-1 flex-col overflow-y-auto min-h-0">
                    {searchDirty
                      ? <div className="flex-1" />
                      : hasFilters
                      ? <ListView deliveries={deliveries} onSelectDelivery={setSelectedDelivery} />
                      : <div className="flex flex-1 flex-col items-center justify-center text-gray-400 gap-2">
                          <div className="text-gray-300"><Icon name="search" size={48} /></div>
                          <div className="font-medium text-base">右の条件で絞り込んでください</div>
                        </div>
                    }
                  </div>
                )}
              </>
            )}

            {/* スマホ: 検索ボタンを押すとパネルを閉じて結果を画面いっぱいに表示する
                （検索ボタンを押した後にスクロールしないと結果が見えない状態を解消） */}
            {tab === 'list' && mobileSearchOpen && (
              <div className="md:hidden flex-1 min-h-0 overflow-y-auto">
                <div className="px-3 pt-3 pb-2">
                  <SearchPanel
                    filters={filters}
                    onChange={setFilters}
                    onClose={() => hasFilters ? setMobileSearchOpen(false) : setTab('calendar')}
                    onSearch={() => setMobileSearchOpen(false)}
                    total={deliveries.length}
                    vendors={vendorOptions}
                    projects={projectOptions}
                    unloadLocations={unloadLocationOptions}
                    onDirtyChange={setSearchDirty}
                  />
                </div>
              </div>
            )}
            {tab === 'list' && !mobileSearchOpen && (
              <div className="md:hidden flex-1 min-h-0 flex flex-col overflow-y-auto">
                <div className="px-3 pt-3 pb-2 flex-shrink-0">
                  <button
                    onClick={() => setMobileSearchOpen(true)}
                    className="w-full py-2 text-sm font-medium rounded-lg border border-gray-300 text-gray-600 bg-white flex items-center justify-center gap-1.5"
                  >
                    <Icon name="search" size={16} /> 検索条件を変更
                  </button>
                </div>
                {hasFilters
                  ? <ListView deliveries={deliveries} onSelectDelivery={setSelectedDelivery} />
                  : <div className="flex flex-1 flex-col items-center justify-center text-gray-400 gap-3">
                      <div className="text-gray-300"><Icon name="search" size={48} /></div>
                      <div className="font-medium text-base">検索条件を選択してください</div>
                    </div>
                }
              </div>
            )}
          </div>

          {/* PC/iPad: 検索パネルを右側に常時表示（押して開く操作を不要にする） */}
          {tab === 'list' && (
            <div className="hidden md:block w-72 lg:w-80 xl:w-96 flex-shrink-0 border-l bg-gray-50 overflow-y-auto p-3">
              <SearchPanel filters={filters} onChange={setFilters} onClose={() => setTab('calendar')} total={deliveries.length} vendors={vendorOptions} projects={projectOptions} unloadLocations={unloadLocationOptions} onDirtyChange={setSearchDirty} />
            </div>
          )}
        </main>

        {/* ---- スマホ用 ボトムナビ (md未満)。よく使う4つだけ（予定表・伝票・写真・メニュー） ---- */}
        {/* スマホ用ボトムナビ：よく使う4つだけに絞る。横スクロールを無くして見やすくする。
            他（検索・資料・IFC・ノート・納入遅れ・日程変更・お知らせ・重複チェック等）は「メニュー」から開く */}
        {!stowed && <nav className="md:hidden fixed bottom-0 left-0 right-0 bg-white border-t border-gray-200 flex z-40" style={{paddingBottom: 'env(safe-area-inset-bottom)'}}>
          {([
            { id: 'calendar', icon: 'calendar', label: '予定表' },
            { id: 'slips', icon: 'receipt', label: '伝票' },
            { id: 'receipts', icon: 'camera', label: '写真' },
          ] as { id: Tab; icon: IconName; label: string }[]).map((it) => {
            const active = navTabNow === it.id; // 検索(list)中も「予定表」を点灯（検索は予定表の中から開くため）
            return (
              <button
                key={it.id}
                onClick={() => goTab(it.id)}
                className="flex-1 flex flex-col items-center py-2 gap-0.5 transition-colors"
                style={active ? { color: '#0d2c66' } : { color: '#9ca3af' }}
              >
                <Icon name={it.icon} size={22} />
                <span className="text-[11px] font-medium whitespace-nowrap">{it.label}</span>
                {active && <div className="w-4 h-0.5 rounded-full" style={{ background: '#0d2c66' }} />}
              </button>
            );
          })}
          {/* メニュー（左上 ☰ と同じ中身）。新着お知らせ・納入遅れが有れば赤い印で知らせる */}
          <button
            onClick={() => setMenuOpen(true)}
            aria-label="メニュー"
            className="relative flex-1 flex flex-col items-center py-2 gap-0.5 transition-colors"
            style={{ color: '#9ca3af' }}
          >
            <Icon name="menu" size={22} />
            <span className="text-[11px] font-medium whitespace-nowrap">メニュー</span>
            {(newItems.length > 0 || (overdue?.length ?? 0) > 0) && (
              <span className="absolute top-1.5 right-[28%] w-2.5 h-2.5 rounded-full border border-white" style={{ background: 'var(--accent-blue)' }} />
            )}
          </button>
        </nav>}
      </div>

      {/* ============ モーダル ============ */}
      {selectedDelivery && (
        <DeliveryModal
          delivery={selectedDelivery}
          onClose={() => setSelectedDelivery(null)}
          onMarkDelivered={handleMarkDelivered}
          onMarkPartial={handleMarkPartial}
          onRevertDelivered={handleRevertDelivered}
          onEdit={(d) => { setEditDelivery(d); setSelectedDelivery(null); }}
          onSlipUploaded={handleSlipUploaded}
          canEdit={canEdit}
        />
      )}
      {canEdit && showAddForm && (
        <DeliveryForm
          defaultDate={addDefaultDate}
          onSave={handleAdd}
          onCancel={() => setShowAddForm(false)}
          vendors={vendorOptions}
          projects={projectOptions}
          unloadLocations={unloadLocationOptions}
        />
      )}
      {canEdit && editDelivery && (
        <DeliveryForm
          initial={editDelivery}
          onSave={handleEdit}
          onCancel={() => setEditDelivery(null)}
          onDelete={handleDelete}
          vendors={vendorOptions}
          projects={projectOptions}
          unloadLocations={unloadLocationOptions}
        />
      )}
      {selectedPlating && (
        <PlatingModal
          plating={selectedPlating}
          onClose={() => setSelectedPlating(null)}
          onEdit={(p) => { setEditPlating(p); setSelectedPlating(null); setShowPlatingForm(true); }}
          onDelete={deletePlating}
          canEdit={canEdit}
        />
      )}
      {canEdit && showPlatingForm && (
        <PlatingForm
          initial={editPlating}
          projects={platingProjects}
          galvanizers={platingGalvanizers}
          pickupTos={platingPickupTos}
          onSave={savePlating}
          onCancel={() => { setShowPlatingForm(false); setEditPlating(null); }}
        />
      )}
      {canEdit && showDuplicates && (
        <DuplicateCheck
          onClose={() => setShowDuplicates(false)}
          onSelectDelivery={setSelectedDelivery}
        />
      )}
      {showExport && (
        <ExportDialog
          projects={projectOptions}
          onClose={() => setShowExport(false)}
          onExport={(opts) => { setShowExport(false); handleExport(opts); }}
        />
      )}
      {showNotifications && (
        <NotificationPanel
          onClose={() => setShowNotifications(false)}
          onSelect={openDeliveryById}
        />
      )}
      {showContact && (
        <ContactPanel
          date={ymd(new Date())}
          canEdit={canEdit}
          onClose={() => setShowContact(false)}
          onSaved={(c) => setTodayContact(c)}
        />
      )}
      {showOverdue && (
        <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/50" onClick={() => setShowOverdue(false)}>
          <div className="bg-white w-full md:max-w-2xl md:rounded-2xl rounded-t-2xl max-h-[85vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 text-white flex-shrink-0" style={{ background: '#0d2c66' }}>
              <div className="flex items-center gap-2">
                <Icon name="clock" size={18} />
                <div>
                  <div className="font-bold text-sm">納入遅れ 一覧</div>
                  <div className="text-xs text-white/60">納入日が過ぎた 未納入・一部納入</div>
                </div>
              </div>
              <button onClick={() => setShowOverdue(false)} className="text-white/70 hover:text-white text-2xl leading-none">×</button>
            </div>
            <div className="flex-1 overflow-y-auto">
              {overdueFailed && !overdueLoading && <LoadFailed stale={!!overdue?.length} />}
              {overdueLoading && (!overdue || overdue.length === 0) ? (
                <div className="text-center text-gray-400 py-12 text-sm">読み込み中…</div>
              ) : !overdue || overdue.length === 0 ? (overdueFailed ? null :
                <div className="text-center text-gray-500 py-12">
                  <div className="mb-2 flex justify-center text-green-500"><Icon name="check" size={28} /></div>
                  <div className="text-sm">納入遅れはありません</div>
                </div>
              ) : (
                <ul className="divide-y divide-gray-100">
                  {overdue.map(d => {
                    const days = Math.max(0, Math.floor((overdueAt - new Date(`${d.delivery_date}T00:00:00`).getTime()) / 86400000));
                    const partial = d.status !== '納入済み' && d.is_partial;
                    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d.delivery_date);
                    const dateLabel = m ? `${Number(m[2])}/${Number(m[3])}` : d.delivery_date;
                    return (
                      <li key={d.id}>
                        <button
                          onClick={() => { setShowOverdue(false); openDeliveryById(d.id); }}
                          className="w-full text-left px-4 py-3 flex items-start gap-3 hover:bg-blue-50 transition-colors"
                        >
                          <div className="flex-shrink-0 text-center w-14">
                            <div className="text-base font-bold text-gray-800 tabular-nums">{dateLabel}</div>
                            <div className="text-[10px] font-bold" style={{ color: '#dc2626' }}>{days}日超過</div>
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-bold px-2 py-0.5 rounded-full" style={partial ? { background: 'var(--warn-bg)', color: 'var(--warn-tx)' } : { background: 'var(--late-bg)', color: 'var(--late-tx)' }}>
                                {partial ? '一部納入' : '未納入'}
                              </span>
                              <span className="font-bold text-sm text-gray-800 truncate">{d.project_name}</span>
                            </div>
                            <div className="text-xs text-gray-500 mt-0.5 truncate">
                              {d.item}{d.specification ? `・${d.specification}` : ''}
                            </div>
                            <div className="text-xs text-gray-400 mt-0.5 truncate">
                              {d.vendor || '業者未設定'}{d.unload_location ? `・${d.unload_location}` : ''}
                            </div>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <div className="flex-shrink-0 px-4 py-2.5 border-t bg-gray-50 flex items-center justify-between">
              <span className="text-xs text-gray-500">{overdue && !(overdueFailed && !overdue.length) ? `${overdue.length} 件` : ''}</span>
              <button onClick={loadOverdue} className="inline-flex items-center gap-1 text-xs font-bold px-3 py-1.5 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-100"><Icon name="refresh" size={14} /> 更新</button>
            </div>
          </div>
        </div>
      )}
      {showReschedule && (
        <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/50" onClick={() => setShowReschedule(false)}>
          <div className="bg-white w-full md:max-w-2xl md:rounded-2xl rounded-t-2xl max-h-[85vh] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 text-white flex-shrink-0" style={{ background: '#0d2c66' }}>
              <div className="flex items-center gap-2">
                <Icon name="calendar-repeat" size={18} />
                <div>
                  <div className="font-bold text-sm">日程変更 一覧</div>
                  <div className="text-xs text-white/60">当初の予定日から早まった／遅くなった予定</div>
                </div>
              </div>
              <button onClick={() => setShowReschedule(false)} className="text-white/70 hover:text-white text-2xl leading-none">×</button>
            </div>
            <div className="flex-1 overflow-y-auto">
              {rescheduleFailed && !rescheduleLoading && <LoadFailed stale={!!reschedules?.length} />}
              {rescheduleLoading && (!reschedules || reschedules.length === 0) ? (
                <div className="text-center text-gray-400 py-12 text-sm">読み込み中…</div>
              ) : !reschedules || reschedules.length === 0 ? (rescheduleFailed ? null :
                <div className="text-center text-gray-500 py-12">
                  <div className="mb-2 flex justify-center text-gray-300"><Icon name="calendar-repeat" size={28} /></div>
                  <div className="text-sm">日程が変わった予定はありません</div>
                  <div className="text-xs text-gray-400 mt-1">（当初予定日の記録後に日付を変えた予定が出ます）</div>
                </div>
              ) : (
                [
                  { key: 'earlier', title: '早まった', color: '#2563eb', list: reschedules.filter(d => d.delivery_date < (d.original_delivery_date ?? '')) },
                  { key: 'later', title: '遅くなった', color: '#9a3412', list: reschedules.filter(d => d.delivery_date > (d.original_delivery_date ?? '')) },
                ].map(sec => sec.list.length === 0 ? null : (
                  <div key={sec.key}>
                    <div className="sticky top-0 px-4 py-1.5 text-xs font-bold text-white z-10" style={{ background: sec.color }}>
                      {sec.title}（{sec.list.length}件）
                    </div>
                    <ul className="divide-y divide-gray-100">
                      {sec.list.map(d => {
                        const orig = d.original_delivery_date ?? '';
                        const diff = Math.round((new Date(`${d.delivery_date}T00:00:00`).getTime() - new Date(`${orig}T00:00:00`).getTime()) / 86400000);
                        const fmt = (s: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); return m ? `${Number(m[2])}/${Number(m[3])}` : s; };
                        return (
                          <li key={d.id}>
                            <button
                              onClick={() => { setShowReschedule(false); openDeliveryById(d.id); }}
                              className="w-full text-left px-4 py-3 flex items-start gap-3 hover:bg-blue-50 transition-colors"
                            >
                              <div className="flex-shrink-0 text-center w-24">
                                <div className="text-sm font-bold text-gray-800 tabular-nums">{fmt(orig)} → {fmt(d.delivery_date)}</div>
                                <div className="text-[10px] font-bold" style={{ color: sec.color }}>{Math.abs(diff)}日 {diff < 0 ? '早く' : '遅く'}</div>
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  {d.status === '納入済み' && (
                                    <span className="text-xs font-bold px-2 py-0.5 rounded-full text-white" style={{ background: '#9ca3af' }}>納入済み</span>
                                  )}
                                  <span className="font-bold text-sm text-gray-800 truncate">{d.project_name}</span>
                                </div>
                                <div className="text-xs text-gray-500 mt-0.5 truncate">
                                  {d.item}{d.specification ? `・${d.specification}` : ''}
                                </div>
                                <div className="text-xs text-gray-400 mt-0.5 truncate">
                                  {d.vendor || '業者未設定'}{d.unload_location ? `・${d.unload_location}` : ''}
                                </div>
                              </div>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))
              )}
            </div>
            <div className="flex-shrink-0 px-4 py-2.5 border-t bg-gray-50 flex items-center justify-between">
              <span className="text-xs text-gray-500">{reschedules && !(rescheduleFailed && !reschedules.length) ? `${reschedules.length} 件` : ''}</span>
              <button onClick={loadReschedules} className="inline-flex items-center gap-1 text-xs font-bold px-3 py-1.5 rounded-lg border border-gray-300 text-gray-600 hover:bg-gray-100"><Icon name="refresh" size={14} /> 更新</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Excel/CSV 書き出しダイアログ。物件・日付（範囲）で絞って書き出す。
// どれも未指定なら全件。閲覧のみでも書き出しは可能（読み取り操作）。
function ExportDialog({
  projects,
  onClose,
  onExport,
}: {
  projects: string[];
  onClose: () => void;
  onExport: (opts: { project_name?: string; date_from?: string; date_to?: string }) => void;
}) {
  const [project, setProject] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const invalidRange = from !== '' && to !== '' && from > to;

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative bg-white rounded-t-2xl md:rounded-2xl w-full md:max-w-md animate-slide-up max-h-[92vh] overflow-y-auto md:shadow-2xl">
        <div className="flex items-center justify-between p-4 border-b sticky top-0 bg-white rounded-t-2xl">
          <div className="flex items-center gap-2">
            <Icon name="download" size={18} />
            <h2 className="font-bold text-gray-800">Excel/CSV 書き出し</h2>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-xl font-bold w-8 h-8 flex items-center justify-center rounded-full hover:bg-gray-100">×</button>
        </div>
        <div className="p-4 space-y-4">
          <p className="text-xs text-gray-500">物件・日付で絞って書き出せます。どれも未指定なら全件を書き出します。</p>
          <div>
            <label className="block text-sm text-gray-600 mb-1">物件</label>
            <select
              value={project}
              onChange={e => setProject(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-base outline-none focus:border-blue-500 bg-white"
            >
              <option value="">すべての物件</option>
              {projects.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm text-gray-600 mb-1">日付（開始）</label>
              <input type="date" value={from} onChange={e => setFrom(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-base outline-none focus:border-blue-500" />
            </div>
            <div>
              <label className="block text-sm text-gray-600 mb-1">日付（終了）</label>
              <input type="date" value={to} onChange={e => setTo(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg text-base outline-none focus:border-blue-500" />
            </div>
          </div>
          {invalidRange && <p className="text-sm text-red-600">開始日は終了日より前にしてください。</p>}
        </div>
        <div className="p-4 border-t sticky bottom-0 bg-white flex gap-2">
          <button onClick={onClose} className="flex-1 py-3 rounded-xl border border-gray-300 text-gray-600 font-bold">キャンセル</button>
          <button
            onClick={() => onExport({ project_name: project || undefined, date_from: from || undefined, date_to: to || undefined })}
            disabled={invalidRange}
            className="flex-1 py-3 rounded-xl text-white font-bold disabled:opacity-50"
            style={{ background: '#0d2c66' }}
          >
            書き出す
          </button>
        </div>
      </div>
    </div>
  );
}

// 一覧を読み込めなかったときの案内。「0件」と見分けがつくようにする。
function LoadFailed({ stale }: { stale: boolean }) {
  return (
    <div role="alert" className="m-3 px-3 py-2.5 rounded-lg text-sm flex items-start gap-2" style={{ background: 'var(--warn-bg)', color: 'var(--warn-tx)' }}>
      <Icon name="warning" size={16} className="flex-shrink-0 mt-0.5" />
      <span>
        <b>読み込めませんでした。</b>通信を確認して「更新」を押してください。
        {stale && '下は前回読み込んだ内容です。'}
      </span>
    </div>
  );
}
