# Rubik's Cube Solver

An entry for make.fun's "Build the best Rubik's Cube solver, 6 December 2026" bounty ($150 in USDC). `main.ts` reads
each instance's `cube.txt` (a 54-letter facelet string, Kociemba's order U, R, F, D, L,
B) and writes `solution.txt` — a space-separated move string in the half-turn metric —
for every instance in the set.

## Approach

The solver (`solver.ts`) is a Kociemba two-phase search in the style of min2phase,
written from scratch on the standard cubie model:

- **Coordinates and tables, built at startup.** Cubie coordinates (twist, flip, the
  slice/frtobr coordinate, corner permutation, UD-edge permutation) with move tables,
  plus exact BFS pruning tables for phase 1 — (twist, slice) and (flip, slice) — and
  phase 2 — (corner perm, slice perm) and (UD-edge perm, slice perm). Nothing is
  shipped as data files; the tables are generated in memory in about two seconds.
- **Six decompositions.** The search runs on the cube, its inverse, two whole-cube
  rotations (about the R–L and F–B axes, which move the phase-1 axis) and their
  inverses. Solutions map back through move inversion / the rotations' move
  conjugation tables, both derived and checked at startup.
- **Two passes per cube.** First, a capped first-solution dive per variant gives an
  incumbent. Then iterative deepening on the total length: phase-1 prefixes by
  increasing length, each finished with an optimal phase-2 search inside the length
  bound, until a length is certified optimal for the two-phase decomposition (all
  variants complete with no solution) or the node budget runs out.
- **Deterministic by construction.** All budgets are node counters. The program
  never reads the clock, the environment (beyond the input/output directory
  overrides the harness itself uses), or anything outside the input, so two
  executions produce byte-identical output.
- **Verified answers.** Every candidate solution is replayed on the cube before
  being returned; only a sequence that leaves the cube solved is ever written out.

On the kit's practice set this scores about 664,000 against the house two-phase
baseline's 585,405 (average solution length 19.8 moves vs the baseline's 21.8), in
about 12 seconds of wall time locally — well inside the 60-second budget.

## Layout

- `main.ts` — the entry point: instance loop, I/O, the per-cube node budget.
- `solver.ts` — the cube model, coordinates, tables, rotations and the search.
- `LICENSE` — MIT.

## Local run

```
mkdir -p out
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```
