// Posts that belong together and should be read in a fixed order. This drives
// the "Part 2 of 3" labels. It does not order the writing list: that is newest
// first by each post's `date`, so the dates must put a series in order, with
// part one at the bottom. The build fails if they do not.

export interface Series {
  title: string
  // Post slugs (file names in src/content/ without .mdx), in reading order.
  parts: string[]
}

export const series: Series[] = [
  {
    title: 'A discretization is a filter',
    parts: [
      '2026-07-04-exact-closure',
      '2026-11-12-nine-components',
      '2026-07-05-time-integration-as-filtering',
    ],
  },
]
