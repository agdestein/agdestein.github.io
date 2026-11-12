// Twin simulation for the viscous Burgers equation: a fine-grid DNS and a
// coarse finite-volume run that is fed a residual flux computed from the DNS.
//
// The construction is the two-grid one of Appendix B in "Exact expressions for
// the unresolved stress in a finite-volume based large-eddy simulation"
// (J. Comput. Phys. 556, 114810) with the grid filter as the only filter
// (Δ = 0). Each coarse cell is the union of an odd number `comp` of fine cells,
// so the coarse faces are a subset of the fine faces and the discrete
// filter-swap holds exactly: the coarse-cell average of the DNS obeys
//
//   d/dt ū_I + (φ_right − φ_left) / H = 0,
//
// where φ is the DNS flux at the two coarse faces. The residual flux
//
//   τ = φ − F_H(ū) = physics + flux + divergence
//
// therefore closes the coarse equation exactly. The three parts are
//
//   physics     overline(F(u)) − F(ū)   filtering does not commute with F
//   flux        F(ū) − F_H(ū)           the coarse numerical flux is not F
//   divergence  F(u) − overline(F(u))   the coarse difference is not ∂x
//
// with F the fine-grid (DNS) flux, F_H the coarse numerical flux, and the
// overline the top-hat average over one coarse cell width.

export type CoarseFlux = 'central' | 'upwind';

export interface TwinSetup {
  /** Domain length. */
  length: number;
  /** Number of coarse cells. */
  nCoarse: number;
  /** Fine cells per coarse cell; must be odd. */
  comp: number;
  /** Viscosity. */
  visc: number;
  /** Peak wavenumber of the initial energy spectrum. */
  kpeak: number;
  /** Initial total energy, (1/2) ∫ u² dx. */
  energy: number;
  /** Time step, shared by the DNS and the coarse run (forward Euler). */
  dt: number;
}

export interface Terms {
  physics: boolean;
  flux: boolean;
  divergence: boolean;
}

/** Small seeded generator, so that the server render and the browser agree. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Cosine and exponential built from +, −, ×, ÷ alone. Unlike Math.cos and
// Math.exp, these give the same bits on every JavaScript engine, so the server
// render, every browser, and Node all start from an identical field and the
// whole run (which only uses the four basic operations) is reproducible.
const TWO_PI = 2 * Math.PI;

export function cosine(x: number): number {
  const turns = x / TWO_PI;
  let r = (turns - Math.floor(turns)) * TWO_PI;
  if (r > Math.PI) r -= TWO_PI;
  const r2 = r * r;
  let term = 1;
  let sum = 1;
  for (let k = 1; k <= 16; k++) {
    term *= -r2 / ((2 * k - 1) * (2 * k));
    sum += term;
  }
  return sum;
}

/** exp(−y) for y ≥ 0: Taylor series of exp(y / 64), squared six times. */
export function expNegative(y: number): number {
  const z = y / 64;
  let term = 1;
  let sum = 1;
  for (let k = 1; k <= 20; k++) {
    term *= z / k;
    sum += term;
  }
  for (let k = 0; k < 6; k++) sum *= sum;
  return 1 / sum;
}

/** Energy-conserving central flux at the face between `ua` and `ub`. */
export function central(ua: number, ub: number, visc: number, h: number): number {
  return ((ua + ub) * (ua + ub)) / 8 - (visc * (ub - ua)) / h;
}

/** Dissipative first-order upwind flux at the face between `ua` and `ub`. */
export function upwind(ua: number, ub: number, visc: number, h: number): number {
  return (ua + ub > 0 ? ua * ua : ub * ub) / 2 - (visc * (ub - ua)) / h;
}

/** Random field with a bump energy spectrum at `kpeak`, written to the fine grid `u`. */
export function randomField(setup: TwinSetup, seed: number, u: Float64Array): void {
  const { length, kpeak, energy } = setup;
  const random = mulberry32(seed);
  const n = u.length;
  const kmax = Math.ceil(4 * kpeak);
  u.fill(0);
  for (let k = 1; k <= kmax; k++) {
    const s = k / kpeak;
    const amplitude = s * s * s * s * expNegative(2 * s * s);
    const phase = TWO_PI * random();
    for (let i = 0; i < n; i++) {
      u[i] += amplitude * cosine((TWO_PI * k * (i + 0.5)) / n + phase);
    }
  }
  let sum = 0;
  for (let i = 0; i < n; i++) sum += u[i] * u[i];
  const scale = Math.sqrt(energy / ((sum / 2) * (length / n)));
  for (let i = 0; i < n; i++) u[i] *= scale;
}

export class TwinBurgers {
  readonly setup: TwinSetup;
  readonly nFine: number;
  readonly hFine: number;
  readonly hCoarse: number;

  /** DNS solution at the fine cell centers. */
  readonly u: Float64Array;
  /** Filtered DNS: averages of `u` over the coarse cells. */
  readonly ubar: Float64Array;
  /** Coarse run. */
  readonly v: Float64Array;
  /** Parts of the residual flux at the coarse faces (face I is right of cell I). */
  readonly physics: Float64Array;
  readonly flux: Float64Array;
  readonly divergence: Float64Array;
  /** Elapsed time and number of steps taken. */
  time = 0;
  steps = 0;

  private readonly phi: Float64Array;
  private readonly psi: Float64Array;

  constructor(setup: TwinSetup, seed: number) {
    if (setup.comp % 2 !== 1) throw new Error('The compression factor must be odd.');
    this.setup = setup;
    this.nFine = setup.nCoarse * setup.comp;
    this.hFine = setup.length / this.nFine;
    this.hCoarse = setup.length / setup.nCoarse;
    this.u = new Float64Array(this.nFine);
    this.phi = new Float64Array(this.nFine);
    this.ubar = new Float64Array(setup.nCoarse);
    this.v = new Float64Array(setup.nCoarse);
    this.psi = new Float64Array(setup.nCoarse);
    this.physics = new Float64Array(setup.nCoarse);
    this.flux = new Float64Array(setup.nCoarse);
    this.divergence = new Float64Array(setup.nCoarse);
    this.reset(seed);
  }

  /** New random initial field with a bump spectrum; the coarse run starts on ū. */
  reset(seed: number): void {
    randomField(this.setup, seed, this.u);
    this.time = 0;
    this.steps = 0;
    this.filter();
    this.resync();
  }

  /** Restart the coarse run from the filtered DNS at the current time. */
  resync(): void {
    this.v.set(this.ubar);
  }

  /** Relative L2 distance between the coarse run and the filtered DNS. */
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

  /** Recompute the residual-flux parts for the current DNS state. */
  diagnose(coarseFlux: CoarseFlux): void {
    this.fineFluxes();
    this.parts(coarseFlux);
  }

  /** Advance both simulations by `count` forward-Euler steps. */
  advance(count: number, terms: Terms, coarseFlux: CoarseFlux): void {
    const { nCoarse, dt, visc } = this.setup;
    const numflux = coarseFlux === 'central' ? central : upwind;
    const n = this.nFine;
    const { u, v, phi, psi } = this;
    for (let step = 0; step < count; step++) {
      this.fineFluxes();
      this.parts(coarseFlux);

      // Coarse run: numerical flux of v plus the selected residual-flux parts.
      for (let i = 0; i < nCoarse; i++) {
        let tau = 0;
        if (terms.physics) tau += this.physics[i];
        if (terms.flux) tau += this.flux[i];
        if (terms.divergence) tau += this.divergence[i];
        psi[i] = numflux(v[i], v[i + 1 === nCoarse ? 0 : i + 1], visc, this.hCoarse) + tau;
      }
      const cc = dt / this.hCoarse;
      const v0 = v[0] - cc * (psi[0] - psi[nCoarse - 1]);
      for (let i = nCoarse - 1; i >= 1; i--) v[i] -= cc * (psi[i] - psi[i - 1]);
      v[0] = v0;

      // DNS.
      const cf = dt / this.hFine;
      const u0 = u[0] - cf * (phi[0] - phi[n - 1]);
      for (let i = n - 1; i >= 1; i--) u[i] -= cf * (phi[i] - phi[i - 1]);
      u[0] = u0;

      this.filter();
      this.time += dt;
      this.steps += 1;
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

  /** Split the residual flux at each coarse face into its three parts. */
  private parts(coarseFlux: CoarseFlux): void {
    const { nCoarse, comp, visc } = this.setup;
    const numflux = coarseFlux === 'central' ? central : upwind;
    const { u, phi, ubar } = this;
    const n = this.nFine;
    const half = (comp - 1) / 2;
    for (let i = 0; i < nCoarse; i++) {
      // Fine face on the right boundary of coarse cell i.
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
      fluxMean /= comp; // overline(F(u))
      const filtered = central(left / comp, right / comp, visc, this.hFine); // F(ū)
      const numerical = numflux(ubar[i], ubar[i + 1 === nCoarse ? 0 : i + 1], visc, this.hCoarse); // F_H(ū)
      this.physics[i] = fluxMean - filtered;
      this.flux[i] = filtered - numerical;
      this.divergence[i] = phi[face] - fluxMean;
    }
  }
}
