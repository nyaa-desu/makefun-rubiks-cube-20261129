# Rubik's Cube Solver

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/nyaa-desu/makefun-rubiks-cube-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/nyaa-desu/makefun-rubiks-cube-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

An original Kociemba two-phase Rubik's Cube solver in plain JavaScript
(main.ts, Node 22, stdlib only, no dependencies, no network). It reads
`/input/<id>/cube.txt` (a 54-letter facelet string) and writes
`/output/<id>/solution.txt` (space-separated moves in the half-turn metric)
for every instance in one run.

## How it works

The cube is tracked as coordinates — corner twist (3^7), edge flip (2^11),
the combination of the four UD-slice edges (495), and, inside the subgroup
G1, the corner permutation (8!), the non-slice edge permutation (8!) and the
slice permutation (4!). Move tables for every coordinate and exact
breadth-first pruning tables for both phases are built at run time (nothing
is shipped as a lookup table, so the repo stays far under the 1 MiB limit).

Phase 1 is a depth-first search on (twist, flip, slice-combination) pruned
by the two slice tables; every time it reaches G1 it runs a phase-2
depth-first search on (corner permutation, non-slice edge permutation, slice
permutation) pruned by the two phase-2 tables, using only the ten G1 moves.
The solver first finds any solution of at most 22 moves, then tries shorter
and shorter total lengths until the node budget is spent or the target is
proved unreachable.

## Determinism

The search is budgeted by counted nodes (20,000,000 per cube), never by the
wall clock: it reads no clock, no environment variable and no file outside
`/bot`, `/input`, `/output` and `/tmp` as a source of variation, so two runs
on the same set write byte-identical outputs.

## Practice result

On the kit's practice set (10 cubes, scrambles of 16–18 moves) it scores
**658,015** (house baseline: 564,967), with move counts 16, 21, 20, 21, 19,
20, 20, 19, 20, 20 — an average of 19.6 moves. The whole set runs in about
12 s, inside the 60 s wall.

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```
