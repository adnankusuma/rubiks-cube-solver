// Rubik's Cube solver entry: reads each instance's cube.txt (a 54-letter facelet string)
// under the input directory and writes solution.txt (space-separated moves, half-turn
// metric) under the output directory. The solver itself is in solver.ts: a two-phase
// search over several decompositions of the cube, budgeted by node counters so runs
// are deterministic and byte-identical.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fromFacelets, moveName, solveCube } from './solver.ts';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Node budget per cube for the two-phase stage (dives plus bounded improvement
// searches). Sized so the whole set of ten finishes far inside the 60 s wall: in
// practice most cubes certify their two-phase optimum well before the cap.
const TWO_PHASE_NODES = 20_000_000;

for (const id of readdirSync(I).sort()) {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(cube, { twoPhaseNodesPerCube: TWO_PHASE_NODES });
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
