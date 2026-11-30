// Rubik's Cube solver — an original Kociemba two-phase solver in plain JavaScript.
// Node 22, no dependencies, no network, deterministic: the search is budgeted by
// counted nodes, never by the wall clock, so two runs write identical bytes.
//
// Usage (make.fun program/v1): node /bot/main.ts reads /input/<id>/cube.txt and
// writes /output/<id>/solution.txt for every instance id, in one run.
//
// Scoring is by solution length in the half-turn metric, so the solver searches
// for the shortest solution it can find inside a fixed per-cube node budget:
// first any solution of at most 22 moves, then shorter and shorter targets
// until the budget is spent or the target is proved unreachable.
//
// SPDX-License-Identifier: MIT

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// ---------------------------------------------------------------------------
// Cube model
//
// A cube state is four arrays: cp/co (8 corners) and ep/eo (12 edges).
// Corners: 0 URF, 1 UFL, 2 ULB, 3 UBR, 4 DFR, 5 DLF, 6 DBL, 7 DRB.
// Edges:   0 UR, 1 UF, 2 UL, 3 UB, 4 DR, 5 DF, 6 DL, 7 DB, 8 FR, 9 FL, 10 BL, 11 BR.
// A clockwise quarter turn of face f sends the cubie at position CP[f][to] to
// position `to`, adding CO[f][to] (mod 3) to a corner's twist and EO[f][to]
// (mod 2) to an edge's flip. Move number m = face * 3 + power, where power 0
// is a quarter turn, 1 a half turn, 2 a counter-quarter turn; a move of power
// p is the quarter turn applied p + 1 times. Faces are U R F D L B (0..5).
// ---------------------------------------------------------------------------

export const FACES = 'URFDLB';
const MOVE_NAME = [];
for (let f = 0; f < 6; f++)
  for (let p = 0; p < 3; p++) MOVE_NAME.push(FACES[f] + ['', '2', "'"][p]);

// Corner permutation of each face's quarter turn.
const CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U: URF<-UBR, UFL<-URF, ULB<-UFL, UBR<-ULB
  [4, 1, 2, 0, 7, 5, 6, 3], // R: URF<-DFR, UBR<-URF, DFR<-DRB, DRB<-UBR
  [1, 5, 2, 3, 0, 4, 6, 7], // F: URF<-UFL, UFL<-DLF, DFR<-URF, DLF<-DFR
  [0, 1, 2, 3, 5, 6, 7, 4], // D: DFR<-DLF, DLF<-DBL, DBL<-DRB, DRB<-DFR
  [0, 2, 6, 3, 4, 1, 5, 7], // L: UFL<-ULB, ULB<-DBL, DLF<-UFL, DBL<-DLF
  [0, 1, 3, 7, 4, 5, 2, 6], // B: ULB<-UBR, UBR<-DRB, DBL<-ULB, DRB<-DBL
];
// Corner twist added by each face's quarter turn.
const CO = [
  [0, 0, 0, 0, 0, 0, 0, 0], // U
  [2, 0, 0, 1, 1, 0, 0, 2], // R
  [1, 2, 0, 0, 2, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 1, 2, 0, 0, 2, 1, 0], // L
  [0, 0, 1, 2, 0, 0, 2, 1], // B
];
// Edge permutation of each face's quarter turn.
const EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],  // U: UR<-UB, UF<-UR, UL<-UF, UB<-UL
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],  // R: UR<-FR, FR<-DR, DR<-BR, BR<-UR
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],  // F: UF<-FL, FL<-DF, DF<-FR, FR<-UF
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],  // D: DR<-DF, DF<-DL, DL<-DB, DB<-DR
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],  // L: UL<-BL, BL<-DL, DL<-FL, FL<-UL
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],  // B: UB<-BR, BR<-DB, DB<-BL, BL<-UB
];
// Edge flip added by each face's quarter turn.
const EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // U
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // R
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // L
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1], // B
];

/** A fresh solved cube state. */
function solvedState() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

/** Apply one quarter turn of face f to state s, in place. */
function turnFace(s, f) {
  const cp = s.cp, co = s.co, ep = s.ep, eo = s.eo;
  const ncp = new Array(8), nco = new Array(8);
  const nep = new Array(12), neo = new Array(12);
  const cpf = CP[f], cof = CO[f], epf = EP[f], eof = EO[f];
  for (let to = 0; to < 8; to++) {
    ncp[to] = cp[cpf[to]];
    nco[to] = (co[cpf[to]] + cof[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    nep[to] = ep[epf[to]];
    neo[to] = (eo[epf[to]] + eof[to]) % 2;
  }
  s.cp = ncp; s.co = nco; s.ep = nep; s.eo = neo;
}

/** Apply move m (face * 3 + power) to state s, in place. */
export function applyMove(s, m) {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) turnFace(s, f);
}

/** Apply a list of move numbers to state s, in place. */
function applyMoves(s, moves) {
  for (let i = 0; i < moves.length; i++) applyMove(s, moves[i]);
}

// ---------------------------------------------------------------------------
// Facelet strings (Kociemba order: faces U R F D L B, nine facelets each,
// read row by row as the face is seen from outside, U up for the side faces).
//
// For corner slot i, CORNER_FACELET[i] lists the three facelet indexes of the
// corner's U/D facelet, then the other two in clockwise order; for edge slot
// i, EDGE_FACELET[i] lists its two facelet indexes. A corner's colour string
// and an edge's colour string name the cubie that sits there.
// ---------------------------------------------------------------------------

const facelet = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [facelet('U', 9), facelet('R', 1), facelet('F', 3)],
  [facelet('U', 7), facelet('F', 1), facelet('L', 3)],
  [facelet('U', 1), facelet('L', 1), facelet('B', 3)],
  [facelet('U', 3), facelet('B', 1), facelet('R', 3)],
  [facelet('D', 3), facelet('F', 9), facelet('R', 7)],
  [facelet('D', 1), facelet('L', 9), facelet('F', 7)],
  [facelet('D', 7), facelet('B', 9), facelet('L', 7)],
  [facelet('D', 9), facelet('R', 9), facelet('B', 7)],
];
const EDGE_FACELET = [
  [facelet('U', 6), facelet('R', 2)],
  [facelet('U', 8), facelet('F', 2)],
  [facelet('U', 4), facelet('L', 2)],
  [facelet('U', 2), facelet('B', 2)],
  [facelet('D', 6), facelet('R', 8)],
  [facelet('D', 2), facelet('F', 8)],
  [facelet('D', 4), facelet('L', 8)],
  [facelet('D', 8), facelet('B', 8)],
  [facelet('F', 6), facelet('R', 4)],
  [facelet('F', 4), facelet('L', 6)],
  [facelet('B', 6), facelet('L', 4)],
  [facelet('B', 4), facelet('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** Parse a 54-letter facelet string into a cube state, or null if invalid. */
export function faceletsToState(str) {
  if (typeof str !== 'string' || !/^[URFDLB]{54}$/.test(str)) return null;
  for (let i = 0; i < 6; i++) if (str[9 * i + 4] !== FACES[i]) return null;
  const s = solvedState();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    // The twist is the position of the U/D colour among the three facelets.
    let ori = 0;
    while (ori < 3 && str[CORNER_FACELET[i][ori]] !== 'U' && str[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c1 = str[CORNER_FACELET[i][(ori + 1) % 3]];
    const c2 = str[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === str[CORNER_FACELET[i][ori]] && cc[1] === c1 && cc[2] === c2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    s.cp[i] = j;
    s.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = str[EDGE_FACELET[i][0]];
    const b = str[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    s.ep[i] = j;
    s.eo[i] = o;
  }
  if (stateToFacelets(s) !== str) return null;
  return s;
}

/** A cube state back to its 54-letter facelet string. */
export function stateToFacelets(s) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++)
    for (let n = 0; n < 3; n++)
      out[CORNER_FACELET[i][(n + s.co[i]) % 3]] = CORNER_COLOR[s.cp[i]][n];
  for (let i = 0; i < 12; i++)
    for (let n = 0; n < 2; n++)
      out[EDGE_FACELET[i][(n + s.eo[i]) % 2]] = EDGE_COLOR[s.ep[i]][n];
  return out.join('');
}

// ---------------------------------------------------------------------------
// Coordinates
//
// The two-phase search works on coordinates, not on cubie arrays:
//   twist  0..2186  corner twists of the first seven corners (base 3)
//   flip   0..2047  edge flips of the first eleven edges (base 2)
//   slice  0..11879 where the four UD-slice edges (FR FL BL BR) sit, and in
//          which order: combination index (0..494) * 24 + permutation (0..23)
//   cperm  0..40319 permutation of the eight corners (factorial number system)
//   eperm8 0..40319 permutation of the eight non-slice edges
//   sperm  0..23    permutation of the four slice edges within the slice slots
//
// Phase 1 ends in the subgroup G1: twist = 0, flip = 0, and the slice
// combination 494 (every slice edge in the UD slice). Phase 2 then solves
// inside G1 with only U/D quarter turns and R/L/F/B half turns, tracked by
// (cperm, eperm8, sperm).
// ---------------------------------------------------------------------------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
// Binomial coefficients C(n, k) for n up to 12, built once.
const CHOOSE = [];
for (let n = 0; n <= 12; n++) {
  CHOOSE.push(new Array(13).fill(0));
  CHOOSE[n][0] = 1;
  for (let k = 1; k <= n; k++) CHOOSE[n][k] = CHOOSE[n - 1][k - 1] + CHOOSE[n - 1][k];
}

/** Rank of a permutation of 0..n-1 (factorial number system). */
function permRank(p) {
  const n = p.length;
  let rank = 0;
  for (let i = 0; i < n - 1; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    rank += smaller * FACT[n - 1 - i];
  }
  return rank;
}

/** The permutation of 0..n-1 with the given factorial rank. */
function permUnrank(rank, n) {
  const rest = [];
  for (let i = 0; i < n; i++) rest.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (rank / f) | 0;
    rank -= q * f;
    p[i] = rest[q];
    rest.splice(q, 1);
  }
  return p;
}

/** Twist coordinate of a state: base-3 digits of co[0..6]. */
function stateTwist(s) {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + s.co[i];
  return t;
}

/** Corner twists holding a twist coordinate (corner 7 follows from the sum). */
function twistToCo(t) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    co[i] = t % 3;
    t = (t / 3) | 0;
    sum += co[i];
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}

/** Flip coordinate of a state: base-2 digits of eo[0..10]. */
function stateFlip(s) {
  let f = 0;
  for (let i = 10; i >= 0; i--) f = f * 2 + s.eo[i];
  return f;
}

/** Edge flips holding a flip coordinate (edge 11 follows from the sum). */
function flipToEo(f) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    eo[i] = f % 2;
    f = (f / 2) | 0;
    sum += eo[i];
  }
  eo[11] = sum % 2;
  return eo;
}

/**
 * Slice coordinate of a state: the four slice edges (8..11) sit in four of
 * the twelve edge slots. Ranked as combination * 24 + permutation, where the
 * combination ranks the four slots (combinadic) and the permutation ranks the
 * order the slice edges appear in when the slots are read in order. The
 * combination alone (0..494) says only where the slice edges sit; the solved
 * cube has combination 494 (slots 8, 9, 10, 11).
 */
function stateSliceComb(ep) {
  const slots = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) slots.push(i);
  let comb = 0;
  for (let i = 0; i < 4; i++) comb += CHOOSE[slots[i]][i + 1];
  return comb;
}

/** Corner permutation coordinate of a state. */
function stateCperm(s) {
  return permRank(s.cp);
}

/** Permutation of the eight non-slice edges (slots 0..7) of a state. */
function stateEperm8(s) {
  return permRank(s.ep.slice(0, 8));
}

/** Permutation of the four slice edges within the slice slots (8..11). */
function stateSperm(s) {
  return permRank(s.ep.slice(8, 12).map((e) => e - 8));
}

// ---------------------------------------------------------------------------
// Move tables
//
// For each coordinate, a table of where one move sends it. Built at run time
// from the cubie model above, by applying the move to a representative state
// of the coordinate and reading the coordinate back. Phase 2 uses only the
// ten moves of G1: U U2 U' D D2 D' R2 L2 F2 B2.
// ---------------------------------------------------------------------------

/** The ten phase-2 moves (move numbers). */
const G1_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

/** Apply one face quarter turn to a corner-twist array, returning a new one. */
function turnCo(co, f) {
  const out = new Array(8);
  for (let to = 0; to < 8; to++) out[to] = (co[CP[f][to]] + CO[f][to]) % 3;
  return out;
}

/** Apply one face quarter turn to an edge-flip array, returning a new one. */
function turnEo(eo, f) {
  const out = new Array(12);
  for (let to = 0; to < 12; to++) out[to] = (eo[EP[f][to]] + EO[f][to]) % 2;
  return out;
}

/** Apply one face quarter turn to a corner-permutation array. */
function turnCp(cp, f) {
  const out = new Array(8);
  for (let to = 0; to < 8; to++) out[to] = cp[CP[f][to]];
  return out;
}

/** Apply one face quarter turn to an edge-permutation array. */
function turnEp(ep, f) {
  const out = new Array(12);
  for (let to = 0; to < 12; to++) out[to] = ep[EP[f][to]];
  return out;
}

/** Twist coordinate from a corner-twist array. */
function twistOfCo(co) {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}

/** Flip coordinate from an edge-flip array. */
function flipOfEo(eo) {
  let f = 0;
  for (let i = 10; i >= 0; i--) f = f * 2 + eo[i];
  return f;
}

let TWIST_MOVE, FLIP_MOVE, SLICECOMB_MOVE, CPERM_MOVE, EPERM8_MOVE, SPERM_MOVE;

/** The slice combination (0..494) of the solved cube: slots 8, 9, 10, 11. */
const SOLVED_COMB = 494;

/** Edge permutation with the slice edges in the slots of a combination. */
function sliceCombToEp(comb) {
  const slots = [];
  let rest = comb;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (CHOOSE[p + 1][k] <= rest) p++;
    slots.push(p);
    rest -= CHOOSE[p][k];
  }
  slots.reverse();
  // The slice edges sit at the combination's slots, in order; the eight
  // non-slice edges fill the remaining slots, also in order.
  const ep = new Array(12);
  let ni = 0;
  for (let i = 0; i < 12; i++) {
    if (slots.includes(i)) ep[i] = 8 + slots.indexOf(i);
    else ep[i] = ni++;
  }
  return ep;
}

/** Build every move table. Called once, before any search. */
function buildMoveTables() {
  TWIST_MOVE = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = twistToCo(t);
    for (let m = 0; m < 18; m++) {
      let cur = co;
      const f = (m / 3) | 0;
      for (let k = 0; k <= m % 3; k++) cur = turnCo(cur, f);
      TWIST_MOVE[t * 18 + m] = twistOfCo(cur);
    }
  }
  FLIP_MOVE = new Uint16Array(2048 * 18);
  for (let f0 = 0; f0 < 2048; f0++) {
    const eo = flipToEo(f0);
    for (let m = 0; m < 18; m++) {
      let cur = eo;
      const f = (m / 3) | 0;
      for (let k = 0; k <= m % 3; k++) cur = turnEo(cur, f);
      FLIP_MOVE[f0 * 18 + m] = flipOfEo(cur);
    }
  }
  // Slice combination: where the four slice edges sit (495 values). The
  // phase-1 search and its pruning tables only need the combination, not the
  // order of the slice edges within the slice.
  SLICECOMB_MOVE = new Uint16Array(495 * 18);
  for (let c = 0; c < 495; c++) {
    const ep = sliceCombToEp(c);
    for (let m = 0; m < 18; m++) {
      let cur = ep;
      const f = (m / 3) | 0;
      for (let k = 0; k <= m % 3; k++) cur = turnEp(cur, f);
      SLICECOMB_MOVE[c * 18 + m] = stateSliceComb(cur);
    }
  }
  CPERM_MOVE = new Uint16Array(40320 * 10);
  for (let c = 0; c < 40320; c++) {
    const cp = permUnrank(c, 8);
    for (let j = 0; j < 10; j++) {
      const m = G1_MOVES[j];
      let cur = cp;
      const f = (m / 3) | 0;
      for (let k = 0; k <= m % 3; k++) cur = turnCp(cur, f);
      CPERM_MOVE[c * 10 + j] = permRank(cur);
    }
  }
  EPERM8_MOVE = new Uint16Array(40320 * 10);
  for (let e = 0; e < 40320; e++) {
    const ep = permUnrank(e, 8).concat([8, 9, 10, 11]);
    for (let j = 0; j < 10; j++) {
      const m = G1_MOVES[j];
      let cur = ep;
      const f = (m / 3) | 0;
      for (let k = 0; k <= m % 3; k++) cur = turnEp(cur, f);
      EPERM8_MOVE[e * 10 + j] = permRank(cur.slice(0, 8));
    }
  }
  SPERM_MOVE = new Uint8Array(24 * 10);
  for (let sp = 0; sp < 24; sp++) {
    const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(permUnrank(sp, 4).map((x) => x + 8));
    for (let j = 0; j < 10; j++) {
      const m = G1_MOVES[j];
      let cur = ep;
      const f = (m / 3) | 0;
      for (let k = 0; k <= m % 3; k++) cur = turnEp(cur, f);
      SPERM_MOVE[sp * 10 + j] = permRank(cur.slice(8, 12).map((x) => x - 8));
    }
  }
}

// ---------------------------------------------------------------------------
// Pruning tables
//
// Exact distances in a projected coordinate space, by breadth-first search
// from the solved projection. Each is an admissible lower bound on the moves
// still needed, so the depth-first search below never over-prunes.
//
//   SLICE_TWIST[(comb * 2187 + twist)]   phase 1, 18 moves
//   SLICE_FLIP[(comb * 2048 + flip)]     phase 1, 18 moves
//   CPERM_SLICE[(cperm * 24 + sperm)]     phase 2, 10 moves
//   EPERM8_SLICE[(eperm8 * 24 + sperm)]   phase 2, 10 moves
// ---------------------------------------------------------------------------

let SLICE_TWIST, SLICE_FLIP, CPERM_SLICE, EPERM8_SLICE;

/**
 * Breadth-first distances over a product of two coordinates. `moveA` and
 * `moveB` are the move tables of the two coordinates (rows of `moves` moves),
 * `sizeA` and `sizeB` their sizes; the table is indexed [a * sizeB + b].
 * The search starts at the solved projection (startA, startB).
 */
function bfsPrune(moveA, sizeA, moveB, sizeB, moves, startA, startB) {
  const total = sizeA * sizeB;
  const depth = new Int8Array(total).fill(-1);
  const queue = new Int32Array(total);
  let head = 0, tail = 0;
  const start = startA * sizeB + startB;
  depth[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const d = depth[cur];
    const a = (cur / sizeB) | 0;
    const b = cur % sizeB;
    const baseA = a * moves;
    const baseB = b * moves;
    for (let m = 0; m < moves; m++) {
      const na = moveA[baseA + m];
      const nb = moveB[baseB + m];
      const idx = na * sizeB + nb;
      if (depth[idx] === -1) {
        depth[idx] = d + 1;
        queue[tail++] = idx;
      }
    }
  }
  return depth;
}

/** Build every pruning table. Called once, before any search. */
function buildPruneTables() {
  SLICE_TWIST = bfsPrune(SLICECOMB_MOVE, 495, TWIST_MOVE, 2187, 18, SOLVED_COMB, 0);
  SLICE_FLIP = bfsPrune(SLICECOMB_MOVE, 495, FLIP_MOVE, 2048, 18, SOLVED_COMB, 0);
  CPERM_SLICE = bfsPrune(CPERM_MOVE, 40320, SPERM_MOVE, 24, 10, 0, 0);
  EPERM8_SLICE = bfsPrune(EPERM8_MOVE, 40320, SPERM_MOVE, 24, 10, 0, 0);
}

// ---------------------------------------------------------------------------
// Search
//
// Two-phase search with iterative deepening on the total length. Phase 1 is
// a depth-first search on (twist, flip, slice-combination) pruned by the two
// slice tables; every time it reaches G1 it runs a phase-2 depth-first search
// on (corner permutation, non-slice edge permutation, slice permutation)
// pruned by the two phase-2 tables, with only the ten G1 moves.
//
// Move-order pruning: never turn the same face twice in a row, and never turn
// a face right after its opposite (U after D, R after L, F after B) — the
// two orders of a commuting pair describe the same sequences, so keeping one
// order loses no solution and halves the branching in those cases.
//
// The search is budgeted by counted nodes, never by the clock, so the same
// cube always yields the same solution bytes.
// ---------------------------------------------------------------------------

/** Nodes spent on the cube currently being solved. */
let NODES = 0;
/** Node budget for the cube currently being solved. */
let NODE_BUDGET = 0;
/** True once the node budget is spent (the search unwinds and keeps the best). */
let ABORTED = false;
/** Nodes spent on the phase-2 attempt currently running. */
let P2_NODES = 0;
/** Per-attempt node cap for one phase-2 search: a single G1 state whose
    completion is deeper than the cap is abandoned, so the search moves on
    to the next G1 state instead of burning the budget on one dead end. */
const P2_CAP = 200000;
/** True when the running phase-2 search hit its per-attempt cap. */
let P2_ABORTED = false;
/** Length of the phase-2 path just found, or -1. */
let FOUND2_LEN = -1;
const PATH1 = new Array(28).fill(0);
const PATH2 = new Array(28).fill(0);

/**
 * Fixed per-cube node budget. Measured on the practice set (Node, this VM):
 *  8M nodes/cube scores 641k in 5.7 s; 20M scores 658k in 11.5 s; 40M
 *  scores 662k in 22.8 s — the gain flattens because two-phase solutions
 *  bottom out near 20 moves, while the wall grows linearly. 20M keeps the
 *  whole 10-cube run near 12 s, far inside the 60 s wall even on a much
 *  slower grader CPU, and the budget is counted nodes, never the clock, so
 *  two runs write identical bytes.
 */
export const NODES_PER_CUBE = 20000000;

/** Phase-2 depth-first search. Returns true when the path in PATH2 solves it. */
function dfs2(cp, ep8, sp, depth, maxDepth, prevFace) {
  if (ABORTED || P2_ABORTED) return false;
  NODES++;
  P2_NODES++;
  if (NODES >= NODE_BUDGET) {
    ABORTED = true;
    return false;
  }
  if (P2_NODES >= P2_CAP) {
    P2_ABORTED = true;
    return false;
  }
  if (cp === 0 && ep8 === 0 && sp === 0) {
    FOUND2_LEN = depth;
    return true;
  }
  if (depth === maxDepth) return false;
  const remain = maxDepth - depth;
  if (CPERM_SLICE[cp * 24 + sp] > remain) return false;
  if (EPERM8_SLICE[ep8 * 24 + sp] > remain) return false;
  for (let j = 0; j < 10; j++) {
    const m = G1_MOVES[j];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 3 && face === prevFace - 3) continue;
    PATH2[depth] = m;
    if (
      dfs2(
        CPERM_MOVE[cp * 10 + j],
        EPERM8_MOVE[ep8 * 10 + j],
        SPERM_MOVE[sp * 10 + j],
        depth + 1,
        maxDepth,
        face,
      )
    )
      return true;
    if (ABORTED || P2_ABORTED) return false;
  }
  return false;
}

/**
 * Run phase 2 from a G1 state, with a fresh per-attempt node cap. Returns
 * the phase-2 move list, or null when it cannot finish within maxDepth
 * (or the attempt hit its cap, or the global budget ran out).
 */
function tryPhase2(cp, ep8, sp, maxDepth) {
  P2_NODES = 0;
  P2_ABORTED = false;
  FOUND2_LEN = -1;
  if (maxDepth < 0) return null;
  if (dfs2(cp, ep8, sp, 0, maxDepth, -1)) return PATH2.slice(0, FOUND2_LEN);
  return null;
}

/**
 * Phase-1 depth-first search. Whenever it reaches G1 it tries phase 2 with
 * the moves left over from the total length T; a phase-2 hit returns the
 * combined solution. Returns the solution (an array of move numbers) or null.
 */
function dfs1(twist, flip, comb, depth, maxDepth1, totalLen, prevFace, initState) {
  if (ABORTED) return null;
  NODES++;
  if (NODES >= NODE_BUDGET) {
    ABORTED = true;
    return null;
  }
  if (twist === 0 && flip === 0 && comb === SOLVED_COMB) {
    // In G1: apply the phase-1 path to the cube and finish it in phase 2.
    const st = {
      cp: initState.cp.slice(),
      co: initState.co.slice(),
      ep: initState.ep.slice(),
      eo: initState.eo.slice(),
    };
    applyMoves(st, PATH1.slice(0, depth));
    const tail = tryPhase2(stateCperm(st), stateEperm8(st), stateSperm(st), totalLen - depth);
    if (tail !== null) return PATH1.slice(0, depth).concat(tail);
    if (ABORTED) return null;
    if (depth === maxDepth1) return null;
  }
  if (depth === maxDepth1) return null;
  const remain = maxDepth1 - depth;
  const h = Math.max(SLICE_TWIST[comb * 2187 + twist], SLICE_FLIP[comb * 2048 + flip]);
  if (h > remain) return null;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 3 && face === prevFace - 3) continue;
    PATH1[depth] = m;
    const sol = dfs1(
      TWIST_MOVE[twist * 18 + m],
      FLIP_MOVE[flip * 18 + m],
      SLICECOMB_MOVE[comb * 18 + m],
      depth + 1,
      maxDepth1,
      totalLen,
      face,
      initState,
    );
    if (sol !== null) return sol;
    if (ABORTED) return null;
  }
  return null;
}

/**
 * Search for any solution of total length at most T, with phase-1 depth at
 * most d1cap. Returns the solution, or null when none exists in that range
 * (or the node budget ran out — check ABORTED to tell them apart).
 */
function searchTotal(T, initState, twist, flip, comb, d1cap) {
  const lb1 = Math.max(SLICE_TWIST[comb * 2187 + twist], SLICE_FLIP[comb * 2048 + flip]);
  const top = Math.min(T, d1cap);
  for (let d1 = lb1; d1 <= top; d1++) {
    const sol = dfs1(twist, flip, comb, 0, d1, T, -1, initState);
    if (sol !== null) return sol;
    if (ABORTED) return null;
  }
  return null;
}

/**
 * Solve one cube state. First any solution of at most 22 moves, then
 * shorter and shorter targets while the node budget lasts. Returns the move
 * list, or null when the budget ran out before any solution was found.
 */
export function solveCube(state, nodeBudget) {
  NODES = 0;
  NODE_BUDGET = nodeBudget;
  ABORTED = false;
  const twist = stateTwist(state);
  const flip = stateFlip(state);
  const comb = stateSliceComb(state.ep);
  // A lower bound on the total length: the phase-1 length alone.
  const lb = Math.max(SLICE_TWIST[comb * 2187 + twist], SLICE_FLIP[comb * 2048 + flip]);
  let best = searchTotal(22, state, twist, flip, comb, 12);
  if (best === null && !ABORTED) best = searchTotal(26, state, twist, flip, comb, 14);
  if (best === null) return null;
  while (!ABORTED && best.length > lb) {
    const shorter = searchTotal(best.length - 1, state, twist, flip, comb, 12);
    if (shorter === null) break;
    best = shorter;
  }
  return best;
}

/** Nodes spent on the last solveCube call (for local measurement only). */
export function lastNodeCount() {
  return NODES;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

function main() {
  buildMoveTables();
  buildPruneTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const state = faceletsToState(text);
    let moves = [];
    if (state !== null) {
      const sol = solveCube(state, NODES_PER_CUBE);
      if (sol !== null) moves = sol;
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map((m) => MOVE_NAME[m]).join(' ') + '\n');
  }
}

export { buildMoveTables, buildPruneTables };

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) main();
