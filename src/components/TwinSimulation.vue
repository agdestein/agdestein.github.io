<template>
  <div class="twin">
    <div class="twin-top">
      <div class="twin-equation" role="group" aria-label="Parts of the residual flux fed to the coarse run">
        <span class="twin-lhs"><i>τ</i> =</span>
        <button type="button" class="twin-term twin-physics" aria-label="Physics part: the filtered flux minus the flux of the filtered field" :aria-pressed="terms.physics" @click="toggle('physics')">
          <span class="twin-math"><span class="twin-ov"><i>F</i>(<i>u</i>)</span> − <i>F</i>(<span class="twin-ov"><i>u</i></span>)</span>
          <span class="twin-name"><svg viewBox="0 0 22 4" aria-hidden="true"><line x1="1" y1="2" x2="21" y2="2" /></svg>physics<span class="twin-state">{{ terms.physics ? 'on' : 'off' }}</span></span>
        </button>
        <span class="twin-plus">+</span>
        <button type="button" class="twin-term twin-flux" aria-label="Numerical flux part: the exact flux minus the coarse numerical flux, both of the filtered field" :aria-pressed="terms.flux" @click="toggle('flux')">
          <span class="twin-math"><i>F</i>(<span class="twin-ov"><i>u</i></span>) − <i>F</i><sub>h</sub>(<span class="twin-ov"><i>u</i></span>)</span>
          <span class="twin-name"><svg viewBox="0 0 22 4" aria-hidden="true"><line x1="1" y1="2" x2="21" y2="2" /></svg>your flux<span class="twin-state">{{ terms.flux ? 'on' : 'off' }}</span></span>
        </button>
        <span class="twin-plus">+</span>
        <button type="button" class="twin-term twin-divergence" aria-label="Divergence part: the flux minus its cell average" :aria-pressed="terms.divergence" @click="toggle('divergence')">
          <span class="twin-math"><i>F</i>(<i>u</i>) − <span class="twin-ov"><i>F</i>(<i>u</i>)</span></span>
          <span class="twin-name"><svg viewBox="0 0 22 4" aria-hidden="true"><line x1="1" y1="2" x2="21" y2="2" /></svg>your divergence<span class="twin-state">{{ terms.divergence ? 'on' : 'off' }}</span></span>
        </button>
        <template v-if="clock">
          <span class="twin-plus">+</span>
          <button type="button" class="twin-term twin-clock" aria-label="Time step part: the flux averaged over the time step minus the flux at the start of the step" :aria-pressed="terms.time" @click="toggle('time')">
            <span class="twin-math">⟨<i>F</i>(<i>u</i>)⟩ − <i>F</i>(<i>u</i>)</span>
            <span class="twin-name"><svg viewBox="0 0 22 4" aria-hidden="true"><line x1="1" y1="2" x2="21" y2="2" /></svg>your time step<span class="twin-state">{{ terms.time ? 'on' : 'off' }}</span></span>
          </button>
        </template>
      </div>
      <div class="twin-settings">
        <label v-if="clock" class="twin-step">
          <span class="twin-label">Coarse time step Δ<i>t</i></span>
          <input type="range" min="0" :max="STRIDES.length - 1" step="1" :value="strideIndex"
            :aria-valuetext="`${stepText}, CFL number ${view.cfl}`" @input="setStride(Number(($event.target as HTMLInputElement).value))" />
          <span class="twin-step-value"><strong>{{ stepText }}</strong> · CFL {{ view.cfl }}</span>
        </label>
        <div class="twin-scheme" role="group" aria-label="Coarse numerical flux">
          <span class="twin-label">Coarse scheme <i>F</i><sub>h</sub></span>
          <div class="twin-segment">
            <button type="button" :aria-pressed="scheme === 'central'" @click="setScheme('central')">Central</button>
            <button type="button" :aria-pressed="scheme === 'upwind'" @click="setScheme('upwind')">Upwind</button>
          </div>
        </div>
      </div>
    </div>

    <svg :viewBox="`0 0 ${W} ${H}`" class="twin-svg twin-main" role="img"
      :aria-label="`Burgers flow at time ${view.time.toFixed(2)}: a fine direct simulation, its averages over ${setup.nCoarse} coarse cells, and a coarse simulation fed the selected residual flux${clock ? `, taking one time step for every ${stride} of the direct simulation` : ''}. ${verdict}`">
      <defs><clipPath :id="`${uid}-main`"><rect :x="PL" :y="PT" :width="W - PL - PR" :height="H - PT - PB" /></clipPath></defs>
      <line :x1="PL" :y1="yPix(0)" :x2="W - PR" :y2="yPix(0)" class="twin-axis" />
      <path :d="tickPath" class="twin-ticks" />
      <g :clip-path="`url(#${uid}-main)`">
        <path :d="view.dns" class="twin-dns" />
        <path :d="view.bars" class="twin-bars" />
        <path :d="view.gaps" class="twin-gaps" />
        <path :d="view.dots" class="twin-dots" />
      </g>
    </svg>

    <div class="twin-legend">
      <span><span class="twin-key twin-key-dns"></span>DNS <i>u</i></span>
      <span><span class="twin-key twin-key-bars"></span>filtered DNS <span class="twin-ov"><i>u</i></span> (cell averages{{ clock ? ', at the last coarse step' : '' }})</span>
      <span><span class="twin-key twin-key-dots"></span>coarse run fed <i>τ</i></span>
      <span class="twin-count">{{ setup.nCoarse }} coarse cells · {{ nFine }} DNS cells</span>
    </div>

    <div class="twin-panels">
      <div class="twin-panel">
        <div class="twin-panel-head">
          <span class="twin-label">Residual flux at the coarse faces</span>
          <span class="twin-direction">Exact <i>τ</i> is <strong>{{ direction }}</strong></span>
        </div>
        <svg :viewBox="`0 0 ${SW} ${SH}`" class="twin-svg" role="img"
          :aria-label="`The ${clock ? 'four' : 'three'} parts of the residual flux along the domain. The exact residual flux is ${direction}.`">
          <defs><clipPath :id="`${uid}-stress`"><rect :x="SL" :y="ST" :width="SW - SL - SR" :height="SH - ST - SB" /></clipPath></defs>
          <line :x1="SL" :y1="SMID" :x2="SW - SR" :y2="SMID" class="twin-axis" />
          <text :x="SW - SR" :y="ST + 8" text-anchor="end" class="twin-svgtext">scale ±{{ view.scale }}</text>
          <g :clip-path="`url(#${uid}-stress)`">
            <path :d="view.physics" class="twin-part twin-part-physics" :class="{ 'twin-off': !terms.physics }" />
            <path :d="view.flux" class="twin-part twin-part-flux" :class="{ 'twin-off': !terms.flux }" />
            <path :d="view.divergence" class="twin-part twin-part-divergence" :class="{ 'twin-off': !terms.divergence }" />
            <path v-if="clock" :d="view.clock" class="twin-part twin-part-clock" :class="{ 'twin-off': !terms.time }" />
          </g>
        </svg>
      </div>

      <div class="twin-panel">
        <div class="twin-panel-head">
          <span class="twin-label">Error of the coarse run</span>
          <span class="twin-error" aria-hidden="true">{{ errorText.mantissa }}<template v-if="errorText.exponent !== null"> × 10<sup>{{ errorText.exponent }}</sup></template></span>
        </div>
        <svg :viewBox="`0 0 ${EW} ${EH}`" class="twin-svg" role="img"
          :aria-label="`Relative error of the coarse run against the filtered DNS over time, on a logarithmic scale. ${verdict}`">
          <rect :x="EL" :y="ePix(-12)" :width="EW - EL - ER" :height="ePix(EMIN) - ePix(-12)" class="twin-roundoff" />
          <text :x="EW - ER - 4" :y="ePix(EMIN) - 5" text-anchor="end" class="twin-svgtext">round-off</text>
          <g v-for="tick in eTicks" :key="tick">
            <line :x1="EL" :y1="ePix(tick)" :x2="EW - ER" :y2="ePix(tick)" class="twin-grid" />
            <text :x="EL - 5" :y="ePix(tick) + 3" text-anchor="end" class="twin-svgtext">10<tspan dy="-4" font-size="7">{{ tick === 0 ? '0' : `−${-tick}` }}</tspan></text>
          </g>
          <text :x="EL" :y="EH - 4" class="twin-svgtext">t = 0</text>
          <text :x="EW - ER" :y="EH - 4" text-anchor="end" class="twin-svgtext">t = {{ T_END }}</text>
          <path v-for="(ghost, i) in ghosts" :key="i" :d="ghost" class="twin-ghost" />
          <path :d="view.trace" class="twin-trace" />
          <circle :cx="view.headX" :cy="view.headY" r="3.5" class="twin-head" />
        </svg>
      </div>
    </div>

    <div class="twin-transport">
      <button type="button" class="twin-button twin-primary" @click="status === 'playing' ? pause() : play()">{{ playLabel }}</button>
      <button type="button" class="twin-button" @click="restart(false)">Restart</button>
      <button type="button" class="twin-button" @click="restart(true)">New flow</button>
      <span class="twin-time">t = {{ view.time.toFixed(2) }} / {{ T_END.toFixed(2) }}</span>
    </div>

    <p class="twin-verdict">{{ verdict }}</p>
    <p class="twin-sr" aria-live="polite">{{ announcement }}</p>
    <p class="twin-note">
      Changing a bracket{{ clock ? ', the scheme or the time step' : ' or the scheme' }} restarts the coarse run from the filtered DNS at that instant.
      <span class="illustration-note">Live in-browser re-enactment at reduced resolution, not the paper's data.</span>
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, shallowRef, useId } from 'vue'
import { type CoarseFlux, type TwinSetup } from '../lib/twin-burgers'
import { TwinSpaceTime, type SpaceTimeTerms } from '../lib/twin-spacetime'

// With `clock`, the coarse run is coarse in time as well: it takes one step for
// every `stride` DNS steps, and the residual flux gets a fourth part. Without
// it, both runs share the DNS time step and that part is zero.
const props = defineProps<{ clock?: boolean }>()
const clock = props.clock === true

// Reduced-resolution counterpart of the paper's Burgers experiment: the same
// compression factor (45) and schemes, with a coarser DNS and larger viscosity
// so that it runs in real time.
const setup: TwinSetup = {
  length: 2 * Math.PI,
  nCoarse: 45,
  comp: 45,
  visc: 3e-3,
  kpeak: 3,
  energy: 2,
  dt: 4e-4,
}
const T_END = 2
const POSTER_TIME = 0.6
const RUN_SECONDS = 16
const TOTAL_STEPS = Math.round(T_END / setup.dt)
// DNS steps per coarse step. All of them divide the length of the run.
const STRIDES = clock ? [1, 25, 50, 100, 250, 500] : [1]
const nFine = setup.nCoarse * setup.comp
const uid = useId()

// Main plot geometry
const W = 720
const H = 248
const PL = 6
const PR = 6
const PT = 8
const PB = 10
const YMAX = 2.3
// Residual-flux strip
const SW = 350
const SH = 150
const SL = 6
const SR = 6
const ST = 6
const SB = 6
const SMID = (ST + SH - SB) / 2
// Error trace
const EW = 350
const EH = 150
const EL = 34
const ER = 8
const ET = 8
const EB = 18
const EMIN = -17
const EMAX = 1
const eTicks = [0, -4, -8, -12, -16]

const xPix = (x: number) => PL + (x / setup.length) * (W - PL - PR)
const yPix = (y: number) => PT + ((YMAX - y) / (2 * YMAX)) * (H - PT - PB)
const sxPix = (x: number) => SL + (x / setup.length) * (SW - SL - SR)
// The strip rescales to the running maximum of the parts (rounded up to 1, 2 or 5).
const sPix = (y: number, scale: number) => SMID - (Math.max(-1.2, Math.min(1.2, y / scale)) * (SH - ST - SB)) / 2.3
function niceCeil(x: number): number {
  const power = 10 ** Math.floor(Math.log10(x))
  const m = x / power
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * power
}
const exPix = (t: number) => EL + (t / T_END) * (EW - EL - ER)
const ePix = (log: number) => ET + ((EMAX - log) / (EMAX - EMIN)) * (EH - ET - EB)
// Keep runaway coarse solutions inside a finite drawing range.
const clamp = (y: number, max: number) => (Number.isFinite(y) ? Math.max(-max, Math.min(max, y)) : max)

// Static pixel positions: every third DNS point, coarse cell edges and centers.
const hCoarse = setup.length / setup.nCoarse
const DNS_STRIDE = 3
const dnsX: string[] = []
for (let i = 0; i < nFine; i += DNS_STRIDE) dnsX.push(xPix(((i + 0.5) * setup.length) / nFine).toFixed(1))
const edgeX = Array.from({ length: setup.nCoarse + 1 }, (_, i) => xPix(i * hCoarse).toFixed(1))
const centerX = Array.from({ length: setup.nCoarse }, (_, i) => xPix((i + 0.5) * hCoarse).toFixed(1))
const faceX = Array.from({ length: setup.nCoarse + 1 }, (_, i) => sxPix(i * hCoarse).toFixed(1))
const tickPath = edgeX.map(x => `M${x},${H - PB}v5`).join('')

const terms = reactive<SpaceTimeTerms>({ physics: true, flux: true, divergence: true, time: clock })
const strideIndex = ref(clock ? 3 : 0)
const stride = computed(() => STRIDES[strideIndex.value])
const stepText = computed(() => `${stride.value} DNS ${stride.value === 1 ? 'step' : 'steps'}`)
const scheme = ref<CoarseFlux>('central')
const status = ref<'poster' | 'playing' | 'paused' | 'finished'>('poster')
const ghosts = shallowRef<string[]>([])
const announcement = ref('')

let seed = 1
let traceT: number[] = [0]
let traceE: number[] = [0]
// Running maximum of the residual-flux parts, for the strip scale.
let running = 0
const sim = new TwinSpaceTime(setup, seed, stride.value)
// Coarse steps already in the error trace.
let recorded = 0

function record(): void {
  recorded = sim.nodes
  traceT.push(sim.nodeTime)
  traceE.push(sim.error())
}

function tracePath(): string {
  let d = ''
  for (let i = 0; i < traceT.length; i++) {
    // A diverged run (non-finite error) is drawn at the top of the scale.
    const log = Number.isFinite(traceE[i]) ? Math.min(Math.log10(Math.max(traceE[i], 10 ** EMIN)), EMAX) : EMAX
    d += `${i ? 'L' : 'M'}${exPix(traceT[i]).toFixed(1)},${ePix(log).toFixed(1)}`
  }
  return d
}

function partPath(part: Float64Array, scale: number): string {
  const n = setup.nCoarse
  // Face i is the right edge of cell i; the last face is also the left boundary.
  let d = `M${faceX[0]},${sPix(part[n - 1], scale).toFixed(1)}`
  for (let i = 0; i < n; i++) d += `L${faceX[i + 1]},${sPix(part[i], scale).toFixed(1)}`
  return d
}

function snapshot() {
  sim.diagnose(scheme.value)
  const { u, ubar, v } = sim
  const n = setup.nCoarse
  let dns = ''
  for (let k = 0; k < dnsX.length; k++) dns += `${k ? 'L' : 'M'}${dnsX[k]},${yPix(u[k * DNS_STRIDE]).toFixed(1)}`
  let bars = ''
  let gaps = ''
  let dots = ''
  let drain = 0
  let transfer = 0
  let peak = 0
  for (let i = 0; i < n; i++) {
    peak = Math.max(peak, Math.abs(sim.physics[i]), Math.abs(sim.flux[i]), Math.abs(sim.divergence[i]), Math.abs(sim.timePart[i]))
    const yb = yPix(ubar[i]).toFixed(1)
    const yv = yPix(clamp(v[i], 2 * YMAX)).toFixed(1)
    bars += `M${edgeX[i]},${yb}H${edgeX[i + 1]}`
    gaps += `M${centerX[i]},${yv}V${yb}`
    dots += `M${centerX[i]},${yv}h0`
    // Energy the exact residual flux removes from the filtered field at face i.
    const tau = sim.physics[i] + sim.flux[i] + sim.divergence[i] + sim.timePart[i]
    const jump = ubar[i + 1 === n ? 0 : i + 1] - ubar[i]
    drain -= tau * jump
    transfer += Math.abs(tau * jump)
  }
  running = Math.max(peak, 0.995 * running, 1e-3)
  const scale = niceCeil(running)
  const error = sim.error()
  const log = Math.log10(Math.max(error, 10 ** EMIN))
  return {
    scale: String(scale),
    time: sim.time,
    cfl: sim.cfl().toFixed(2),
    error,
    balance: transfer > 0 ? drain / transfer : 0,
    dns,
    bars,
    gaps,
    dots,
    physics: partPath(sim.physics, scale),
    flux: partPath(sim.flux, scale),
    divergence: partPath(sim.divergence, scale),
    clock: partPath(sim.timePart, scale),
    trace: tracePath(),
    headX: exPix(sim.nodeTime).toFixed(1),
    headY: ePix(Number.isFinite(log) ? Math.min(log, EMAX) : EMAX).toFixed(1),
  }
}

// The poster frame (also the server-rendered fallback): a run with the full
// residual flux, advanced far enough that the shocks have formed.
while (sim.time < POSTER_TIME - setup.dt / 2) {
  sim.advance(clock ? stride.value : 10, terms, scheme.value)
  record()
}
const view = shallowRef(snapshot())

let frame = 0
let last = 0
let budget = 0
let active: SpaceTimeTerms = { ...terms }

function rewind(keepGhost: boolean): void {
  if (keepGhost && traceT.length > 2) ghosts.value = [...ghosts.value.slice(-1), tracePath()]
  sim.reset(seed)
  sim.resync(stride.value)
  recorded = 0
  traceT = [0]
  traceE = [0]
  budget = 0
  running = 0
}

function start(): void {
  if (status.value === 'playing') return
  status.value = 'playing'
  last = 0
  frame = requestAnimationFrame(tick)
}

function tick(now: number): void {
  if (status.value !== 'playing') return
  const elapsed = last ? Math.min(now - last, 100) : 16
  last = now
  budget += (elapsed / 1000) * (TOTAL_STEPS / RUN_SECONDS)
  const count = Math.min(Math.floor(budget), TOTAL_STEPS - sim.steps)
  budget -= count
  if (count > 0) {
    sim.advance(count, active, scheme.value)
    if (sim.nodes !== recorded) record()
  }
  view.value = snapshot()
  if (sim.steps >= TOTAL_STEPS || !Number.isFinite(view.value.error)) {
    status.value = 'finished'
    announcement.value = `Run finished at time ${sim.time.toFixed(2)}. ${verdict.value}`
  } else {
    frame = requestAnimationFrame(tick)
  }
}

function play(): void {
  if (status.value === 'poster') rewind(false)
  else if (status.value === 'finished') rewind(true)
  view.value = snapshot()
  start()
}

function pause(): void {
  cancelAnimationFrame(frame)
  status.value = 'paused'
}

function restart(newFlow: boolean): void {
  cancelAnimationFrame(frame)
  if (newFlow) {
    seed += 1
    ghosts.value = []
  }
  rewind(!newFlow && status.value !== 'poster')
  status.value = 'paused'
  view.value = snapshot()
  start()
}

// A change of bracket or scheme takes effect at once: from the start when no
// run is in progress, otherwise from the filtered DNS at the current instant.
function applyChange(): void {
  active = { ...terms }
  if (status.value === 'poster') rewind(false)
  else if (status.value === 'finished') rewind(true)
  else {
    sim.resync(stride.value)
    record()
  }
  view.value = snapshot()
  start()
}

function setStride(index: number): void {
  if (strideIndex.value === index) return
  strideIndex.value = index
  applyChange()
}

function toggle(key: keyof SpaceTimeTerms): void {
  terms[key] = !terms[key]
  applyChange()
}

function setScheme(next: CoarseFlux): void {
  if (scheme.value === next) return
  scheme.value = next
  applyChange()
}

onBeforeUnmount(() => cancelAnimationFrame(frame))

const playLabel = computed(() =>
  status.value === 'playing' ? 'Pause' : status.value === 'paused' ? 'Resume' : status.value === 'finished' ? 'Replay' : 'Run')

const errorText = computed(() => {
  const e = view.value.error
  if (!Number.isFinite(e)) return { mantissa: 'diverged', exponent: null }
  if (e === 0) return { mantissa: '0', exponent: null }
  let exponent = Math.floor(Math.log10(e))
  let mantissa = (e / 10 ** exponent).toFixed(1)
  if (mantissa === '10.0') {
    mantissa = '1.0'
    exponent += 1
  }
  return { mantissa, exponent: String(exponent).replace('-', '−') }
})

const verdict = computed(() => {
  const e = view.value.error
  if (!Number.isFinite(e)) return 'The coarse run has diverged.'
  if (e < 1e-11) return 'Round-off only: the coarse run is the filtered DNS.'
  if (e < 1e-3) return 'The coarse run is drifting away from the filtered DNS.'
  const percent = e * 100
  return `The coarse run is off by ${percent < 10 ? percent.toFixed(1) : percent.toFixed(0)}% from the filtered DNS.`
})

const direction = computed(() => {
  const b = view.value.balance
  return b > 0.15 ? 'removing energy' : b < -0.15 ? 'returning energy' : 'roughly neutral'
})
</script>

<style>
.twin {
  --twin-physics: var(--series-2);
  --twin-flux: var(--series-3);
  --twin-divergence: var(--series-4);
  --twin-run: var(--series-5);
  --twin-clock: var(--series-1);
  margin: 1.5rem 0 2rem;
  padding: 1rem 1.1rem 0.9rem;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 12px;
  font-family: 'DM Sans', sans-serif;
  font-size: 14px;
  line-height: 1.5;
  color: var(--ink);
  min-width: 0;
}
.twin i { font-family: 'STIX Two Text', Georgia, serif; }
.twin-top {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 0.75rem 1.25rem;
  margin-bottom: 0.75rem;
}
.twin-equation {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem 0.5rem;
  font-size: 17px;
}
.twin-lhs, .twin-plus { font-family: 'STIX Two Text', Georgia, serif; }
.twin-ov {
  display: inline-block;
  line-height: 1;
  padding-top: 1px;
  border-top: 1px solid currentColor;
}
.twin-term {
  --c: var(--twin-physics);
  display: inline-flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding: 7px 12px 5px;
  border: 1px solid color-mix(in srgb, var(--c) 60%, var(--line));
  border-radius: 10px;
  background: color-mix(in srgb, var(--c) 15%, transparent);
  color: var(--ink);
}
.twin-flux { --c: var(--twin-flux); }
.twin-divergence { --c: var(--twin-divergence); }
.twin-clock { --c: var(--twin-clock); }
.twin-term:hover { background: color-mix(in srgb, var(--c) 24%, transparent); }
.twin-term[aria-pressed='false'] {
  border-style: dashed;
  background: transparent;
  color: var(--faint);
}
.twin-term[aria-pressed='false'] .twin-math { text-decoration: line-through; }
.twin-math { font-family: 'STIX Two Text', Georgia, serif; white-space: nowrap; }
.twin-name {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font: 10px/1.4 'IBM Plex Mono', monospace;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
}
.twin-name svg { width: 22px; height: 4px; }
.twin-name line { stroke: var(--c); stroke-width: 2; }
.twin-flux .twin-name line { stroke-dasharray: 6 3; }
.twin-divergence .twin-name line { stroke-dasharray: 1.5 3; stroke-linecap: round; }
.twin-clock .twin-name line { stroke-dasharray: 9 3 2 3; }
.twin-state {
  padding: 0 5px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--c) 30%, transparent);
  color: var(--ink);
}
.twin-term[aria-pressed='false'] .twin-state { background: transparent; color: var(--faint); }
.twin-label {
  font: 10px/1.5 'IBM Plex Mono', monospace;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted);
}
.twin-label i, .twin-label sub { text-transform: none; font-size: 13px; }
.twin-label sub { font-size: 10px; }
.twin-settings { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 0.6rem 1.25rem; }
.twin-scheme { display: flex; flex-direction: column; gap: 4px; }
.twin-step { display: flex; flex-direction: column; gap: 2px; min-width: 190px; }
.twin-step input { accent-color: var(--twin-clock); }
.twin-step-value { font-size: 12.5px; color: var(--muted); font-variant-numeric: tabular-nums; }
.twin-step-value strong { color: var(--ink); }
.twin-segment {
  display: inline-flex;
  border: 1px solid var(--line);
  border-radius: 999px;
  overflow: hidden;
}
.twin-segment button {
  border: 0;
  background: transparent;
  padding: 5px 14px;
  font-size: 13px;
  color: var(--muted);
}
.twin-segment button[aria-pressed='true'] { background: var(--surface-raised); color: var(--ink); font-weight: 600; }
.twin-segment button:focus-visible, .twin-term:focus-visible, .twin-button:focus-visible { outline-offset: 2px; }
.twin-svg { display: block; width: 100%; height: auto; }
.twin-axis { stroke: var(--line); stroke-width: 1; }
.twin-ticks { stroke: var(--faint); stroke-width: 1; fill: none; }
.twin-grid { stroke: var(--line); stroke-width: 1; opacity: 0.6; }
.twin-svgtext { font: 9px 'IBM Plex Mono', monospace; fill: var(--muted); }
.twin-dns { fill: none; stroke: var(--faint); stroke-width: 1.2; stroke-linejoin: round; }
.twin-bars { fill: none; stroke: var(--ink); stroke-width: 2; }
.twin-gaps { fill: none; stroke: var(--twin-run); stroke-width: 1.5; opacity: 0.7; }
.twin-dots { fill: none; stroke: var(--twin-run); stroke-width: 6.5; stroke-linecap: round; }
.twin-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 0.2rem 1.2rem;
  margin: 0.2rem 0 0.9rem;
  font-size: 12.5px;
  color: var(--muted);
}
.twin-legend > span { display: inline-flex; align-items: center; gap: 7px; }
.twin-key { display: inline-block; width: 16px; height: 2px; border-radius: 2px; }
.twin-key-dns { background: var(--faint); }
.twin-key-bars { background: var(--ink); height: 3px; }
.twin-key-dots { width: 8px; height: 8px; border-radius: 50%; background: var(--twin-run); }
.twin-legend .twin-count { margin-left: auto; font: 10px/1.6 'IBM Plex Mono', monospace; color: var(--faint); }
.twin-panels {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
  gap: 0.9rem;
}
.twin-panel {
  min-width: 0;
  padding: 0.6rem 0.7rem 0.5rem;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: color-mix(in srgb, var(--surface-raised) 55%, transparent);
}
.twin-panel-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.1rem 0.8rem;
  min-height: 2.1rem;
}
.twin-direction { font-size: 12.5px; color: var(--muted); }
.twin-direction strong { color: var(--ink); font-weight: 600; }
.twin-error {
  font: 600 19px/1.2 'IBM Plex Mono', monospace;
  font-variant-numeric: tabular-nums;
  color: var(--ink);
}
.twin-error sup { font-size: 0.62em; }
.twin-part { fill: none; stroke-width: 1.8; stroke-linejoin: round; }
.twin-part-physics { stroke: var(--twin-physics); }
.twin-part-flux { stroke: var(--twin-flux); stroke-dasharray: 6 3; }
.twin-part-divergence { stroke: var(--twin-divergence); stroke-dasharray: 1.5 3; stroke-linecap: round; }
.twin-part-clock { stroke: var(--twin-clock); stroke-dasharray: 9 3 2 3; }
.twin-part.twin-off { opacity: 0.28; }
.twin-roundoff { fill: var(--twin-run); opacity: 0.1; }
.twin-ghost { fill: none; stroke: var(--faint); stroke-width: 1.2; opacity: 0.55; }
.twin-trace { fill: none; stroke: var(--twin-run); stroke-width: 2; stroke-linejoin: round; }
.twin-head { fill: var(--twin-run); stroke: var(--surface); stroke-width: 1.5; }
.twin-transport {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  margin-top: 0.9rem;
}
.twin-button {
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--surface-raised);
  padding: 6px 15px;
  font-size: 13px;
  color: var(--ink);
}
.twin-button:hover { border-color: var(--accent); }
.twin-primary { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); font-weight: 600; min-width: 5.2rem; }
.twin-time { margin-left: auto; font: 12px 'IBM Plex Mono', monospace; font-variant-numeric: tabular-nums; color: var(--muted); }
/* Beat the article's paragraph margins. */
.twin p.twin-verdict { margin: 1rem 0 0; font-size: 14px; font-weight: 600; color: var(--ink); }
.twin p.twin-note { margin: 0.3rem 0 0; font-size: 12.5px; color: var(--muted); }
.twin p.twin-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
@media (max-width: 520px) {
  .twin { padding: 0.8rem 0.7rem; }
  .twin-equation { font-size: 15px; }
  .twin-term { padding: 6px 8px 4px; }
  .twin-time { margin-left: 0; width: 100%; }
}
</style>
