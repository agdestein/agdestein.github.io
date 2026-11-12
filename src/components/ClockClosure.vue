<template>
  <div class="clk">
    <div class="clk-controls">
      <label class="clk-slider clk-slider-step">
        <span>Time step Δ<i>t</i>: CFL number <strong>{{ cfls[strideIndex].toFixed(2) }}</strong></span>
        <input type="range" min="0" :max="STRIDES.length - 1" step="1" v-model.number="strideIndex"
          :aria-valuetext="`CFL number ${cfls[strideIndex].toFixed(2)}`" />
      </label>
      <label class="clk-slider clk-slider-clock">
        <span>Coefficient of the clock term, <i>c</i> = <strong>{{ clock.toFixed(2) }}</strong>{{ clock === 0.5 ? ' (the value from the expansion)' : clock === 0 ? ' (term switched off)' : '' }}</span>
        <input type="range" min="0" max="0.75" step="0.05" v-model.number="clock" />
      </label>
    </div>

    <svg :viewBox="`0 0 ${W} ${H}`" class="clk-svg" role="img"
      :aria-label="`Burgers flow at the final time on ${setup.nCoarse} coarse cells, for a time step with CFL number ${cfls[strideIndex].toFixed(2)}: the filtered direct simulation, a coarse run with the space-only closure (off by ${percent(profile.spaceError)}), and a coarse run with the clock term added (off by ${percent(profile.clockError)}).`">
      <line :x1="PL" :y1="yPix(0)" :x2="W - PR" :y2="yPix(0)" class="clk-axis" />
      <defs><clipPath :id="`${uid}-main`"><rect :x="PL" :y="PT" :width="W - PL - PR" :height="H - PT - PB" /></clipPath></defs>
      <g :clip-path="`url(#${uid}-main)`">
        <path :d="profile.bars" class="clk-bars" />
        <path :d="profile.space" class="clk-run clk-run-space" />
        <path :d="profile.clock" class="clk-run clk-run-clock" />
      </g>
    </svg>

    <div class="clk-legend">
      <span><span class="clk-key clk-key-bars"></span>filtered DNS (the target)</span>
      <span><span class="clk-key clk-key-space"></span>coarse run, space-only closure</span>
      <span><span class="clk-key clk-key-clock"></span>coarse run, clock term added</span>
      <span class="clk-count">one of {{ flows.length }} flows · {{ setup.nCoarse }} coarse cells</span>
    </div>

    <div class="clk-lower">
      <div class="clk-panel">
        <div class="clk-panel-head"><span class="clk-label">Error at the final time, {{ flows.length }} flows</span></div>
        <svg :viewBox="`0 0 ${CW} ${CH}`" class="clk-svg" role="img"
          :aria-label="`Error of the coarse runs against the CFL number of the time step. Space-only closure: ${errors.space.map(percent).join(', ')}. With the clock term at coefficient ${clock.toFixed(2)}: ${errors.clock.map(percent).join(', ')}.`">
          <g v-for="tick in yTicks" :key="tick">
            <line :x1="CL" :y1="ePix(tick)" :x2="CW - CR" :y2="ePix(tick)" class="clk-grid" />
            <text :x="CL - 5" :y="ePix(tick) + 3" text-anchor="end" class="clk-svgtext">{{ Math.round(tick * 100) }}%</text>
          </g>
          <!-- The last two steps are too close on a logarithmic axis to label both. -->
          <template v-for="(value, i) in cfls" :key="i">
            <text v-if="i !== cfls.length - 2" :x="cPix(value).toFixed(1)" :y="CH - 6" text-anchor="middle" class="clk-svgtext">{{ value.toFixed(2) }}</text>
          </template>
          <text :x="CL" :y="CH - 6" text-anchor="end" class="clk-svgtext">CFL</text>
          <line :x1="cPix(cfls[strideIndex]).toFixed(1)" :y1="CT" :x2="cPix(cfls[strideIndex]).toFixed(1)" :y2="CH - CB" class="clk-cursor" />
          <path :d="curve(errors.space)" class="clk-run clk-run-space" />
          <path :d="curve(errors.clock)" class="clk-run clk-run-clock" />
          <rect v-for="(e, i) in errors.space" :key="`s${i}`" :x="(cPix(cfls[i]) - 3.5).toFixed(1)" :y="(ePix(capped(e)) - 3.5).toFixed(1)" width="7" height="7" class="clk-mark-space" />
          <circle v-for="(e, i) in errors.clock" :key="`c${i}`" :cx="cPix(cfls[i]).toFixed(1)" :cy="ePix(capped(e)).toFixed(1)" r="4" class="clk-mark-clock" />
        </svg>
      </div>

      <div class="clk-side">
      <dl class="clk-readout">
        <div class="clk-space-row">
          <dt><span class="clk-swatch"></span>Space-only closure<small>at this time step</small></dt>
          <dd>{{ percent(errors.space[strideIndex]) }}</dd>
        </div>
        <div class="clk-clock-row">
          <dt><span class="clk-swatch"></span>Clock term added<small>at this time step</small></dt>
          <dd>{{ percent(errors.clock[strideIndex]) }}</dd>
        </div>
      </dl>
      <button type="button" class="clk-button" @click="redraw">New flows</button>
      </div>
    </div>

    <p class="clk-note">
      No DNS data enters these coarse runs. Both use the central scheme and the same Smagorinsky term; one has the clock term on top.
      <span class="illustration-note">Live in-browser re-enactment at reduced resolution, not the paper's data.</span>
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, useId } from 'vue'
import {
  CLOSURE_SETUP as setup,
  CLOSURE_STRIDES as STRIDES,
  SMAGORINSKY,
  closureFlows,
  coarseRun,
  ensembleError,
  meanCfl,
  type ClosureFlow,
} from '../lib/clock-closure'

// The flows are simulated when the page is built and handed over as data, so
// that opening the page costs no DNS. "New flows" simulates others on the spot.
const props = defineProps<{ flows: ClosureFlow[] }>()
const flows = shallowRef(props.flows)
let nextSeed = props.flows.length + 1
const uid = useId()

const strideIndex = ref(STRIDES.length - 1)
const clock = ref(0.5)

const cfls = computed(() => STRIDES.map(stride => meanCfl(flows.value, stride)))
const errors = computed(() => ({
  space: STRIDES.map(stride => ensembleError(flows.value, stride, SMAGORINSKY, 0)),
  clock: STRIDES.map(stride => ensembleError(flows.value, stride, SMAGORINSKY, clock.value)),
}))

// Profile plot of the first flow
const W = 720
const H = 230
const PL = 6
const PR = 6
const PT = 8
const PB = 8
const n = setup.nCoarse
const xPix = (cells: number) => PL + (cells / n) * (W - PL - PR)

function relative(v: Float64Array, target: number[]): number {
  let num = 0
  let den = 0
  for (let i = 0; i < n; i++) {
    num += (v[i] - target[i]) ** 2
    den += target[i] ** 2
  }
  return Math.sqrt(num / den)
}

const range = computed(() => 1.35 * Math.max(...flows.value[0].target.map(Math.abs)))
const yPix = (y: number) => PT + ((range.value - Math.max(-range.value, Math.min(range.value, y))) / (2 * range.value)) * (H - PT - PB)

const profile = computed(() => {
  const flow = flows.value[0]
  const stride = STRIDES[strideIndex.value]
  const space = coarseRun(flow.start, stride, SMAGORINSKY, 0)
  const withClock = coarseRun(flow.start, stride, SMAGORINSKY, clock.value)
  let bars = ''
  for (let i = 0; i < n; i++) bars += `M${xPix(i).toFixed(1)},${yPix(flow.target[i]).toFixed(1)}H${xPix(i + 1).toFixed(1)}`
  const line = (v: Float64Array) => {
    let d = ''
    for (let i = 0; i < n; i++) d += `${i ? 'L' : 'M'}${xPix(i + 0.5).toFixed(1)},${yPix(Number.isFinite(v[i]) ? v[i] : 0).toFixed(1)}`
    return d
  }
  return {
    bars,
    space: line(space),
    clock: line(withClock),
    spaceError: relative(space, flow.target),
    clockError: relative(withClock, flow.target),
  }
})

// Error chart
const CW = 440
const CH = 190
const CL = 38
const CR = 12
const CT = 8
const CB = 22
const EMAX = 0.35
const yTicks = [0, 0.1, 0.2, 0.3]
const LOG_MIN = Math.log10(0.03)
const LOG_MAX = Math.log10(1.15)
const cPix = (cfl: number) => CL + ((Math.log10(cfl) - LOG_MIN) / (LOG_MAX - LOG_MIN)) * (CW - CL - CR)
const ePix = (e: number) => CT + ((EMAX - e) / EMAX) * (CH - CT - CB)

// A diverged run is drawn at the top of the scale.
const capped = (e: number) => (Number.isFinite(e) ? Math.min(e, EMAX) : EMAX)

function curve(values: number[]): string {
  return values.map((e, i) => `${i ? 'L' : 'M'}${cPix(cfls.value[i]).toFixed(1)},${ePix(capped(e)).toFixed(1)}`).join('')
}

function percent(e: number): string {
  if (!Number.isFinite(e) || e > 10) return 'diverged'
  const p = e * 100
  return `${p < 10 ? p.toFixed(1) : p.toFixed(0)}%`
}

function redraw(): void {
  const seeds = Array.from({ length: props.flows.length }, (_, i) => nextSeed + i)
  nextSeed += seeds.length
  flows.value = closureFlows(seeds)
}
</script>

<style>
.clk {
  --clk-space: var(--series-5);
  --clk-clock: var(--series-1);
  margin: 1.5rem 0 2rem;
  padding: 1rem 1.1rem 0.8rem;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: 12px;
  font-family: 'DM Sans', sans-serif;
  font-size: 14px;
  line-height: 1.5;
  color: var(--ink);
  min-width: 0;
}
.clk i { font-family: 'STIX Two Text', Georgia, serif; }
.clk-controls { display: flex; flex-wrap: wrap; gap: 0.6rem 1.5rem; margin-bottom: 0.8rem; }
.clk-slider { display: flex; flex-direction: column; gap: 0.15rem; flex: 1; min-width: 220px; font-size: 13px; color: var(--muted); }
.clk-slider strong { color: var(--ink); font-variant-numeric: tabular-nums; }
.clk-slider-step input { accent-color: var(--ink); }
.clk-slider-clock input { accent-color: var(--clk-clock); }
.clk-svg { display: block; width: 100%; height: auto; }
.clk-axis { stroke: var(--line); stroke-width: 1; }
.clk-grid { stroke: var(--line); stroke-width: 1; opacity: 0.6; }
.clk-svgtext { font: 9px 'IBM Plex Mono', monospace; fill: var(--muted); }
.clk-bars { fill: none; stroke: var(--ink); stroke-width: 2; }
.clk-run { fill: none; stroke-width: 1.8; stroke-linejoin: round; }
.clk-run-space { stroke: var(--clk-space); stroke-dasharray: 5 3; }
.clk-run-clock { stroke: var(--clk-clock); }
.clk-legend { display: flex; flex-wrap: wrap; gap: 0.2rem 1.2rem; margin: 0.2rem 0 0.9rem; font-size: 12.5px; color: var(--muted); }
.clk-legend > span { display: inline-flex; align-items: center; gap: 7px; }
.clk-key { display: inline-block; width: 18px; height: 0; border-top: 2px solid var(--ink); }
.clk-key-bars { border-top-width: 3px; }
.clk-key-space { border-top: 2px dashed var(--clk-space); }
.clk-key-clock { border-top-color: var(--clk-clock); }
.clk-legend .clk-count { margin-left: auto; font: 10px/1.6 'IBM Plex Mono', monospace; color: var(--faint); }
.clk-lower { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); gap: 0.9rem; align-items: stretch; }
.clk-panel {
  min-width: 0;
  padding: 0.6rem 0.7rem 0.4rem;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: color-mix(in srgb, var(--surface-raised) 55%, transparent);
}
.clk-panel-head { margin-bottom: 0.2rem; }
.clk-label { font: 10px/1.5 'IBM Plex Mono', monospace; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); }
.clk-cursor { stroke: var(--faint); stroke-width: 1; stroke-dasharray: 2 3; }
.clk-mark-space { fill: var(--clk-space); stroke: var(--surface); stroke-width: 1; }
.clk-mark-clock { fill: var(--clk-clock); stroke: var(--surface); stroke-width: 1; }
.clk-side { display: flex; flex-direction: column; gap: 0.5rem; min-width: 0; }
.clk .clk-readout { margin: 0; display: flex; flex-direction: column; gap: 0.5rem; }
.clk-readout > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.8rem;
  padding: 0.5rem 0.7rem;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: color-mix(in srgb, var(--surface-raised) 55%, transparent);
}
.clk-readout dt { font-size: 14px; font-weight: 600; }
.clk-readout dt small { display: block; font-size: 12px; font-weight: 400; color: var(--muted); }
.clk-readout dd { margin: 0; font: 600 19px/1.3 'IBM Plex Mono', monospace; font-variant-numeric: tabular-nums; white-space: nowrap; }
.clk-swatch { display: inline-block; width: 9px; height: 9px; margin-right: 7px; }
.clk-space-row { border-color: color-mix(in srgb, var(--clk-space) 60%, var(--line)); }
.clk-space-row .clk-swatch { background: var(--clk-space); }
.clk-clock-row { border-color: color-mix(in srgb, var(--clk-clock) 60%, var(--line)); }
.clk-clock-row .clk-swatch { background: var(--clk-clock); border-radius: 50%; }
.clk-button {
  align-self: flex-start;
  margin-top: auto;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--surface-raised);
  padding: 6px 15px;
  font-size: 13px;
  color: var(--ink);
}
.clk-button:hover { border-color: var(--accent); }
.clk p.clk-note { margin: 0.7rem 0 0; font-size: 12.5px; color: var(--muted); }
@media (max-width: 640px) {
  .clk { padding: 0.8rem 0.7rem; }
  .clk-lower { grid-template-columns: minmax(0, 1fr); }
}
</style>
