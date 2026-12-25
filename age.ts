/** How old a tree is, from the files it holds. */

import { count } from './format';
import { clamp, mix } from './math';
import type { FolderNode } from './model';

const DAY = 86400;

/** The stages use the same limits as the leaf colors. */
export const STAGES = [
  { stage: 'sapling', label: 'Sapling', below: 31 },
  { stage: 'young', label: 'Young tree', below: 366 },
  { stage: 'mature', label: 'Mature tree', below: 1100 },
  { stage: 'old', label: 'Old tree', below: Infinity },
] as const;
export type Stage = (typeof STAGES)[number]['stage'];

export interface TreeAge {
  readonly stage: Stage;
  readonly label: string;
  /** Half the files are older than this many days. Null when there are no dates. */
  readonly days: number | null;
  /** From 0, just sprouted, to 1, ancient. */
  readonly maturity: number;
}

/** Days, and how grown up a tree of that age is. Early years count most, as in life. */
const GROWTH = [[1, 0], [31, 0.28], [183, 0.52], [366, 0.66], [1100, 0.86], [2400, 1]] as const;

function maturityAt(days: number): number {
  const after = GROWTH.findIndex(([at]) => days < at);
  if (after === 0) return 0;
  if (after < 0) return 1;
  const [from, low] = GROWTH[after - 1]!;
  const [to, high] = GROWTH[after]!;
  return mix(low, high, Math.log(days / from) / Math.log(to / from));
}

/** The middle file's age, so one ancient file or one new one can't decide for the rest. */
export function treeAge(folder: FolderNode, now: number): TreeAge {
  const dates: number[] = [];
  const queue: FolderNode[] = [folder];
  for (const next of queue) {
    for (const child of next.children) {
      if (child.kind === 'folder') queue.push(child);
      else if (child.kind === 'file' && child.modified) dates.push(child.modified);
    }
  }
  if (!dates.length) return { stage: 'young', label: 'Young tree', days: null, maturity: 0.55 };
  dates.sort((a, b) => a - b);
  const days = clamp((now - dates[Math.floor(dates.length / 2)]!) / DAY, 0, 36500);
  const { stage, label } = STAGES.find(({ below }) => days < below)!;
  return { stage, label, days, maturity: maturityAt(days) };
}

const span = (days: number): string => {
  const [value, one] = days < 2 ? [Math.max(1, Math.round(days * 24)), 'hour'] as const
    : days < 60 ? [Math.round(days), 'day'] as const
    : days < 730 ? [Math.round(days / 30.44), 'month'] as const
    : [Math.floor(days / 365.25), 'year'] as const;
  return `${count(value)} ${one}${value === 1 ? '' : 's'}`;
};

export const describeAge = ({ label, days }: TreeAge): string =>
  days === null ? label : `${label}, files around ${span(days)} old`;
