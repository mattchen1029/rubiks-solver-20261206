// Rubik's Cube solver for make.fun's rubiks-cube-solver-01-run-20261206.
//
// An independent implementation of Herbert Kociemba's two-phase algorithm
// (the published algorithm; no upstream solver code is used here). A cube is
// kept in cubie form (corner/edge permutation + orientation). Phase 1 drives
// the cube into the subgroup <U, D, R2, F2, L2, B2> (corners and edges
// oriented, the four middle-slice edges back in the slice) with an
// iterative-deepening search pruned by orientation/slice tables. Phase 2
// finishes inside the subgroup, pruned by corner/edge permutation tables.
// The search first takes the first solution it meets (at most 22 moves),
// then keeps looking for shorter ones until a fixed node budget is spent,
// so the program is deterministic: it counts work, never the clock.
//
// Usage: node main.ts, reading /input/<id>/cube.txt and writing
// /output/<id>/solution.txt (MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR
// override the directories, as the kit's starter does).

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// ------------------------------------------------------------------ the cube

const FACES = 'URFDLB';
// Corner slots URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; each lists its three
// facelets, the U/D one first. Edge slots UR, UF, UL, UB, DR, DF, DL, DB,
// FR, FL, BL, BR; each lists its two facelets. (Facelet numbers follow the
// kit's net: faces U, R, F, D, L, B, nine facelets each, row by row.)
const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six quarter turns, derived from the cube's geometry (each face's
// stickers rotate, verified against the kit's cube model). Multiply form:
// the cubie now at slot `to` came from slot cp[to], its orientation shifted
// by co[to] (corners, mod 3) or eo[to] (edges, mod 2).
type BasicMove = { cp: number[]; co: number[]; ep: number[]; eo: number[] };
const BASIC: BasicMove[] = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };
const solvedCube = (): Cubie => ({
  cp: [0, 1, 2, 3, 4, 5, 6, 7],
  co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
});

// One quarter turn of `face` (0..5), in place.
function quarterTurn(s: Cubie, face: number): void {
  const m = BASIC[face];
  const cp = new Array<number>(8);
  const co = new Array<number>(8);
  const ep = new Array<number>(12);
  const eo = new Array<number>(12);
  for (let to = 0; to < 8; to++) {
    const from = m.cp[to];
    cp[to] = s.cp[from];
    co[to] = (s.co[from] + m.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = m.ep[to];
    ep[to] = s.ep[from];
    eo[to] = (s.eo[from] + m.eo[to]) % 2;
  }
  s.cp = cp; s.co = co; s.ep = ep; s.eo = eo;
}

// Move number m = face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
function applyMove(s: Cubie, m: number): void {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) quarterTurn(s, face);
}

function parseFacelets(text: string): Cubie | null {
  const s = text;
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = s[CORNER_FACELET[i][ori]];
    const b = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const d = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === a && cc[1] === b && cc[2] === d);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ---------------------------------------------------------------- coordinates

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= n; k++) {
    let v = 1;
    for (let i = 0; i < k; i++) v = (v * (n - i)) / (i + 1);
    CNK[n][k] = v;
  }
}
const cnk = (n: number, k: number): number => (n < k || k < 0 ? 0 : CNK[n][k]);

// Positions of `pieces` in `perm`, sorted ascending.
function positionsOf(perm: number[], pieces: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < perm.length; i++) if (pieces.includes(perm[i])) out.push(i);
  return out;
}

// Colexicographic combination index of sorted positions `pos` (length k).
function combIndex(pos: number[]): number {
  let v = 0;
  for (let j = 0; j < pos.length; j++) v += cnk(pos[j], j + 1);
  return v;
}

// Inverse of combIndex: the sorted positions of k pieces among n.
function unrankComb(index: number, k: number, n: number): number[] {
  const pos = new Array<number>(k);
  let rem = index;
  let top = n;
  for (let j = k - 1; j >= 0; j--) {
    let p = j;
    while (p + 1 < top && cnk(p + 1, j + 1) <= rem) p++;
    pos[j] = p;
    rem -= cnk(p, j + 1);
    top = p;
  }
  return pos;
}

// Lehmer code of `seq` (a permutation of `sorted`), as one number.
function lehmerEncode(seq: number[], sorted: number[]): number {
  const rest = sorted.slice();
  let v = 0;
  for (let i = 0; i < seq.length; i++) {
    const idx = rest.indexOf(seq[i]);
    v = v * rest.length + idx;
    rest.splice(idx, 1);
  }
  return v;
}

// Inverse of lehmerEncode.
function lehmerDecode(code: number, sorted: number[]): number[] {
  const rest = sorted.slice();
  const out: number[] = [];
  let rem = code;
  for (let m = rest.length; m > 0; m--) {
    const f = FACT[m - 1];
    const idx = (rem / f) | 0;
    rem -= idx * f;
    out.push(rest[idx]);
    rest.splice(idx, 1);
  }
  return out;
}

// A coordinate of a subset of pieces: combination index of their positions
// times k! plus the Lehmer code of their order. `pieces` are the piece ids.
function subsetIndex(perm: number[], pieces: number[]): number {
  const pos = positionsOf(perm, pieces);
  const seq = pos.map((p) => perm[p]);
  return combIndex(pos) * FACT[pieces.length] + lehmerEncode(seq, pieces);
}

function subsetSet(perm: number[], pieces: number[], value: number, n: number): void {
  const k = pieces.length;
  const lehmer = value % FACT[k];
  const comb = (value / FACT[k]) | 0;
  const pos = unrankComb(comb, k, n);
  const seq = lehmerDecode(lehmer, pieces);
  // The pieces outside the subset keep their relative order, filling the
  // positions the subset does not take.
  const posSet = new Set(pos);
  const rest: number[] = [];
  for (let p = 0; p < n; p++) if (!posSet.has(p)) rest.push(p);
  const complement: number[] = [];
  for (let i = 0; i < n; i++) if (!pieces.includes(i)) complement.push(i);
  for (let j = 0; j < k; j++) perm[pos[j]] = seq[j];
  for (let j = 0; j < rest.length; j++) perm[rest[j]] = complement[j];
}

// Combine the two three-edge coordinates (each defined for every cube) into
// the six-edge phase-2 coordinate. Only called once the slice edges are
// home, so all six positions lie in the eight U/D slots.
function combineURtoDF(a: number, b: number): number {
  const pa = unrankComb((a / FACT[3]) | 0, 3, 12);
  const oa = lehmerDecode(a % FACT[3], EDGES_3A);
  const pb = unrankComb((b / FACT[3]) | 0, 3, 12);
  const ob = lehmerDecode(b % FACT[3], EDGES_3B);
  const atPos = new Map<number, number>();
  for (let j = 0; j < 3; j++) { atPos.set(pa[j], oa[j]); atPos.set(pb[j], ob[j]); }
  const pos = [...pa, ...pb].sort((x, y) => x - y);
  const seq = pos.map((p) => atPos.get(p) as number);
  return combIndex(pos) * FACT[6] + lehmerEncode(seq, EDGES_6);
}

const CORNERS_6 = [0, 1, 2, 3, 4, 5];
const EDGES_6 = [0, 1, 2, 3, 4, 5];
const EDGES_3A = [0, 1, 2];
const EDGES_3B = [3, 4, 5];
const SLICE_EDGES = [8, 9, 10, 11];

function getTwist(s: Cubie): number {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + s.co[i];
  return v;
}
function setTwist(s: Cubie, v: number): void {
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    s.co[i] = v % 3;
    sum += s.co[i];
    v = (v / 3) | 0;
  }
  s.co[7] = (3 - (sum % 3)) % 3;
}
function getFlip(s: Cubie): number {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + s.eo[i];
  return v;
}
function setFlip(s: Cubie, v: number): void {
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    s.eo[i] = v % 2;
    sum += s.eo[i];
    v = (v / 2) | 0;
  }
  s.eo[11] = (2 - (sum % 2)) % 2;
}
const getSlice = (s: Cubie): number => combIndex(positionsOf(s.ep, SLICE_EDGES));
const getFRtoBR = (s: Cubie): number => subsetIndex(s.ep, SLICE_EDGES);
const getURFtoDLF = (s: Cubie): number => subsetIndex(s.cp, CORNERS_6);
function getURtoDF(s: Cubie): number {
  // Only meaningful once the slice edges are home (phase 2): the six edges
  // UR..DF then sit in the eight U/D slots, so their positions index a
  // combination among 8. During phase 1 the caller tracks URtoUL/UBtoDF
  // instead and combines them at the handoff (see combineURtoDF).
  return subsetIndex(s.ep, EDGES_6);
}
const getURtoUL = (s: Cubie): number => subsetIndex(s.ep, EDGES_3A);
const getUBtoDF = (s: Cubie): number => subsetIndex(s.ep, EDGES_3B);

function setFRtoBR(s: Cubie, v: number): void {
  const k = 4;
  const lehmer = v % FACT[k];
  const comb = (v / FACT[k]) | 0;
  const pos = unrankComb(comb, k, 12);
  const seq = lehmerDecode(lehmer, SLICE_EDGES);
  const posSet = new Set(pos);
  const rest: number[] = [];
  for (let p = 0; p < 12; p++) if (!posSet.has(p)) rest.push(p);
  const complement = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let j = 0; j < k; j++) s.ep[pos[j]] = seq[j];
  for (let j = 0; j < rest.length; j++) s.ep[rest[j]] = complement[j];
}
function setURFtoDLF(s: Cubie, v: number): void { subsetSet(s.cp, CORNERS_6, v, 8); }
function setURtoDF(s: Cubie, v: number): void { subsetSet(s.ep, EDGES_6, v, 8); }
function setURtoUL(s: Cubie, v: number): void { subsetSet(s.ep, EDGES_3A, v, 12); }
function setUBtoDF(s: Cubie, v: number): void { subsetSet(s.ep, EDGES_3B, v, 12); }

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRTOBR = 11880;
const N_URFTODLF = 20160;
const N_URTODF = 20160;
const N_URTOUL = 1320;
const N_UBTODF = 1320;
const N_SLICE = 495;
const N_SLICE_PERM = 24;
// FRtoBR value with the slice edges in their home slots and permutation 0:
// phase-2 moves keep the slice edges in the slice, so this is the base for
// the slice-permutation representatives used in the phase-2 tables.
const FRTOBR_SLICE_HOME = 494 * N_SLICE_PERM;

// --------------------------------------------------------------------- tables

type CoordName = 'twist' | 'flip' | 'frtobr' | 'urf' | 'urtodf' | 'urtoul' | 'ubtodf';
const GET: Record<CoordName, (s: Cubie) => number> = {
  twist: getTwist, flip: getFlip, frtobr: getFRtoBR, urf: getURFtoDLF,
  urtodf: getURtoDF, urtoul: getURtoUL, ubtodf: getUBtoDF,
};
const SET: Record<CoordName, (s: Cubie, v: number) => void> = {
  twist: setTwist, flip: setFlip, frtobr: setFRtoBR, urf: setURFtoDLF,
  urtodf: setURtoDF, urtoul: setURtoUL, ubtodf: setUBtoDF,
};
const SIZE: Record<CoordName, number> = {
  twist: N_TWIST, flip: N_FLIP, frtobr: N_FRTOBR, urf: N_URFTODLF,
  urtodf: N_URTODF, urtoul: N_URTOUL, ubtodf: N_UBTODF,
};

// Move table for one coordinate: tab[value * 18 + move].
function buildMoveTable(name: CoordName): Int32Array {
  const size = SIZE[name];
  const tab = new Int32Array(size * 18);
  const get = GET[name];
  const set = SET[name];
  for (let v = 0; v < size; v++) {
    const s = solvedCube();
    set(s, v);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        quarterTurn(s, f);
        tab[v * 18 + f * 3 + p] = get(s);
      }
      quarterTurn(s, f);
    }
  }
  return tab;
}

// Pruning table by breadth-first search from the solved coordinate.
// `next(i, m)` is the coordinate after move m; `moves` the moves to try.
function buildPrune(size: number, seed: number, moves: number[], next: (i: number, m: number) => number): Int8Array {
  const tab = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  tab[seed] = 0;
  let head = 0;
  let tail = 0;
  queue[tail++] = seed;
  while (head < tail) {
    const cur = queue[head++];
    const d = tab[cur];
    for (let k = 0; k < moves.length; k++) {
      const nx = next(cur, moves[k]);
      if (tab[nx] < 0) {
        tab[nx] = d + 1;
        queue[tail++] = nx;
      }
    }
  }
  return tab;
}

const ALL_MOVES = Array.from({ length: 18 }, (_, m) => m);
// Phase 2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];

let T: {
  twist: Int32Array; flip: Int32Array; frtobr: Int32Array;
  urf: Int32Array; urtodf: Int32Array; urtoul: Int32Array; ubtodf: Int32Array;
  sliceFlip: Int8Array; sliceTwist: Int8Array;
  p2urf: Int8Array; p2urtodf: Int8Array;
} | null = null;

function initTables(): void {
  if (T) return;
  const twist = buildMoveTable('twist');
  const flip = buildMoveTable('flip');
  const frtobr = buildMoveTable('frtobr');
  const urf = buildMoveTable('urf');
  const urtodf = buildMoveTable('urtodf');
  const urtoul = buildMoveTable('urtoul');
  const ubtodf = buildMoveTable('ubtodf');
  // Solved slice combination (slice edges in their home slots) is 494.
  const solvedSlice = combIndex([8, 9, 10, 11]);
  const sliceFlip = buildPrune(N_FLIP * N_SLICE, solvedSlice, ALL_MOVES, (i, m) => {
    const fl = (i / N_SLICE) | 0;
    const sl = i % N_SLICE;
    return flip[fl * 18 + m] * N_SLICE + ((frtobr[(sl * N_SLICE_PERM) * 18 + m] / N_SLICE_PERM) | 0);
  });
  const sliceTwist = buildPrune(N_TWIST * N_SLICE, solvedSlice, ALL_MOVES, (i, m) => {
    const tw = (i / N_SLICE) | 0;
    const sl = i % N_SLICE;
    return twist[tw * 18 + m] * N_SLICE + ((frtobr[(sl * N_SLICE_PERM) * 18 + m] / N_SLICE_PERM) | 0);
  });
  // Phase-2 tables over (corner/edge permutation, slice-edge permutation,
  // corner parity). The slice permutation is frtobr % 24; phase-2 moves keep
  // the slice edges inside the slice, so a representative with combination
  // 494 (slice edges home) stays in the slice.
  const p2urf = buildPrune(N_URFTODLF * N_SLICE_PERM * 2, 0, MOVES2, (i, m) => {
    const p = i % 2;
    const s = ((i / 2) | 0) % N_SLICE_PERM;
    const c = ((i / 2 / N_SLICE_PERM) | 0);
    return (urf[c * 18 + m] * N_SLICE_PERM + (frtobr[(FRTOBR_SLICE_HOME + s) * 18 + m] % N_SLICE_PERM)) * 2 + (p ^ (m % 3 === 1 ? 0 : 1));
  });
  const p2urtodf = buildPrune(N_URTODF * N_SLICE_PERM * 2, 0, MOVES2, (i, m) => {
    const p = i % 2;
    const s = ((i / 2) | 0) % N_SLICE_PERM;
    const c = ((i / 2 / N_SLICE_PERM) | 0);
    return (urtodf[c * 18 + m] * N_SLICE_PERM + (frtobr[(FRTOBR_SLICE_HOME + s) * 18 + m] % N_SLICE_PERM)) * 2 + (p ^ (m % 3 === 1 ? 0 : 1));
  });
  T = { twist, flip, frtobr, urf, urtodf, urtoul, ubtodf, sliceFlip, sliceTwist, p2urf, p2urtodf };
}

// --------------------------------------------------------------------- search

// Moves allowed after a move of face `last` (6 = none): never the same face
// twice running, and opposite faces only in the order U D, R L, F B.
const NEXT1: Int8Array[] = Array.from({ length: 7 }, (_, last) => {
  const out: number[] = [];
  for (let face = 0; face < 6; face++) {
    if (last === 6 || (face !== last && face !== last - 3)) {
      for (let p = 0; p < 3; p++) out.push(face * 3 + p);
    }
  }
  return Int8Array.from(out);
});
const NEXT2: Int8Array[] = Array.from({ length: 7 }, (_, last) =>
  Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3))));

const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const faceOf = (m: number): number => (m / 3) | 0;
const isPhase2Move = (m: number): boolean => MOVES2.includes(m);

const cornerParity = (s: Cubie): number => {
  let n = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (s.cp[j] > s.cp[i]) n++;
  return n % 2;
};

type SolveOpts = { maxLength: number; nodes: number; first: boolean; seed: number[] | null };

function solveCube(cube: Cubie, opts: SolveOpts): number[] | null {
  initTables();
  const t = T as NonNullable<typeof T>;
  const flip0 = getFlip(cube);
  const twist0 = getTwist(cube);
  const frtobr0 = getFRtoBR(cube);
  const urf0 = getURFtoDLF(cube);
  const urtoul0 = getURtoUL(cube);
  const ubtodf0 = getUBtoDF(cube);
  const parity0 = cornerParity(cube);

  const path = new Int8Array(64);
  let best: number[] | null = opts.seed ? opts.seed.slice() : null;
  let bestLen = best ? best.length : opts.maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip: number, twist: number, slice: number): number => {
    const a = t.sliceFlip[flip * N_SLICE + slice];
    const b = t.sliceTwist[twist * N_SLICE + slice];
    return a > b ? a : b;
  };
  const dist2 = (e: number, c: number, s: number, p: number): number => {
    const a = t.p2urtodf[(e * N_SLICE_PERM + s) * 2 + p];
    const b = t.p2urf[(c * N_SLICE_PERM + s) * 2 + p];
    return a > b ? a : b;
  };

  function phase2(depth: number, togo: number, e: number, c: number, s: number, p: number, last: number): boolean {
    if (++spent > opts.nodes) {
      stop = true;
      return false;
    }
    if (togo === 0) return dist2(e, c, s, p) === 0;
    if (dist2(e, c, s, p) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1,
        t.urtodf[e * 18 + m], t.urf[c * 18 + m],
        t.frtobr[(FRTOBR_SLICE_HOME + s) * 18 + m] % N_SLICE_PERM,
        p ^ (m % 3 === 1 ? 0 : 1), faceOf(m))) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1: number): void {
    let a = urtoul0;
    let b = ubtodf0;
    let c = urf0;
    let f = frtobr0;
    let p = parity0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      a = t.urtoul[a * 18 + m];
      b = t.ubtodf[b * 18 + m];
      c = t.urf[c * 18 + m];
      f = t.frtobr[f * 18 + m];
      p = p ^ (m % 3 === 1 ? 0 : 1);
    }
    const e = combineURtoDF(a, b);
    const last = d1 === 0 ? 6 : faceOf(path[d1 - 1]);
    const d2min = dist2(e, c, f % N_SLICE_PERM, p);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, e, c, f % N_SLICE_PERM, p, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (opts.first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth: number, togo: number, flip: number, twist: number, frtobr: number, last: number): void {
    if (++spent > opts.nodes) {
      stop = true;
      return;
    }
    if (togo === 0) {
      const slice = (frtobr / N_SLICE_PERM) | 0;
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !isPhase2Move(path[depth - 1]))) startPhase2(depth);
      return;
    }
    const slice = (frtobr / N_SLICE_PERM) | 0;
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1,
        t.flip[flip * 18 + m], t.twist[twist * 18 + m], t.frtobr[frtobr * 18 + m], faceOf(m));
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) {
    phase1(0, d1, flip0, twist0, frtobr0, 6);
  }
  return best;
}

// ------------------------------------------------------------ per-cube budget

// Total search nodes for the whole set. The search counts nodes, never the
// clock, so two runs write the same bytes.
//
// The two-phase search depends on which axis is the U/D axis, so each cube
// is also solved in the two frames where another axis plays that role, and
// the shortest of the three answers wins. A whole-cube rotation moves the
// stickers (the permutations below, derived from the cube's geometry) and
// renames the colours: stickers from old face f are now on new face
// FM[f]. A move found in a rotated frame maps back through INV (new face
// g was old face INV[g]).
const ROT_A_PERM = [42, 39, 36, 43, 40, 37, 44, 41, 38, 6, 3, 0, 7, 4, 1, 8, 5, 2, 24, 21, 18, 25, 22, 19, 26, 23, 20, 15, 12, 9, 16, 13, 10, 17, 14, 11, 33, 30, 27, 34, 31, 28, 35, 32, 29, 47, 50, 53, 46, 49, 52, 45, 48, 51];
const ROT_B_PERM = [53, 52, 51, 50, 49, 48, 47, 46, 45, 11, 14, 17, 10, 13, 16, 9, 12, 15, 0, 1, 2, 3, 4, 5, 6, 7, 8, 18, 19, 20, 21, 22, 23, 24, 25, 26, 42, 39, 36, 43, 40, 37, 44, 41, 38, 35, 34, 33, 32, 31, 30, 29, 28, 27];
const ROT_A_FM = [4, 0, 2, 1, 3, 5]; // old -> new face (R becomes U)
const ROT_B_FM = [5, 1, 0, 2, 4, 3]; // old -> new face (F becomes U)
const ROT_A_INV = [1, 3, 2, 4, 0, 5]; // new -> old face
const ROT_B_INV = [2, 1, 3, 5, 4, 0]; // new -> old face

type Orientation = { perm: number[] | null; fm: number[]; inv: number[]; share: number };
const ORIENTATIONS: Orientation[] = [
  { perm: null, fm: [0, 1, 2, 3, 4, 5], inv: [0, 1, 2, 3, 4, 5], share: 0.34 },
  { perm: ROT_A_PERM, fm: ROT_A_FM, inv: ROT_A_INV, share: 0.33 },
  { perm: ROT_B_PERM, fm: ROT_B_FM, inv: ROT_B_INV, share: 0.33 },
];

// The facelet string of the cube in a rotated frame.
function rotateFacelets(text: string, o: Orientation): string {
  if (o.perm === null) return text;
  const moved = new Array<string>(54);
  for (let i = 0; i < 54; i++) moved[o.perm[i]] = text[i];
  let out = '';
  for (let i = 0; i < 54; i++) out += FACES[o.fm[FACES.indexOf(moved[i])]];
  return out;
}

const mapMoves = (moves: number[], faceMap: number[]): number[] =>
  moves.map((m) => faceMap[(m / 3) | 0] * 3 + (m % 3));

const TOTAL_NODES = 300000000;

function solveOne(text: string, budget: number): number[] {
  let best: number[] | null = null;
  for (const o of ORIENTATIONS) {
    const share = Math.floor(budget * o.share);
    if (share <= 0) continue;
    const cube = parseFacelets(rotateFacelets(text, o));
    if (cube === null) throw new Error('rotation produced no cube');
    // Seed with the best so far, mapped into this frame; only strictly
    // shorter answers replace it.
    const seed = best === null ? null : mapMoves(best, o.fm);
    const found = solveCube(cube, {
      maxLength: seed === null ? 22 : seed.length - 1,
      nodes: share,
      first: false,
      seed,
    });
    if (found !== null) {
      const back = o.perm === null ? found : mapMoves(found, o.inv);
      if (best === null || back.length < best.length) best = back;
    }
  }
  if (best !== null) return best;
  // Fallback, only if no orientation found anything (not expected at this
  // budget): a first-solution search in the plain frame.
  const cube = parseFacelets(text);
  if (cube === null) return [];
  const retry = solveCube(cube, { maxLength: 22, nodes: 10000000, first: true, seed: null });
  return retry ?? [];
}

// --------------------------------------------------------------------- driver

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

function main(): void {
  const ids = readdirSync(INPUT_DIR).sort();
  // Equal split of the node budget across the set: fixed counts only, so
  // two runs write the same bytes.
  const budgetPerCube = Math.floor(TOTAL_NODES / ids.length);
  for (const id of ids) {
    const text = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
    if (parseFacelets(text) === null) throw new Error(`${id}/cube.txt names no cube`);
    const moves = solveOne(text, budgetPerCube);
    mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
    writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();

export { parseFacelets, solveCube, solveOne, initTables, getTwist, getFlip, getFRtoBR, getURFtoDLF, getURtoDF, getURtoUL, getUBtoDF, getSlice, setTwist, setFlip, setFRtoBR, setURFtoDLF, setURtoDF, setURtoUL, setUBtoDF, solvedCube, applyMove, TOTAL_NODES };
