import { parse } from 'yaml';
import { publications } from '../../data/publications';
import { talks } from '../../data/talks';
import { works, type WorkId } from '../../data/works';
import { workDestinations } from '../../data/legacy-routes.mjs';
import { series } from '../../data/series';
import { lastModified } from './modified.mjs';
import type { Authorship } from './authorship';
export { publications, talks };
export const featuredSlug = '2026-07-05-time-integration-as-filtering';
// Read raw MDX to avoid a circular import through article components.
const sources = import.meta.glob<string>('../content/20*.mdx', { query: '?raw', import: 'default', eager: true });
export const posts = Object.entries(sources).map(([path, raw])=>{
  const slug = path.split('/').pop()!.replace(/\.mdx$/,'');
  const frontmatter = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const fm = parse(frontmatter?.[1] || '') as { title: string; date: string; description: string; authorship?: Authorship; draft?: boolean; artwork?: string; image?: string; work?: WorkId };
  if (!fm?.title || !/^\d{4}-\d{2}-\d{2}$/.test(fm.date) || !fm.description) throw new Error(`Missing title, date or description in ${path}`);
  if (fm.authorship !== 'human' && fm.authorship !== 'ai') throw new Error(`Missing or invalid authorship ("human" or "ai") in ${path}`);
  const body=raw.slice(frontmatter![0].length).replace(/^import .+;?$/gm,'');
  const image=fm.image ? `/posts/${fm.image}` : fm.work ? works[fm.work].image : '/logo.png';
  // Shown only when the post changed after its publication date.
  const changed=lastModified(`src/content/${slug}.mdx`);
  const modified=changed && changed>fm.date ? changed : undefined;
  const member=series.find(s=>s.parts.includes(slug));
  const part=member && {number:member.parts.indexOf(slug)+1,total:member.parts.length,series:member.title};
  return {modified,part,title:fm.title,date:fm.date,description:fm.description,authorship:fm.authorship,slug,interactive:/client:(?:visible|load|idle)/.test(body),draft:fm.draft===true,artwork:fm.artwork,image,href:`/posts/${slug}`,readingMinutes:Math.max(1,Math.round(body.split(/\s+/).length/220))};
}).sort((a,b)=>b.date.localeCompare(a.date)||b.slug.localeCompare(a.slug));
for (const slug of series.flatMap(s=>s.parts)) if (!posts.some(p=>p.slug===slug)) throw new Error(`data/series.ts lists an unknown post: ${slug}`);
// The list is newest first, so a series must read from its last part down to its first. Dates decide that; fail loudly if they disagree.
for (const s of series) for (let i=1;i<s.parts.length;i++) {
  const [earlier,later]=[s.parts[i-1],s.parts[i]].map(slug=>posts.findIndex(p=>p.slug===slug));
  if (later>earlier) throw new Error(`"${s.title}": ${s.parts[i]} is listed below ${s.parts[i-1]}. Give it the same or a later date (ties go to the later date in the file name).`);
}
export const searchItems = [
  ...posts.map(p=>({title:p.title,description:p.description,kind:p.draft?'Writing · draft':'Writing',url:p.href})),
  ...publications.map(p=>({title:p.title,description:`${p.authors} ${p.venue} ${p.year}`,kind:'Publication',url:'/publications'})),
  ...talks.map(t=>({title:t.title,description:`${t.venue} ${t.date}`,kind:t.invited?'Invited talk':'Talk',url:t.slidesUrl||'/talks'})),
  {title:'IncompressibleNavierStokes.jl',description:'Differentiable GPU-accelerated fluid simulation in Julia',kind:'Software',url:'/software'},
  {title:'About & CV',description:'Employment, education, distinctions, teaching and research',kind:'About',url:'/about'},
];
export function dateLabel(date:string) { return new Date(date+'T12:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}); }
export function localLink(url:string) { return workDestinations[url.replace(/\/$/,'')] || url; }
