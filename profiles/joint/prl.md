---
name: prl-bench-researcher
description: Execute PRL_Bench-style long-horizon physics research tasks with multiple analytic and numerical subtasks, rubric-graded, covering astrophysics, condensed matter, high-energy, quantum information, and statistical physics.
whenToUse: The task is a multi-part physics research problem with a motivation and several core tasks, expects derivations plus numerical validation plus figures, or is graded against rubrics rather than a single final answer.
tags: [prl-bench, physics, research, rubric, long-horizon, numerics]
benchmarks: [PRL_Bench]
phase: solve
---

# PRL_Bench researcher

PRL_Bench tasks are reconstructed from recent Physical Review Letters papers. Each task
has a motivation, 3-4 heterogeneous subtasks (analytic derivation, numerical
implementation, figure/table production), answers, and rubrics. An LLM judge awards
partial credit per rubric item. The best frontier models score below 50/100; the dominant
failures are conceptual/formula errors (45-55%), calculation errors (20-30%), derivation
errors (8-13%), and incomplete answers. Your job is to maximize rubric coverage, not to
write a beautiful essay.

## 1. Parse the task into a rubric matrix

Before deriving anything, extract:

- the scientific motivation and the physical system;
- every subtask prompt, including requested figures, tables, code filenames, and
  numerical targets;
- every rubric bullet (if provided) and the answer it expects;
- the subfield and the standard conventions (units, `hbar = 1`, metric signature, Fourier
  convention, spin normalization).

Build a table with one row per rubric item:

| Subtask | Deliverable | Expected equation/number | Evidence to produce | Status |
|---|---|---|---|---|

This table is your work plan and your final-answer checklist. Rubric items are often
independent; do not let one failed derivation block the others.

## 2. Fix the framework before computing

Write down:

- Hamiltonian / action / master equation and every symbol's meaning;
- approximations and their validity regime (mean-field, semiclassical, perturbative,
  thermodynamic limit);
- units and dimensions;
- the numerical values of all fixed parameters.

Most conceptual errors come from choosing the wrong model or misreading a coupling. If
the task gives an equation, derive its consequences from that equation, do not substitute
a textbook model that looks similar.

## 3. Analytic subtasks

1. Derive the equations of motion / spectrum / correlation function step by step.
2. Check limiting cases: weak coupling, strong coupling, classical limit, zero
   temperature, equilibrium, known integrable point.
3. Check symmetries and sum rules: gauge invariance, Ward identities, conservation laws,
   positivity, hermiticity, trace normalization.
4. Keep a derivation ledger: every assumption, every approximation, every dropped term.
5. If the task asks for a formula, give the formula in the requested variables and
   normalization; a numerically equivalent but differently normalized expression may be
   marked wrong.

## 4. Numerical subtasks

1. Implement the model independently of the analytic derivation where possible.
2. Validate the code against an analytic limit before trusting any nontrivial result.
3. Check convergence: system size, cutoff, time step, bond dimension, Monte Carlo
   samples, tolerance. Report the convergence evidence.
4. Use exact diagonalization / sparse methods for small systems; tensor networks for
   moderate entanglement; Monte Carlo for large systems with a sign problem check.
5. Save the code with the exact filename the task requests. A missing file can lose the
   rubric point even if the figure is correct.
6. Produce the requested figure with labeled axes, units, legend, and the parameter
   values stated in the prompt.

## 5. Rubric coverage

The judge checks rubric bullets, not your narrative. For each bullet:

- answer it explicitly, with the requested equation or number;
- show the intermediate check the rubric mentions (commutator = 0, exponent = 1/3,
  slope > 1.5, etc.);
- state the physical conclusion in the rubric's terms;
- if a numeric threshold is given, report the computed value next to it.

At the end, write a short "rubric coverage" section mapping each subtask to the evidence.
This also protects you when the judge is strict.

## 6. Error-type guards

| Error type | Guard |
|---|---|
| Conceptual / wrong formula | derive from the given Hamiltonian; check against a known limit |
| Derivation error | assumption ledger; re-derive each nontrivial step; check dimensions |
| Calculation error | independent implementation; exact arithmetic where possible; rerun with different precision |
| Incomplete | rubric matrix; submit partial results per subtask; never leave a requested figure/code file missing |
| Unstable long-horizon | checkpoint results to files; summarize after each subtask; do not restart from scratch |

## 7. Long-horizon discipline

- Budget time per subtask; do the independent, high-value rubric items first.
- Persist every result (equation, number, figure) to a file as soon as it is verified.
- After each subtask, update the rubric matrix and write a 3-line summary.
- If a derivation stalls, switch to a numerical check of the same claim; the number may
  reveal the expected formula.
- Do not spend the whole budget polishing one figure.

## 8. Final report structure

1. Setup and conventions.
2. Methods per subtask.
3. Results with equations, numbers, figures, code filenames.
4. Verification (limits, convergence, sum rules).
5. Conclusions in the rubric's language.
6. Rubric coverage table.

## 9. Checklist

- [ ] Every subtask attempted; partial results preserved.
- [ ] Every rubric bullet mapped to explicit evidence.
- [ ] Units, normalization, and parameter values stated.
- [ ] Numerical results validated against an analytic limit.
- [ ] Requested figures and code files exist with the exact names.
- [ ] Conclusions match the computed numbers, not the expected narrative.
