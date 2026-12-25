// カレンダーの休日。国民の祝日は計算で求め、会社の休みは年間休日カレンダーから写す。

// ---- 会社の年間休日 ----
// 「年間休日カレンダー」のうち、土日以外の休み。新しい年度の表が出たら、期間と日付を足す。
const COMPANY_YEARS = [
  {
    from: '2026-09-01', to: '2027-08-31',
    closed: [
      '2026-09-21', '2026-10-12', '2026-11-23', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31',
      '2027-01-01', '2027-01-04', '2027-03-22', '2027-05-03', '2027-05-04', '2027-05-05',
      '2027-07-19', '2027-08-13', '2027-08-16',
    ],
  },
];

// ---- 国民の祝日 ----
// 対象は2025年以降の予定。法律で祝日が変わったときだけ、ここを直す。
// 春分・秋分は前年2月の官報で正式に決まるが、この計算式は2099年までの見込みと一致する。

const DAY = 86400000;
const at = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d);
const dow = (t: number) => new Date(t).getUTCDay(); // 0=日
/** その月の第n月曜日 */
const nthMonday = (y: number, m: number, n: number) => at(y, m, 1 + ((8 - dow(at(y, m, 1))) % 7) + (n - 1) * 7);
/** 春分(base=20.8431)・秋分(base=23.2488)の日 */
const equinox = (y: number, base: number) =>
  Math.floor(base + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));

const cache = new Map<number, Map<number, string>>();

function holidaysIn(y: number): Map<number, string> {
  const hit = cache.get(y);
  if (hit) return hit;
  const base = new Map([
    [at(y, 1, 1), '元日'], [nthMonday(y, 1, 2), '成人の日'], [at(y, 2, 11), '建国記念の日'], [at(y, 2, 23), '天皇誕生日'],
    [at(y, 3, equinox(y, 20.8431)), '春分の日'], [at(y, 4, 29), '昭和の日'], [at(y, 5, 3), '憲法記念日'],
    [at(y, 5, 4), 'みどりの日'], [at(y, 5, 5), 'こどもの日'], [nthMonday(y, 7, 3), '海の日'], [at(y, 8, 11), '山の日'],
    [nthMonday(y, 9, 3), '敬老の日'], [at(y, 9, equinox(y, 23.2488)), '秋分の日'], [nthMonday(y, 10, 2), 'スポーツの日'],
    [at(y, 11, 3), '文化の日'], [at(y, 11, 23), '勤労感謝の日'],
  ]);
  const all = new Map(base);
  for (const t of base.keys()) {
    // 日曜と重なったら、その後の最初の祝日でない日が振替休日
    if (dow(t) === 0) {
      let s = t + DAY;
      while (base.has(s)) s += DAY;
      all.set(s, '振替休日');
    }
    // 前後を祝日に挟まれた平日は国民の休日
    if (base.has(t + 2 * DAY) && !base.has(t + DAY) && dow(t + DAY) !== 0) all.set(t + DAY, '国民の休日');
  }
  cache.set(y, all);
  return all;
}

const parse = (ymd: string): [number, number] | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return m && [Number(m[1]), at(Number(m[1]), Number(m[2]), Number(m[3]))];
};
const holidayName = (ymd: string) => { const p = parse(ymd); return (p && holidaysIn(p[0]).get(p[1])) ?? ''; };

/** 'YYYY-MM-DD' が国民の祝日・休日か。 */
export const isHoliday = (ymd: string): boolean => holidayName(ymd) !== '';

export interface DayMark {
  closed: boolean; // 会社が休みの平日（土日は曜日で分かるので含めない）
  red: boolean;    // 日付を赤で出す
  label: string;   // 祝日名、または「会社休み」
}

/** カレンダーでの日付の出し方。年間休日の表がある期間は会社の休み、無い期間は国の祝日を赤にする。 */
export function dayMark(ymd: string): DayMark {
  const p = parse(ymd);
  const name = holidayName(ymd);
  const sunday = !!p && dow(p[1]) === 0;
  const year = COMPANY_YEARS.find((c) => c.from <= ymd && ymd <= c.to);
  const closed = !!year?.closed.includes(ymd);
  return { closed, red: sunday || (year ? closed : name !== ''), label: name || (closed ? '会社休み' : '') };
}
