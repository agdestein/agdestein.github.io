// Twin simulation in space and time: the fine-grid DNS of twin-burgers.ts next
// to a coarse run that is coarse in time as well. The coarse run takes one
// forward-Euler step of size τ = stride · dt for every `stride` DNS steps.
//
// This is the construction of "Time integration as filtering: a space-time
// discretization-aware LES formulation" (arXiv:2606.17759). Summing the DNS
// update over the fine steps of one coarse step and over the fine cells of one
// coarse cell telescopes in both directions, so the coarse-cell average of the
// DNS at the time nodes obeys
//
//   (ū_I(t + τ) − ū_I(t)) / τ + (⟨φ⟩_right − ⟨φ⟩_left) / H = 0
//
// exactly, where ⟨φ⟩ is the DNS flux at a coarse face, averaged over the step.
// The residual flux r = ⟨φ⟩ − F_H(ū) therefore closes the fully discrete coarse
// scheme with zero error. It has four parts: the three spatial ones of
// twin-burgers.ts, evaluated at the start of the step, and
//
//   time   ⟨F(u)⟩ − F(u)   forward Euler freezes the flux at the start of the step.

import { central, randomField, upwind, type CoarseFlux, type TwinSetup } from './twin-burgers.ts';

export interface SpaceTimeTerms {
  physics: boolean;
  flux: boolean;
  divergence: boolean;
  time: boolean;
}

export const PARTS = ['physics', 'flux', 'divergence', 'time'] as const;
export type Part = (typeof PARTS)[number];

export class TwinSpaceTime {
  readonly setup: TwinSetup;
  readonly nFine: number;
  readonly hFine: number;
  readonly hCoarse: number;

  /** DNS solution at the fine cell centers, at the current DNS time. */
  readonly u: Float64Array;
  /** Filtered DNS at the last time node of the coarse run. */
  readonly ubar: Float64Array;
  /** Coarse run at its last time node. */
  readonly v: Float64Array;
  /** Parts of the residual flux at the coarse faces, for the last completed coarse step. */
  readonly physics: Float64Array;
  readonly flux: Float64Array;
  readonly divergence: Float64Array;
  readonly timePart: Float64Array;
  /** DNS time, DNS steps taken, and coarse steps completed. */
  time = 0;
  steps = 0;
  nodes = 0;
  /** Time of the last node of the coarse run. */
  nodeTime = 0;

  private stride: number;
  private sub = 0;
  /** No coarse step has been completed since the coarse run was last (re)started. */
  private fresh = true;
  private readonly phi: Float64Array;
  private readonly psi: Float64Array;
  private readonly sum: Float64Array;
  private readonly first: Float64Array;
  private readonly staged: Record<'physics' | 'flux' | 'divergence', Float64Array>;

  constructor(setup: TwinSetup, seed: number, stride: number) {
    if (setup.comp % 2 !== 1) throw new Error('The compression factor must be odd.');
    this.setup = setup;
    this.stride = stride;
    this.nFine = setup.nCoarse * setup.comp;
    this.hFine = setup.length / this.nFine;
    this.hCoarse = setup.length / setup.nCoarse;
    const n = setup.nCoarse;
    this.u = new Float64Array(this.nFine);
    this.phi = new Float64Array(this.nFine);
    this.ubar = new Float64Array(n);
    this.v = new Float64Array(n);
    this.psi = new Float64Array(n);
    this.sum = new Float64Array(n);
    this.first = new Float64Array(n);
    this.physics = new Float64Array(n);
    this.flux = new Float64Array(n);
    this.divergence = new Float64Array(n);
    this.timePart = new Float64Array(n);
    this.staged = { physics: new Float64Array(n), flux: new Float64Array(n), divergence: new Float64Array(n) };
    this.reset(seed);
  }

  /** Fine steps per coarse step. */
  get fineSteps(): number {
    return this.stride;
  }

  /** New random initial field; the coarse run starts on the filtered DNS. */
  reset(seed: number): void {
    randomField(this.setup, seed, this.u);
    this.time = 0;
    this.steps = 0;
    this.nodes = 0;
    this.physics.fill(0);
    this.flux.fill(0);
    this.divergence.fill(0);
    this.timePart.fill(0);
    this.resync();
  }

  /** Restart the coarse run from the filtered DNS at the current time, optionally with a new step. */
  resync(stride = this.stride): void {
    this.stride = stride;
    this.sub = 0;
    this.fresh = true;
    this.nodeTime = this.time;
    this.timePart.fill(0);
    this.filter();
    this.v.set(this.ubar);
  }

  /**
   * Spatial parts for the current DNS state, for display before the first
   * coarse step after a (re)start has been completed. Later, the parts are
   * those of the last completed step.
   */
  diagnose(coarseFlux: CoarseFlux): void {
    if (!this.fresh || this.sub !== 0) return;
    this.fineFluxes();
    this.spatialParts(coarseFlux);
    this.physics.set(this.staged.physics);
    this.flux.set(this.staged.flux);
    this.divergence.set(this.staged.divergence);
  }

  /** Relative L2 distance between the coarse run and the filtered DNS at the last node. */
  error(): number {
    let num = 0;
    let den = 0;
    for (let i = 0; i < this.v.length; i++) {
      const d = this.v[i] - this.ubar[i];
      num += d * d;
      den += this.ubar[i] * this.ubar[i];
    }
    return Math.sqrt(num / den);
  }

  /** Largest |v| of the coarse run times τ / H: its advective CFL number. */
  cfl(): number {
    let max = 0;
    for (let i = 0; i < this.ubar.length; i++) max = Math.max(max, Math.abs(this.ubar[i]));
    return (max * this.stride * this.setup.dt) / this.hCoarse;
  }

  /**
   * Advance the DNS by `count` steps. Each time `stride` of them have passed,
   * the coarse run takes one step with its numerical flux plus the selected
   * parts of the residual flux.
   */
  advance(count: number, terms: SpaceTimeTerms, coarseFlux: CoarseFlux): void {
    const { nCoarse, comp, dt, visc } = this.setup;
    const numflux = coarseFlux === 'central' ? central : upwind;
    const n = this.nFine;
    const { u, v, phi, psi, sum, first, staged } = this;
    for (let step = 0; step < count; step++) {
      this.fineFluxes();
      if (this.sub === 0) {
        // Start of a coarse step: the spatial parts and the frozen face flux.
        this.spatialParts(coarseFlux);
        for (let i = 0; i < nCoarse; i++) {
          first[i] = phi[(i + 1) * comp - 1];
          sum[i] = 0;
        }
      }
      for (let i = 0; i < nCoarse; i++) sum[i] += phi[(i + 1) * comp - 1];

      // DNS.
      const cf = dt / this.hFine;
      const u0 = u[0] - cf * (phi[0] - phi[n - 1]);
      for (let i = n - 1; i >= 1; i--) u[i] -= cf * (phi[i] - phi[i - 1]);
      u[0] = u0;
      this.time += dt;
      this.steps += 1;
      this.sub += 1;

      if (this.sub === this.stride) {
        // End of the coarse step: the time part is now known.
        for (let i = 0; i < nCoarse; i++) {
          this.physics[i] = staged.physics[i];
          this.flux[i] = staged.flux[i];
          this.divergence[i] = staged.divergence[i];
          this.timePart[i] = sum[i] / this.stride - first[i];
          let r = 0;
          if (terms.physics) r += this.physics[i];
          if (terms.flux) r += this.flux[i];
          if (terms.divergence) r += this.divergence[i];
          if (terms.time) r += this.timePart[i];
          psi[i] = numflux(v[i], v[i + 1 === nCoarse ? 0 : i + 1], visc, this.hCoarse) + r;
        }
        const cc = (this.stride * dt) / this.hCoarse;
        const v0 = v[0] - cc * (psi[0] - psi[nCoarse - 1]);
        for (let i = nCoarse - 1; i >= 1; i--) v[i] -= cc * (psi[i] - psi[i - 1]);
        v[0] = v0;
        this.filter();
        this.sub = 0;
        this.fresh = false;
        this.nodes += 1;
        this.nodeTime = this.time;
      }
    }
  }

  /** DNS flux at every fine face (face i is right of fine cell i). */
  private fineFluxes(): void {
    const { u, phi } = this;
    const n = this.nFine;
    const visc = this.setup.visc;
    for (let i = 0; i < n - 1; i++) phi[i] = central(u[i], u[i + 1], visc, this.hFine);
    phi[n - 1] = central(u[n - 1], u[0], visc, this.hFine);
  }

  /** Coarse-cell averages of the DNS. */
  private filter(): void {
    const { u, ubar } = this;
    const comp = this.setup.comp;
    for (let i = 0; i < ubar.length; i++) {
      let s = 0;
      for (let j = i * comp; j < (i + 1) * comp; j++) s += u[j];
      ubar[i] = s / comp;
    }
  }

  /** The three spatial parts at each coarse face, for the DNS state at a time node. */
  private spatialParts(coarseFlux: CoarseFlux): void {
    const { nCoarse, comp, visc } = this.setup;
    const numflux = coarseFlux === 'central' ? central : upwind;
    const { u, phi, ubar, staged } = this;
    const n = this.nFine;
    const half = (comp - 1) / 2;
    for (let i = 0; i < nCoarse; i++) {
      const face = (i + 1) * comp - 1;
      let fluxMean = 0;
      let left = 0;
      let right = 0;
      for (let r = -half; r <= half; r++) {
        const j = (face + r + n) % n;
        const jp = j + 1 === n ? 0 : j + 1;
        fluxMean += phi[j];
        left += u[j];
        right += u[jp];
      }
      fluxMean /= comp;
      const filtered = central(left / comp, right / comp, visc, this.hFine);
      const numerical = numflux(ubar[i], ubar[i + 1 === nCoarse ? 0 : i + 1], visc, this.hCoarse);
      staged.physics[i] = fluxMean - filtered;
      staged.flux[i] = filtered - numerical;
      staged.divergence[i] = phi[face] - fluxMean;
    }
  }
}

/** A window of a DNS in space and time, recorded for the coarse cells it covers. */
export interface SpaceTimeWindow {
  /** Number of coarse cells and DNS steps covered. */
  cells: number;
  steps: number;
  /** Coarse-cell averages at steps 0…steps: index `cell + cells * step`. */
  ubar: Float64Array;
  /** DNS flux at the coarse faces before each step: index `face + (cells + 1) * step`; face c is left of cell c. */
  flux: Float64Array;
  /** DNS field in the window at every `rowStride`-th step: index `fineCell + width * row`. */
  field: Float32Array;
  width: number;
  rows: number;
}

/**
 * Run the DNS of `setup` and record the window of `cells` coarse cells starting
 * at `firstCell`, over `steps` DNS steps starting at `firstStep`. The window
 * must not wrap around the periodic domain.
 */
export function recordWindow(
  setup: TwinSetup,
  seed: number,
  firstCell: number,
  cells: number,
  firstStep: number,
  steps: number,
  rowStride: number,
): SpaceTimeWindow {
  const { comp, dt, visc } = setup;
  const n = setup.nCoarse * comp;
  const hFine = setup.length / n;
  const u = new Float64Array(n);
  const phi = new Float64Array(n);
  randomField(setup, seed, u);
  const width = cells * comp;
  const rows = Math.floor(steps / rowStride);
  const ubar = new Float64Array(cells * (steps + 1));
  const flux = new Float64Array((cells + 1) * steps);
  const field = new Float32Array(width * rows);
  const start = firstCell * comp;
  const average = (step: number) => {
    for (let c = 0; c < cells; c++) {
      let s = 0;
      for (let j = start + c * comp; j < start + (c + 1) * comp; j++) s += u[j];
      ubar[c + cells * step] = s / comp;
    }
  };
  for (let k = 0; k < firstStep + steps; k++) {
    for (let i = 0; i < n - 1; i++) phi[i] = central(u[i], u[i + 1], visc, hFine);
    phi[n - 1] = central(u[n - 1], u[0], visc, hFine);
    const step = k - firstStep;
    if (step >= 0) {
      if (step === 0) average(0);
      // Face c is the right face of the fine cell just left of coarse cell c.
      for (let c = 0; c <= cells; c++) flux[c + (cells + 1) * step] = phi[(start + c * comp - 1 + n) % n];
      if (step % rowStride === 0 && step / rowStride < rows) {
        const row = step / rowStride;
        for (let j = 0; j < width; j++) field[j + width * row] = u[start + j];
      }
    }
    const cf = dt / hFine;
    const u0 = u[0] - cf * (phi[0] - phi[n - 1]);
    for (let i = n - 1; i >= 1; i--) u[i] -= cf * (phi[i] - phi[i - 1]);
    u[0] = u0;
    if (step >= 0) average(step + 1);
  }
  return { cells, steps, ubar, flux, field, width, rows };
}
