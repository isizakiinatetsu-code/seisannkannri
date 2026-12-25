import type { Floors } from './ifcFloors.ts';

// IFCの部材情報を、画面に出す形へ整える（純関数）。
// 元の表は変換時に scripts/ifc-to-glb.cjs がGLBへ入れる。ここでは見せ方だけを決めるので、
// 項目名や並びを変えてもGLBの作り直しは要らない。

/**
 * s: 文字・数値の一覧。
 * p: 部材ごとの行 [製品の番号(無ければ-1), 項目名の番号, 値の番号, 項目名の番号, 値の番号, …]。
 *    行の位置が部材の番号（頂点の _PART と同じ）で、同じ製品の部材は連続している。
 */
export interface PartTable { s: (string | number)[]; p: number[][] }
export interface PartInfo { title: string; sections: { title: string; rows: [string, string][] }[] }

type Props = Map<string, string | number>;

function propsOf(t: PartTable, i: number): Props {
  const row = t.p[i] ?? [];
  const m: Props = new Map();
  for (let k = 1; k + 1 < row.length; k += 2) m.set(String(t.s[row[k]]), t.s[row[k + 1]]);
  return m;
}

/** 部材 i の、ある項目の値を調べる関数。部材は数万件あるので、項目名は番号のまま比べる */
export function column(t: PartTable, name: string): (i: number) => string | number | undefined {
  const k = t.s.indexOf(name);
  return (i) => {
    const row = t.p[i];
    if (k >= 0) for (let q = 1; q + 1 < row.length; q += 2) if (row[q] === k) return t.s[row[q + 1]];
    return undefined;
  };
}

/** 製品ごとの部材の範囲 [最初, 最後]。製品の行と、それに続く部材の行がひとまとまり。製品に属さない部材は1つずつ */
export function* productsIn(t: PartTable): Generator<[number, number]> {
  for (let lo = 0, hi = 0; lo < t.p.length; lo = ++hi) {
    const g = t.p[lo][0] < 0 ? lo : t.p[lo][0];
    while (hi + 1 < t.p.length && t.p[hi + 1][0] === g) hi++;
    yield [lo, hi];
  }
}

/** 同じ製品に属する部材の範囲 [最初, 最後]。製品に属さなければ自分だけ。 */
export function productRange(t: PartTable, i: number): [number, number] {
  const g = t.p[i]?.[0] ?? -1;
  if (g < 0) return [i, i];
  let lo = i, hi = i;
  while (lo > 0 && t.p[lo - 1][0] === g) lo--;
  while (hi + 1 < t.p.length && t.p[hi + 1][0] === g) hi++;
  return [lo, hi];
}

const CLASS_NAME: Record<string, string> = {
  IFCCOLUMN: '柱', IFCBEAM: '梁', IFCPLATE: '板', IFCMEMBER: '部材', IFCMECHANICALFASTENER: 'ボルト', IFCFASTENER: '接合部品',
  IFCDISCRETEACCESSORY: '付属金物', IFCELEMENTASSEMBLY: '製品', IFCSLAB: '床', IFCWALL: '壁', IFCWALLSTANDARDCASE: '壁',
  IFCFOOTING: '基礎', IFCPILE: '杭', IFCREINFORCINGBAR: '鉄筋', IFCSTAIR: '階段', IFCSTAIRFLIGHT: '階段', IFCRAILING: '手すり',
  IFCROOF: '屋根', IFCCOVERING: '仕上げ', IFCDOOR: 'ドア', IFCWINDOW: '窓',
};
// REAL4 が書き出す項目の日本語名。ここに無い項目は元の名前のまま出す。
const LABEL: Record<string, string> = { Data_Floor: '階', Data_Stanza: '節', Data_Area: '工区', Data_Paint: '塗装' };
// 重量(kg)。REAL4 は部材にも製品(組立)にも、この名前で質量(kg)を書く
const WEIGHT = 'Data_Weight(kg)';
// 専用の行で出すので、「場所・製作」には並べない項目
const SHOWN = new Set(['Data_ComponentType', 'Data_Length', 'Data_Width', 'Data_Height', '製品符号', WEIGHT]);

const num = (v: string | number) => (typeof v === 'number' ? Number(v.toFixed(1)).toLocaleString('ja-JP') : v);
const text = (v: string | number | undefined) => (v === undefined ? '' : String(v).trim());
/** 書かれている値。「なし」や「-」は、書かれていないのと同じ */
export const said = (v: string | number | undefined) => { const x = text(v); return x === '-' || x === 'なし' ? '' : x; };

/** floor は、階の一覧で使っている階（lib/ifcFloors.ts）。書かれている階と違うときは、こちらを出す */
export function describePart(t: PartTable, i: number, floor?: string): PartInfo {
  const own = propsOf(t, i);
  const g = t.p[i]?.[0] ?? -1;
  const product = g >= 0 ? propsOf(t, g) : null;
  const cls = text(own.get('@class'));
  const name = text(own.get('@name')), desc = text(own.get('@desc'));

  const part: [string, string][] = [];
  if (name && name !== desc && !/^BoltID=/.test(name)) part.push(['符号', name]);
  if (desc) part.push([own.has('Data_ComponentType') ? '断面' : '説明', desc]);
  if (text(own.get('@mat'))) part.push(['材質', text(own.get('@mat'))]);
  const len = own.get('Data_Length'), w = own.get('Data_Width'), h = own.get('Data_Height');
  if (len !== undefined) part.push(['長さ', `${num(len)} mm`]);
  if (w !== undefined && h !== undefined) part.push(['大きさ', `${num(w)} × ${num(h)} mm`]);
  const wkg = own.get(WEIGHT);
  if (wkg !== undefined) part.push(['重量', `${num(wkg)} kg`]);

  const prod: [string, string][] = [];
  const mark = text(product?.get('@name')) || text(own.get('製品符号'));
  if (mark && mark !== '-') prod.push(['製品符号', mark]);
  const plen = product?.get('Data_Length');
  if (plen !== undefined) prod.push(['製品の長さ', `${num(plen)} mm`]);
  const pwkg = product?.get(WEIGHT);
  if (pwkg !== undefined) prod.push(['製品の重量', `${num(pwkg)} kg`]);

  // 部材に無い項目（ボルトなど）は製品のものを使う。ただし「製作状況」のような製品側の集計値は混ぜない
  const place: [string, string][] = [];
  const rest: Props = new Map([...own].filter(([k]) => !k.startsWith('@')));
  for (const k of Object.keys(LABEL)) if (!rest.has(k) && product?.has(k)) rest.set(k, product.get(k)!);
  const placed = own.get('@floor') ?? product?.get('@floor');
  if (placed !== undefined && !rest.has('Data_Floor')) rest.set('Data_Floor', placed);
  if (floor) rest.set('Data_Floor', floor);
  const order = [...Object.keys(LABEL).filter((k) => rest.has(k)), ...[...rest.keys()].filter((k) => !(k in LABEL))];
  for (const k of order) {
    const v = text(num(rest.get(k)!));
    if (!SHOWN.has(k) && v && v !== '-') place.push([LABEL[k] ?? k, v]);
  }

  return {
    title: text(own.get('Data_ComponentType')) || text(own.get('@type')) || CLASS_NAME[cls] || '部材',
    sections: [
      { title: '部材', rows: part },
      { title: '製品', rows: prod },
      { title: '場所・製作', rows: place },
    ].filter((x) => x.rows.length > 0),
  };
}

// ---- 種類（柱・大梁…）・工区・階ごとの台数 ----

/**
 * 製品1台。lo〜hi は部材の番号の範囲。floors は主材のある階（柱は通っている階の全部）。
 * joints は仕口の部材、jointFloors は仕口1つずつの階（長さが仕口の数）。
 */
export interface Product { lo: number; hi: number; kind: string; area: string; floors: string[]; joints: number[]; jointFloors: string[] }
/** 部材を囲む箱（m、yが上）。THREE.Box3 と同じ形。 */
export interface PartBox { min: Point; max: Point }
type Point = { x: number; y: number; z: number };
/** 絞り込み。null = すべて。area の '' は「工区なし」。 */
export interface Filter { kind: string | null; area: string | null; floor: string | null }

// REAL4 の部材種別 → 画面での種類。ここにある部材が、その製品の主材になる
const MAIN: Record<string, string> = {
  本柱: '柱', 大梁: '大梁', 小梁: '小梁', 間柱: '間柱', ブレース: 'ブレース', 方杖: '方杖', 母屋: '母屋', 胴縁: '胴縁',
};
const JOINT = '仕口';
const JOINT_CORE = '仕口単管'; // 仕口の中心の管。梁の高さが違うと、間の板（ダイアフラム）で上下に分かれる
const JOINT_PARTS = new Set([JOINT_CORE, '通しダイア', '内ダイア', '外ダイア', 'ブラケット', 'スチフナー（仕口）']);
const KIND_ORDER = ['柱', JOINT, '大梁', '小梁', '間柱', '梁', 'ブレース', '方杖', '母屋', '胴縁'];

export const DIAPHRAGMS = new Set(['通しダイア', '内ダイア', '外ダイア']);
const BRACKET = 'ブラケット';

// 1か所の仕口の部材は板1枚ぶん（実測16〜36mm）までしか離れず、別の仕口とは柱をはさんで離れる（実測583mm以上）
const TOUCHING = 0.2;
// 管もブラケットも無い仕口は上下のダイアフラムだけになる。その2枚の間（＝梁せい）の上限（m）
const BEAM_DEPTH = 1;
const touching = (a: PartBox, b: PartBox, y = TOUCHING) =>
  (['x', 'y', 'z'] as const).every((k) => { const room = k === 'y' ? y : TOUCHING; return a.min[k] - b.max[k] < room && b.min[k] - a.max[k] < room; });

/** 触れ合っているものどうしを1まとまりにする（間に入ったものを通してつながる場合も） */
function clusters(parts: number[], boxes: ReadonlyMap<number, PartBox>, y?: number): number[][] {
  const out: number[][] = [];
  for (const i of parts) {
    const mine = [i];
    for (let k = out.length - 1; k >= 0; k--) if (out[k].some((j) => touching(boxes.get(i)!, boxes.get(j)!, y))) mine.push(...out.splice(k, 1)[0]);
    out.push(mine);
  }
  return out;
}

/**
 * 仕口を1か所ずつにまとめ、それぞれを代表する部材（いちばん上の管。無ければダイアフラム）を返す。
 * 柱が切れずに通っている仕口には管が無いので、管だけでなくダイアフラムとブラケットも見る。
 */
function topsOfJoints(parts: number[], typeOf: (i: number) => string, boxes: ReadonlyMap<number, PartBox>): number[] {
  const used = parts.filter((i) => boxes.has(i) && (typeOf(i) === JOINT_CORE || typeOf(i) === BRACKET || DIAPHRAGMS.has(typeOf(i))));
  const joints: number[][] = [], plates: number[] = [];
  for (const c of clusters(used, boxes)) {
    if (c.some((i) => typeOf(i) === JOINT_CORE)) joints.push(c);
    else if (c.some((i) => DIAPHRAGMS.has(typeOf(i)))) { if (c.some((i) => typeOf(i) === BRACKET)) joints.push(c); else plates.push(...c); }
  }
  joints.push(...clusters(plates, boxes, BEAM_DEPTH).filter((c) => c.length > 1)); // 1枚だけの板は、柱の頭の蓋など
  return joints.map((c) => {
    const cores = c.filter((i) => typeOf(i) === JOINT_CORE);
    return (cores.length ? cores : c.filter((i) => DIAPHRAGMS.has(typeOf(i)))).reduce((a, b) => (boxes.get(b)!.max.y > boxes.get(a)!.max.y ? b : a));
  }).sort((a, b) => boxes.get(a)!.min.y - boxes.get(b)!.min.y);
}

/** 製品の一覧。boxes は部材の3Dでの場所（仕口の管がつながっているかを見る）。 */
export function listProducts(t: PartTable, boxes: ReadonlyMap<number, PartBox>, { names, of }: Floors): Product[] {
  const [type, length, cls, area1, area2] = ['Data_ComponentType', 'Data_Length', '@class', 'Data_Area', '建方工区'].map((k) => column(t, k));
  const typed = t.s.includes('Data_ComponentType');
  const floorsOf = (parts: number[]) => [...new Set(parts.map((i) => of[i]))].filter((n) => n >= 0).map((n) => names[n]);
  return Array.from(productsIn(t), ([lo, hi]) => {
    const parts = Array.from({ length: hi - lo + 1 }, (_, k) => lo + k), types = parts.map((i) => text(type(i)));
    let kind = '', longest = -1;
    let area: string | undefined; // 製品の行の値を優先し、無ければ部材の値
    parts.forEach((i, k) => {
      const main = MAIN[types[k]];
      // 柱に間柱が付く、大梁に小梁が付くなどの製品がある。本柱があれば柱、他はいちばん長い主材で決める
      const long = main === '柱' ? Infinity : Number(length(i) ?? 0);
      if (main && long > longest) { kind = main; longest = long; }
      const written = [area1(i), area2(i)].filter((x) => x !== undefined);
      if (written.length) area ??= written.map(said).find(Boolean) ?? '';
    });
    // 種別の入っていないIFC（他のソフト）は、柱と梁だけ分かる
    if (!kind && !typed) { const all = parts.map(cls); kind = all.includes('IFCCOLUMN') ? '柱' : all.includes('IFCBEAM') ? '梁' : ''; }
    // 仕口を数えるのは柱。大梁などにもダイアフラムの付くものがあるので、柱でなければ管のあるものだけ
    const tops = kind === '柱' || types.includes(JOINT_CORE) ? topsOfJoints(parts, (i) => types[i - lo], boxes) : [];
    const mains = parts.filter((_, k) => MAIN[types[k]] === kind);
    return {
      lo, hi, kind, area: area ?? '',
      floors: floorsOf(mains.length ? mains : parts),
      joints: tops.length ? parts.filter((_, k) => JOINT_PARTS.has(types[k])) : [],
      jointFloors: tops.map((i) => names[of[i]] ?? ''),
    };
  });
}

const inArea = (p: Product, area: string | null) => area === null || p.area === area;
// 種類の分からないもの（ばらのボルト等）は台数に数えない
const amount = (p: Product, { kind, floor }: Filter) => {
  if (kind === JOINT) return p.jointFloors.filter((x) => floor === null || x === floor).length;
  return p.kind && (kind === null || p.kind === kind) && (floor === null || p.floors.includes(floor)) ? 1 : 0;
};
/** 絞り込みに合う台数 */
export const countOf = (ps: Product[], f: Filter): number => ps.reduce((n, p) => n + (inArea(p, f.area) ? amount(p, f) : 0), 0);

/** 種類・工区・階の一覧と台数。台数は、ほかの2つで選んだものの中での数。工区が無いIFCでは areas は空。 */
export function countProducts(ps: Product[], f: Filter, floors: string[] = []): Record<'kinds' | 'areas' | 'floors', [string, number][]> {
  const kinds = KIND_ORDER.filter((kind) => ps.some((p) => amount(p, { kind, area: null, floor: null }) > 0));
  const named = [...new Set(ps.map((p) => p.area).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja', { numeric: true }));
  const areas = named.length && ps.some((p) => !p.area && p.kind) ? [...named, ''] : named;
  return {
    kinds: kinds.map((kind) => [kind, countOf(ps, { ...f, kind })]),
    areas: areas.map((area) => [area, countOf(ps, { ...f, area })]),
    floors: floors.map((floor) => [floor, countOf(ps, { ...f, floor })]),
  };
}

/**
 * 絞り込みに合う部材（番号順に 1=出す / 0=隠す）。製品はまるごと出し、仕口は仕口の部材に、階を選んだらその階の部材に限る。
 * 柱はエレクションピース（節の継手）で区切られた1本なので、その階を通っていれば切らずにまるごと出す。
 */
export function visibleParts(t: PartTable, ps: Product[], { names, of }: Floors, f: Filter): Uint8Array {
  const v = new Uint8Array(t.p.length), level = f.floor === null ? null : names.indexOf(f.floor);
  for (const p of ps) {
    if (!inArea(p, f.area)) continue;
    const here = (i: number) => level === null || of[i] === level;
    if (f.kind === JOINT) { for (const i of p.joints) if (here(i)) v[i] = 1; }
    else if (f.kind !== null && p.kind !== f.kind) continue;
    else if (level === null || p.kind === '柱') { if (f.floor === null || p.floors.includes(f.floor)) v.fill(1, p.lo, p.hi + 1); }
    else for (let i = p.lo; i <= p.hi; i++) if (here(i)) v[i] = 1;
  }
  return v;
}
