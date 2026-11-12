<template>
  <div class="gfc">
    <div class="gfc-controls">
      <label class="gfc-slider">
        <span>Grid spacing <i>h</i> = <strong>{{ h.toFixed(2) }}</strong></span>
        <input type="range" min="0.02" max="0.8" step="0.01" v-model.number="h" />
      </label>
      <label class="gfc-slider">
        <span>Position <i>x</i> = <strong>{{ x.toFixed(2) }}</strong></span>
        <input type="range" min="0" max="1" step="0.005" :value="x" @input="xRaw = Number(($event.target as HTMLInputElement).value)" />
      </label>
    </div>

    <div class="gfc-presets" role="group" aria-label="Choose the curve">
      <span class="gfc-label">Curve</span>
      <button v-for="p in presets" :key="p.key" type="button" :aria-pressed="shape === p.key" @click="usePreset(p.key)">{{ p.name }}</button>
      <button type="button" :aria-pressed="drawing" @click="drawing = !drawing">Draw your own</button>
      <span v-if="drawing" class="gfc-hint">Drag across the plot.</span>
    </div>

    <svg ref="svg" :viewBox="`0 0 ${W} ${H}`" class="gfc-svg" :class="{ 'gfc-drawing': drawing }" role="img"
      :aria-label="`A curve u, its average over a window of width ${h.toFixed(2)}, the chord of u across the window and the tangent of the average at its centre. The chord slope is ${fmt(difference)} and the tangent slope is ${fmt(averageSlope)}.`"
      @pointerdown="onDown" @pointermove="onMove" @pointerup="onUp" @pointercancel="onUp">
      <defs><clipPath :id="`${uid}-plot`"><rect :x="PADX" :y="PADY" :width="W - 2 * PADX" :height="H - 2 * PADY" /></clipPath></defs>
      <line :x1="PADX" :y1="yPix(0)" :x2="W - PADX" :y2="yPix(0)" class="gfc-axis" />
      <rect :x="xPix(x - h / 2)" :y="PADY" :width="xPix(x + h / 2) - xPix(x - h / 2)" :height="H - 2 * PADY" class="gfc-window" />
      <g :clip-path="`url(#${uid}-plot)`">
        <path :d="curvePath" class="gfc-curve" />
        <path :d="averagePath" class="gfc-average" />
        <line :x1="xPix(x - h / 2)" :y1="yPix(u(x - h / 2))" :x2="xPix(x + h / 2)" :y2="yPix(u(x + h / 2))" class="gfc-chord" />
        <line :x1="xPix(x - TANGENT)" :y1="yPix(average(x) - averageSlope * TANGENT)"
          :x2="xPix(x + TANGENT)" :y2="yPix(average(x) + averageSlope * TANGENT)" class="gfc-tangent" />
      </g>
      <circle :cx="xPix(x - h / 2)" :cy="yPix(u(x - h / 2))" r="4" class="gfc-dot" />
      <circle :cx="xPix(x + h / 2)" :cy="yPix(u(x + h / 2))" r="4" class="gfc-dot" />
      <circle :cx="xPix(x)" :cy="yPix(average(x))" r="4" class="gfc-dot gfc-dot-average" />
      <path :d="`M${xPix(x - h / 2)},${H - 7}v4H${xPix(x + h / 2)}v-4`" class="gfc-bracket" />
      <text :x="xPix(x)" :y="H - 8" text-anchor="middle" class="gfc-svgtext">h</text>
    </svg>

    <div class="gfc-legend">
      <span><span class="gfc-key gfc-key-curve"></span>curve <i>u</i></span>
      <span><span class="gfc-key gfc-key-average"></span>its average <span class="gfc-ov"><i>u</i></span> over a cell of width <i>h</i></span>
      <span><span class="gfc-key gfc-key-chord"></span>chord of <i>u</i> across the cell</span>
      <span><span class="gfc-key gfc-key-tangent"></span>tangent of <span class="gfc-ov"><i>u</i></span></span>
    </div>

    <dl class="gfc-readout">
      <div><dt>Difference of <i>u</i> across the cell, divided by <i>h</i></dt><dd>{{ fmt(difference) }}</dd></div>
      <div><dt>Slope of the average <span class="gfc-ov"><i>u</i></span> at <i>x</i></dt><dd>{{ fmt(averageSlope) }}</dd></div>
      <div class="gfc-other"><dt>Slope of <i>u</i> itself at <i>x</i></dt><dd>{{ fmt(curveSlope) }}</dd></div>
    </dl>
    <p class="gfc-note">
      The first two are computed separately: one from the two end values of the curve, the other by
      differentiating the plotted average numerically. Here they differ by {{ gap }}.
      <span class="illustration-note">Analytic demonstration, not experimental data.</span>
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, shallowRef, triggerRef, useId } from 'vue'

const W = 720
const H = 270
const PADX = 10
const PADY = 14
const YMAX = 1.25
const TANGENT = 0.085
// The curve is piecewise linear through N samples on [0, 1]. A prime number of
// intervals keeps the samples off the slider positions.
const N = 242
const DX = 1 / (N - 1)
// Step for differentiating the average numerically.
const EPS = 1e-7

const uid = useId()
const svg = ref<SVGSVGElement | null>(null)
const h = ref(0.3)
const xRaw = ref(0.5)
const drawing = ref(false)
const shape = ref<'wiggle' | 'sawtooth' | 'custom'>('wiggle')

const presets = [
  { key: 'wiggle' as const, name: 'Wiggle' },
  { key: 'sawtooth' as const, name: 'Sawtooth' },
]

function preset(key: 'wiggle' | 'sawtooth'): Float64Array {
  const y = new Float64Array(N)
  for (let k = 0; k < N; k++) {
    const s = k * DX
    if (key === 'wiggle') {
      const a = 2 * Math.PI * s
      y[k] = 0.5 * Math.sin(a + 0.4) + 0.28 * Math.sin(3 * a + 1.3) + 0.15 * Math.sin(7 * a + 0.6) + 0.07 * Math.sin(13 * a + 2.1)
    } else {
      // Ramps that end in steep fronts, as in Burgers' equation.
      const phase = 2.4 * s + 0.35
      y[k] = -0.8 + 1.6 * (phase - Math.floor(phase))
    }
  }
  // Rounded, so that every JavaScript engine starts from the same samples.
  for (let k = 0; k < N; k++) y[k] = Math.round(y[k] * 1e9) / 1e9
  return y
}

const samples = shallowRef(preset('wiggle'))
// Integral of the curve from 0 to each sample (exact for a piecewise-linear curve).
const cumulative = computed(() => {
  const y = samples.value
  const c = new Float64Array(N)
  for (let k = 1; k < N; k++) c[k] = c[k - 1] + (DX * (y[k - 1] + y[k])) / 2
  return c
})

// The window always stays inside the plot.
const x = computed(() => Math.max(h.value / 2, Math.min(1 - h.value / 2, xRaw.value)))

/** The curve, extended by its end values outside [0, 1]. */
function u(s: number): number {
  const y = samples.value
  const t = Math.max(0, Math.min(1, s)) / DX
  const k = Math.min(N - 2, Math.floor(t))
  return y[k] + (t - k) * (y[k + 1] - y[k])
}

/** Integral of the curve from 0 to s. */
function integral(s: number): number {
  const y = samples.value
  const c = cumulative.value
  if (s <= 0) return s * y[0]
  if (s >= 1) return c[N - 1] + (s - 1) * y[N - 1]
  const t = s / DX
  const k = Math.min(N - 2, Math.floor(t))
  return c[k] + ((s - k * DX) * (y[k] + u(s))) / 2
}

/** Average of the curve over the cell of width h centred at s. */
function average(s: number): number {
  return (integral(s + h.value / 2) - integral(s - h.value / 2)) / h.value
}

const difference = computed(() => (u(x.value + h.value / 2) - u(x.value - h.value / 2)) / h.value)
const averageSlope = computed(() => (average(x.value + EPS) - average(x.value - EPS)) / (2 * EPS))
const curveSlope = computed(() => (u(x.value + DX / 2) - u(x.value - DX / 2)) / DX)

const xPix = (s: number) => PADX + s * (W - 2 * PADX)
const yPix = (v: number) => H / 2 - (v / YMAX) * (H / 2 - PADY)

const curvePath = computed(() => {
  const y = samples.value
  let d = ''
  for (let k = 0; k < N; k++) d += `${k ? 'L' : 'M'}${xPix(k * DX).toFixed(1)},${yPix(y[k]).toFixed(1)}`
  return d
})

const averagePath = computed(() => {
  const a = h.value / 2
  const steps = 200
  let d = ''
  for (let i = 0; i <= steps; i++) {
    const s = a + ((1 - 2 * a) * i) / steps
    d += `${i ? 'L' : 'M'}${xPix(s).toFixed(1)},${yPix(average(s)).toFixed(1)}`
  }
  return d
})

function fmt(v: number): string {
  return v.toFixed(5).replace('-', '−')
}

const gap = computed(() => {
  const d = Math.abs(difference.value - averageSlope.value)
  if (d < 1e-12) return 'less than 10⁻¹²'
  const exponent = Math.ceil(Math.log10(d))
  return `less than 10${String(exponent).replace('-', '⁻').replace(/\d/g, n => '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(n)])}`
})

function usePreset(key: 'wiggle' | 'sawtooth'): void {
  samples.value = preset(key)
  shape.value = key
}

// Drawing: a mouse can always draw; touch and pen only in drawing mode, so
// that a finger on the plot still scrolls the page otherwise.
let active = false
let lastIndex = 0
let lastValue = 0

function locate(event: PointerEvent): [number, number] {
  const box = svg.value!.getBoundingClientRect()
  const vx = ((event.clientX - box.left) / box.width) * W
  const vy = ((event.clientY - box.top) / box.height) * H
  const s = Math.max(0, Math.min(1, (vx - PADX) / (W - 2 * PADX)))
  const v = Math.max(-YMAX, Math.min(YMAX, ((H / 2 - vy) / (H / 2 - PADY)) * YMAX))
  return [Math.round(s / DX), v]
}

function onDown(event: PointerEvent): void {
  if (event.pointerType !== 'mouse' && !drawing.value) return
  if (event.button !== 0) return
  active = true
  ;[lastIndex, lastValue] = locate(event)
  // Start from a private copy, so that the presets stay intact.
  samples.value = samples.value.slice()
  samples.value[lastIndex] = lastValue
  shape.value = 'custom'
  svg.value!.setPointerCapture(event.pointerId)
  event.preventDefault()
}

function onMove(event: PointerEvent): void {
  if (!active) return
  const [index, value] = locate(event)
  const y = samples.value
  const from = Math.min(lastIndex, index)
  const to = Math.max(lastIndex, index)
  for (let k = from; k <= to; k++) {
    const f = index === lastIndex ? 1 : (k - lastIndex) / (index - lastIndex)
    y[k] = lastValue + f * (value - lastValue)
  }
  lastIndex = index
  lastValue = value
  triggerRef(samples)
}

function onUp(): void {
  active = false
}
</script>

<style>
.gfc {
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
.gfc i { font-family: 'STIX Two Text', Georgia, serif; }
.gfc-ov { display: inline-block; line-height: 1; padding-top: 1px; border-top: 1px solid currentColor; }
.gfc-controls { display: flex; flex-wrap: wrap; gap: 0.5rem 2rem; }
.gfc-slider { display: flex; flex-direction: column; gap: 0.15rem; flex: 1; min-width: 200px; font-size: 13px; color: var(--muted); }
.gfc-slider strong { color: var(--ink); font-variant-numeric: tabular-nums; }
.gfc-slider input { accent-color: var(--series-1); }
.gfc-presets { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; margin: 0.7rem 0 0.4rem; }
.gfc-label { font: 10px/1.5 'IBM Plex Mono', monospace; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); margin-right: 0.2rem; }
.gfc-presets button {
  border: 1px solid var(--line);
  border-radius: 999px;
  background: transparent;
  padding: 4px 13px;
  font-size: 13px;
  color: var(--muted);
}
.gfc-presets button[aria-pressed='true'] { background: var(--surface-raised); color: var(--ink); font-weight: 600; }
.gfc-presets button:focus-visible { outline-offset: 2px; }
.gfc-hint { font-size: 12.5px; color: var(--muted); }
.gfc-svg { display: block; width: 100%; height: auto; cursor: crosshair; }
.gfc-svg.gfc-drawing { touch-action: none; }
.gfc-axis { stroke: var(--line); stroke-width: 1; }
.gfc-window { fill: var(--series-1); opacity: 0.09; }
.gfc-curve { fill: none; stroke: var(--faint); stroke-width: 1.8; stroke-linejoin: round; }
.gfc-average { fill: none; stroke: var(--series-1); stroke-width: 2; stroke-linejoin: round; }
.gfc-chord { stroke: var(--ink); stroke-width: 1.6; }
.gfc-tangent { stroke: var(--series-1); stroke-width: 3.5; stroke-linecap: round; }
.gfc-dot { fill: var(--ink); stroke: var(--surface); stroke-width: 2; }
.gfc-dot-average { fill: var(--series-1); }
.gfc-bracket { fill: none; stroke: var(--muted); stroke-width: 1; }
.gfc-svgtext { font: italic 12px 'STIX Two Text', Georgia, serif; fill: var(--muted); }
.gfc-legend { display: flex; flex-wrap: wrap; gap: 0.2rem 1.2rem; margin: 0.3rem 0 0.8rem; font-size: 12.5px; color: var(--muted); }
.gfc-legend > span { display: inline-flex; align-items: center; gap: 7px; }
.gfc-key { display: inline-block; width: 16px; height: 2px; border-radius: 2px; }
.gfc-key-curve { background: var(--faint); }
.gfc-key-average { background: var(--series-1); }
.gfc-key-chord { background: var(--ink); }
.gfc-key-tangent { background: var(--series-1); height: 4px; }
.gfc .gfc-readout { margin: 0; display: grid; gap: 0.25rem; }
.gfc-readout > div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.35rem 0.7rem;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: color-mix(in srgb, var(--surface-raised) 55%, transparent);
}
.gfc-readout dt { color: var(--muted); }
.gfc-readout dd { margin: 0; font: 600 16px/1.3 'IBM Plex Mono', monospace; font-variant-numeric: tabular-nums; white-space: nowrap; }
.gfc-readout .gfc-other { border-style: dashed; background: transparent; }
.gfc-readout .gfc-other dd { font-weight: 400; color: var(--muted); }
.gfc p.gfc-note { margin: 0.6rem 0 0; font-size: 12.5px; color: var(--muted); }
</style>
