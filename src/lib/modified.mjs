// Last-modified dates for posts, read from git when the site is built.
// Server-side only: this module runs git and must not be imported by browser code.
// Plain JavaScript, like the other Node-side helpers, so it needs no Node type package.
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';

// Commits that touched every post without editing what it says (migrations,
// metadata, thumbnails). They do not count as a modification. Add the full
// hash of any future site-wide change here.
const siteWideCommits = new Set([
  '2d65a2d01f91a37e8fabaf381fba24efd0d1f906', // 2026-12-08 Add Hand-written / Agent-drafted authorship labels to posts
  'ca20408cf97c07ff825158d45e515dcd33d8d3bd', // 2026-09-17 Replace VitePress site with themed Astro portfolio
  'f0ffe0a12f26de0f422fef6324a59fac70680886', // 2026-07-11 Add findability plumbing
  'd5a2b1c0bc4abbe5931f32ebc97ea9c240534b8a', // 2026-07-04 Share thumbnails via works registry
  '2af58642147b159219959b11a5f345117c6f44e0', // 2026-03-15 Add thumbnails
  '6c373dfaa7c3a96b0bd9d2e84a7b51901a7c1867', // 2026-03-09 Add some thumbnails
]);

/**
 * @param {...string} args
 * @returns {string | null} Trimmed output, or null if git failed.
 */
function git(...args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

// A shallow clone (the default in CI) reports its single commit for every
// file, so dates are only trusted when the full history is present.
const hasHistory = git('rev-parse', '--is-shallow-repository') === 'false';

/**
 * Date of the last change to a file: today's working copy if it has
 * uncommitted edits, otherwise the newest commit that is not site-wide.
 * @param {string} path Path relative to the repository root.
 * @returns {string | undefined} YYYY-MM-DD, or undefined when git or its history is unavailable.
 */
export function lastModified(path) {
  if (!hasHistory) return undefined;
  if (git('status', '--porcelain', '--', path)) {
    const t = statSync(path).mtime;
    return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  }
  // --follow keeps the history across the renames of the site migration.
  const log = git('log', '--follow', '--format=%H %as', '--', path) ?? '';
  for (const line of log.split('\n')) {
    const [hash, date] = line.split(' ');
    if (hash && date && !siteWideCommits.has(hash)) return date;
  }
  return undefined;
}
