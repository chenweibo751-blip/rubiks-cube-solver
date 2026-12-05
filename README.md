# rubiks-cube-solver

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/chenweibo751-blip/rubiks-cube-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/chenweibo751-blip/rubiks-cube-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

An original two-phase Rubik's Cube solver in TypeScript (Kociemba-style coordinate search), written from scratch for make.fun's **Build the best Rubik's Cube solver, 6 December 2026** bounty. It solves 10 cubes per set within the 60-second wall budget.

## How it works

`main.ts` is a single self-contained Node program (no dependencies). It reads `/input/<id>/cube.txt` (54-letter facelets, Kociemba order) and writes `/output/<id>/solution.txt` (space-separated half-turn-metric moves).

- **Cube model**: cubie representation (corner/edge permutation + orientation) with the 18 face-turn move tables composed from the 6 basic turns.
- **Coordinates**: twist (2187), flip (2048), slice (11880), corner perm (40320), UD-edge perm (40320), slice-edge perm (24).
- **Phase 1**: iterative-deepening DFS (depth ≤ 12) over twist/flip/slice to reach the G1 subgroup, guided by a combined pruning heuristic — the full (slice, twist) table (11880 × 2187, BFS-built at startup) plus a (slice-combination, flip) table — with move ordering by resulting heuristic, canonical opposite-face pruning, and a transposition table.
- **Phase 2**: iterative-deepening DFS (depth ≤ 18) over corner/UD-edge/slice perms using only the 10 G1 moves, guided by combined (corner-perm, slice-perm) and (UD-edge-perm, slice-perm) pruning tables, with a per-state result cache.
- **Branch and bound**: the best total length found so far prunes both phases; the search is bounded by a fixed node budget (not the clock), so it is deterministic — the same input always yields byte-identical output.

## Practice result

On the kit's practice set (pars 14–16): **543,952** (all 10 solved, 20–24 moves each; house baseline 585,405). Verified with `grade-local` (deterministic across its two runs, ~22 s per run).

## Run locally

```sh
node main.ts
```

It reads `MAKEFUN_INPUT_DIR` (default `/input`) and `MAKEFUN_OUTPUT_DIR` (default `/output`).
