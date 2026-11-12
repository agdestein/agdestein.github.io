<template>
  <div class="fav">
    <div class="fav-controls">
      <label class="fav-slider">
        <span>Coarse cell width <i>h</i> = <strong>{{ width }}</strong> DNS {{ width === 1 ? 'cell' : 'cells' }}</span>
        <input type="range" min="1" max="15" step="2" v-model.number="width" />
      </label>
      <div class="fav-segment" role="group" aria-label="What the map shows">
        <button type="button" :aria-pressed="!showGap" @click="showGap = false">The stress</button>
        <button type="button" :aria-pressed="showGap" @click="showGap = true">Where the two averages differ</button>
      </div>
    </div>

    <div class="fav-main">
      <svg :viewBox="`0 0 ${P} ${P}`" class="fav-map" tabindex="0" role="img"
        :aria-label="`${showGap ? 'Difference between the two face averages' : 'Shear stress of the direct simulation'} on a patch of ${P} by ${P} DNS cells. The cross is at column ${ci + 1}, row ${cj + 1}. Along the horizontal face the average is ${fmt(along)}, along the vertical face ${fmt(across)}. Use the arrow keys to move the cross.`"
        @pointermove="onPointer" @pointerdown="onPointer" @keydown="onKey">
        <path v-for="level in levels" :key="level.name" :d="level.d" :class="`fav-${level.name}`" />
        <rect :x="ci - half" :y="P - 1 - cj" :width="width" height="1" class="fav-bar fav-bar-along" />
        <rect :x="ci" :y="P - 1 - cj - half" width="1" :height="width" class="fav-bar fav-bar-across" />
      </svg>

      <dl class="fav-readout">
        <div class="fav-along">
          <dt><span class="fav-swatch"></span><i>τ</i><sub>12</sub><small>averaged along the horizontal face</small></dt>
          <dd>{{ fmt(along) }}</dd>
        </div>
        <div class="fav-across">
          <dt><span class="fav-swatch"></span><i>τ</i><sub>21</sub><small>averaged along the vertical face</small></dt>
          <dd>{{ fmt(across) }}</dd>
        </div>
        <div class="fav-gap">
          <dt>Their difference<small>{{ share }}</small></dt>
          <dd>{{ fmt(along - across) }}</dd>
        </div>
      </dl>
    </div>

    <p class="fav-note">
      Move over the map, or use the arrow keys, to place the cross. Each square is one DNS value of the same
      quantity, <i>σ</i><sub>12</sub> = <i>σ</i><sub>21</sub>.
      <span class="illustration-note">Initial field of the simulation further down; an illustration, not the paper's data.</span>
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { TwinFlow, type FlowSetup } from '../lib/twin-flow'

// The same flow as in the live ladder figure, at its initial time.
const setup: FlowSetup = { nCoarse: 27, comp: 5, visc: 0.003, kpeak: 4, energy: 0.5, dt: 8e-4 }
const sim = new TwinFlow(setup, 1)
const N = sim.nFine
// A square patch of the DNS shear stress (values at the cell corners).
const P = 35
const OX = 48
const OY = 22

const width = ref(7)
const showGap = ref(false)
const ci = ref(17)
const cj = ref(17)
const half = computed(() => (width.value - 1) / 2)

const wrap = (k: number) => ((k % N) + N) % N
const stress = (i: number, j: number) => sim.s12[wrap(OX + i) + N * wrap(OY + j)]

/** Mean of the stress over `width` DNS values along x or along y, centred at (i, j). */
function face(i: number, j: number, alongX: boolean): number {
  let s = 0
  for (let d = -half.value; d <= half.value; d++) s += alongX ? stress(i + d, j) : stress(i, j + d)
  return s / width.value
}

const along = computed(() => face(ci.value, cj.value, true))
const across = computed(() => face(ci.value, cj.value, false))

let peak = 0
for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) peak = Math.max(peak, Math.abs(stress(i, j)))
const scale = 0.9 * peak

// The map as a few shaded levels of squares, in one path per level.
const levels = computed(() => {
  const paths: Record<string, string> = {}
  for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) {
    const value = showGap.value ? face(i, j, true) - face(i, j, false) : stress(i, j)
    const t = Math.max(-1, Math.min(1, value / scale))
    const level = Math.min(4, Math.floor(Math.abs(t) * 5))
    if (level === 0) continue
    const name = `${t > 0 ? 'p' : 'n'}${level}`
    paths[name] = (paths[name] ?? '') + `M${i},${P - 1 - j}h1v1h-1z`
  }
  return Object.entries(paths).map(([name, d]) => ({ name, d }))
})

// Root-mean-square size of the difference over the patch, relative to the stress.
const share = computed(() => {
  let gap = 0
  let total = 0
  for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) {
    const a = face(i, j, true)
    const b = face(i, j, false)
    gap += (a - b) * (a - b)
    total += ((a + b) / 2) ** 2
  }
  const ratio = Math.sqrt(gap / total)
  if (ratio === 0) return 'the two faces are the same single point'
  return `over the patch, typically ${(100 * ratio).toFixed(0)}% of the stress itself`
})

function fmt(v: number): string {
  return v.toFixed(3).replace('-', '−')
}

function onPointer(event: PointerEvent): void {
  const box = (event.currentTarget as SVGSVGElement).getBoundingClientRect()
  const i = Math.floor(((event.clientX - box.left) / box.width) * P)
  const j = P - 1 - Math.floor(((event.clientY - box.top) / box.height) * P)
  ci.value = Math.max(0, Math.min(P - 1, i))
  cj.value = Math.max(0, Math.min(P - 1, j))
}

function onKey(event: KeyboardEvent): void {
  const step: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }
  const move = step[event.key]
  if (!move) return
  event.preventDefault()
  ci.value = Math.max(0, Math.min(P - 1, ci.value + move[0]))
  cj.value = Math.max(0, Math.min(P - 1, cj.value + move[1]))
}
</script>

<style>
.fav {
  --fav-along: var(--series-1);
  --fav-across: var(--series-5);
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
.fav i { font-family: 'STIX Two Text', Georgia, serif; }
.fav-controls { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 0.6rem 1.5rem; margin-bottom: 0.8rem; }
.fav-slider { display: flex; flex-direction: column; gap: 0.15rem; flex: 1; min-width: 210px; font-size: 13px; color: var(--muted); }
.fav-slider strong { color: var(--ink); font-variant-numeric: tabular-nums; }
.fav-slider input { accent-color: var(--series-1); }
.fav-segment { display: inline-flex; border: 1px solid var(--line); border-radius: 999px; overflow: hidden; }
.fav-segment button { border: 0; background: transparent; padding: 5px 13px; font-size: 13px; color: var(--muted); }
.fav-segment button[aria-pressed='true'] { background: var(--surface-raised); color: var(--ink); font-weight: 600; }
.fav-segment button:focus-visible { outline-offset: -2px; }
.fav-main { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); gap: 1rem; align-items: center; }
.fav-map {
  display: block;
  width: 100%;
  height: auto;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  cursor: crosshair;
  shape-rendering: crispEdges;
}
.fav-map:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
.fav-p1 { fill: var(--series-3); opacity: 0.3; }
.fav-p2 { fill: var(--series-3); opacity: 0.5; }
.fav-p3 { fill: var(--series-3); opacity: 0.7; }
.fav-p4 { fill: var(--series-3); opacity: 0.9; }
.fav-n1 { fill: var(--series-4); opacity: 0.3; }
.fav-n2 { fill: var(--series-4); opacity: 0.5; }
.fav-n3 { fill: var(--series-4); opacity: 0.7; }
.fav-n4 { fill: var(--series-4); opacity: 0.9; }
.fav-bar { fill: none; stroke-width: 2.5; vector-effect: non-scaling-stroke; }
.fav-bar-along { stroke: var(--fav-along); }
.fav-bar-across { stroke: var(--fav-across); }
.fav .fav-readout { margin: 0; display: grid; gap: 0.4rem; }
.fav-readout > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.8rem;
  padding: 0.45rem 0.7rem;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: color-mix(in srgb, var(--surface-raised) 55%, transparent);
}
.fav-readout dt { font-size: 16px; }
.fav-readout dt small { display: block; font-size: 12px; color: var(--muted); }
.fav-readout dd { margin: 0; font: 600 17px/1.3 'IBM Plex Mono', monospace; font-variant-numeric: tabular-nums; white-space: nowrap; }
.fav-swatch { display: inline-block; width: 14px; height: 4px; border-radius: 2px; margin-right: 7px; vertical-align: middle; }
.fav-along { border-color: color-mix(in srgb, var(--fav-along) 60%, var(--line)); }
.fav-along .fav-swatch { background: var(--fav-along); }
.fav-across { border-color: color-mix(in srgb, var(--fav-across) 60%, var(--line)); }
.fav-across .fav-swatch { background: var(--fav-across); width: 4px; height: 14px; }
.fav-readout .fav-gap { border-style: dashed; background: transparent; }
.fav-readout .fav-gap dt { font-size: 14px; }
.fav p.fav-note { margin: 0.7rem 0 0; font-size: 12.5px; color: var(--muted); }
@media (max-width: 640px) {
  .fav { padding: 0.8rem 0.7rem; }
  .fav-main { grid-template-columns: minmax(0, 1fr); }
}
</style>
