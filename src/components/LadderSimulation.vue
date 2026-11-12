<template>
  <div class="lad">
    <div class="lad-fields">
      <figure class="lad-field">
        <div class="lad-frame">
          <svg v-if="!mounted" :viewBox="`0 0 ${M} ${M}`" class="lad-poster" aria-hidden="true">
            <path v-for="level in poster" :key="level.name" :d="level.d" :class="`lad-${level.name}`" />
          </svg>
          <canvas ref="dnsCanvas" :width="N" :height="N" role="img"
            :aria-label="`Vorticity of the direct simulation on ${N} by ${N} cells at time ${view.time.toFixed(2)}`"></canvas>
        </div>
        <figcaption>DNS · {{ N }} × {{ N }} cells</figcaption>
      </figure>
      <figure class="lad-field">
        <div class="lad-frame lad-coarse">
          <svg v-if="!mounted" :viewBox="`0 0 ${M} ${M}`" class="lad-poster" aria-hidden="true">
            <path v-for="level in poster" :key="level.name" :d="level.d" :class="`lad-${level.name}`" />
          </svg>
          <canvas ref="runCanvas" :width="M" :height="M" role="img"
            :aria-label="`Vorticity of the coarse run fed ${rungs[selected].name}, on ${M} by ${M} cells`"></canvas>
        </div>
        <figcaption>Coarse run · {{ M }} × {{ M }} cells</figcaption>
      </figure>
      <figure class="lad-field">
        <div class="lad-frame lad-coarse">
          <canvas ref="gapCanvas" :width="M" :height="M" role="img"
            :aria-label="`Difference between that coarse run and its target, magnified ${GAIN} times. Relative error ${format(view.errors[selected])}.`"></canvas>
        </div>
        <figcaption>Its error, × {{ GAIN }}</figcaption>
      </figure>
    </div>

    <div class="lad-body">
      <svg :viewBox="`0 0 ${PW} ${PH}`" class="lad-plot" role="img"
        :aria-label="`Error of six coarse runs against the filtered DNS over time. ${summary}`">
        <g v-for="tick in yTicks" :key="tick">
          <line :x1="PL" :y1="yPix(tick)" :x2="PW - PR" :y2="yPix(tick)" class="lad-grid" />
          <text :x="PL - 6" :y="yPix(tick) + 3" text-anchor="end" class="lad-svgtext">{{ Math.round(tick * 100) }}%</text>
        </g>
        <text :x="PL" :y="PH - 5" class="lad-svgtext">t = 0</text>
        <text :x="PW - PR" :y="PH - 5" text-anchor="end" class="lad-svgtext">t = {{ T_END }}</text>
        <text :x="PL + 6" :y="PT + 9" class="lad-svgtext">error of the coarse run</text>
        <path v-for="(rung, r) in rungs" :key="rung.key" :d="view.traces[r]" class="lad-trace"
          :class="[`lad-c-${rung.key}`, { 'lad-chosen': r === selected }]" />
      </svg>

      <ol class="lad-rungs" aria-label="What each coarse run is fed. Choose one to show above.">
        <li v-for="(rung, r) in rungs" :key="rung.key">
          <button type="button" class="lad-rung" :class="`lad-c-${rung.key}`" :aria-pressed="r === selected" @click="choose(r)">
            <svg viewBox="0 0 22 4" aria-hidden="true"><line x1="1" y1="2" x2="21" y2="2" /></svg>
            <span class="lad-name">{{ rung.name }}<small>{{ rung.detail }}</small></span>
            <span class="lad-value">{{ format(view.errors[r]) }}</span>
          </button>
        </li>
      </ol>
    </div>

    <div class="lad-transport">
      <button type="button" class="lad-button lad-primary" @click="status === 'playing' ? pause() : play()">{{ playLabel }}</button>
      <button type="button" class="lad-button" @click="newFlow">New flow</button>
      <span class="lad-time">t = {{ view.time.toFixed(2) }} / {{ T_END.toFixed(2) }}</span>
    </div>

    <p class="lad-verdict">{{ summary }}</p>
    <p class="lad-sr" aria-live="polite">{{ announcement }}</p>
    <p class="lad-note">
      One DNS drives all six coarse runs at once. Choose a row to see that run.
      <span class="illustration-note">Live two-dimensional re-enactment in your browser, not the paper's three-dimensional data.</span>
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { RUNGS, TwinFlow, type FlowSetup, type Rung } from '../lib/twin-flow'

// Two-dimensional counterpart of the paper's decaying-turbulence experiment,
// with the same compression factor (5) and the grid as the only filter.
const setup: FlowSetup = { nCoarse: 27, comp: 5, visc: 0.003, kpeak: 4, energy: 0.5, dt: 8e-4 }
const T_END = 0.3
const TOTAL_STEPS = Math.round(T_END / setup.dt)
const N = setup.nCoarse * setup.comp
const M = setup.nCoarse
// The error panel shows (coarse run - target), magnified.
const GAIN = 4

const labels: Record<Rung, { name: string; detail: string }> = {
  none: { name: 'Nothing', detail: 'the coarse scheme on its own' },
  textbook: { name: 'Textbook stress', detail: 'the classical subgrid stress, from the DNS' },
  scheme: { name: '… plus your scheme', detail: 'the coarse numerical stress goes inside' },
  symmetric: { name: 'Exact, made symmetric', detail: 'the two shear components replaced by their mean' },
  nopressure: { name: 'Exact, pressure left out', detail: 'without the DNS pressure on the faces' },
  exact: { name: 'Exact', detail: 'each component on its own face, pressure included' },
}
const rungs = RUNGS.map(key => ({ key, ...labels[key] }))
const EXACT = RUNGS.indexOf('exact')
const SYMMETRIC = RUNGS.indexOf('symmetric')

// Error plot geometry
const PW = 430
const PH = 250
const PL = 38
const PR = 8
const PT = 8
const PB = 20
const YMAX = 0.45
const yTicks = [0, 0.1, 0.2, 0.3, 0.4]
const xPix = (t: number) => PL + (t / T_END) * (PW - PL - PR)
const yPix = (e: number) => PT + (1 - Math.min(e, YMAX * 1.05) / YMAX) * (PH - PT - PB)

const status = ref<'poster' | 'playing' | 'paused' | 'finished'>('poster')
const selected = ref(SYMMETRIC)
const mounted = ref(false)
const announcement = ref('')
const dnsCanvas = ref<HTMLCanvasElement | null>(null)
const runCanvas = ref<HTMLCanvasElement | null>(null)
const gapCanvas = ref<HTMLCanvasElement | null>(null)

let seed = 1
const sim = new TwinFlow(setup, seed)
const fineField = new Float64Array(N * N)
const targetField = new Float64Array(M * M)
const runField = new Float64Array(M * M)
let scale = 1
let traceT: number[] = [0]
let traceE: number[][] = RUNGS.map(() => [0])

/** Colour scale of the vorticity: most of the initial range. */
function rescale(): void {
  sim.vorticity('dns', fineField)
  let peak = 0
  for (let k = 0; k < fineField.length; k++) peak = Math.max(peak, Math.abs(fineField[k]))
  scale = 0.8 * peak
}
rescale()

// Static first frame for the server render: the target vorticity as a few
// shaded levels of squares. The canvases replace it once the page is live.
function posterLevels(): { name: string; d: string }[] {
  sim.vorticity('target', targetField)
  const paths: Record<string, string> = {}
  for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
    const t = Math.max(-1, Math.min(1, targetField[i + M * j] / scale))
    const level = Math.min(4, Math.floor(Math.abs(t) * 5))
    if (level === 0) continue
    const name = `${t > 0 ? 'p' : 'n'}${level}`
    paths[name] = (paths[name] ?? '') + `M${i},${M - 1 - j}h1v1h-1z`
  }
  return Object.entries(paths).map(([name, d]) => ({ name, d }))
}
const poster = posterLevels()

function snapshot() {
  return {
    time: sim.time,
    errors: RUNGS.map((_, r) => sim.error(r)),
    traces: traceE.map(errors => {
      let d = ''
      for (let k = 0; k < errors.length; k++) d += `${k ? 'L' : 'M'}${xPix(traceT[k]).toFixed(1)},${yPix(errors[k]).toFixed(1)}`
      return d
    }),
  }
}
const view = shallowRef(snapshot())

function record(): void {
  traceT.push(sim.time)
  RUNGS.forEach((_, r) => traceE[r].push(sim.error(r)))
}

// Canvas colours follow the theme: read the palette from CSS when needed.
let palette: { zero: number[]; positive: number[]; negative: number[] } | null = null
function readPalette(): void {
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  const style = getComputedStyle(dnsCanvas.value!)
  const rgb = (name: string) => {
    probe.clearRect(0, 0, 1, 1)
    probe.fillStyle = style.getPropertyValue(name).trim()
    probe.fillRect(0, 0, 1, 1)
    return Array.from(probe.getImageData(0, 0, 1, 1).data.slice(0, 3))
  }
  palette = { zero: rgb('--surface'), positive: rgb('--series-3'), negative: rgb('--series-4') }
}

function paint(canvas: HTMLCanvasElement | null, field: Float64Array, n: number, range: number): void {
  if (!canvas || !palette) return
  const context = canvas.getContext('2d')!
  const image = context.createImageData(n, n)
  const { zero, positive, negative } = palette
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const t = Math.max(-1, Math.min(1, field[i + n * j] / range))
    const tone = t > 0 ? positive : negative
    const w = Math.abs(t) ** 0.75
    const k = 4 * (i + n * (n - 1 - j))
    image.data[k] = zero[0] + w * (tone[0] - zero[0])
    image.data[k + 1] = zero[1] + w * (tone[1] - zero[1])
    image.data[k + 2] = zero[2] + w * (tone[2] - zero[2])
    image.data[k + 3] = 255
  }
  context.putImageData(image, 0, 0)
}

function draw(): void {
  sim.vorticity('dns', fineField)
  paint(dnsCanvas.value, fineField, N, scale)
  sim.vorticity(selected.value, runField)
  paint(runCanvas.value, runField, M, scale)
  sim.vorticity('target', targetField)
  for (let k = 0; k < runField.length; k++) runField[k] -= targetField[k]
  paint(gapCanvas.value, runField, M, scale / GAIN)
}

let frame = 0
let lastFrame = 0
function tick(): void {
  if (status.value !== 'playing') return
  // At least one step per frame. When frames come slowly, spend more of each
  // one computing, so that the run still finishes in reasonable time.
  const started = performance.now()
  const budget = Math.max(8, Math.min(45, 0.5 * (started - lastFrame)))
  lastFrame = started
  do {
    sim.advance(1)
    record()
  } while (sim.steps < TOTAL_STEPS && performance.now() - started < budget)
  view.value = snapshot()
  draw()
  if (sim.steps >= TOTAL_STEPS) {
    status.value = 'finished'
    announcement.value = `Run finished at time ${sim.time.toFixed(2)}. ${summary.value}`
  } else {
    frame = requestAnimationFrame(tick)
  }
}

function rewind(): void {
  sim.reset(seed)
  rescale()
  traceT = [0]
  traceE = RUNGS.map(() => [0])
  view.value = snapshot()
  draw()
}

function play(): void {
  if (status.value === 'finished') rewind()
  status.value = 'playing'
  frame = requestAnimationFrame(tick)
}

function pause(): void {
  cancelAnimationFrame(frame)
  status.value = 'paused'
}

function newFlow(): void {
  cancelAnimationFrame(frame)
  seed += 1
  rewind()
  status.value = 'playing'
  frame = requestAnimationFrame(tick)
}

function choose(r: number): void {
  selected.value = r
  draw()
}

let observer: MutationObserver | null = null
onMounted(() => {
  readPalette()
  mounted.value = true
  draw()
  // Repaint when the reader switches theme.
  observer = new MutationObserver(() => { readPalette(); draw() })
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
})
onBeforeUnmount(() => {
  cancelAnimationFrame(frame)
  observer?.disconnect()
})

const playLabel = computed(() =>
  status.value === 'playing' ? 'Pause' : status.value === 'paused' ? 'Resume' : status.value === 'finished' ? 'Replay' : 'Run')

/** Percent for visible errors, scientific notation for round-off. */
function format(e: number): string {
  if (e === 0) return '0'
  if (e >= 0.001) return `${(e * 100).toFixed(e < 0.1 ? 1 : 0)}%`
  let exponent = Math.floor(Math.log10(e))
  let mantissa = (e / 10 ** exponent).toFixed(1)
  if (mantissa === '10.0') { mantissa = '1.0'; exponent += 1 }
  const superscript = String(exponent).replace('-', '⁻').replace(/\d/g, d => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(d)])
  return `${mantissa} × 10${superscript}`
}

const summary = computed(() => {
  const e = view.value.errors
  if (view.value.time === 0) return 'All six coarse runs start on the filtered DNS.'
  return `Fed the exact stress, the coarse run is off by ${format(e[EXACT])}. Made symmetric, by ${format(e[SYMMETRIC])}.`
})
</script>

<style>
.lad {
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
.lad-fields { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.7rem; }
.lad .lad-field { margin: 0; min-width: 0; }
.lad-frame {
  position: relative;
  aspect-ratio: 1;
  border: 1px solid var(--line);
  border-radius: 8px;
  overflow: hidden;
  background: var(--surface);
}
.lad-frame canvas, .lad-poster { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.lad-coarse canvas { image-rendering: pixelated; }
.lad-poster path { stroke: none; }
.lad-p1 { fill: var(--series-3); opacity: 0.3; }
.lad-p2 { fill: var(--series-3); opacity: 0.5; }
.lad-p3 { fill: var(--series-3); opacity: 0.7; }
.lad-p4 { fill: var(--series-3); opacity: 0.9; }
.lad-n1 { fill: var(--series-4); opacity: 0.3; }
.lad-n2 { fill: var(--series-4); opacity: 0.5; }
.lad-n3 { fill: var(--series-4); opacity: 0.7; }
.lad-n4 { fill: var(--series-4); opacity: 0.9; }
.lad-field figcaption { margin-top: 0.3rem; font: 10px/1.5 'IBM Plex Mono', monospace; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
.lad-body { display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr); gap: 0.9rem; align-items: start; margin-top: 0.9rem; }
.lad-plot { display: block; width: 100%; height: auto; }
.lad-grid { stroke: var(--line); stroke-width: 1; opacity: 0.7; }
.lad-svgtext { font: 9px 'IBM Plex Mono', monospace; fill: var(--muted); }
.lad-trace { fill: none; stroke: var(--c); stroke-width: 1.6; stroke-linejoin: round; opacity: 0.85; }
.lad-trace.lad-chosen { stroke-width: 2.8; opacity: 1; }
.lad-c-none { --c: var(--faint); }
.lad-c-textbook { --c: var(--series-2); }
.lad-c-scheme { --c: var(--series-3); }
.lad-c-symmetric { --c: var(--series-4); }
.lad-c-nopressure { --c: var(--series-1); }
.lad-c-exact { --c: var(--series-5); }
.lad-trace.lad-c-textbook, .lad-c-textbook line { stroke-dasharray: 7 3; }
.lad-trace.lad-c-scheme, .lad-c-scheme line { stroke-dasharray: 2 3; stroke-linecap: round; }
.lad-trace.lad-c-nopressure, .lad-c-nopressure line { stroke-dasharray: 9 3 2 3; }
.lad .lad-rungs { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.25rem; }
.lad .lad-rungs li { margin: 0; padding: 0; }
.lad-rung {
  width: 100%;
  display: grid;
  grid-template-columns: 22px minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.6rem;
  padding: 0.3rem 0.6rem;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: transparent;
  text-align: left;
  color: var(--ink);
}
.lad-rung:hover { border-color: var(--c); }
.lad-rung[aria-pressed='true'] { border-color: var(--c); background: color-mix(in srgb, var(--c) 14%, transparent); }
.lad-rung:focus-visible, .lad-button:focus-visible { outline-offset: 2px; }
.lad-rung svg { width: 22px; height: 4px; }
.lad-rung line { stroke: var(--c); stroke-width: 2.4; }
.lad-name { font-size: 13.5px; font-weight: 600; line-height: 1.3; }
.lad-name small { display: block; font-size: 11.5px; font-weight: 400; color: var(--muted); }
.lad-value { font: 600 13.5px/1.3 'IBM Plex Mono', monospace; font-variant-numeric: tabular-nums; white-space: nowrap; }
.lad-transport { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-top: 0.9rem; }
.lad-button { border: 1px solid var(--line); border-radius: 999px; background: var(--surface-raised); padding: 6px 15px; font-size: 13px; color: var(--ink); }
.lad-button:hover { border-color: var(--accent); }
.lad-primary { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); font-weight: 600; min-width: 5.2rem; }
.lad-time { margin-left: auto; font: 12px 'IBM Plex Mono', monospace; font-variant-numeric: tabular-nums; color: var(--muted); }
/* Beat the article's paragraph margins. */
.lad p.lad-verdict { margin: 1rem 0 0; font-size: 14px; font-weight: 600; color: var(--ink); }
.lad p.lad-note { margin: 0.3rem 0 0; font-size: 12.5px; color: var(--muted); }
.lad p.lad-sr { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@media (max-width: 640px) {
  .lad { padding: 0.8rem 0.7rem; }
  .lad-body { grid-template-columns: minmax(0, 1fr); }
  .lad-fields { gap: 0.4rem; }
  .lad-field figcaption { font-size: 8.5px; letter-spacing: 0.02em; }
  .lad-time { margin-left: 0; width: 100%; }
}
</style>
