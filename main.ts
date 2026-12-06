// Rubik's Cube solver for make.fun's "Build the best Rubik's Cube solver, 6 December 2026" bounty.
//
// One program answers all 10 instances of a set: it reads /input/<id>/cube.txt
// (a 54-letter facelet string, Kociemba's order U R F D L B) and writes
// /output/<id>/solution.txt (moves separated by spaces, half-turn metric).
//
// Method: Herbert Kociemba's two-phase algorithm, implemented from scratch.
// Phase 1 drives the cube into the subgroup G1 (all corners and edges oriented,
// the four middle-slice edges in the slice) with an IDA* search over the
// twist / flip / slice coordinates, pruned by BFS distance tables. Phase 2
// solves inside G1 with an IDA* search over the corner-permutation /
// edge-permutation / slice-permutation coordinates, again pruned by BFS
// distance tables. The search does not stop at the first solution: it keeps
// enumerating phase-1 depths and keeps the shortest total solution found
// inside a fixed node budget, so short solutions (near the 16-18 move
// scrambles) win over the first 20-22 move answer a plain two-phase search
// returns.
//
// Work is budgeted in search nodes, never by the clock, and every table is
// built by deterministic breadth-first search, so two executions of the
// program write identical bytes. No network, no clock, no randomness.
//
// Run locally on the kit's practice set:
//   mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cube model: facelet string <-> cubie form (corner/edge permutation+orientation)
// ---------------------------------------------------------------------------

const FACES = 'URFDLB';
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
const [URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB] = [0, 1, 2, 3, 4, 5, 6, 7];
const [UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six face turns as cubie permutations and orientation changes (U R F D L B).
const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) };
  const seenC = new Set();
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
  const seenE = new Set();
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

// Move number m is face*3 + power (0 quarter, 1 half, 2 counter-quarter).
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const oppFace = (f) => (f + 3) % 6;

// The 18 moves as cubie maps, built by composing the six face turns.
const MOVE = [];
{
  const id = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  const applyTurn = (c, t) => {
    const cp = new Array(8); const co = new Array(8);
    const ep = new Array(12); const eo = new Array(12);
    for (let to = 0; to < 8; to++) { cp[to] = c.cp[t.cp[to]]; co[to] = (c.co[t.cp[to]] + t.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { ep[to] = c.ep[t.ep[to]]; eo[to] = (c.eo[t.ep[to]] + t.eo[to]) % 2; }
    return { cp, co, ep, eo };
  };
  for (let face = 0; face < 6; face++) {
    let cur = id;
    for (let p = 0; p < 3; p++) {
      cur = applyTurn(cur, BASIC[face]);
      MOVE.push(cur);
    }
  }
}

// Phase 2 moves: quarter/half turns of U and D, half turns of R, L, F, B.
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

// ---------------------------------------------------------------------------
// Coordinates: permutations (Lehmer code), combinations (combinadic), twists
// ---------------------------------------------------------------------------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const POW3 = [1, 3, 9, 27, 81, 243, 729];
const POW2 = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048];

function binom(n, k) {
  if (k < 0 || k > n || n < 0) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

function permRank(p) {
  const n = p.length;
  const used = new Array(n).fill(false);
  let r = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let v = 0; v < p[i]; v++) if (!used[v]) c++;
    r += c * FACT[n - 1 - i];
    used[p[i]] = true;
  }
  return r;
}

function permUnrank(r, n, out) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const c = (r / f) | 0;
    r -= c * f;
    out[i] = avail.splice(c, 1)[0];
  }
  return out;
}

// Rank of a sorted 4-combination of {0..11} (combinadic: sum C(a_i, i+1)).
function combRank(a) {
  return binom(a[0], 1) + binom(a[1], 2) + binom(a[2], 3) + binom(a[3], 4);
}

function combUnrank(rank, out) {
  let r = rank;
  for (let i = 3; i >= 0; i--) {
    let a = i;
    while (binom(a + 1, i + 1) <= r) a++;
    out[i] = a;
    r -= binom(a, i + 1);
  }
  return out;
}

// Twist: co[0..6] as base-3 digits (co[7] is fixed by the sum mod 3).
function twistOf(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t += co[i] * POW3[6 - i];
  return t;
}
function twistToCo(t, co) {
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    co[i] = ((t / POW3[6 - i]) | 0) % 3;
    sum += co[i];
  }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}

// Flip: eo[0..10] as base-2 digits (eo[11] is fixed by parity).
function flipOf(eo) {
  let t = 0;
  for (let i = 0; i < 11; i++) t += eo[i] * POW2[10 - i];
  return t;
}
function flipToEo(t, eo) {
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    eo[i] = ((t / POW2[10 - i]) | 0) % 2;
    sum += eo[i];
  }
  eo[11] = sum % 2;
  return eo;
}

// Solved slice values: in the solved cube the four slice edges sit at
// positions 8..11 in order, so combRank([8,9,10,11]) = 494 and the solved
// slice coordinate is 494*24 + 0 = 11856 (not 0: only twist, flip, cp, ep
// and s24 are 0 when solved).
const SLICE_SOLVED = 11856;
const SCOMB_SOLVED = 494;
function sliceOf(ep) {
  const pos = [];
  const perm = [];
  for (let p = 0; p < 12; p++) {
    if (ep[p] >= 8) {
      pos.push(p);
      perm.push(ep[p] - 8);
    }
  }
  return combRank(pos) * 24 + permRank(perm);
}

// Slice combination: only which 4 positions hold slice edges (495 values).
// The phase-1 pruning tables combine this with twist / flip, which is what
// makes the phase-1 search fast: the single-coordinate distances reach only
// 6-7, while the combined distances reach 10 and prune the tree hard.
function sliceCombOf(ep) {
  const pos = [];
  for (let p = 0; p < 12; p++) if (ep[p] >= 8) pos.push(p);
  return combRank(pos);
}

// ---------------------------------------------------------------------------
// Move tables and pruning (distance) tables, built once by deterministic BFS
// ---------------------------------------------------------------------------

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 11880;
const N_SCOMB = 495;
const N_CP = 40320;
const N_EP = 40320;
const N_S24 = 24;

let twistMove, flipMove, sliceMove, scombMove, cpMove, epMove, s24Move;
let twistDist, flipDist, sliceDist, twistScombDist, flipScombDist, cpDist, epDist, s24Dist, s24cpDist, s24epDist;

function buildTables() {
  twistMove = new Uint16Array(N_TWIST * 18);
  flipMove = new Uint16Array(N_FLIP * 18);
  sliceMove = new Uint16Array(N_SLICE * 18);
  scombMove = new Uint16Array(N_SCOMB * 18);
  cpMove = new Uint16Array(N_CP * 10);
  epMove = new Uint16Array(N_EP * 10);
  s24Move = new Uint16Array(N_S24 * 10);

  const co = new Array(8);
  const co2 = new Array(8);
  const eo = new Array(12);
  const eo2 = new Array(12);
  const cp = new Array(8);
  const cp2 = new Array(8);
  const ep = new Array(8);
  const ep2 = new Array(8);
  const sp = new Array(4);
  const sp2 = new Array(4);
  const pos = new Array(4);
  const perm = new Array(4);

  for (let t = 0; t < N_TWIST; t++) {
    twistToCo(t, co);
    for (let m = 0; m < 18; m++) {
      const mv = MOVE[m];
      for (let to = 0; to < 8; to++) co2[to] = (co[mv.cp[to]] + mv.co[to]) % 3;
      twistMove[t * 18 + m] = twistOf(co2);
    }
  }
  for (let t = 0; t < N_FLIP; t++) {
    flipToEo(t, eo);
    for (let m = 0; m < 18; m++) {
      const mv = MOVE[m];
      for (let to = 0; to < 12; to++) eo2[to] = (eo[mv.ep[to]] + mv.eo[to]) % 2;
      flipMove[t * 18 + m] = flipOf(eo2);
    }
  }
  for (let s = 0; s < N_SLICE; s++) {
    combUnrank((s / 24) | 0, pos);
    permUnrank(s % 24, 4, perm);
    for (let m = 0; m < 18; m++) {
      const mv = MOVE[m];
      const npos = [];
      const nperm = [];
      for (let to = 0; to < 12; to++) {
        const from = mv.ep[to];
        for (let k = 0; k < 4; k++) {
          if (pos[k] === from) {
            npos.push(to);
            nperm.push(perm[k]);
            break;
          }
        }
      }
      sliceMove[s * 18 + m] = combRank(npos) * 24 + permRank(nperm);
    }
  }
  for (let s = 0; s < N_SCOMB; s++) {
    combUnrank(s, pos);
    for (let m = 0; m < 18; m++) {
      const mv = MOVE[m];
      const npos = [];
      for (let to = 0; to < 12; to++) {
        const from = mv.ep[to];
        for (let k = 0; k < 4; k++) {
          if (pos[k] === from) {
            npos.push(to);
            break;
          }
        }
      }
      scombMove[s * 18 + m] = combRank(npos);
    }
  }
  for (let c = 0; c < N_CP; c++) {
    permUnrank(c, 8, cp);
    for (let j = 0; j < 10; j++) {
      const mv = MOVE[P2[j]];
      for (let to = 0; to < 8; to++) cp2[to] = cp[mv.cp[to]];
      cpMove[c * 10 + j] = permRank(cp2);
    }
  }
  for (let e = 0; e < N_EP; e++) {
    permUnrank(e, 8, ep);
    for (let j = 0; j < 10; j++) {
      const mv = MOVE[P2[j]];
      for (let to = 0; to < 8; to++) ep2[to] = ep[mv.ep[to]];
      epMove[e * 10 + j] = permRank(ep2);
    }
  }
  for (let s = 0; s < N_S24; s++) {
    permUnrank(s, 4, sp);
    for (let j = 0; j < 10; j++) {
      const mv = MOVE[P2[j]];
      for (let i = 0; i < 4; i++) sp2[i] = sp[mv.ep[8 + i] - 8];
      s24Move[s * 10 + j] = permRank(sp2);
    }
  }

  // Multi-source BFS: dist holds the distance to the nearest start state.
  // The slice table starts from all 24 states with the slice edges in the
  // slice (any order): that set, not the single solved slice, is G1.
  const bfs = (moveTable, n, nMoves, starts) => {
    const dist = new Int8Array(n).fill(-1);
    const queue = [];
    for (const s of starts) {
      dist[s] = 0;
      queue.push(s);
    }
    for (let head = 0; head < queue.length; head++) {
      const s = queue[head];
      const d = dist[s] + 1;
      const base = s * nMoves;
      for (let m = 0; m < nMoves; m++) {
        const ns = moveTable[base + m];
        if (dist[ns] === -1) {
          dist[ns] = d;
          queue.push(ns);
        }
      }
    }
    return dist;
  };
  twistDist = bfs(twistMove, N_TWIST, 18, [0]);
  flipDist = bfs(flipMove, N_FLIP, 18, [0]);
  const sliceStarts = [];
  for (let p = 0; p < 24; p++) sliceStarts.push(SCOMB_SOLVED * 24 + p);
  sliceDist = bfs(sliceMove, N_SLICE, 18, sliceStarts);
  // Combined phase-1 pruning: BFS over (twist, slice-combination) and
  // (flip, slice-combination). Index = coord * N_SCOMB + scomb.
  const bfs2 = (moveA, nA, moveB, nB, nMoves, start = 0) => {
    const n = nA * nB;
    const dist = new Int8Array(n).fill(-1);
    dist[start] = 0;
    const queue = new Int32Array(n);
    queue[0] = start;
    let head = 0;
    let tail = 1;
    while (head < tail) {
      const s = queue[head++];
      const a = (s / nB) | 0;
      const b = s % nB;
      const d = dist[s] + 1;
      const baseA = a * nMoves;
      const baseB = b * nMoves;
      for (let m = 0; m < nMoves; m++) {
        const ns = moveA[baseA + m] * nB + moveB[baseB + m];
        if (dist[ns] === -1) {
          dist[ns] = d;
          queue[tail++] = ns;
        }
      }
    }
    return dist;
  };
  twistScombDist = bfs2(twistMove, N_TWIST, scombMove, N_SCOMB, 18, SCOMB_SOLVED);
  flipScombDist = bfs2(flipMove, N_FLIP, scombMove, N_SCOMB, 18, SCOMB_SOLVED);
  cpDist = bfs(cpMove, N_CP, 10, [0]);
  epDist = bfs(epMove, N_EP, 10, [0]);
  s24Dist = bfs(s24Move, N_S24, 10, [0]);
  // Combined phase-2 pruning: BFS over (slice24, corner perm) and
  // (slice24, edge perm). Index = s24 * N_CP + coord. These dominate the
  // single-coordinate tables and make failed phase-2 searches cheap.
  s24cpDist = bfs2(s24Move, N_S24, cpMove, N_CP, 10);
  s24epDist = bfs2(s24Move, N_S24, epMove, N_EP, 10);
}

// ---------------------------------------------------------------------------
// Search: node-budgeted two-phase IDA*
// ---------------------------------------------------------------------------

// Search nodes per cube. The whole set (10 cubes) must finish inside the
// 60-second wall on one CPU, so this is the only knob that matters.
const NODE_BUDGET = 30000000;

const path1 = new Uint8Array(24);
const path2 = new Uint8Array(24);

function solveCube(cube, budget) {
  const st = { nodes: 0, budget, abort: false };
  let best = 23; // accept at most a 22-move answer at first
  let bestPath = null;

  const startTwist = twistOf(cube.co);
  const startFlip = flipOf(cube.eo);
  const startSlice = sliceOf(cube.ep);
  const startScomb = (startSlice / 24) | 0;
  const h1 = Math.max(
    twistScombDist[startTwist * N_SCOMB + startScomb],
    flipScombDist[startFlip * N_SCOMB + startScomb],
    sliceDist[startSlice],
  );

  // Phase 2 from a G1 state reached after d1 phase-1 moves.
  const tryPhase2 = (d1) => {
    const cp = cube.cp.slice();
    const ep = cube.ep.slice();
    for (let i = 0; i < d1; i++) {
      const mv = MOVE[path1[i]];
      const ncp = new Array(8);
      const nep = new Array(12);
      for (let to = 0; to < 8; to++) ncp[to] = cp[mv.cp[to]];
      for (let to = 0; to < 12; to++) nep[to] = ep[mv.ep[to]];
      for (let to = 0; to < 8; to++) cp[to] = ncp[to];
      for (let to = 0; to < 12; to++) ep[to] = nep[to];
    }
    const cpC = permRank(cp);
    const epC = permRank(ep.slice(0, 8));
    const sC = permRank([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8]);
    const h2 = Math.max(s24cpDist[sC * N_CP + cpC], s24epDist[sC * N_EP + epC]);
    const limit2 = best - 1 - d1;
    if (h2 > limit2) return;
    for (let L = h2; L <= limit2 && !st.abort; L++) {
      if (dfs2(cpC, epC, sC, 0, L, -1, -1, st)) {
        const d2 = L;
        best = d1 + d2;
        bestPath = Array.from(path1.slice(0, d1)).concat(Array.from(path2.slice(0, d2)));
        return;
      }
    }
  };

  const dfs1 = (tw, fl, sl, depth, limit, prevFace, prevPrevFace) => {
    if (st.abort) return;
    if (++st.nodes > st.budget) {
      st.abort = true;
      return;
    }
    if (depth === limit) {
      // G1: corners and edges oriented, and the four slice edges in the
      // slice (any order: only the combination matters, not the permutation).
      if (tw === 0 && fl === 0 && ((sl / 24) | 0) === SCOMB_SOLVED) tryPhase2(depth);
      return;
    }
    if (depth + Math.max(twistScombDist[tw * N_SCOMB + ((sl / 24) | 0)], flipScombDist[fl * N_SCOMB + ((sl / 24) | 0)], sliceDist[sl]) > limit) return;
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === prevFace) continue; // same face twice is one move
      if (face === oppFace(prevFace) && face < prevFace) continue; // opposite faces commute: one order
      if (face === prevPrevFace && face === oppFace(prevFace)) continue; // F, opp(F), F is wasted
      path1[depth] = m;
      dfs1(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], depth + 1, limit, face, prevFace);
      if (st.abort) return;
    }
  };

  for (let maxD1 = h1; maxD1 < best && !st.abort; maxD1++) {
    dfs1(startTwist, startFlip, startSlice, 0, maxD1, -1, -1);
  }
  return bestPath;
}

// Phase-2 IDA*: exact-depth DFS; returns true when solved within `limit`.
function dfs2(cp, ep, s24, depth, limit, prevFace, prevPrevFace, st) {
  if (st.abort) return false;
  if (++st.nodes > st.budget) {
    st.abort = true;
    return false;
  }
  if (depth === limit) return cp === 0 && ep === 0 && s24 === 0;
  if (depth + Math.max(s24cpDist[s24 * N_CP + cp], s24epDist[s24 * N_EP + ep]) > limit) return false;
  for (let j = 0; j < 10; j++) {
    const m = P2[j];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (face === oppFace(prevFace) && face < prevFace) continue;
    if (face === prevPrevFace && face === oppFace(prevFace)) continue;
    path2[depth] = m;
    if (dfs2(cpMove[cp * 10 + j], epMove[ep * 10 + j], s24Move[s24 * 10 + j], depth + 1, limit, face, prevFace, st)) return true;
    if (st.abort) return false;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Driver
// ---------------------------------------------------------------------------

function main() {
  buildTables();
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    let moves = [];
    try {
      const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
      if (cube !== null) {
        // First attempt inside the node budget; a cube the budget does not
        // reach gets one retry with triple the budget rather than no answer.
        moves = solveCube(cube, NODE_BUDGET) ?? solveCube(cube, NODE_BUDGET * 3) ?? [];
      }
    } catch {
      moves = [];
    }
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}

// Self-test: coordinate round-trips and table coverage (MAKEFUN_SELF_TEST=1).
if (process.env.MAKEFUN_SELF_TEST === '1') {
  const assert = (c, m) => {
    if (!c) throw new Error('self-test failed: ' + m);
  };
  const a8 = new Array(8);
  const a4 = new Array(4);
  for (let r = 0; r < 40320; r++) assert(permRank(permUnrank(r, 8, a8)) === r, 'perm8 ' + r);
  for (let r = 0; r < 24; r++) assert(permRank(permUnrank(r, 4, a4)) === r, 'perm4 ' + r);
  for (let r = 0; r < 495; r++) assert(combRank(combUnrank(r, a4)) === r, 'comb ' + r);
  const solved = fromFacelets('UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB');
  assert(solved !== null, 'solved cube parses');
  assert(twistOf(solved.co) === 0 && flipOf(solved.eo) === 0, 'solved twist/flip are 0');
  assert(sliceOf(solved.ep) === SLICE_SOLVED, 'solved slice is ' + SLICE_SOLVED);
  assert(sliceCombOf(solved.ep) === SCOMB_SOLVED, 'solved scomb is ' + SCOMB_SOLVED);
  assert(permRank(solved.cp) === 0 && permRank(solved.ep.slice(0, 8)) === 0, 'solved cp/ep are 0');
  buildTables();
  for (const [name, d] of [['twist', twistDist], ['flip', flipDist], ['slice', sliceDist], ['twistScomb', twistScombDist], ['flipScomb', flipScombDist], ['cp', cpDist], ['ep', epDist], ['s24', s24Dist], ['s24cp', s24cpDist], ['s24ep', s24epDist]]) {
    let missing = 0;
    for (let i = 0; i < d.length; i++) if (d[i] < 0) missing++;
    assert(missing === 0, name + ' has ' + missing + ' unreachable states');
  }
  console.log('self-test ok');
} else {
  main();
}
