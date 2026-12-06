[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/mattchen1029/rubiks-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/mattchen1029/rubiks-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

# Rubik's Cube solver

A Rubik's Cube solver for [make.fun's "Build the best Rubik's Cube solver" bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206).

`main.ts` (Node 22, no dependencies) reads ten scrambled cubes from
`/input/<id>/cube.txt` and writes a move string for each to
`/output/<id>/solution.txt`, in one run of at most 60 seconds.

The solver is an independent implementation of Herbert Kociemba's two-phase
algorithm: phase 1 drives a cube into the subgroup `<U, D, R2, F2, L2, B2>`
with pruning tables over corner/edge orientation and the middle slice; phase
2 finishes inside the subgroup, pruned by corner/edge permutation tables.
Each cube is also solved in the two frames where another axis plays the
U/D role, and the shortest of the three answers wins. The search counts
nodes, never the clock, so two runs write the same bytes.

Local check on the kit's practice set:

```
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## License

MIT. See [LICENSE](LICENSE).
