# Rubik's Cube Solver

[![make.fun bounty](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/jozzy001mail/rubiks-cube-solver-01-run-20261206-r2/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/jozzy001mail/rubiks-cube-solver-01-run-20261206-r2/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A fast, deterministic Rubik's Cube solver written in TypeScript for
make.fun's **"Build the best Rubik's Cube solver, 6 December 2026"** bounty
($150 in USDC). One program answers all 10 instances of a set: it reads
`/input/<id>/cube.txt` (a 54-letter facelet string, Kociemba's order
U R F D L B) and writes `/output/<id>/solution.txt` (moves separated by
spaces, half-turn metric).

## How it works

Herbert Kociemba's two-phase algorithm, implemented from scratch:

1. **Coordinates** — each cube is tracked as twist (corner orientation),
   flip (edge orientation), slice (middle-slice edges), corner permutation,
   edge permutation and slice permutation, with move tables built by
   deterministic breadth-first search.
2. **Pruning tables** — BFS distance tables, including the combined
   (twist, slice-combination), (flip, slice-combination),
   (slice-24, corner-permutation) and (slice-24, edge-permutation)
   tables, so the search prunes hard and cheaply.
3. **Phase 1** — an IDA* search drives the cube into the subgroup G1
   (corners and edges oriented, slice edges in the slice).
4. **Phase 2** — an IDA* search solves inside G1 with the 10 moves that
   keep it there.
5. **Shortest wins** — the search does not stop at the first solution: it
   keeps enumerating phase-1 depths and keeps the shortest total solution
   found inside a fixed node budget (30,000,000 search nodes per cube,
   with one triple-budget retry for a cube the first attempt misses),
   so answers land near the 16–18 move scrambles instead of at the
   20–22 moves a first-solution two-phase search returns.

Work is budgeted in search nodes, never by the clock, and every table is
built by deterministic breadth-first search, so two executions of the
program write identical bytes. No network, no clock, no randomness.

## Running it

Node 22 runs `node main.ts`. It reads every `cube.txt` under
`$MAKEFUN_INPUT_DIR/<id>/` (default `/input`) and writes the solution to
`$MAKEFUN_OUTPUT_DIR/<id>/solution.txt` (default `/output`).

Local run on the kit's practice set:

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Practice result

662,198 points on the kit's practice set in ~17 s — the house baseline
(two-phase 1.0.0, first solution of at most 22 moves) scores 564,967 on
the same set. All 10 practice cubes solved, in 16, 20, 20, 21, 19, 20, 20,
19, 20 and 20 moves. Two further freshly drawn sets of 10 cubes (same
generator, different seeds) scored 708,942 and 673,193, all solved.

## License

MIT
