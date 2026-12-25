/** What leaf colors mean. */

import { typeOf, type FileType } from './format';
import { clamp, mix } from './math';
import type { FileNode, TreeNode } from './model';

export type Rgb = readonly [red: number, green: number, blue: number];
export const hex = (code: string): Rgb => [1, 3, 5].map((at) => parseInt(code.slice(at, at + 2), 16)) as unknown as Rgb;

const DAY = 86400;
export const LINK_COLOR = hex('#b3a2d6');
const NO_DATE = hex('#d4a017');

/** Leaves age as a ginkgo's do: green, then gold, then brown. */
export const AGES = [
  { label: 'This week', days: 7, color: hex('#8fbf3f') },
  { label: 'This month', days: 31, color: hex('#c3c832') },
  { label: 'This year', days: 366, color: hex('#efbb1c') },
  { label: '1 to 3 years', days: 1100, color: hex('#dd9413') },
  { label: 'Older', days: Infinity, color: hex('#ad6424') },
] as const;

export const TYPES = {
  code: { label: 'Code', color: hex('#efbb1c') },
  documents: { label: 'Documents', color: hex('#9dbd4a') },
  images: { label: 'Images and media', color: hex('#e0703a') },
  data: { label: 'Data', color: hex('#5fae9b') },
  other: { label: 'Other', color: hex('#b59a86') },
} as const satisfies Record<FileType, { label: string; color: Rgb }>;

export type ColorMode = 'age' | 'type';

export function ageOf(modified: number, now: number): number {
  const days = (now - modified) / DAY;
  return AGES.findIndex((age) => days < age.days);
}

/** Blend between ages so the crown has no hard steps. */
function ageColor(modified: number, now: number): Rgb {
  const days = Math.max(0.5, (now - modified) / DAY);
  const stops = [2, 18, 190, 760, 2000];
  const last = stops.length - 1;
  const i = stops.findIndex((stop) => days < stop);
  if (i === 0) return AGES[0].color;
  if (i < 0) return AGES[last]!.color;
  const t = clamp(Math.log(days / stops[i - 1]!) / Math.log(stops[i]! / stops[i - 1]!), 0, 1);
  const a = AGES[i - 1]!.color, b = AGES[i]!.color;
  return [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
}

export function leafColor(node: TreeNode, mode: ColorMode, now: number): Rgb {
  if (node.kind === 'folder') {
    if (node.link) return LINK_COLOR;
    return mode === 'age' && node.totals.newest ? ageColor(node.totals.newest, now) : NO_DATE;
  }
  if (node.kind !== 'file') return NO_DATE;
  if (node.link) return LINK_COLOR;
  if (mode === 'type') return TYPES[typeOf(node)].color;
  return node.modified ? ageColor(node.modified, now) : NO_DATE;
}

/** Legend entries: what each color means and which files have it. */
export interface LegendEntry {
  readonly label: string;
  readonly color: Rgb;
  readonly holds: (file: FileNode) => boolean;
}
export function legend(mode: ColorMode, now: number): LegendEntry[] {
  return mode === 'age'
    ? AGES.map(({ label, color }, i) => ({
        label, color, holds: (file) => file.modified !== null && ageOf(file.modified, now) === i,
      }))
    : (Object.keys(TYPES) as FileType[]).map((type) => ({ ...TYPES[type], holds: (file) => typeOf(file) === type }));
}
