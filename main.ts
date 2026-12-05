// Rubik's Cube solver — an original Kociemba-style two-phase solver, written from scratch.
// Reads /input/<id>/cube.txt (54-letter facelet string, Kociemba order U,R,F,D,L,B) and writes
// /output/<id>/solution.txt (moves separated by spaces, half-turn metric).
// No network, no clock reads, no randomness: the search is bounded by a fixed node budget, so two
// runs on the same input produce byte-identical output.
// Node 22, erasable TypeScript only. Run: node main.ts (MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR
// override /input and /output, as the kit's starter does).

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube definition
// Faces U,R,F,D,L,B. Corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB (0..7).
// Edges UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR (0..11). A move is face*3+power:
// power 0 = quarter turn, 1 = half turn, 2 = counter-quarter turn (half-turn metric).
const FACES = 'URFDLB';
const POW3 = [1, 3, 9, 27, 81, 243, 729];
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
// The six face turns as cubie permutations/orientations (the cube's own definition:
// a turn moves the cubie at m.cp[to] to position `to`, adding m.co[to] / m.eo[to]).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Compose cubie moves: A then B (apply A first, then B).
function composeMove(A: { cp: number[]; co: number[]; ep: number[]; eo: number[] }, B: { cp: number[]; co: number[]; ep: number[]; eo: number[] }) {
  const cp = new Array(8); const co = new Array(8); const ep = new Array(12); const eo = new Array(12);
  for (let to = 0; to < 8; to++) { cp[to] = A.cp[B.cp[to]]; co[to] = (A.co[B.cp[to]] + B.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { ep[to] = A.ep[B.ep[to]]; eo[to] = (A.eo[B.ep[to]] + B.eo[to]) % 2; }
  return { cp, co, ep, eo };
}

// The 18 moves as cubie tables: moveCp[m][to], moveCo[m][to], moveEp[m][to], moveEo[m][to].
const moveCp: number[][] = []; const moveCo: number[][] = [];
const moveEp: number[][] = []; const moveEo: number[][] = [];
for (let f = 0; f < 6; f++) {
  let m = BASIC[f];
  for (let p = 0; p < 3; p++) {
    moveCp.push(m.cp.slice()); moveCo.push(m.co.slice()); moveEp.push(m.ep.slice()); moveEo.push(m.eo.slice());
    m = composeMove(m, BASIC[f]);
  }
}
function moveName(m: number): string { return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3]; }
// Phase-2 moves (the 10 that preserve the G1 subgroup): U,U2,U',D,D2,D',R2,L2,F2,B2.
const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
// Opposite faces: U-D, R-L, F-B.
function isOpposite(a: number, b: number): boolean { return a >= 0 && b >= 0 && ((a + 3) % 6 === b || (b + 3) % 6 === a); }

// ---------------------------------------------------------------- coordinates
function binom(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
function twistIndex(co: number[]): number { let t = 0; for (let i = 0; i < 7; i++) t += co[i] * POW3[i]; return t; }
function twistFromIndex(idx: number, co: number[]): void {
  let s = 0;
  for (let i = 0; i < 7; i++) { co[i] = ((idx / POW3[i]) | 0) % 3; s += co[i]; }
  co[7] = (3 - (s % 3)) % 3;
}
function flipIndex(eo: number[]): number { let f = 0; for (let i = 0; i < 11; i++) f += eo[i] * (1 << i); return f; }
function flipFromIndex(idx: number, eo: number[]): void {
  let s = 0;
  for (let i = 0; i < 11; i++) { eo[i] = (idx >> i) & 1; s += eo[i]; }
  eo[11] = s % 2;
}
// Lehmer code / factorial number system for a permutation of 0..n-1.
function permIndex(a: number[]): number {
  const n = a.length; let idx = 0;
  for (let i = 0; i < n; i++) { let c = 0; for (let j = i + 1; j < n; j++) if (a[j] < a[i]) c++; idx += c * FACT[n - 1 - i]; }
  return idx;
}
function permFromIndex(idx: number, n: number, out: number[]): void {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const d = (idx / f) | 0; idx %= f; out[i] = avail.splice(d, 1)[0]; }
}
// Slice coordinate: positions of the 4 UD-slice edges (FR,FL,BL,BR = 8..11) among the 12 slots
// (combinadic rank, 0..494) times 24 plus the permutation of those 4 edges in those slots (0..23).
function combRank(pos: number[]): number { return binom(pos[0], 1) + binom(pos[1], 2) + binom(pos[2], 3) + binom(pos[3], 4); }
function combUnrank(rank: number, out: number[]): void {
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (binom(n + 1, k) <= rank) n++;
    out[k - 1] = n; rank -= binom(n, k);
  }
}
function sliceIndex(ep: number[]): number {
  const pos: number[] = []; const vals: number[] = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { pos.push(i); vals.push(ep[i] - 8); }
  // Rank the combination so the solved state (slice edges at 8..11) is 0:
  // combRank({8,9,10,11}) = 494, the maximum, so invert it.
  return (494 - combRank(pos)) * 24 + permIndex(vals);
}
function sliceFromIndex(idx: number, ep: number[]): void {
  const pos = [0, 0, 0, 0]; combUnrank(494 - ((idx / 24) | 0), pos);
  const perm = [0, 0, 0, 0]; permFromIndex(idx % 24, 4, perm);
  let u = 0;
  for (let i = 0; i < 12; i++) ep[i] = -1;
  for (let j = 0; j < 4; j++) ep[pos[j]] = 8 + perm[j];
  for (let i = 0; i < 12; i++) if (ep[i] < 0) ep[i] = u++;
}
function cpIndex(cp: number[]): number { return permIndex(cp); }
function cpFromIndex(idx: number, cp: number[]): void { permFromIndex(idx, 8, cp); }
function ep8Index(ep: number[]): number { return permIndex(ep.slice(0, 8)); }
function ep8FromIndex(idx: number, ep: number[]): void {
  permFromIndex(idx, 8, ep);
  ep[8] = 8; ep[9] = 9; ep[10] = 10; ep[11] = 11;
}
function ep4Index(ep: number[]): number { return permIndex([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8]); }
function ep4FromIndex(idx: number, ep: number[]): void {
  for (let i = 0; i < 8; i++) ep[i] = i;
  const tmp = [0, 0, 0, 0]; permFromIndex(idx, 4, tmp);
  for (let i = 0; i < 4; i++) ep[8 + i] = 8 + tmp[i];
}

// ---------------------------------------------------------------- cubie application
const _tcp = new Array(8); const _tco = new Array(8); const _tep = new Array(12); const _teo = new Array(12);
function applyMove(cp: number[], co: number[], ep: number[], eo: number[], m: number): void {
  for (let to = 0; to < 8; to++) { _tcp[to] = cp[moveCp[m][to]]; _tco[to] = (co[moveCp[m][to]] + moveCo[m][to]) % 3; }
  for (let to = 0; to < 12; to++) { _tep[to] = ep[moveEp[m][to]]; _teo[to] = (eo[moveEp[m][to]] + moveEo[m][to]) % 2; }
  for (let i = 0; i < 8; i++) { cp[i] = _tcp[i]; co[i] = _tco[i]; }
  for (let i = 0; i < 12; i++) { ep[i] = _tep[i]; eo[i] = _teo[i]; }
}

// ---------------------------------------------------------------- coordinate move tables
const twistMove = new Uint16Array(2187 * 18);
const flipMove = new Uint16Array(2048 * 18);
const sliceMove = new Uint16Array(11880 * 18);
const cpMove = new Uint16Array(40320 * 10);
const ep8Move = new Uint16Array(40320 * 10);
const ep4Move = new Uint16Array(24 * 10);
{
  const cp = [0, 1, 2, 3, 4, 5, 6, 7]; const co = [0, 0, 0, 0, 0, 0, 0, 0];
  const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; const eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const cp2 = new Array(8); const co2 = new Array(8); const ep2 = new Array(12); const eo2 = new Array(12);
  const rep = (mk: () => void) => {
    for (let i = 0; i < 8; i++) { cp[i] = i; co[i] = 0; }
    for (let i = 0; i < 12; i++) { ep[i] = i; eo[i] = 0; }
    mk();
  };
  for (let t = 0; t < 2187; t++) {
    rep(() => twistFromIndex(t, co));
    for (let m = 0; m < 18; m++) {
      for (let i = 0; i < 8; i++) { cp2[i] = cp[i]; co2[i] = co[i]; }
      for (let i = 0; i < 12; i++) { ep2[i] = ep[i]; eo2[i] = eo[i]; }
      applyMove(cp2, co2, ep2, eo2, m);
      twistMove[t * 18 + m] = twistIndex(co2);
    }
  }
  for (let f = 0; f < 2048; f++) {
    rep(() => flipFromIndex(f, eo));
    for (let m = 0; m < 18; m++) {
      for (let i = 0; i < 8; i++) { cp2[i] = cp[i]; co2[i] = co[i]; }
      for (let i = 0; i < 12; i++) { ep2[i] = ep[i]; eo2[i] = eo[i]; }
      applyMove(cp2, co2, ep2, eo2, m);
      flipMove[f * 18 + m] = flipIndex(eo2);
    }
  }
  for (let s = 0; s < 11880; s++) {
    rep(() => sliceFromIndex(s, ep));
    for (let m = 0; m < 18; m++) {
      for (let i = 0; i < 8; i++) { cp2[i] = cp[i]; co2[i] = co[i]; }
      for (let i = 0; i < 12; i++) { ep2[i] = ep[i]; eo2[i] = eo[i]; }
      applyMove(cp2, co2, ep2, eo2, m);
      sliceMove[s * 18 + m] = sliceIndex(ep2);
    }
  }
  for (let c = 0; c < 40320; c++) {
    rep(() => cpFromIndex(c, cp));
    for (let pi = 0; pi < 10; pi++) {
      for (let i = 0; i < 8; i++) { cp2[i] = cp[i]; co2[i] = co[i]; }
      for (let i = 0; i < 12; i++) { ep2[i] = ep[i]; eo2[i] = eo[i]; }
      applyMove(cp2, co2, ep2, eo2, P2MOVES[pi]);
      cpMove[c * 10 + pi] = cpIndex(cp2);
    }
  }
  for (let e = 0; e < 40320; e++) {
    rep(() => ep8FromIndex(e, ep));
    for (let pi = 0; pi < 10; pi++) {
      for (let i = 0; i < 8; i++) { cp2[i] = cp[i]; co2[i] = co[i]; }
      for (let i = 0; i < 12; i++) { ep2[i] = ep[i]; eo2[i] = eo[i]; }
      applyMove(cp2, co2, ep2, eo2, P2MOVES[pi]);
      ep8Move[e * 10 + pi] = ep8Index(ep2);
    }
  }
  for (let e = 0; e < 24; e++) {
    rep(() => ep4FromIndex(e, ep));
    for (let pi = 0; pi < 10; pi++) {
      for (let i = 0; i < 8; i++) { cp2[i] = cp[i]; co2[i] = co[i]; }
      for (let i = 0; i < 12; i++) { ep2[i] = ep[i]; eo2[i] = eo[i]; }
      applyMove(cp2, co2, ep2, eo2, P2MOVES[pi]);
      ep4Move[e * 10 + pi] = ep4Index(ep2);
    }
  }
}

// ---------------------------------------------------------------- pruning tables (BFS from solved)
function bfsPrune(table: Uint16Array, size: number, stride: number, nMoves: number): Int8Array {
  const dist = new Int8Array(size).fill(-1);
  dist[0] = 0;
  const q = new Int32Array(size);
  let head = 0; let tail = 0;
  q[tail++] = 0;
  while (head < tail) {
    const c = q[head++];
    const d = dist[c] + 1;
    for (let mi = 0; mi < nMoves; mi++) {
      const nc = table[c * stride + mi];
      if (dist[nc] < 0) { dist[nc] = d; q[tail++] = nc; }
    }
  }
  return dist;
}
const twistPrune = bfsPrune(twistMove, 2187, 18, 18);
const flipPrune = bfsPrune(flipMove, 2048, 18, 18);
const slicePrune = bfsPrune(sliceMove, 11880, 18, 18);
const cpPrune = bfsPrune(cpMove, 40320, 10, 10);
const ep8Prune = bfsPrune(ep8Move, 40320, 10, 10);
const ep4Prune = bfsPrune(ep4Move, 24, 10, 10);

// ---------------------------------------------------------------- facelet parsing
const _f = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [_f('U', 9), _f('R', 1), _f('F', 3)], [_f('U', 7), _f('F', 1), _f('L', 3)],
  [_f('U', 1), _f('L', 1), _f('B', 3)], [_f('U', 3), _f('B', 1), _f('R', 3)],
  [_f('D', 3), _f('F', 9), _f('R', 7)], [_f('D', 1), _f('L', 9), _f('F', 7)],
  [_f('D', 7), _f('B', 9), _f('L', 7)], [_f('D', 9), _f('R', 9), _f('B', 7)],
];
const EDGE_FACELET = [
  [_f('U', 6), _f('R', 2)], [_f('U', 8), _f('F', 2)], [_f('U', 4), _f('L', 2)], [_f('U', 2), _f('B', 2)],
  [_f('D', 6), _f('R', 8)], [_f('D', 2), _f('F', 8)], [_f('D', 4), _f('L', 8)], [_f('D', 8), _f('B', 8)],
  [_f('F', 6), _f('R', 4)], [_f('F', 4), _f('L', 6)], [_f('B', 6), _f('L', 4)], [_f('B', 4), _f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };
function fromFacelets(s: string): Cubie | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c: Cubie = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j; c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j; c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}
function toFacelets(c: Cubie): string {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

// ---- combined phase-1 pruning tables (built once at startup) ----
// Single-coordinate distances are weak (max 6-7), so the phase-1 search
// explores far too much. The (slice-combination, twist) table (495 x 2187)
// and the (slice-combination, flip) table (495 x 2048) give a much stronger
// admissible heuristic for reaching G1. NOTE: G1 means twist=0, flip=0 and
// the slice EDGES in the slice — i.e. the slice COMBINATION is 0, the slice
// permutation may be anything (slice coordinate < 24). A full (slice,twist)
// table (11880 x 2187) measures the distance to slice=0 (permutation also
// solved), which is NOT G1: it overestimates the distance to G1, so it
// pruned valid paths, and a G1 test `slice === 0` missed every G1 state
// whose slice permutation was not yet solved. The combination tables fix
// both, and they build far faster.
const sliceCombMove = new Uint16Array(495 * 18);
for (let c = 0; c < 495; c++) {
  for (let m = 0; m < 18; m++) {
    // The combination after a move depends only on the combination before,
    // so read it off the full slice table with permutation 0.
    sliceCombMove[c * 18 + m] = ((sliceMove[(c * 24) * 18 + m] / 24) | 0);
  }
}
function bfsPrune2(coordMoveA: Uint16Array, sizeA: number, coordMoveB: Uint16Array, sizeB: number): Int8Array {
  const total = sizeA * sizeB;
  const dist = new Int8Array(total).fill(-1);
  dist[0] = 0;
  const q = new Int32Array(total);
  let head = 0, tail = 0; q[tail++] = 0;
  while (head < tail) {
    const cur = q[head++]; const d = dist[cur] + 1;
    const a = (cur / sizeB) | 0; const b = cur % sizeB;
    for (let m = 0; m < 18; m++) {
      const na = coordMoveA[a * 18 + m]; const nb = coordMoveB[b * 18 + m];
      const nc = na * sizeB + nb;
      if (dist[nc] < 0) { dist[nc] = d; q[tail++] = nc; }
    }
  }
  return dist;
}
const scTwistPrune = bfsPrune2(sliceCombMove, 495, twistMove, 2187);
const sfPrune = bfsPrune2(sliceCombMove, 495, flipMove, 2048);

// ---- combined phase-2 pruning tables (built once at startup) ----
// Single-coordinate phase-2 distances are weak; combining the corner perm
// (40320) with the slice perm (24) — and the UD-edge perm with the slice perm
// — gives a much stronger admissible heuristic. Each table is ~1M entries.
function bfsPrune2P2(coordMoveA: Uint16Array, sizeA: number, coordMoveB: Uint16Array, sizeB: number): Int8Array {
  const total = sizeA * sizeB;
  const dist = new Int8Array(total).fill(-1);
  dist[0] = 0;
  const q = new Int32Array(total);
  let head = 0, tail = 0; q[tail++] = 0;
  while (head < tail) {
    const cur = q[head++]; const d = dist[cur] + 1;
    const a = (cur / sizeB) | 0; const b = cur % sizeB;
    for (let pi = 0; pi < 10; pi++) {
      const na = coordMoveA[a * 10 + pi]; const nb = coordMoveB[b * 10 + pi];
      const nc = na * sizeB + nb;
      if (dist[nc] < 0) { dist[nc] = d; q[tail++] = nc; }
    }
  }
  return dist;
}
const cpEp4Prune = bfsPrune2P2(cpMove, 40320, ep4Move, 24);
const ep8Ep4Prune = bfsPrune2P2(ep8Move, 40320, ep4Move, 24);
function h2Of(cp: number, ep8: number, ep4: number): number {
  let m = cpEp4Prune[cp * 24 + ep4];
  const b = ep8Ep4Prune[ep8 * 24 + ep4];
  if (b > m) m = b;
  const c = cpPrune[cp]; if (c > m) m = c;
  const d = ep8Prune[ep8]; if (d > m) m = d;
  const e = ep4Prune[ep4]; if (e > m) m = e;
  return m;
}

// Phase-1 heuristic: max of the (slice-combination,twist) table and the
// (slice-combination,flip) table (each is a lower bound on the moves still
// needed to reach G1, where G1 is twist=0, flip=0, slice-combination=0).
function h1Of(twist: number, flip: number, slice: number): number {
  const sc = (slice / 24) | 0;
  const a = scTwistPrune[sc * 2187 + twist];
  const b = sfPrune[sc * 2048 + flip];
  return a > b ? a : b;
}

// ---------------------------------------------------------------- search
// Two-phase branch-and-bound search. Phase 1 (IDA* on twist/flip/slice) reduces the cube to
// the G1 subgroup; phase 2 (IDA* on corner/edge permutations, 10 moves) solves within G1.
// The search is bounded by a fixed NODE budget (not the clock), so it is deterministic:
// the same input always yields the same output. Move order prunes same-face repeats and
// enforces one canonical order for opposite faces (they commute, so nothing is lost).
const MAX_D1 = 12;
const MAX_D2 = 18;
const NODE_BUDGET = 20000000;

let bestLen = 31;
let bestPath: number[] = [];
let nodesUsed = 0;
let searchCutOff = false;
let p2Cache = new Map<number, { best: number; maxLimit: number; path: number[] }>();
let initCube: Cubie | null = null;
// Two-stage search. Stage 1 (seed): the first solution with total <= SEED_MAX
// (22), smallest phase-1 depth first, using a fast fixed-order search that
// runs phase 2 only at exactly depth d1. This captures solutions that need a
// deep phase 1 (d1 up to SEED_MAX_D1) which the branch-and-bound (MAX_D1=12)
// cannot reach — the house baseline wins exactly those cubes (e.g. d1=14,
// d2=8). The seed stops the moment a solution is found, so it is cheap; it
// only sets the starting bound, stage 2 then improves on it. Stage 2 is the
// branch-and-bound below.
// NOTE: there is deliberately NO phase-1 transposition table. An earlier
// version keyed one on (twist, flip, slice, prevFace) only; all G1 states
// share one key per prevFace, so after the first G1 state per prevFace was
// visited every other G1 state was pruned before phase 2 ran on it, and the
// solver missed the G1 states with short phase-2 solutions.
const SEED_MAX = 22;
const SEED_MAX_D1 = 16;
let seedMode = false;
let seedFound = false;

function phase2Coords(path: number[]): [number, number, number] {
  const cp = initCube!.cp.slice(); const co = initCube!.co.slice();
  const ep = initCube!.ep.slice(); const eo = initCube!.eo.slice();
  for (const m of path) applyMove(cp, co, ep, eo, m);
  return [cpIndex(cp), ep8Index(ep), ep4Index(ep)];
}

let p2FoundPath: number[] | null = null;
function phase2DFS(cp: number, ep8: number, ep4: number, depth: number, limit: number, path: number[], prevFace: number): boolean {
  if (searchCutOff) return false;
  if (seedMode && seedFound) return false;
  nodesUsed++;
  if (nodesUsed > NODE_BUDGET) { searchCutOff = true; return false; }
  const h = h2Of(cp, ep8, ep4);
  if (depth + h > limit) return false;
  if (cp === 0 && ep8 === 0 && ep4 === 0) { p2FoundPath = path.slice(); return true; }
  if (depth >= limit) return false;
  // Order candidate moves by increasing resulting heuristic (best-first).
  const cands: number[] = [];
  const hs: number[] = [];
  for (let pi = 0; pi < 10; pi++) {
    const m = P2MOVES[pi];
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (isOpposite(f, prevFace) && f < prevFace) continue;
    const nh = h2Of(cpMove[cp * 10 + pi], ep8Move[ep8 * 10 + pi], ep4Move[ep4 * 10 + pi]);
    cands.push(pi); hs.push(nh);
  }
  for (let i = 1; i < cands.length; i++) {
    const pi = cands[i]; const hh = hs[i]; let j = i - 1;
    while (j >= 0 && hs[j] > hh) { cands[j + 1] = cands[j]; hs[j + 1] = hs[j]; j--; }
    cands[j + 1] = pi; hs[j + 1] = hh;
  }
  for (const pi of cands) {
    const m = P2MOVES[pi];
    const f = (m / 3) | 0;
    path.push(m);
    if (phase2DFS(cpMove[cp * 10 + pi], ep8Move[ep8 * 10 + pi], ep4Move[ep4 * 10 + pi], depth + 1, limit, path, f)) return true;
    path.pop();
    if (searchCutOff) return false;
  }
  return false;
}

function phase2(cp: number, ep8: number, ep4: number, depth1: number, path1: number[], prevFace: number): void {
  const key = (cp * 40320 + ep8) * 24 + ep4;
  const limit = Math.min(bestLen - depth1, MAX_D2);
  const cached = p2Cache.get(key);
  if (cached) {
    if (cached.best < 99) {
      if (depth1 + cached.best < bestLen) { bestLen = depth1 + cached.best; bestPath = path1.concat(cached.path); if (seedMode) seedFound = true; }
      return;
    }
    if (cached.maxLimit >= limit) return;
  }
  const h2 = h2Of(cp, ep8, ep4);
  let foundLen = -1;
  let foundPath: number[] | null = null;
  for (let d2 = h2; d2 <= limit; d2++) {
    if (searchCutOff) break;
    p2FoundPath = null;
    if (phase2DFS(cp, ep8, ep4, 0, d2, [], prevFace)) { foundLen = d2; foundPath = p2FoundPath; break; }
    if (searchCutOff) break;
  }
  if (foundPath) {
    p2Cache.set(key, { best: foundLen, maxLimit: foundLen, path: foundPath });
    if (depth1 + foundLen < bestLen) { bestLen = depth1 + foundLen; bestPath = path1.concat(foundPath); if (seedMode) seedFound = true; }
  } else if (!searchCutOff) {
    p2Cache.set(key, { best: 99, maxLimit: limit, path: [] });
  }
}

// Seed phase-1 (the baseline's structure): phase 2 is run ONLY when the
// search reaches exactly depth d1 in G1, and only when the last move is not
// itself a phase-2 move (otherwise the cube was already in G1 at depth d1-1,
// so the same total is reachable from there). Fixed move order, no per-node
// sort: this is what makes a deep-d1 search fast enough to afford.
const P2MOVE_SET = new Set([0, 1, 2, 4, 7, 9, 10, 11, 13, 16]);
function seedPhase1(twist: number, flip: number, slice: number, depth: number, togo: number, path: number[], prevFace: number): void {
  if (searchCutOff) return;
  if (seedFound) return;
  nodesUsed++;
  if (nodesUsed > NODE_BUDGET) { searchCutOff = true; return; }
  if (h1Of(twist, flip, slice) > togo) return;
  if (togo === 0) {
    if (twist === 0 && flip === 0 && slice < 24 && (depth === 0 || !P2MOVE_SET.has(path[depth - 1]))) {
      const [cp, ep8, ep4] = phase2Coords(path);
      phase2(cp, ep8, ep4, depth, path, prevFace);
    }
    return;
  }
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (isOpposite(f, prevFace) && f < prevFace) continue;
    path.push(m);
    seedPhase1(twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m], depth + 1, togo - 1, path, f);
    path.pop();
    if (searchCutOff) return;
    if (seedFound) return;
  }
}

function phase1DFS(twist: number, flip: number, slice: number, depth: number, maxDepth: number, path: number[], prevFace: number): void {
  if (searchCutOff) return;
  if (seedMode && seedFound) return;
  nodesUsed++;
  if (nodesUsed > NODE_BUDGET) { searchCutOff = true; return; }
  const h = h1Of(twist, flip, slice);
  if (depth + h > maxDepth) return;
  if (depth + h >= bestLen) return;
  // Run phase 2 at every G1 node (not only at the depth limit): a G1 state
  // reached early can still yield the best total, and the search now has
  // budget to spare. The p2Cache keeps repeat states cheap. G1 is twist=0,
  // flip=0 and slice-combination=0, i.e. slice coordinate < 24 (the slice
  // permutation may be anything).
  if (twist === 0 && flip === 0 && slice < 24) {
    const [cp, ep8, ep4] = phase2Coords(path);
    phase2(cp, ep8, ep4, depth, path, prevFace);
    if (searchCutOff) return;
    if (seedMode && seedFound) return;
  }
  if (depth >= maxDepth) return;
  // Order candidate moves by increasing resulting heuristic (best-first).
  const cands: number[] = [];
  const hs: number[] = [];
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (isOpposite(f, prevFace) && f < prevFace) continue;
    const nh = h1Of(twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m]);
    cands.push(m); hs.push(nh);
  }
  for (let i = 1; i < cands.length; i++) {
    const mm = cands[i]; const hh = hs[i]; let j = i - 1;
    while (j >= 0 && hs[j] > hh) { cands[j + 1] = cands[j]; hs[j + 1] = hs[j]; j--; }
    cands[j + 1] = mm; hs[j + 1] = hh;
  }
  for (const m of cands) {
    const f = (m / 3) | 0;
    path.push(m);
    phase1DFS(twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m], depth + 1, maxDepth, path, f);
    path.pop();
    if (searchCutOff) return;
    if (seedMode && seedFound) return;
  }
}

function solveCube(facelets: string): number[] | null {
  const cube = fromFacelets(facelets);
  if (!cube) return null;
  initCube = cube;
  const tw = twistIndex(cube.co);
  const fl = flipIndex(cube.eo);
  const sl = sliceIndex(cube.ep);
  const cp0 = cpIndex(cube.cp);
  const e80 = ep8Index(cube.ep);
  const e40 = ep4Index(cube.ep);
  // Solved only when ALL six coordinates are 0 (being in G1 alone is not solved).
  if (tw === 0 && fl === 0 && sl === 0 && cp0 === 0 && e80 === 0 && e40 === 0) return [];
  const h0 = h1Of(tw, fl, sl);
  p2Cache = new Map();
  // Stage 1 (seed): first solution with total <= SEED_MAX (22), smallest d1
  // first. This captures solutions that need a deep phase 1 (d1 up to
  // SEED_MAX_D1) which the branch-and-bound (MAX_D1=12) cannot reach. The
  // seed stops the moment a solution is found, so it is cheap; it only sets
  // the starting bound, stage 2 then improves on it.
  bestLen = SEED_MAX + 1;
  bestPath = [];
  nodesUsed = 0;
  searchCutOff = false;
  seedMode = true; seedFound = false;
  for (let d1 = h0; d1 <= SEED_MAX_D1 && !seedFound; d1++) {
    if (searchCutOff) break;
    seedPhase1(tw, fl, sl, 0, d1, [], -1);
  }
  seedMode = false;
  // Stage 2 (improve): branch-and-bound over d1 <= MAX_D1, starting from the
  // seed's bound. If the seed found nothing, start from the loose bound 31.
  if (!seedFound) { bestLen = 31; bestPath = []; }
  nodesUsed = 0;
  searchCutOff = false;
  // Iterative deepening DFS on the phase-1 depth.
  for (let d1limit = h0; d1limit <= MAX_D1; d1limit++) {
    if (searchCutOff) break;
    phase1DFS(tw, fl, sl, 0, d1limit, [], -1);
  }
  if (bestPath.length === 0) return null;
  return bestPath;
}

// ---------------------------------------------------------------- main
function main(): void {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const moves = solveCube(facelets);
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), (moves ? moves.map(moveName).join(' ') : '') + '\n');
  }
}
main();
