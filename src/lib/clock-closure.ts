// Coarse Burgers runs with a closure model instead of DNS data, for the figure
// "A closure with a clock". The model is the one of "Time integration as
// filtering" (arXiv:2606.17759): a Smagorinsky term for the spatial parts of
// the residual flux, plus the leading order of the time part,
//
//   m(v) = −θ² h² |∂v| ∂v − θ_t Δt v² ∂v,
//
// added to the central numerical flux. ∂v is the difference across a face.

import { central, randomField, type TwinSetup } from './twin-burgers.ts';

/** Same DNS grid and viscosity as the twin simulation, with more and smaller coarse cells. */
export const CLOSURE_SETUP: TwinSetup = {
  length: 2 * Math.PI,
  nCoarse: 75,
  comp: 27,
  visc: 3e-3,
  kpeak: 3,
  energy: 2,
  dt: 4e-4,
};
/** DNS steps in a run (final time 0.8) and the coarse steps tried, in DNS steps. */
export const CLOSURE_STEPS = 2000;
export const CLOSURE_STRIDES = [5, 10, 20, 40, 80, 100];
/**
 * Smagorinsky coefficient θ². Fitted for this setup as in the paper: so that the
 * model removes as much energy as the three spatial parts of the exact residual
 * flux do, on average over the run and over eight flows.
 */
export const SMAGORINSKY = 0.18;

/** One flow: the filtered DNS at the start and at the end of the run. */
export interface ClosureFlow {
  start: number[];
  target: number[];
}

// Eight digits are plenty for a plot, and keep the page small when the flows
// are handed from the server render to the browser.
const round = (x: number) => Number(x.toPrecision(8));

/** Run the DNS once per seed and keep its coarse-cell averages at both ends. */
export function closureFlows(seeds: number[]): ClosureFlow[] {
  const setup = CLOSURE_SETUP;
  const n = setup.nCoarse * setup.comp;
  const hFine = setup.length / n;
  const u = new Float64Array(n);
  const phi = new Float64Array(n);
  const average = () => {
    const out: number[] = [];
    for (let i = 0; i < setup.nCoarse; i++) {
      let s = 0;
      for (let j = i * setup.comp; j < (i + 1) * setup.comp; j++) s += u[j];
      out.push(round(s / setup.comp));
    }
    return out;
  };
  return seeds.map(seed => {
    randomField(setup, seed, u);
    const start = average();
    const cf = setup.dt / hFine;
    for (let k = 0; k < CLOSURE_STEPS; k++) {
      for (let i = 0; i < n - 1; i++) phi[i] = central(u[i], u[i + 1], setup.visc, hFine);
      phi[n - 1] = central(u[n - 1], u[0], setup.visc, hFine);
      const u0 = u[0] - cf * (phi[0] - phi[n - 1]);
      for (let i = n - 1; i >= 1; i--) u[i] -= cf * (phi[i] - phi[i - 1]);
      u[0] = u0;
    }
    return { start, target: average() };
  });
}

/** Coarse forward-Euler run over the whole time span, with one step per `stride` DNS steps. */
export function coarseRun(start: ArrayLike<number>, stride: number, smagorinsky: number, clock: number): Float64Array {
  const { nCoarse: n, visc, dt, length } = CLOSURE_SETUP;
  const h = length / n;
  const step = stride * dt;
  const v = Float64Array.from(start);
  const phi = new Float64Array(n);
  const smag = smagorinsky * h * h;
  const lw = clock * step;
  for (let k = 0; k < CLOSURE_STEPS / stride; k++) {
    for (let i = 0; i < n; i++) {
      const ua = v[i];
      const ub = v[i + 1 === n ? 0 : i + 1];
      const slope = (ub - ua) / h;
      const face = (ua + ub) / 2;
      phi[i] = central(ua, ub, visc, h) - (smag * Math.abs(slope) + lw * face * face) * slope;
    }
    const c = step / h;
    const v0 = v[0] - c * (phi[0] - phi[n - 1]);
    for (let i = n - 1; i >= 1; i--) v[i] -= c * (phi[i] - phi[i - 1]);
    v[0] = v0;
  }
  return v;
}

/** Relative error at the final time against the filtered DNS, over all flows. */
export function ensembleError(flows: ClosureFlow[], stride: number, smagorinsky: number, clock: number): number {
  let num = 0;
  let den = 0;
  for (const flow of flows) {
    const v = coarseRun(flow.start, stride, smagorinsky, clock);
    for (let i = 0; i < v.length; i++) {
      const d = v[i] - flow.target[i];
      num += d * d;
      den += flow.target[i] * flow.target[i];
    }
  }
  return Math.sqrt(num / den);
}

/** Advective CFL number of a coarse step for the initial field, averaged over the flows. */
export function meanCfl(flows: ClosureFlow[], stride: number): number {
  const h = CLOSURE_SETUP.length / CLOSURE_SETUP.nCoarse;
  let sum = 0;
  for (const flow of flows) sum += Math.max(...flow.start.map(Math.abs));
  return ((sum / flows.length) * stride * CLOSURE_SETUP.dt) / h;
}
