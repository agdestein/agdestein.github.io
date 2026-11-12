<template>
  <div class="prr">
    <div class="prr-main">
      <svg :viewBox="`0 0 ${N} ${N}`" class="prr-map" tabindex="0" role="img"
        :aria-label="`Pressure response on a ${N} by ${N} grid to a change of one shear-stress value at the corner of column ${ci + 1}, row ${cj + 1}. ${above} of ${N * N} cells respond with more than 1% of the peak. Use the arrow keys to move the corner.`"
        @pointermove="onPointer" @pointerdown="onPointer" @keydown="onKey">
        <path v-for="level in levels" :key="level.name" :d="level.d" :class="`prr-${level.name}`" />
        <rect :x="ci - 1" :y="N - 3 - cj" width="4" height="4" class="prr-stencil" />
        <circle :cx="ci + 1" :cy="N - 1 - cj" r="0.42" class="prr-source" />
      </svg>

      <div class="prr-side">
        <ul class="prr-legend" aria-label="Colour scale: size of the pressure change, relative to its peak">
          <li v-for="step in legend" :key="step.label"><span :class="`prr-p${step.level}`"></span><span :class="`prr-n${step.level}`"></span>{{ step.label }}</li>
        </ul>
        <dl class="prr-readout">
          <div><dt>Cells that feel more than 1% of the peak</dt><dd>{{ above }} of {{ N * N }}</dd></div>
          <div><dt>Share of the response inside the outline</dt><dd>{{ inside }}%</dd></div>
        </dl>
      </div>
    </div>
    <p class="prr-note">
      Move over the grid, or use the arrow keys, to choose which shear-stress value changes. The outline marks the
      4 × 4 cells nearest to it. Each shade is a factor of ten.
      <span class="illustration-note">Response of the discrete pressure equation on a periodic grid; an illustration, not the paper's data.</span>
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { pressureResponse } from '../lib/twin-flow'

// The coarse grid of the live ladder figure.
const N = 27
const CENTRE = 13
// Pressure change caused by a unit change of one shear-stress value. The grid
// is periodic, so the response to any other corner is this one, shifted.
const response = pressureResponse(N, CENTRE)
let peak = 0
for (let k = 0; k < response.length; k++) peak = Math.max(peak, Math.abs(response[k]))

const ci = ref(CENTRE)
const cj = ref(CENTRE)
const wrap = (k: number) => ((k % N) + N) % N
const at = (i: number, j: number) => response[wrap(i - ci.value + CENTRE) + N * wrap(j - cj.value + CENTRE)]

const legend = [
  { level: 4, label: 'more than 10% of the peak' },
  { level: 3, label: '1% to 10%' },
  { level: 2, label: '0.1% to 1%' },
  { level: 1, label: '0.01% to 0.1%' },
]

// One shade per decade, one path per shade.
const levels = computed(() => {
  const paths: Record<string, string> = {}
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const value = at(i, j)
    const size = Math.abs(value) / peak
    const level = size >= 0.1 ? 4 : size >= 0.01 ? 3 : size >= 0.001 ? 2 : size >= 0.0001 ? 1 : 0
    if (level === 0) continue
    const name = `${value > 0 ? 'p' : 'n'}${level}`
    paths[name] = (paths[name] ?? '') + `M${i},${N - 1 - j}h1v1h-1z`
  }
  return Object.entries(paths).map(([name, d]) => ({ name, d }))
})

// Both numbers are the same wherever the corner is, since the grid is periodic.
let count = 0
let near = 0
let total = 0
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const value = response[i + N * j]
  if (Math.abs(value) / peak >= 0.01) count++
  total += value * value
  if (i >= CENTRE - 1 && i <= CENTRE + 2 && j >= CENTRE - 1 && j <= CENTRE + 2) near += value * value
}
const above = count
const inside = Math.round((100 * near) / total)

// Keep the outline inside the picture.
const clamp = (k: number) => Math.max(1, Math.min(N - 3, k))

function onPointer(event: PointerEvent): void {
  const box = (event.currentTarget as SVGSVGElement).getBoundingClientRect()
  ci.value = clamp(Math.round(((event.clientX - box.left) / box.width) * N) - 1)
  cj.value = clamp(N - 1 - Math.round(((event.clientY - box.top) / box.height) * N))
}

function onKey(event: KeyboardEvent): void {
  const step: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }
  const move = step[event.key]
  if (!move) return
  event.preventDefault()
  ci.value = clamp(ci.value + move[0])
  cj.value = clamp(cj.value + move[1])
}
</script>

<style>
.prr {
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
.prr-main { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); gap: 1rem; align-items: center; }
.prr-map {
  display: block;
  width: 100%;
  height: auto;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  cursor: crosshair;
  shape-rendering: crispEdges;
}
.prr-map:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
.prr-p1 { fill: var(--series-3); opacity: 0.22; }
.prr-p2 { fill: var(--series-3); opacity: 0.44; }
.prr-p3 { fill: var(--series-3); opacity: 0.68; }
.prr-p4 { fill: var(--series-3); opacity: 0.95; }
.prr-n1 { fill: var(--series-4); opacity: 0.22; }
.prr-n2 { fill: var(--series-4); opacity: 0.44; }
.prr-n3 { fill: var(--series-4); opacity: 0.68; }
.prr-n4 { fill: var(--series-4); opacity: 0.95; }
.prr-stencil { fill: none; stroke: var(--ink); stroke-width: 2; stroke-dasharray: 5 4; vector-effect: non-scaling-stroke; }
.prr-source { fill: var(--ink); stroke: var(--surface); stroke-width: 1.5; vector-effect: non-scaling-stroke; shape-rendering: auto; }
.prr .prr-legend { list-style: none; margin: 0 0 0.8rem; padding: 0; display: grid; gap: 0.2rem; font-size: 12.5px; color: var(--muted); }
.prr .prr-legend li { margin: 0; padding: 0; display: flex; align-items: center; gap: 6px; }
.prr-legend span { display: inline-block; width: 14px; height: 14px; border-radius: 2px; }
.prr-legend .prr-p1, .prr-legend .prr-p2, .prr-legend .prr-p3, .prr-legend .prr-p4 { background: var(--series-3); }
.prr-legend .prr-n1, .prr-legend .prr-n2, .prr-legend .prr-n3, .prr-legend .prr-n4 { background: var(--series-4); margin-right: 3px; }
.prr .prr-readout { margin: 0; display: grid; gap: 0.4rem; }
.prr-readout > div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.8rem;
  padding: 0.45rem 0.7rem;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: color-mix(in srgb, var(--surface-raised) 55%, transparent);
}
.prr-readout dt { font-size: 13px; color: var(--muted); }
.prr-readout dd { margin: 0; font: 600 15px/1.3 'IBM Plex Mono', monospace; font-variant-numeric: tabular-nums; white-space: nowrap; }
.prr p.prr-note { margin: 0.7rem 0 0; font-size: 12.5px; color: var(--muted); }
@media (max-width: 640px) {
  .prr { padding: 0.8rem 0.7rem; }
  .prr-main { grid-template-columns: minmax(0, 1fr); }
}
</style>
