import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayMark, isHoliday } from '../lib/holidays.ts';

// その年の祝日・休日を1日ずつ判定して集める
function holidaysOf(year: number): string[] {
  const out: string[] = [];
  for (let t = Date.UTC(year, 0, 1); new Date(t).getUTCFullYear() === year; t += 86400000) {
    const ymd = new Date(t).toISOString().slice(0, 10);
    if (isHoliday(ymd)) out.push(ymd.slice(5));
  }
  return out;
}

test('2025年：振替休日（2/24・5/6・11/24）を含む', () => {
  assert.deepEqual(holidaysOf(2025), [
    '01-01', '01-13', '02-11', '02-23', '02-24', '03-20', '04-29', '05-03', '05-04', '05-05', '05-06',
    '07-21', '08-11', '09-15', '09-23', '10-13', '11-03', '11-23', '11-24',
  ]);
});

test('2026年：祝日に挟まれた国民の休日（9/22）を含む', () => {
  assert.deepEqual(holidaysOf(2026), [
    '01-01', '01-12', '02-11', '02-23', '03-20', '04-29', '05-03', '05-04', '05-05', '05-06',
    '07-20', '08-11', '09-21', '09-22', '09-23', '10-12', '11-03', '11-23',
  ]);
});

test('2027年：春分の日が日曜なので3/22が振替休日', () => {
  assert.deepEqual(holidaysOf(2027), [
    '01-01', '01-11', '02-11', '02-23', '03-21', '03-22', '04-29', '05-03', '05-04', '05-05',
    '07-19', '08-11', '09-20', '09-23', '10-11', '11-03', '11-23',
  ]);
});

// 会社の年間休日カレンダー（2026年9月〜2027年8月）に印刷されている、月ごとの休みの日数
test('会社の休み：月ごとの日数が年間休日カレンダーと一致し、合計120日', () => {
  const printed = [9, 10, 10, 12, 12, 8, 9, 8, 13, 8, 10, 11];
  const counted = printed.map((_, i) => {
    const y = i < 4 ? 2026 : 2027, m = ((8 + i) % 12) + 1;
    let n = 0;
    for (let t = Date.UTC(y, m - 1, 1); new Date(t).getUTCMonth() === m - 1; t += 86400000) {
      const day = new Date(t).getUTCDay();
      if (day === 0 || day === 6 || dayMark(new Date(t).toISOString().slice(0, 10)).closed) n++;
    }
    return n;
  });
  assert.deepEqual(counted, printed);
  assert.equal(counted.reduce((a, b) => a + b), 120);
});

test('会社の休み：平日の休みと、出勤日の祝日を見分ける', () => {
  assert.deepEqual(dayMark('2026-12-28'), { closed: true, red: true, label: '会社休み' });
  assert.deepEqual(dayMark('2027-01-01'), { closed: true, red: true, label: '元日' });
  assert.deepEqual(dayMark('2027-03-22'), { closed: true, red: true, label: '振替休日' });
  assert.deepEqual(dayMark('2027-01-11'), { closed: false, red: false, label: '成人の日' }); // 祝日だが出勤日
  assert.deepEqual(dayMark('2027-01-12'), { closed: false, red: false, label: '' });
  assert.deepEqual(dayMark('2026-12-27'), { closed: false, red: true, label: '' }); // 日曜
});

test('年間休日の表が無い期間は、国の祝日を赤にする', () => {
  assert.deepEqual(dayMark('2027-09-20'), { closed: false, red: true, label: '敬老の日' });
  assert.deepEqual(dayMark('2026-08-11'), { closed: false, red: true, label: '山の日' });
});

test('日付でない文字は祝日にしない', () => {
  assert.equal(isHoliday(''), false);
  assert.equal(isHoliday('2027/01/01'), false);
});
