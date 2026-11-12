<template>
  <div class="stb">
    <div class="stb-controls">
      <label class="stb-slider">
        <span>Time step Δ<i>t</i> = <strong>{{ height }}</strong> DNS steps</span>
        <input type="range" :min="MIN_HEIGHT" :max="MAX_HEIGHT" step="10" v-model.number="height" />
      </label>
      <span class="stb-cfl">CFL number of this brick, |<span class="stb-ov"><i>u</i></span>| Δ<i>t</i> / <i>h</i> = <strong>{{ cfl }}</strong></span>
    </div>

    <div class="stb-frame" tabindex="0" role="img"
      :aria-label="`Space-time diagram of a Burgers flow: position across, time upwards, ${CELLS} coarse cells wide. A brick one cell wide and ${height} DNS steps tall sits on cell ${cell + 1}, starting at time ${time(bottom)}. The cell average changes by ${fmt(gain)}. The flux through the two sides over the whole step accounts for ${fmt(through)}; frozen at the start of the step it gives ${fmt(frozen)}. Use the arrow keys to move the brick.`"
      @pointermove="onPointer" @pointerdown="onPointer" @keydown="onKey">
      <svg v-if="!mounted" :viewBox="`0 0 ${POSTER_W} ${POSTER_H}`" preserveAspectRatio="none" class="stb-poster" aria-hidden="true">
        <path v-for="level in poster" :key="level.name" :d="level.d" :class="`stb-${level.name}`" />
      </svg>
      <canvas ref="canvas" :width="data.width" :height="data.rows" aria-hidden="true"></canvas>
      <svg :viewBox="`0 0 ${CELLS} ${STEPS}`" preserveAspectRatio="none" class="stb-overlay" aria-hidden="true">
        <path :d="ticks" class="stb-ticks" />
        <rect :x="cell" :y="STEPS - bottom - height" width="1" :height="height" class="stb-inside" />
        <path :d="`M${cell},${STEPS - bottom}h1M${cell},${STEPS - bottom - height}h1`" class="stb-edge stb-ends" />
        <path :d="`M${cell},${STEPS - bottom}v${-height}M${cell + 1},${STEPS - bottom}v${-height}`" class="stb-edge stb-sides" />
        <path :d="`M${cell},${STEPS - bottom}h0M${cell + 1},${STEPS - bottom}h0`" class="stb-corners" />
      </svg>
      <span class="stb-axis stb-axis-top">t = {{ time(STEPS) }}</span>
      <span class="stb-axis stb-axis-bottom">t = {{ time(0) }}</span>
      <span class="stb-axis stb-axis-x">position →</span>
    </div>

    <dl class="stb-readout">
      <div class="stb-ends-row">
        <dt><span class="stb-swatch"></span>Top minus bottom<small>what the cell average gained during the step</small></dt>
        <dd>{{ fmt(gain) }}</dd>
      </div>
      <div class="stb-sides-row">
        <dt><span class="stb-swatch"></span>Through the two sides<small>the flux, added up over the whole step</small></dt>
        <dd>{{ fmt(through) }}</dd>
      </div>
      <div class="stb-frozen-row">
        <dt><span class="stb-swatch"></span>Through the two sides, frozen<small>the flux at the start of the step, held for all of it</small></dt>
        <dd>{{ fmt(frozen) }}</dd>
      </div>
    </dl>

    <p class="stb-note">
      Move over the diagram, or use the arrow keys, to place the brick. Colour is the DNS velocity <i>u</i>: one shade
      for flow to the right, the other for flow to the left, with lines of equal velocity. The ticks along the bottom
      are the coarse cells.
      <span class="illustration-note">Live in-browser simulation at reduced resolution; an illustration, not the paper's data.</span>
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { TwinSetup } from '../lib/twin-burgers'
import { recordWindow } from '../lib/twin-spacetime'

// The flow of the twin simulation further down: same grid, same viscosity.
const setup: TwinSetup = { length: 2 * Math.PI, nCoarse: 45, comp: 45, visc: 3e-3, kpeak: 3, energy: 2, dt: 4e-4 }
const SEED = 1
// The window shown: these coarse cells, from the start until the shocks have formed.
const FIRST_CELL = 17
const CELLS = 15
const STEPS = 2000
const ROW_STRIDE = 4
// Shades of velocity between zero and the peak, with a line between each.
const CONTOURS = 9
const MIN_HEIGHT = 10
const MAX_HEIGHT = 400
const data = recordWindow(setup, SEED, FIRST_CELL, CELLS, 0, STEPS, ROW_STRIDE)
const h = setup.length / setup.nCoarse

const height = ref(200)
// The default brick sits where the shock arrives during the step.
const cell = ref(8)
const start = ref(500)
// Keep the brick inside the window when it grows.
const bottom = computed(() => Math.max(0, Math.min(STEPS - height.value, start.value)))

const time = (step: number) => (step * setup.dt).toFixed(2)
const ubar = (c: number, step: number) => data.ubar[c + CELLS * step]

// Change of the cell average between the bottom and the top of the brick.
const gain = computed(() => ubar(cell.value, bottom.value + height.value) - ubar(cell.value, bottom.value))

// What crossed the two sides: the DNS flux, summed over every DNS step of the brick.
const through = computed(() => {
  let left = 0
  let right = 0
  for (let m = 0; m < height.value; m++) {
    const row = (CELLS + 1) * (bottom.value + m)
    left += data.flux[cell.value + row]
    right += data.flux[cell.value + 1 + row]
  }
  return -(setup.dt / h) * (right - left)
})

// The same with the flux held at its value at the start of the step: forward Euler.
const frozen = computed(() => {
  const row = (CELLS + 1) * bottom.value
  return -((height.value * setup.dt) / h) * (data.flux[cell.value + 1 + row] - data.flux[cell.value + row])
})

const cfl = computed(() => ((Math.abs(ubar(cell.value, bottom.value)) * height.value * setup.dt) / h).toFixed(2))

function fmt(value: number): string {
  return value.toFixed(5).replace('-', '−')
}

const ticks = Array.from({ length: CELLS - 1 }, (_, c) => `M${c + 1},${STEPS}v${-STEPS * 0.02}`).join('')

let peak = 0
for (let k = 0; k < data.field.length; k++) peak = Math.max(peak, Math.abs(data.field[k]))

// Static fallback: the same diagram at reduced resolution, as runs of shaded
// rectangles. The canvas replaces it once the page is live.
const POSTER_W = 135
const POSTER_H = 50
function posterLevels(): { name: string; d: string }[] {
  const paths: Record<string, string> = {}
  const dx = data.width / POSTER_W
  const dy = data.rows / POSTER_H
  for (let j = 0; j < POSTER_H; j++) {
    let run = ''
    let from = 0
    for (let i = 0; i <= POSTER_W; i++) {
      let name = ''
      if (i < POSTER_W) {
        const value = data.field[Math.floor((i + 0.5) * dx) + data.width * Math.floor((j + 0.5) * dy)] / peak
        const level = Math.min(4, Math.floor(Math.abs(value) * 5))
        name = level === 0 ? '' : `${value > 0 ? 'p' : 'n'}${level}`
      }
      if (name !== run) {
        if (run) paths[run] = (paths[run] ?? '') + `M${from},${POSTER_H - 1 - j}h${i - from}v1h${from - i}z`
        run = name
        from = i
      }
    }
  }
  return Object.entries(paths).map(([name, d]) => ({ name, d }))
}
const poster = posterLevels()

const mounted = ref(false)
const canvas = ref<HTMLCanvasElement | null>(null)

// Canvas colours follow the theme: read the palette from CSS, then paint.
function paint(): void {
  const element = canvas.value
  if (!element) return
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  const style = getComputedStyle(element)
  const rgb = (token: string) => {
    probe.clearRect(0, 0, 1, 1)
    probe.fillStyle = style.getPropertyValue(token).trim()
    probe.fillRect(0, 0, 1, 1)
    return Array.from(probe.getImageData(0, 0, 1, 1).data.slice(0, 3))
  }
  const zero = rgb('--surface')
  const positive = rgb('--series-3')
  const negative = rgb('--series-4')
  const context = element.getContext('2d')!
  const image = context.createImageData(data.width, data.rows)
  const band = (i: number, row: number) => Math.floor((data.field[i + data.width * row] / peak) * CONTOURS)
  for (let row = 0; row < data.rows; row++) {
    // Time runs upwards.
    const target = 4 * data.width * (data.rows - 1 - row)
    for (let i = 0; i < data.width; i++) {
      const value = data.field[i + data.width * row] / peak
      const tone = value > 0 ? positive : negative
      let t = Math.min(1, Math.abs(value)) * 0.92
      // Lines of equal velocity: the paths along which the flow carries its values.
      const here = band(i, row)
      const edge = (i + 1 < data.width && band(i + 1, row) !== here) || (row + 1 < data.rows && band(i, row + 1) !== here)
      if (edge) t *= 0.72
      const k = target + 4 * i
      image.data[k] = zero[0] + t * (tone[0] - zero[0])
      image.data[k + 1] = zero[1] + t * (tone[1] - zero[1])
      image.data[k + 2] = zero[2] + t * (tone[2] - zero[2])
      image.data[k + 3] = 255
    }
  }
  context.putImageData(image, 0, 0)
}

let observer: MutationObserver | null = null
onMounted(() => {
  paint()
  mounted.value = true
  observer = new MutationObserver(paint)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
})
onBeforeUnmount(() => observer?.disconnect())

function onPointer(event: PointerEvent): void {
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const c = Math.floor(((event.clientX - box.left) / box.width) * CELLS)
  // The pointer holds the middle of the brick.
  const k = Math.round(((1 - (event.clientY - box.top) / box.height) * STEPS - height.value / 2) / 10) * 10
  cell.value = Math.max(0, Math.min(CELLS - 1, c))
  start.value = Math.max(0, Math.min(STEPS - height.value, k))
}

function onKey(event: KeyboardEvent): void {
  const step: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 20], ArrowDown: [0, -20] }
  const move = step[event.key]
  if (!move) return
  event.preventDefault()
  cell.value = Math.max(0, Math.min(CELLS - 1, cell.value + move[0]))
  start.value = Math.max(0, Math.min(STEPS - height.value, bottom.value + move[1]))
}
</script>

<style>
.stb {
  --stb-ends: var(--ink);
  --stb-sides: var(--series-1);
  --stb-frozen: var(--series-5);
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
.stb i { font-family: 'STIX Two Text', Georgia, serif; }
.stb-ov { display: inline-block; line-height: 1; padding-top: 1px; border-top: 1px solid currentColor; }
.stb-controls { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 0.5rem 1.5rem; margin-bottom: 0.8rem; }
.stb-slider { display: flex; flex-direction: column; gap: 0.15rem; flex: 1; min-width: 210px; font-size: 13px; color: var(--muted); }
.stb-slider strong, .stb-cfl strong { color: var(--ink); font-variant-numeric: tabular-nums; }
.stb-slider input { accent-color: var(--stb-sides); }
.stb-cfl { font-size: 13px; color: var(--muted); }
.stb-frame {
  position: relative;
  aspect-ratio: 675 / 400;
  border: 1px solid var(--line);
  border-radius: 8px;
  overflow: hidden;
  background: var(--surface);
  cursor: crosshair;
  touch-action: none;
}
.stb-frame:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
.stb-frame canvas, .stb-poster, .stb-overlay { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.stb-poster { shape-rendering: crispEdges; }
.stb-p1 { fill: var(--series-3); opacity: 0.25; }
.stb-p2 { fill: var(--series-3); opacity: 0.45; }
.stb-p3 { fill: var(--series-3); opacity: 0.65; }
.stb-p4 { fill: var(--series-3); opacity: 0.85; }
.stb-n1 { fill: var(--series-4); opacity: 0.25; }
.stb-n2 { fill: var(--series-4); opacity: 0.45; }
.stb-n3 { fill: var(--series-4); opacity: 0.65; }
.stb-n4 { fill: var(--series-4); opacity: 0.85; }
.stb-ticks { stroke: var(--ink); stroke-width: 1; opacity: 0.55; vector-effect: non-scaling-stroke; }
.stb-inside { fill: var(--surface); opacity: 0.22; }
.stb-edge { fill: none; stroke-width: 3; vector-effect: non-scaling-stroke; }
.stb-ends { stroke: var(--stb-ends); }
.stb-sides { stroke: var(--stb-sides); }
.stb-corners { fill: none; stroke: var(--stb-frozen); stroke-width: 9; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.stb-axis {
  position: absolute;
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--surface) 80%, transparent);
  font: 10px/1.5 'IBM Plex Mono', monospace;
  color: var(--muted);
  pointer-events: none;
}
.stb-axis-top { top: 6px; left: 6px; }
.stb-axis-bottom { bottom: 6px; left: 6px; }
.stb-axis-x { bottom: 6px; right: 6px; }
.stb .stb-readout { margin: 0.8rem 0 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.5rem; }
.stb-readout > div {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 0.3rem;
  padding: 0.5rem 0.7rem;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: color-mix(in srgb, var(--surface-raised) 55%, transparent);
}
.stb-readout dt { font-size: 14px; font-weight: 600; }
.stb-readout dt small { display: block; font-size: 12px; font-weight: 400; color: var(--muted); }
.stb-readout dd { margin: 0; font: 600 18px/1.3 'IBM Plex Mono', monospace; font-variant-numeric: tabular-nums; white-space: nowrap; }
.stb-swatch { display: inline-block; margin-right: 7px; vertical-align: middle; }
.stb-ends-row { border-color: color-mix(in srgb, var(--stb-ends) 45%, var(--line)); }
.stb-ends-row .stb-swatch { width: 14px; height: 3px; background: var(--stb-ends); }
.stb-sides-row { border-color: color-mix(in srgb, var(--stb-sides) 60%, var(--line)); }
.stb-sides-row .stb-swatch { width: 3px; height: 14px; background: var(--stb-sides); }
.stb-readout .stb-frozen-row { border-style: dashed; background: transparent; }
.stb-frozen-row .stb-swatch { width: 9px; height: 9px; border-radius: 50%; background: var(--stb-frozen); }
.stb p.stb-note { margin: 0.7rem 0 0; font-size: 12.5px; color: var(--muted); }
@media (max-width: 640px) {
  .stb { padding: 0.8rem 0.7rem; }
  .stb .stb-readout { grid-template-columns: minmax(0, 1fr); }
  .stb-readout > div { flex-direction: row; align-items: center; }
}
</style>
