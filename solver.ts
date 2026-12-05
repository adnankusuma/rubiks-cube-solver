// A strong Rubik's Cube solver for shallow-scrambled 3x3x3 cubes: a Kociemba two-phase
// search run over six decompositions of the cube (the cube, its inverse, two whole-cube
// rotations and their inverses). Each variant is searched by iterative deepening on the
// total length — phase-1 prefixes by increasing length, each finished with an optimal
// phase-2 search — first with capped first-solution dives for an incumbent, then with
// bounded searches under the incumbent until a length is certified optimal for the
// two-phase decomposition or the node budget runs out. All budgets are node counters:
// the solver never reads the clock or the environment, so two runs on the same input
// produce byte-identical output. Every candidate solution is verified by replaying it
// on the cube before it is returned.
//
// The cube model is the standard cubie model (Kociemba's facelet order U, R, F, D, L, B;
// corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR, DF, DL, DB, FR,
// FL, BL, BR), the same conventions the competition's checker uses. A state is cp/co/ep/eo
// and applying a move composes on the right: state := state ∘ move, as in cubejs (MIT,
// Petri Lehtinen et al.), whose published move permutations define the cube's geometry.

export const FACES = 'URFDLB';

// The six clockwise quarter turns as cubie permutations and orientation changes.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

/** A cubie cube: corner permutation/orientation (8), edge permutation/orientation (12). */
export interface Cubie {
  cp: Int8Array;
  co: Int8Array;
  ep: Int8Array;
  eo: Int8Array;
}

export function solvedCubie(): Cubie {
  return {
    cp: Int8Array.from([0, 1, 2, 3, 4, 5, 6, 7]),
    co: new Int8Array(8),
    ep: Int8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    eo: new Int8Array(12),
  };
}

export function cloneCubie(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

/** out := a ∘ b (apply b's permutation in a's frame; the checker's composition order). */
export function composeInto(out: Cubie, a: Cubie, b: Cubie): void {
  const cp = new Int8Array(8);
  const co = new Int8Array(8);
  const ep = new Int8Array(12);
  const eo = new Int8Array(12);
  for (let i = 0; i < 8; i++) {
    const j = b.cp[i];
    cp[i] = a.cp[j];
    co[i] = (a.co[j] + b.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const j = b.ep[i];
    ep[i] = a.ep[j];
    eo[i] = (a.eo[j] + b.eo[i]) & 1;
  }
  out.cp = cp; out.co = co; out.ep = ep; out.eo = eo;
}

export function compose(a: Cubie, b: Cubie): Cubie {
  const out = solvedCubie();
  composeInto(out, a, b);
  return out;
}

/** The 18 moves as cubie cubes: move m = face (m/3) turned (m%3 + 1) quarter turns. */
export const MOVES: Cubie[] = (() => {
  const out: Cubie[] = [];
  for (let f = 0; f < 6; f++) {
    const q: Cubie = {
      cp: Int8Array.from(BASIC[f].cp), co: Int8Array.from(BASIC[f].co),
      ep: Int8Array.from(BASIC[f].ep), eo: Int8Array.from(BASIC[f].eo),
    };
    const h = compose(q, q);
    const t = compose(h, q);
    out.push(q, h, t);
  }
  return out;
})();

/** Applies move m to state in place: state := state ∘ move. */
export function applyMove(state: Cubie, m: number): void {
  const mv = MOVES[m];
  const cp = new Int8Array(8);
  const co = new Int8Array(8);
  const ep = new Int8Array(12);
  const eo = new Int8Array(12);
  for (let i = 0; i < 8; i++) {
    const j = mv.cp[i];
    cp[i] = state.cp[j];
    co[i] = (state.co[j] + mv.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const j = mv.ep[i];
    ep[i] = state.ep[j];
    eo[i] = (state.eo[j] + mv.eo[i]) & 1;
  }
  state.cp = cp; state.co = co; state.ep = ep; state.eo = eo;
}

/** Applies move m to src, writing the result into dst (dst's arrays are reused). */
export function applyMoveInto(dst: Cubie, src: Cubie, m: number): void {
  const mv = MOVES[m];
  const { cp, co, ep, eo } = dst;
  for (let i = 0; i < 8; i++) {
    const j = mv.cp[i];
    cp[i] = src.cp[j];
    co[i] = (src.co[j] + mv.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const j = mv.ep[i];
    ep[i] = src.ep[j];
    eo[i] = (src.eo[j] + mv.eo[i]) & 1;
  }
}

export function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

/** The inverse cube: c ∘ inverse(c) = identity. */
export function inverse(c: Cubie): Cubie {
  const out = solvedCubie();
  for (let i = 0; i < 8; i++) out.cp[c.cp[i]] = i;
  for (let i = 0; i < 8; i++) out.co[i] = (3 - c.co[out.cp[i]]) % 3;
  for (let i = 0; i < 12; i++) out.ep[c.ep[i]] = i;
  for (let i = 0; i < 12; i++) out.eo[i] = c.eo[out.ep[i]];
  return out;
}

/** The inverse of a move sequence: reversed, each move inverted (quarter <-> counter, half fixed). */
export function invertSequence(moves: number[]): number[] {
  const out = new Array<number>(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[moves.length - 1 - i];
    out[i] = (m / 3 | 0) * 3 + (m % 3 === 1 ? 1 : m % 3 === 0 ? 2 : 0);
  }
  return out;
}

export const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------- facelets

const f9 = (face: string, n: number) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f9('U', 9), f9('R', 1), f9('F', 3)], [f9('U', 7), f9('F', 1), f9('L', 3)],
  [f9('U', 1), f9('L', 1), f9('B', 3)], [f9('U', 3), f9('B', 1), f9('R', 3)],
  [f9('D', 3), f9('F', 9), f9('R', 7)], [f9('D', 1), f9('L', 9), f9('F', 7)],
  [f9('D', 7), f9('B', 9), f9('L', 7)], [f9('D', 9), f9('R', 9), f9('B', 7)],
];
const EDGE_FACELET = [
  [f9('U', 6), f9('R', 2)], [f9('U', 8), f9('F', 2)], [f9('U', 4), f9('L', 2)], [f9('U', 2), f9('B', 2)],
  [f9('D', 6), f9('R', 8)], [f9('D', 2), f9('F', 8)], [f9('D', 4), f9('L', 8)], [f9('D', 8), f9('B', 8)],
  [f9('F', 6), f9('R', 4)], [f9('F', 4), f9('L', 6)], [f9('B', 6), f9('L', 4)], [f9('B', 4), f9('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export function toFacelets(c: Cubie): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

/** Parses a 54-letter facelet string into a cubie cube, or null when it names no cube. */
export function fromFacelets(s: string): Cubie | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubie();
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
  if (toFacelets(c) !== s) return null;
  return c;
}

// ---------------------------------------------------------------- coordinates
// Standard Kociemba coordinates. twist: base 3 over co[0..6] (2187). flip: base 2 over
// eo[0..10] (2048). slice: colex rank of the positions of the four slice edges FR, FL, BL,
// BR (495); the solved cube's slice rank is 494 (positions 8, 9, 10, 11). frtobr: slice*24
// plus the factorial rank of the slice edges in position order (11880). cp: factorial rank
// of the corner permutation (40320). udEdge: factorial rank of ep[0..7] (40320), meaningful
// on phase-1 (G1) states, whose first eight positions hold exactly the UD edges.

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 12; k++) {
    CNK[n].push(k > n ? 0 : k === 0 || k === n ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k]);
  }
}

export const N_TWIST = 2187;
export const N_FLIP = 2048;
export const N_SLICE = 495;
export const N_FRTOBR = 11880;
export const N_CP = 40320;
export const N_UDEDGE = 40320;
export const SLICE_SOLVED = 494;

const isSliceEdge = (e: number) => e >= 8;

export function twistOf(c: Cubie): number {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + c.co[i];
  return v;
}

export function flipOf(c: Cubie): number {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i];
  return v;
}

export function sliceOf(c: Cubie): number {
  let v = 0;
  let k = 0;
  for (let i = 0; i < 12; i++) {
    if (isSliceEdge(c.ep[i])) {
      k++;
      v += CNK[i][k];
    }
  }
  return v;
}

export function frtobrOf(c: Cubie): number {
  const sliceEdges: number[] = [];
  for (let i = 0; i < 12; i++) if (isSliceEdge(c.ep[i])) sliceEdges.push(c.ep[i] - 8);
  let perm = 0;
  for (let i = 0; i < 4; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 4; j++) if (sliceEdges[j] < sliceEdges[i]) smaller++;
    perm += smaller * FACT[3 - i];
  }
  return sliceOf(c) * 24 + perm;
}

function permRank(p: ArrayLike<number>, n: number): number {
  let rank = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    rank += smaller * FACT[n - 1 - i];
  }
  return rank;
}

export function cpOf(c: Cubie): number {
  return permRank(c.cp, 8);
}

export function udEdgeOf(c: Cubie): number {
  return permRank(c.ep, 8);
}

/** A representative cubie cube for a twist coordinate (identity permutations). */
function twistRep(v: number): Cubie {
  const c = solvedCubie();
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = v % 3;
    v = (v / 3) | 0;
    sum += c.co[i];
  }
  c.co[7] = (3 - (sum % 3)) % 3;
  return c;
}

function flipRep(v: number): Cubie {
  const c = solvedCubie();
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = v % 2;
    v = (v / 2) | 0;
    sum += c.eo[i];
  }
  c.eo[11] = sum % 2;
  return c;
}

/** A representative for a frtobr coordinate: the given slice positions and slice-edge order. */
function frtobrRep(v: number): Cubie {
  const c = solvedCubie();
  const sliceRank = (v / 24) | 0;
  let perm = v % 24;
  // unrank the colex combination: positions p1<p2<p3<p4 with rank = sum C[p_k][k]
  const pos: number[] = [];
  let rem = sliceRank;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (CNK[p + 1][k] <= rem) p++;
    pos.unshift(p);
    rem -= CNK[p][k];
  }
  // unrank the factorial permutation of [0,1,2,3]
  const avail = [0, 1, 2, 3];
  const order: number[] = [];
  for (let i = 0; i < 4; i++) {
    const f = FACT[3 - i];
    const idx = (perm / f) | 0;
    perm %= f;
    order.push(avail.splice(idx, 1)[0]);
  }
  const ep = new Int8Array(12).fill(-1);
  for (let i = 0; i < 4; i++) ep[pos[i]] = 8 + order[i];
  let next = 0;
  for (let i = 0; i < 12; i++) if (ep[i] < 0) ep[i] = next++;
  c.ep = ep;
  return c;
}

function permRep(rank: number, n: number): number[] {
  const avail = Array.from({ length: n }, (_, i) => i);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = (rank / f) | 0;
    rank %= f;
    out.push(avail.splice(idx, 1)[0]);
  }
  return out;
}

function cpRep(v: number): Cubie {
  const c = solvedCubie();
  c.cp = Int8Array.from(permRep(v, 8));
  return c;
}

function udEdgeRep(v: number): Cubie {
  const c = solvedCubie();
  const p = permRep(v, 8);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
  return c;
}

// ---------------------------------------------------------------- tables

/** Phase 2's moves: U, U2, U', D, D2, D', R2, L2, F2, B2. */
export const MOVES2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
export const isPhase2Move = (m: number) => IN_MOVES2[m] === 1;

/** Faces allowed after `last` face (6 = none): never the same face twice, and opposite
 *  faces only in the canonical order (U before D, R before L, F before B). */
function nextFaces(last: number): number[] {
  const out: number[] = [];
  for (let face = 0; face < 6; face++) {
    if (last === 6 || (face !== last && face !== last - 3)) out.push(face);
  }
  return out;
}
export const NEXT1: Int8Array[] = [];
export const NEXT2: Int8Array[] = [];
for (let last = 0; last < 7; last++) {
  const faces = nextFaces(last);
  const all: number[] = [];
  const sub: number[] = [];
  for (const face of faces) {
    for (let p = 0; p < 3; p++) {
      const m = face * 3 + p;
      all.push(m);
      if (IN_MOVES2[m]) sub.push(m);
    }
  }
  NEXT1.push(Int8Array.from(all));
  NEXT2.push(Int8Array.from(sub));
}

interface Tables {
  twistMove: Int32Array;
  flipMove: Int32Array;
  frtobrMove: Int32Array;
  sliceMove: Int32Array;
  cpMove: Int32Array;
  udEdgeMove: Int32Array;
  slicePermMove: Int32Array;
  sliceTwistPrun: Uint8Array;
  sliceFlipPrun: Uint8Array;
  cornSlicePrun: Uint8Array;
  edgeSlicePrun: Uint8Array;
}

let tables: Tables | null = null;

function twistOfArr(co: ArrayLike<number>): number {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + co[i];
  return v;
}
function flipOfArr(eo: ArrayLike<number>): number {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + eo[i];
  return v;
}
function frtobrOfArr(ep: ArrayLike<number>): number {
  let slice = 0;
  let k = 0;
  const sliceEdges: number[] = [];
  for (let i = 0; i < 12; i++) {
    if (ep[i] >= 8) {
      k++;
      slice += CNK[i][k];
      sliceEdges.push(ep[i] - 8);
    }
  }
  let perm = 0;
  for (let i = 0; i < 4; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 4; j++) if (sliceEdges[j] < sliceEdges[i]) smaller++;
    perm += smaller * FACT[3 - i];
  }
  return slice * 24 + perm;
}

/** Move tables built by composing only the cubie arrays each coordinate reads. */
function buildTwistMove(): Int32Array {
  const table = new Int32Array(N_TWIST * 18);
  const after = new Int8Array(8);
  for (let v = 0; v < N_TWIST; v++) {
    const co = twistRep(v).co;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      for (let i = 0; i < 8; i++) after[i] = (co[mv.cp[i]] + mv.co[i]) % 3;
      table[v * 18 + m] = twistOfArr(after);
    }
  }
  return table;
}
function buildFlipMove(): Int32Array {
  const table = new Int32Array(N_FLIP * 18);
  const after = new Int8Array(12);
  for (let v = 0; v < N_FLIP; v++) {
    const eo = flipRep(v).eo;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      for (let i = 0; i < 12; i++) after[i] = (eo[mv.ep[i]] + mv.eo[i]) & 1;
      table[v * 18 + m] = flipOfArr(after);
    }
  }
  return table;
}
function buildEdgePermMove(size: number, rep: (v: number) => Cubie, extract: (ep: ArrayLike<number>) => number): Int32Array {
  const table = new Int32Array(size * 18);
  const after = new Int8Array(12);
  for (let v = 0; v < size; v++) {
    const ep = rep(v).ep;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      for (let i = 0; i < 12; i++) after[i] = ep[mv.ep[i]];
      table[v * 18 + m] = extract(after);
    }
  }
  return table;
}
function buildCpMove(): Int32Array {
  const table = new Int32Array(N_CP * 18);
  const after = new Int8Array(8);
  for (let v = 0; v < N_CP; v++) {
    const cp = cpRep(v).cp;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      for (let i = 0; i < 8; i++) after[i] = cp[mv.cp[i]];
      table[v * 18 + m] = permRank(after, 8);
    }
  }
  return table;
}

/** Breadth-first exact distances over a product coordinate, from the goal index. */
function bfsPrune(size: number, goal: number, moves: number[], step: (index: number, m: number) => number): Uint8Array {
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  dist[goal] = 0;
  queue[tail++] = goal;
  while (head < tail) {
    const cur = queue[head++];
    const d = dist[cur] + 1;
    for (const m of moves) {
      const nxt = step(cur, m);
      if (dist[nxt] === 255) {
        dist[nxt] = d;
        queue[tail++] = nxt;
      }
    }
  }
  return dist;
}

const ALL_MOVES = Array.from({ length: 18 }, (_, m) => m);

export function initTables(): Tables {
  if (tables) return tables;
  const twistMove = buildTwistMove();
  const flipMove = buildFlipMove();
  const frtobrMove = buildEdgePermMove(N_FRTOBR, frtobrRep, frtobrOfArr);
  const cpMove = buildCpMove();
  const udEdgeMove = buildEdgePermMove(N_UDEDGE, udEdgeRep, (ep) => permRank(ep, 8));

  const sliceMove = new Int32Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++) {
    for (let m = 0; m < 18; m++) sliceMove[s * 18 + m] = (frtobrMove[(s * 24) * 18 + m] / 24) | 0;
  }
  // The slice-edge permutation's move table, taken at the solved slice combination (494),
  // which is where every phase-2 state lives.
  const slicePermMove = new Int32Array(24 * 18);
  for (let sp = 0; sp < 24; sp++) {
    for (let m = 0; m < 18; m++) slicePermMove[sp * 18 + m] = frtobrMove[(SLICE_SOLVED * 24 + sp) * 18 + m] % 24;
  }

  const sliceTwistPrun = bfsPrune(N_TWIST * N_SLICE, SLICE_SOLVED, ALL_MOVES, (i, m) => {
    const twist = (i / N_SLICE) | 0;
    const slice = i % N_SLICE;
    return twistMove[twist * 18 + m] * N_SLICE + sliceMove[slice * 18 + m];
  });
  const sliceFlipPrun = bfsPrune(N_FLIP * N_SLICE, SLICE_SOLVED, ALL_MOVES, (i, m) => {
    const flip = (i / N_SLICE) | 0;
    const slice = i % N_SLICE;
    return flipMove[flip * 18 + m] * N_SLICE + sliceMove[slice * 18 + m];
  });
  const cornSlicePrun = bfsPrune(N_CP * 24, 0, MOVES2, (i, m) => {
    const cp = (i / 24) | 0;
    const sp = i % 24;
    return cpMove[cp * 18 + m] * 24 + slicePermMove[sp * 18 + m];
  });
  const edgeSlicePrun = bfsPrune(N_UDEDGE * 24, 0, MOVES2, (i, m) => {
    const ep = (i / 24) | 0;
    const sp = i % 24;
    return udEdgeMove[ep * 18 + m] * 24 + slicePermMove[sp * 18 + m];
  });

  tables = {
    twistMove, flipMove, frtobrMove, sliceMove, cpMove, udEdgeMove, slicePermMove,
    sliceTwistPrun, sliceFlipPrun, cornSlicePrun, edgeSlicePrun,
  };
  return tables;
}

/** Admissible phase-1 distance estimate: exact distances of the (twist, slice) and
 *  (flip, slice) coordinate pairs, so their max bounds the moves needed to reach G1. */
export function phase1Heuristic(t: Tables, twist: number, flip: number, slice: number): number {
  const a = t.sliceTwistPrun[twist * N_SLICE + slice];
  const b = t.sliceFlipPrun[flip * N_SLICE + slice];
  return a > b ? a : b;
}

/** Admissible phase-2 distance estimate from a G1 state. */
export function phase2Heuristic(t: Tables, cp: number, udEdge: number, slicePerm: number): number {
  const a = t.cornSlicePrun[cp * 24 + slicePerm];
  const b = t.edgeSlicePrun[udEdge * 24 + slicePerm];
  return a > b ? a : b;
}

// ---------------------------------------------------------------- rotations
// Whole-cube rotations as facelet permutations, built from 3D coordinates of the facelets
// (x right, y up, z front). rotX turns about the R-L axis (the U/D faces become F/B), rotZ
// about the F-B axis (the U/D faces become L/R). Solving a rotated cube and mapping the
// solution back through the rotation's move-conjugation table gives a solution of the
// original cube of the same length, with a different two-phase decomposition.

interface FaceletGeom { pos: [number, number, number]; nor: [number, number, number] }

function faceletGeom(): FaceletGeom[] {
  const out: FaceletGeom[] = [];
  for (let face = 0; face < 6; face++) {
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        let pos: [number, number, number];
        let nor: [number, number, number];
        switch (face) {
          case 0: pos = [c - 1, 1, r - 1]; nor = [0, 1, 0]; break; // U: F at the bottom
          case 1: pos = [1, 1 - r, 1 - c]; nor = [1, 0, 0]; break; // R
          case 2: pos = [c - 1, 1 - r, 1]; nor = [0, 0, 1]; break; // F
          case 3: pos = [c - 1, -1, 1 - r]; nor = [0, -1, 0]; break; // D: F at the top
          case 4: pos = [-1, 1 - r, c - 1]; nor = [-1, 0, 0]; break; // L
          default: pos = [1 - c, 1 - r, -1]; nor = [0, 0, -1]; break; // B
        }
        out.push({ pos, nor });
      }
    }
  }
  return out;
}

type Vec = [number, number, number];
function rotationPerm(rot: (v: Vec) => Vec): Int8Array {
  const geom = faceletGeom();
  const index = new Map<string, number>();
  geom.forEach((g, i) => index.set(g.pos.join(',') + '|' + g.nor.join(','), i));
  const perm = new Int8Array(54);
  geom.forEach((g, i) => {
    const np = rot(g.pos);
    const nn = rot(g.nor);
    const j = index.get(np.join(',') + '|' + nn.join(','));
    if (j === undefined) throw new Error('rotation does not map facelets to facelets');
    perm[j] = i; // rotated string at j takes the letter from i
  });
  return perm;
}

function applyPerm(s: string, perm: Int8Array): string {
  const out = new Array<string>(54);
  for (let j = 0; j < 54; j++) out[j] = s[perm[j]];
  return out.join('');
}

/** Rotates a facelet string in space, then renames the colours so the centres match
 *  their faces again (the cubie model holds centres fixed): the result is the rotated
 *  cube as a state of the fixed frame, i.e. the original conjugated by the rotation. */
function rotateString(s: string, perm: Int8Array): string {
  const moved = applyPerm(s, perm);
  const rename = new Map<string, string>();
  for (let face = 0; face < 6; face++) rename.set(moved[9 * face + 4], FACES[face]);
  return moved.split('').map((ch) => rename.get(ch)!).join('');
}

export interface Rotation {
  name: string;
  perm: Int8Array;
  /** conj[m]: the move that, applied to the rotated cube, equals rotating after m. */
  conj: Int8Array;
}

function buildRotation(name: string, rot: (v: Vec) => Vec): Rotation {
  const perm = rotationPerm(rot);
  const solvedStr = toFacelets(solvedCubie());
  const rotSolved = fromFacelets(rotateString(solvedStr, perm));
  if (!rotSolved) throw new Error('rotated solved cube does not parse');
  const conj = new Int8Array(18);
  for (let m = 0; m < 18; m++) {
    const after = solvedCubie();
    applyMove(after, m);
    const target = rotateString(toFacelets(after), perm);
    let found = -1;
    for (let n = 0; n < 18; n++) {
      const cand = cloneCubie(rotSolved);
      applyMove(cand, n);
      if (toFacelets(cand) === target) { found = n; break; }
    }
    if (found < 0) throw new Error('no conjugate move for ' + m);
    conj[m] = found;
  }
  return { name, perm, conj };
}

let rotations: Rotation[] | null = null;
export function getRotations(): Rotation[] {
  if (rotations) return rotations;
  const rotX = buildRotation('x', ([x, y, z]) => [x, -z, y]);
  const rotZ = buildRotation('z', ([x, y, z]) => [-y, x, z]);
  rotations = [rotX, rotZ];
  return rotations;
}

export function rotateCube(c: Cubie, rot: Rotation): Cubie {
  const out = fromFacelets(rotateString(toFacelets(c), rot.perm));
  if (!out) throw new Error('rotated cube does not parse');
  return out;
}

// ---------------------------------------------------------------- two-phase search

/** Searches one variant for a solution of length at most `totalLimit`: phase-1 prefixes
 *  by increasing length, each finished with an optimal phase-2 search within the moves
 *  the limit leaves. Returns the first solution found (or null) and whether the search
 *  ran to completion (false when the node budget cut it: a null is then unproven). */
function solveBounded(t: Tables, start: Cubie, totalLimit: number, budget: { left: number }): { moves: number[] | null; complete: boolean } {
  const twist0 = twistOf(start);
  const flip0 = flipOf(start);
  const slice0 = sliceOf(start);
  const path = new Int8Array(32);
  let spent = 0;
  const limit = budget.left;
  let stop = false;
  let result: number[] | null = null;

  const scratch = solvedCubie();

  function phase2Search(depth: number, togo: number, cp: number, ud: number, sp: number, last: number): boolean {
    if (++spent > limit) { stop = true; return false; }
    if (togo === 0) return cp === 0 && ud === 0 && sp === 0;
    if (phase2Heuristic(t, cp, ud, sp) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2Search(depth + 1, togo - 1, t.cpMove[cp * 18 + m], t.udEdgeMove[ud * 18 + m], t.slicePermMove[sp * 18 + m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1: number): boolean {
    // Replay the phase-1 prefix on the cubie state to get exact phase-2 coordinates.
    scratch.cp = start.cp.slice(); scratch.co = start.co.slice();
    scratch.ep = start.ep.slice(); scratch.eo = start.eo.slice();
    for (let i = 0; i < d1; i++) applyMove(scratch, path[i]);
    const cp = cpOf(scratch);
    const ud = udEdgeOf(scratch);
    const sp = frtobrOf(scratch) % 24;
    const lb2 = phase2Heuristic(t, cp, ud, sp);
    if (d1 + lb2 > totalLimit) return false;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    for (let d2 = lb2; d1 + d2 <= totalLimit; d2++) {
      if (phase2Search(d1, d2, cp, ud, sp, last)) {
        result = Array.from(path.subarray(0, d1 + d2));
        return true;
      }
      if (stop) return false;
    }
    return false;
  }

  function phase1(depth: number, togo: number, twist: number, flip: number, slice: number, last: number): boolean {
    if (++spent > limit) { stop = true; return false; }
    if (togo === 0) {
      if (twist === 0 && flip === 0 && slice === SLICE_SOLVED) {
        if (depth === 0 || !isPhase2Move(path[depth - 1])) return startPhase2(depth);
      }
      return false;
    }
    if (phase1Heuristic(t, twist, flip, slice) > togo) return false;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase1(depth + 1, togo - 1, t.twistMove[twist * 18 + m], t.flipMove[flip * 18 + m], t.sliceMove[slice * 18 + m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  const lb1 = phase1Heuristic(t, twist0, flip0, slice0);
  for (let d1 = lb1; d1 <= totalLimit && !stop; d1++) {
    if (phase1(0, d1, twist0, flip0, slice0, 6)) break;
  }
  budget.left -= Math.min(spent, limit);
  return { moves: result, complete: !stop };
}

// ---------------------------------------------------------------- top level

export interface SolveOptions {
  twoPhaseNodesPerCube: number;
}

/** Verifies a candidate by replaying it on the cube; returns it only if it solves. */
function verified(cube: Cubie, moves: number[]): number[] | null {
  const c = cloneCubie(cube);
  for (const m of moves) applyMove(c, m);
  return isSolved(c) ? moves : null;
}

/** Solves one cube by two-phase search over six variants (the cube, its inverse, two
 *  whole-cube rotations and their inverses): first a capped first-solution dive per
 *  variant for an incumbent, then bounded searches under the incumbent's length until
 *  a length is certified optimal (every variant's search completes with no solution)
 *  or the node budget runs out. Deterministic: budgets are node counters. */
export function solveCube(cube: Cubie, opts: SolveOptions): number[] {
  const t = initTables();
  if (isSolved(cube)) return [];
  const rots = getRotations();

  interface Variant { state: Cubie; mapBack: (sol: number[]) => number[] }
  const variants: Variant[] = [];
  const identity: Variant = { state: cube, mapBack: (s) => s };
  variants.push(identity);
  variants.push({ state: inverse(cube), mapBack: (s) => invertSequence(s) });
  for (const rot of rots) {
    const rc = rotateCube(cube, rot);
    variants.push({
      state: rc,
      mapBack: (s) => s.map((m) => rot.conj[m]),
    });
    variants.push({
      state: inverse(rc),
      mapBack: (s) => invertSequence(s).map((m) => rot.conj[m]),
    });
  }

  // Two-phase stage, in two passes over the variants (the cube, its inverse, two
  // whole-cube rotations and their inverses). First a capped first-solution dive per
  // variant for an incumbent; then bounded searches under the incumbent's length.
  // Variant difficulty varies wildly, so no single variant may eat the whole budget.
  const tpBudget = { left: opts.twoPhaseNodesPerCube };
  let best: number[] | null = null;
  let bestLen = 23;
  const record = (v: Variant, sol: number[] | null): boolean => {
    if (!sol) return false;
    const ok = verified(cube, v.mapBack(sol));
    if (ok && ok.length < bestLen) {
      best = ok;
      bestLen = ok.length;
      return true;
    }
    return false;
  };
  const DIVE_CAP = 400_000;
  for (const v of variants) {
    if (tpBudget.left <= 0) break;
    const cap = Math.min(tpBudget.left, DIVE_CAP);
    const local = { left: cap };
    const r = solveBounded(t, v.state, 22, local);
    tpBudget.left -= cap - local.left;
    record(v, r.moves);
  }
  const lb0 = phase1Heuristic(t, twistOf(cube), flipOf(cube), sliceOf(cube));
  let total = bestLen - 1;
  while (total >= lb0 && tpBudget.left > 0) {
    let allComplete = true;
    let improved = false;
    for (const v of variants) {
      if (tpBudget.left <= 0) { allComplete = false; break; }
      const r = solveBounded(t, v.state, total, tpBudget);
      if (!r.complete) allComplete = false;
      if (record(v, r.moves)) { improved = true; break; }
    }
    if (improved) {
      total = bestLen - 1;
      continue;
    }
    if (allComplete) break; // certified: no variant solves this cube in `total` moves
    total--;
  }

  if (best) return best;
  // Fallback (should not happen): a bounded two-phase run with a large budget.
  const fb = { left: 2_000_000 };
  const r = solveBounded(t, cube, 22, fb);
  if (r.moves) {
    const ok = verified(cube, r.moves);
    if (ok) return ok;
  }
  return [];
}
