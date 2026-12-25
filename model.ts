/** The scanned folder in memory: what every other part of the app reads. */

declare const brand: unique symbol;
export type Brand<T, Name extends string> = T & { readonly [brand]: Name };

export type NodeId = Brand<number, 'NodeId'>;
export type Bytes = Brand<number, 'Bytes'>;
export type UnixSeconds = Brand<number, 'UnixSeconds'>;

export interface Link {
  readonly target: string;
  readonly followed: boolean;
}

interface Base<Kind extends string> {
  readonly id: NodeId;
  readonly kind: Kind;
  readonly name: string;
  readonly parent: FolderNode | null;
}

export interface FolderNode extends Base<'folder'> {
  readonly children: TreeNode[];
  readonly link: Link | null;
  /** True when the depth limit stopped us from looking inside. */
  readonly depthLimited: boolean;
  /** Why it could not be read, or null. */
  error: string | null;
  /** Everything beneath this folder, filled in by Forest.tally(). */
  totals: Totals;
}

export interface FileNode extends Base<'file'> {
  readonly size: Bytes | null;
  readonly modified: UnixSeconds | null;
  readonly link: Link | null;
}

export interface ErrorNode extends Base<'error'> {
  readonly reason: string;
  readonly target: string | null;
}

export interface ExcludedNode extends Base<'excluded'> {}

export type TreeNode = FolderNode | FileNode | ErrorNode | ExcludedNode;
export type NodeKind = TreeNode['kind'];

export interface Totals {
  files: number;
  folders: number;
  size: number;
  newest: number;
}

/** Call the handler for a node's kind. The compiler insists on all four. */
export function match<R>(
  node: TreeNode,
  handlers: { readonly [K in NodeKind]: (node: Extract<TreeNode, { kind: K }>) => R },
): R {
  return (handlers[node.kind] as (node: TreeNode) => R)(node);
}

export interface Summary {
  total_files: number;
  total_folders: number;
  total_size: number;
  excluded_items: number;
  symlinks_found: number;
  symlinks_followed: number;
  unreadable_items: number;
  depth_limited_folders: number;
  limit_reached: boolean;
  stopped: boolean;
}

export const emptySummary = (): Summary => ({
  total_files: 0, total_folders: 0, total_size: 0, excluded_items: 0,
  symlinks_found: 0, symlinks_followed: 0, unreadable_items: 0,
  depth_limited_folders: 0, limit_reached: false, stopped: false,
});

/** The numbers start.py uses for each kind of item, and its flags. */
const WIRE_KINDS = ['folder', 'file', 'error', 'excluded'] as const satisfies readonly NodeKind[];
export const Flag = { Link: 1, NotFollowed: 2, DepthLimited: 4, Unreadable: 8 } as const;

/** One item as sent by a scan. Its id is its position in the stream, from 1. */
export type WireNode = readonly [
  parent: number,
  kind: number,
  name: string,
  size: number | null,
  modified: number | null,
  flags: number,
  extra: string | readonly [reason: string, target: string] | null,
];

export type ScanMessage =
  | { readonly root: string; readonly sep: string; readonly time: string }
  | {
      readonly nodes: readonly WireNode[];
      readonly patches: readonly (readonly [id: number, flag: number, error: string])[];
      readonly summary: Summary;
    }
  | { readonly done: true }
  | { readonly error: string };

export interface ScanOptions {
  readonly root: string;
  readonly exclusions: readonly string[];
  readonly extensions: readonly string[];
  readonly hidden: boolean;
  readonly sizes: boolean;
  readonly links: boolean;
  readonly depth: number;
  readonly files: number;
}

const newTotals = (): Totals => ({ files: 0, folders: 0, size: 0, newest: 0 });

export class Forest {
  readonly root: FolderNode;
  readonly nodes: TreeNode[];
  summary: Summary = emptySummary();

  constructor(
    readonly rootPath: string,
    readonly sep: string,
    readonly time: string,
    readonly options: ScanOptions,
  ) {
    const trimmed = rootPath.replace(/[\\/]+$/, '');
    const name = trimmed.slice(Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1);
    this.root = {
      id: 0 as NodeId, kind: 'folder', name: name || rootPath, parent: null, children: [],
      link: null, depthLimited: false, error: null, totals: newTotals(),
    };
    this.nodes = [this.root];
  }

  add([parentId, kind, name, size, modified, flags, extra]: WireNode): void {
    const parent = this.nodes[parentId];
    if (parent?.kind !== 'folder') throw new Error('The scan sent an item with no folder.');
    const base = { id: this.nodes.length as NodeId, name, parent };
    const link: Link | null = flags & Flag.Link && typeof extra === 'string'
      ? { target: extra, followed: !(flags & Flag.NotFollowed) }
      : null;
    const node = ((): TreeNode => {
      switch (WIRE_KINDS[kind]) {
        case 'folder':
          return {
            ...base, kind: 'folder', children: [], link, error: null,
            depthLimited: Boolean(flags & Flag.DepthLimited), totals: newTotals(),
          };
        case 'file':
          return { ...base, kind: 'file', size: size as Bytes | null, modified: modified as UnixSeconds | null, link };
        case 'excluded':
          return { ...base, kind: 'excluded' };
        default:
          return typeof extra === 'string' || extra === null
            ? { ...base, kind: 'error', reason: extra ?? 'Could not be read', target: null }
            : { ...base, kind: 'error', reason: extra[0], target: extra[1] };
      }
    })();
    parent.children.push(node);
    this.nodes.push(node);
  }

  markUnreadable(id: number, error: string): void {
    const node = this.nodes[id];
    if (node?.kind === 'folder') node.error = error;
  }

  /** Add up what each folder holds. Children always come after their parent. */
  tally(): void {
    for (const node of this.nodes) if (node.kind === 'folder') node.totals = newTotals();
    for (let i = this.nodes.length - 1; i > 0; i--) {
      const node = this.nodes[i]!;
      const up = node.parent!.totals;
      if (node.kind === 'file') {
        up.files += 1;
        up.size += node.size ?? 0;
        up.newest = Math.max(up.newest, node.modified ?? 0);
      } else if (node.kind === 'folder') {
        up.files += node.totals.files;
        up.folders += node.totals.folders + 1;
        up.size += node.totals.size;
        up.newest = Math.max(up.newest, node.totals.newest);
      }
    }
  }

  path(node: TreeNode): string {
    if (!node.parent) return this.rootPath;
    const folder = this.path(node.parent);
    return folder.endsWith(this.sep) ? folder + node.name : folder + this.sep + node.name;
  }
}

/** The folder and every folder above it, outermost first. */
export function lineage(node: TreeNode): TreeNode[] {
  const line: TreeNode[] = [];
  for (let step: TreeNode | null = node; step; step = step.parent) line.unshift(step);
  return line;
}

export function isInside(node: TreeNode, folder: TreeNode): boolean {
  for (let step: TreeNode | null = node; step; step = step.parent) if (step === folder) return true;
  return false;
}
