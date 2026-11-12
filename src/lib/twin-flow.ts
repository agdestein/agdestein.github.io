// Twin simulation for the two-dimensional incompressible Navier-Stokes
// equations: a fine staggered-grid DNS and a coarse run that is fed a residual
// stress computed from the DNS.
//
// This is the two-grid construction of "Exact expressions for the unresolved
// stress in a finite-volume based large-eddy simulation" (J. Comput. Phys. 556,
// 114810), Sections 5-6 and Appendix B, in two dimensions and with the grid
// filter as the only filter. Each coarse cell is the union of comp x comp fine
// cells (comp odd), so the coarse staggered points coincide with fine ones and
// the discrete filter-swap holds exactly:
//
//   volume average of (fine difference in direction j)
//     = coarse difference in direction j of (average over the face normal to j).
//
// Averaging a DNS step over a coarse cell and projecting onto discretely
// divergence-free coarse fields gives, with p the DNS pressure of that step,
//
//   V_new = P_H [ V - dt div_H ( S_H(V) + X ) ],
//   X_ij = face_j( s_ij(u) + p delta_ij ) - S_H,ij(V),
//
// where s and S_H are the fine and coarse numerical stresses, face_j averages
// along the face normal to direction j, and V = P_H (volume average of u) is
// the target. X_12 and X_21 sit at the same coarse corner but are averaged
// along different faces, so X is not symmetric.

import { cosine, expNegative, mulberry32 } from './twin-burgers.ts';

/** What the coarse run is fed. The first five are the rungs A, B, C, E, D of the paper. */
export type Rung =
  | 'none' // nothing
  | 'textbook' // volume-averaged stress minus the stress of the filtered field, fine operators
  | 'scheme' // volume-averaged stress minus the coarse numerical stress
  | 'symmetric' // exact, with X_12 and X_21 replaced by their mean
  | 'exact' // exact
  | 'nopressure'; // exact, without the DNS pressure in the diagonal

/** All rungs, in the order they are run and reported. */
export const RUNGS: Rung[] = ['none', 'textbook', 'scheme', 'symmetric', 'nopressure', 'exact'];

export interface FlowSetup {
  /** Coarse cells per direction. */
  nCoarse: number;
  /** Fine cells per coarse cell and direction; must be odd. */
  comp: number;
  /** Viscosity. The domain is the unit square. */
  visc: number;
  /** Peak wavenumber of the initial spectrum. */
  kpeak: number;
  /** Initial mean kinetic energy, <u^2 + v^2> / 2. */
  energy: number;
  /** Time step, shared by the DNS and the coarse run (forward Euler). */
  dt: number;
}

const TWO_PI = 2 * Math.PI;

function primeFactors(n: number): number[] {
  const factors: number[] = [];
  for (let p = 2; n > 1; p++) while (n % p === 0) { factors.push(p); n /= p; }
  return factors;
}

/** Periodic staggered grid on the unit square, with a spectral Poisson solver. */
class Grid {
  readonly n: number;
  readonly h: number;
  /** wrap[k + n] is k modulo n, for k from -n to 2n - 1. */
  readonly wrap: Int32Array;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;
  // Transform plan: input order of the first pass, then one combining pass per prime factor.
  private readonly order: Int32Array;
  private readonly passes: { size: number; radix: number; twiddle: Int32Array }[];
  private readonly inverseEigen: Float64Array;
  private readonly re: Float64Array;
  private readonly im: Float64Array;
  private readonly wr: Float64Array;
  private readonly wi: Float64Array;
  private readonly lineR: Float64Array;
  private readonly lineI: Float64Array;
  private readonly tr: Float64Array;
  private readonly ti: Float64Array;
  private readonly div: Float64Array;

  constructor(n: number) {
    this.n = n;
    this.h = 1 / n;
    this.wrap = new Int32Array(3 * n);
    for (let k = 0; k < 3 * n; k++) this.wrap[k] = k % n;
    const factors = primeFactors(n);
    this.cos = new Float64Array(n);
    this.sin = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      this.cos[k] = cosine((TWO_PI * k) / n);
      this.sin[k] = cosine((TWO_PI * k) / n - Math.PI / 2);
    }
    // Eigenvalues of the five-point Laplacian; the mean mode is dropped.
    this.inverseEigen = new Float64Array(n * n);
    for (let l = 0; l < n; l++) for (let k = 0; k < n; k++) {
      const eigen = (-2 * (2 - this.cos[k] - this.cos[l])) / (this.h * this.h);
      this.inverseEigen[k + n * l] = k === 0 && l === 0 ? 0 : 1 / eigen;
    }
    this.re = new Float64Array(n * n);
    this.im = new Float64Array(n * n);
    this.wr = new Float64Array(n * n);
    this.wi = new Float64Array(n * n);
    this.lineR = new Float64Array(n);
    this.lineI = new Float64Array(n);
    const largest = Math.max(...factors, 1);
    this.tr = new Float64Array(largest);
    this.ti = new Float64Array(largest);
    // Decimation in time: split by the first factor, recursively. `order` records
    // which input lands in each slot once the recursion reaches single points.
    this.order = new Int32Array(n);
    const place = (size: number, level: number, source: number, stride: number, slot: number): void => {
      if (size === 1) { this.order[slot] = source; return; }
      const radix = factors[level];
      for (let r = 0; r < radix; r++) place(size / radix, level + 1, source + r * stride, stride * radix, slot + (r * size) / radix);
    };
    place(n, 0, 0, 1, 0);
    this.passes = [];
    let size = 1;
    for (let level = factors.length - 1; level >= 0; level--) {
      const radix = factors[level];
      size *= radix;
      const twiddle = new Int32Array(size * radix);
      for (let index = 0; index < size; index++) for (let r = 0; r < radix; r++) twiddle[index * radix + r] = (r * index * (n / size)) % n;
      this.passes.push({ size, radix, twiddle });
    }
    this.div = new Float64Array(n * n);
  }

  /** Mixed-radix discrete Fourier transform of a strided line; sign -1 is forward. */
  private line(
    xr: Float64Array, xi: Float64Array, xoff: number, stride: number,
    yr: Float64Array, yi: Float64Array, yoff: number, sign: number,
  ): void {
    const { n, order, tr, ti, cos, sin } = this;
    for (let j = 0; j < n; j++) {
      const source = xoff + stride * order[j];
      yr[yoff + j] = xr[source];
      yi[yoff + j] = xi[source];
    }
    for (const { size, radix, twiddle } of this.passes) {
      const m = size / radix;
      for (let block = yoff; block < yoff + n; block += size) {
        for (let k = 0; k < m; k++) {
          for (let r = 0; r < radix; r++) { tr[r] = yr[block + r * m + k]; ti[r] = yi[block + r * m + k]; }
          for (let q = 0; q < radix; q++) {
            const index = k + q * m;
            const base = index * radix;
            let sr = tr[0];
            let si = ti[0];
            for (let r = 1; r < radix; r++) {
              const t = twiddle[base + r];
              const c = cos[t];
              const w = sign * sin[t];
              sr += tr[r] * c - ti[r] * w;
              si += tr[r] * w + ti[r] * c;
            }
            yr[block + index] = sr;
            yi[block + index] = si;
          }
        }
      }
    }
  }

  /** Two-dimensional transform of (re, im) in place, using (wr, wi) as scratch. */
  private transform(sign: number): void {
    const { n, re, im, wr, wi, lineR, lineI } = this;
    for (let j = 0; j < n; j++) this.line(re, im, j * n, 1, wr, wi, j * n, sign);
    for (let i = 0; i < n; i++) {
      this.line(wr, wi, i, n, lineR, lineI, 0, sign);
      for (let j = 0; j < n; j++) { re[i + n * j] = lineR[j]; im[i + n * j] = lineI[j]; }
    }
  }

  /** Solve the discrete Poisson equation: out = (inverse Laplacian) rhs, with zero mean. */
  poisson(rhs: Float64Array, out: Float64Array): void {
    const { n, re, im, inverseEigen } = this;
    re.set(rhs);
    im.fill(0);
    this.transform(-1);
    for (let k = 0; k < n * n; k++) { re[k] *= inverseEigen[k]; im[k] *= inverseEigen[k]; }
    this.transform(1);
    const scale = 1 / (n * n);
    for (let k = 0; k < n * n; k++) out[k] = re[k] * scale;
  }

  /** Real part of the inverse transform of a spectrum (for the initial field). */
  synthesize(specR: Float64Array, specI: Float64Array, out: Float64Array): void {
    this.re.set(specR);
    this.im.set(specI);
    this.transform(1);
    out.set(this.re);
  }

  /** Make (u, v) discretely divergence-free; phi receives the potential that was removed. */
  project(u: Float64Array, v: Float64Array, phi: Float64Array): void {
    const { n, h, wrap, div } = this;
    for (let j = 0; j < n; j++) {
      const jm = wrap[j - 1 + n];
      for (let i = 0; i < n; i++) {
        const im = wrap[i - 1 + n];
        div[i + n * j] = (u[i + n * j] - u[im + n * j] + v[i + n * j] - v[i + n * jm]) / h;
      }
    }
    this.poisson(div, phi);
    for (let j = 0; j < n; j++) {
      const jp = wrap[j + 1 + n];
      for (let i = 0; i < n; i++) {
        const ip = wrap[i + 1 + n];
        u[i + n * j] -= (phi[ip + n * j] - phi[i + n * j]) / h;
        v[i + n * j] -= (phi[i + n * jp] - phi[i + n * j]) / h;
      }
    }
  }

  /**
   * Numerical stress of the staggered scheme: s11 and s22 at the cell centers,
   * s12 (which equals s21) at the top-right corners.
   */
  stress(u: Float64Array, v: Float64Array, visc: number, s11: Float64Array, s22: Float64Array, s12: Float64Array): void {
    const { n, h, wrap } = this;
    for (let j = 0; j < n; j++) {
      const jm = wrap[j - 1 + n];
      const jp = wrap[j + 1 + n];
      for (let i = 0; i < n; i++) {
        const im = wrap[i - 1 + n];
        const ip = wrap[i + 1 + n];
        const k = i + n * j;
        const uc = (u[im + n * j] + u[k]) / 2;
        const vc = (v[i + n * jm] + v[k]) / 2;
        s11[k] = uc * uc - (2 * visc * (u[k] - u[im + n * j])) / h;
        s22[k] = vc * vc - (2 * visc * (v[k] - v[i + n * jm])) / h;
        const un = u[i + n * jp];
        const ve = v[ip + n * j];
        s12[k] = ((u[k] + un) / 2) * ((v[k] + ve) / 2) - (visc * (un - u[k] + ve - v[k])) / h;
      }
    }
  }

  /** Forward-Euler momentum predictor: (u, v) minus dt times the divergence of the stress. */
  predict(
    u: Float64Array, v: Float64Array, dt: number,
    t11: Float64Array, t22: Float64Array, t12: Float64Array, t21: Float64Array,
    uout: Float64Array, vout: Float64Array,
  ): void {
    const { n, h, wrap } = this;
    const c = dt / h;
    for (let j = 0; j < n; j++) {
      const jm = wrap[j - 1 + n];
      const jp = wrap[j + 1 + n];
      for (let i = 0; i < n; i++) {
        const im = wrap[i - 1 + n];
        const ip = wrap[i + 1 + n];
        const k = i + n * j;
        uout[k] = u[k] - c * (t11[ip + n * j] - t11[k] + t12[k] - t12[i + n * jm]);
        vout[k] = v[k] - c * (t21[k] - t21[im + n * j] + t22[i + n * jp] - t22[k]);
      }
    }
  }

  /** Vorticity at the top-right corners. */
  vorticity(u: Float64Array, v: Float64Array, out: Float64Array): void {
    const { n, h, wrap } = this;
    for (let j = 0; j < n; j++) {
      const jp = wrap[j + 1 + n];
      for (let i = 0; i < n; i++) {
        const ip = wrap[i + 1 + n];
        out[i + n * j] = (v[ip + n * j] - v[i + n * j] - u[i + n * jp] + u[i + n * j]) / h;
      }
    }
  }
}

/**
 * Pressure response on an n x n periodic grid to a unit change of the shear
 * stress (both s12 and s21) at the top-right corner of cell (at, at): the
 * potential that the projection removes from the momentum change it causes.
 */
export function pressureResponse(n: number, at: number): Float64Array {
  const grid = new Grid(n);
  const zero = new Float64Array(n * n);
  const shear = new Float64Array(n * n);
  shear[at + n * at] = 1;
  const du = new Float64Array(n * n);
  const dv = new Float64Array(n * n);
  grid.predict(zero, zero, 1, zero, zero, shear, shear, du, dv);
  const phi = new Float64Array(n * n);
  grid.project(du, dv, phi);
  return phi;
}

export class TwinFlow {
  readonly setup: FlowSetup;
  readonly nFine: number;
  readonly nCoarse: number;
  /** DNS velocity (u at right faces, v at top faces). */
  readonly u: Float64Array;
  readonly v: Float64Array;
  /** DNS shear stress s12 = s21 at the fine corners, as of the last step. */
  readonly s12: Float64Array;
  /** Target: projected coarse-cell averages of the DNS. */
  readonly targetU: Float64Array;
  readonly targetV: Float64Array;
  /** One coarse run per rung, in the order of RUNGS. */
  readonly runs: { u: Float64Array; v: Float64Array }[];
  time = 0;
  steps = 0;

  private readonly fine: Grid;
  private readonly coarse: Grid;
  private readonly half: number;
  private readonly us: Float64Array;
  private readonly vs: Float64Array;
  private readonly s11: Float64Array;
  private readonly s22: Float64Array;
  private readonly p: Float64Array;
  private readonly ub: Float64Array;
  private readonly vb: Float64Array;
  private readonly scratch: Float64Array;
  // Coarse fields. a: numerical stress of the target; vol: volume-averaged DNS
  // stress; face: face-averaged DNS stress; q: face-averaged DNS pressure;
  // b: fine-grid stress of the box-filtered DNS; r: numerical stress of a run;
  // t: total stress fed to a run.
  private readonly a11: Float64Array;
  private readonly a22: Float64Array;
  private readonly a12: Float64Array;
  private readonly vol11: Float64Array;
  private readonly vol22: Float64Array;
  private readonly vol12: Float64Array;
  private readonly face11: Float64Array;
  private readonly face22: Float64Array;
  private readonly face12: Float64Array;
  private readonly face21: Float64Array;
  private readonly q11: Float64Array;
  private readonly q22: Float64Array;
  private readonly b11: Float64Array;
  private readonly b22: Float64Array;
  private readonly b12: Float64Array;
  private readonly r11: Float64Array;
  private readonly r22: Float64Array;
  private readonly r12: Float64Array;
  private readonly t11: Float64Array;
  private readonly t22: Float64Array;
  private readonly t12: Float64Array;
  private readonly t21: Float64Array;
  private readonly phiCoarse: Float64Array;
  private readonly cu: Float64Array;
  private readonly cv: Float64Array;

  constructor(setup: FlowSetup, seed: number) {
    if (setup.comp % 2 !== 1) throw new Error('The compression factor must be odd.');
    this.setup = setup;
    this.nCoarse = setup.nCoarse;
    this.nFine = setup.nCoarse * setup.comp;
    this.half = (setup.comp - 1) / 2;
    this.fine = new Grid(this.nFine);
    this.coarse = new Grid(this.nCoarse);
    const f = () => new Float64Array(this.nFine * this.nFine);
    const c = () => new Float64Array(this.nCoarse * this.nCoarse);
    [this.u, this.v, this.us, this.vs, this.s11, this.s22, this.s12, this.p, this.ub, this.vb, this.scratch] =
      [f(), f(), f(), f(), f(), f(), f(), f(), f(), f(), f()];
    [this.targetU, this.targetV, this.a11, this.a22, this.a12, this.vol11, this.vol22, this.vol12] =
      [c(), c(), c(), c(), c(), c(), c(), c()];
    [this.face11, this.face22, this.face12, this.face21, this.q11, this.q22, this.b11, this.b22, this.b12] =
      [c(), c(), c(), c(), c(), c(), c(), c(), c()];
    [this.r11, this.r22, this.r12, this.t11, this.t22, this.t12, this.t21, this.phiCoarse, this.cu, this.cv] =
      [c(), c(), c(), c(), c(), c(), c(), c(), c(), c()];
    this.runs = RUNGS.map(() => ({ u: c(), v: c() }));
    this.reset(seed);
  }

  /** New random divergence-free field with a bump spectrum; the coarse runs start on the target. */
  reset(seed: number): void {
    const n = this.nFine;
    const { kpeak, energy } = this.setup;
    const random = mulberry32(seed);
    const specR = this.us;
    const specI = this.vs;
    specR.fill(0);
    specI.fill(0);
    const kmax = Math.ceil(3 * kpeak);
    for (let ky = -kmax; ky <= kmax; ky++) for (let kx = -kmax; kx <= kmax; kx++) {
      const k2 = kx * kx + ky * ky;
      if (k2 === 0 || k2 > kmax * kmax) continue;
      // Stream-function amplitude for an energy spectrum ~ k^4 exp(-2 (k / kpeak)^2).
      const amplitude = Math.sqrt(Math.sqrt(k2)) * expNegative(k2 / (kpeak * kpeak));
      const phase = TWO_PI * random();
      const index = ((kx + n) % n) + n * ((ky + n) % n);
      specR[index] = amplitude * cosine(phase);
      specI[index] = amplitude * cosine(phase - Math.PI / 2);
    }
    const psi = this.scratch;
    this.fine.synthesize(specR, specI, psi);
    const { wrap, h } = this.fine;
    let sum = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = i + n * j;
      this.u[k] = (psi[k] - psi[i + n * wrap[j - 1 + n]]) / h;
      this.v[k] = -(psi[k] - psi[wrap[i - 1 + n] + n * j]) / h;
      sum += this.u[k] * this.u[k] + this.v[k] * this.v[k];
    }
    const scale = Math.sqrt(energy / (sum / (2 * n * n)));
    for (let k = 0; k < n * n; k++) { this.u[k] *= scale; this.v[k] *= scale; }
    this.time = 0;
    this.steps = 0;
    this.fine.stress(this.u, this.v, this.setup.visc, this.s11, this.s22, this.s12);
    this.target();
    for (const run of this.runs) { run.u.set(this.targetU); run.v.set(this.targetV); }
  }

  /** Relative L2 distance between one coarse run and the target. */
  error(rung: number): number {
    const run = this.runs[rung];
    let num = 0;
    let den = 0;
    for (let k = 0; k < run.u.length; k++) {
      const du = run.u[k] - this.targetU[k];
      const dv = run.v[k] - this.targetV[k];
      num += du * du + dv * dv;
      den += this.targetU[k] * this.targetU[k] + this.targetV[k] * this.targetV[k];
    }
    return Math.sqrt(num / den);
  }

  /** Vorticity at the grid corners of the DNS, the target, or one coarse run. */
  vorticity(which: 'dns' | 'target' | number, out: Float64Array): void {
    if (which === 'dns') this.fine.vorticity(this.u, this.v, out);
    else if (which === 'target') this.coarse.vorticity(this.targetU, this.targetV, out);
    else this.coarse.vorticity(this.runs[which].u, this.runs[which].v, out);
  }

  /** Advance the DNS and every coarse run by `count` forward-Euler steps. */
  advance(count: number): void {
    const { visc, dt } = this.setup;
    const { fine, coarse, u, v, us, vs, s11, s22, s12, p } = this;
    const size = this.nCoarse * this.nCoarse;
    for (let step = 0; step < count; step++) {
      // DNS predictor and pressure. p is the pressure of this step.
      fine.stress(u, v, visc, s11, s22, s12);
      fine.predict(u, v, dt, s11, s22, s12, s12, us, vs);
      fine.project(us, vs, p);
      for (let k = 0; k < p.length; k++) p[k] /= dt;

      // Each coarse run: its own numerical stress plus its residual stress.
      this.sample();
      for (let rung = 0; rung < RUNGS.length; rung++) {
        const run = this.runs[rung];
        coarse.stress(run.u, run.v, visc, this.r11, this.r22, this.r12);
        this.residual(RUNGS[rung]);
        for (let k = 0; k < size; k++) {
          this.t11[k] += this.r11[k];
          this.t22[k] += this.r22[k];
          this.t12[k] += this.r12[k];
          this.t21[k] += this.r12[k];
        }
        coarse.predict(run.u, run.v, dt, this.t11, this.t22, this.t12, this.t21, this.cu, this.cv);
        coarse.project(this.cu, this.cv, this.phiCoarse);
        run.u.set(this.cu);
        run.v.set(this.cv);
      }

      // DNS update and the new target.
      u.set(us);
      v.set(vs);
      this.target();
      this.time += dt;
      this.steps += 1;
    }
  }

  /** Projected coarse-cell averages of the DNS velocity. */
  private target(): void {
    const m = this.nCoarse;
    const { comp } = this.setup;
    const a = this.half;
    for (let J = 0; J < m; J++) for (let I = 0; I < m; I++) {
      this.targetU[I + m * J] = this.box(this.u, (I + 1) * comp - 1, J * comp + a);
      this.targetV[I + m * J] = this.box(this.v, I * comp + a, (J + 1) * comp - 1);
    }
    this.coarse.project(this.targetU, this.targetV, this.phiCoarse);
  }

  /** Mean over the comp x comp fine points centred at (i0, j0). */
  private box(field: Float64Array, i0: number, j0: number): number {
    const n = this.nFine;
    const a = this.half;
    const { wrap } = this.fine;
    let s = 0;
    for (let dj = -a; dj <= a; dj++) {
      const row = n * wrap[j0 + dj + n];
      for (let di = -a; di <= a; di++) s += field[wrap[i0 + di + n] + row];
    }
    return s / (this.setup.comp * this.setup.comp);
  }

  /** Mean over comp fine points along x (alongX) or along y, centred at (i0, j0). */
  private face(field: Float64Array, i0: number, j0: number, alongX: boolean): number {
    const n = this.nFine;
    const a = this.half;
    const { wrap } = this.fine;
    let s = 0;
    if (alongX) for (let d = -a; d <= a; d++) s += field[wrap[i0 + d + n] + n * wrap[j0 + n]];
    else for (let d = -a; d <= a; d++) s += field[wrap[i0 + n] + n * wrap[j0 + d + n]];
    return s / this.setup.comp;
  }

  /** Everything the residual stresses need from the DNS state of this step. */
  private sample(): void {
    const m = this.nCoarse;
    const { comp, visc } = this.setup;
    const a = this.half;
    const { s11, s22, s12, p } = this;
    this.coarse.stress(this.targetU, this.targetV, visc, this.a11, this.a22, this.a12);
    this.filterFine();
    for (let J = 0; J < m; J++) for (let I = 0; I < m; I++) {
      const K = I + m * J;
      // Fine indices of the coarse cell centre and of its top-right corner.
      const ic = I * comp + a;
      const jc = J * comp + a;
      const ie = (I + 1) * comp - 1;
      const je = (J + 1) * comp - 1;
      this.vol11[K] = this.box(s11, ic, jc);
      this.vol22[K] = this.box(s22, ic, jc);
      this.vol12[K] = this.box(s12, ie, je);
      // The 11 and 21 components are differenced in x, so they are averaged
      // along y (the face normal to x); the 22 and 12 components along x.
      this.face11[K] = this.face(s11, ic, jc, false);
      this.face22[K] = this.face(s22, ic, jc, true);
      this.face12[K] = this.face(s12, ie, je, true);
      this.face21[K] = this.face(s12, ie, je, false);
      this.q11[K] = this.face(p, ic, jc, false);
      this.q22[K] = this.face(p, ic, jc, true);
      this.filteredStress(K, ic, jc, ie, je);
    }
  }

  /** Write the residual stress of one rung into the totals t. */
  private residual(rung: Rung): void {
    const { t11, t22, t12, t21, a11, a22, a12 } = this;
    const size = this.nCoarse * this.nCoarse;
    for (let K = 0; K < size; K++) {
      if (rung === 'none') {
        t11[K] = t22[K] = t12[K] = t21[K] = 0;
      } else if (rung === 'textbook') {
        t11[K] = this.vol11[K] - this.b11[K];
        t22[K] = this.vol22[K] - this.b22[K];
        t12[K] = t21[K] = this.vol12[K] - this.b12[K];
      } else if (rung === 'scheme') {
        t11[K] = this.vol11[K] - a11[K];
        t22[K] = this.vol22[K] - a22[K];
        t12[K] = t21[K] = this.vol12[K] - a12[K];
      } else {
        const pressure = rung === 'nopressure' ? 0 : 1;
        t11[K] = this.face11[K] + pressure * this.q11[K] - a11[K];
        t22[K] = this.face22[K] + pressure * this.q22[K] - a22[K];
        t12[K] = this.face12[K] - a12[K];
        t21[K] = this.face21[K] - a12[K];
        if (rung === 'symmetric') t12[K] = t21[K] = (t12[K] + t21[K]) / 2;
      }
    }
  }

  /** Box-filter the DNS velocity at every fine point (for the textbook stress). */
  private filterFine(): void {
    const n = this.nFine;
    const a = this.half;
    const { comp } = this.setup;
    const { wrap } = this.fine;
    const pass = (source: Float64Array, out: Float64Array) => {
      const tmp = this.scratch;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        let s = 0;
        for (let d = -a; d <= a; d++) s += source[wrap[i + d + n] + n * j];
        tmp[i + n * j] = s / comp;
      }
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        let s = 0;
        for (let d = -a; d <= a; d++) s += tmp[i + n * wrap[j + d + n]];
        out[i + n * j] = s / comp;
      }
    };
    pass(this.u, this.ub);
    pass(this.v, this.vb);
  }

  /** Fine-grid stress of the box-filtered velocity at one coarse centre and corner. */
  private filteredStress(K: number, ic: number, jc: number, ie: number, je: number): void {
    const n = this.nFine;
    const { visc } = this.setup;
    const { wrap, h } = this.fine;
    const { ub, vb } = this;
    const at = (f: Float64Array, i: number, j: number) => f[wrap[i + n] + n * wrap[j + n]];
    const uc = (at(ub, ic - 1, jc) + at(ub, ic, jc)) / 2;
    const vc = (at(vb, ic, jc - 1) + at(vb, ic, jc)) / 2;
    this.b11[K] = uc * uc - (2 * visc * (at(ub, ic, jc) - at(ub, ic - 1, jc))) / h;
    this.b22[K] = vc * vc - (2 * visc * (at(vb, ic, jc) - at(vb, ic, jc - 1))) / h;
    const u0 = at(ub, ie, je);
    const un = at(ub, ie, je + 1);
    const v0 = at(vb, ie, je);
    const ve = at(vb, ie + 1, je);
    this.b12[K] = ((u0 + un) / 2) * ((v0 + ve) / 2) - (visc * (un - u0 + ve - v0)) / h;
  }
}
