/** JSON, CSV and text exports, in the same layout as the first TreeViewer. */

import { count, formatSize, lineFor } from './format';
import type { FolderNode, Forest, Link, TreeNode } from './model';

export interface ExportFile {
  readonly extension: 'json' | 'csv' | 'txt';
  readonly type: string;
  readonly text: string;
}
export type ExportFormat = ExportFile['extension'];

export const buildExport = (forest: Forest, format: ExportFormat): ExportFile => EXPORTERS[format](forest);

const EXPORTERS: { readonly [F in ExportFormat]: (forest: Forest) => ExportFile & { extension: F } } = {
  json: (forest) => ({ extension: 'json', type: 'application/json', text: toJson(forest) }),
  csv: (forest) => ({ extension: 'csv', type: 'text/csv', text: toCsv(forest) }),
  txt: (forest) => ({ extension: 'txt', type: 'text/plain', text: toText(forest) }),
};

/** Excluded folders are counted in the header, not listed. */
const listed = (folder: FolderNode): TreeNode[] => folder.children.filter((child) => child.kind !== 'excluded');

const marked = (name: string, link: Link | null): string => (link && !link.followed ? `${name} 🔗` : name);

export function exportName(node: TreeNode): string {
  switch (node.kind) {
    case 'folder':
    case 'file':
      return marked(node.name, node.link);
    case 'error':
      return node.target === null ? node.name : `${node.name} 🔗🔄`;
    case 'excluded':
      return node.name;
  }
}

function toJson(forest: Forest): string {
  type Item = Record<string, unknown>;
  const linkFields = (link: Link | null): Item => (link ? { symlink: true, target: link.target } : {});
  const describe = (node: TreeNode): Item => {
    const path = forest.path(node);
    switch (node.kind) {
      case 'folder':
        return {
          type: 'folder', path, ...linkFields(node.link),
          ...(node.link && !node.link.followed ? {} : { children: structure(node) }),
          ...(node.depthLimited ? { depth_limited: true } : {}),
          ...(node.error ? { error: node.error } : {}),
        };
      case 'file':
        return { type: 'file', path, ...linkFields(node.link), ...(node.size === null ? {} : { size: node.size }) };
      case 'error':
        return {
          type: 'error', path, error: node.reason,
          ...(node.target === null ? {} : { symlink: true, target: node.target }),
        };
      case 'excluded':
        return { type: 'excluded', path };
    }
  };
  // Pairs rather than an object, because objects move number-like names to the front
  const structure = (folder: FolderNode): Pairs =>
    new Pairs(listed(folder).map((child) => [exportName(child), describe(child)]));

  return stringify({
    root_path: forest.rootPath,
    scan_time: forest.time,
    excluded_folders: forest.options.exclusions,
    extension_filter: forest.options.extensions,
    sizes_included: forest.options.sizes,
    structure: structure(forest.root),
    summary: { ...forest.summary },
  });
}

class Pairs {
  constructor(readonly entries: readonly (readonly [string, unknown])[]) {}
}

function stringify(value: unknown, indent = ''): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (!value.length) return '[]';
    return `[\n${value.map((item) => inner + stringify(item, inner)).join(',\n')}\n${indent}]`;
  }
  const entries = value instanceof Pairs ? value.entries : Object.entries(value);
  if (!entries.length) return '{}';
  return `{\n${entries.map(([key, item]) => `${inner}${JSON.stringify(key)}: ${stringify(item, inner)}`).join(',\n')}\n${indent}}`;
}

/** Stop spreadsheet apps from running a file name as a formula (CSV injection). */
const safe = (value: string | number): string => {
  const text = typeof value === 'string' && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

function toCsv(forest: Forest): string {
  const rows: (string | number)[][] = [
    ['Path', 'Name', 'Type', 'Size', 'Parent Directory', 'Status', 'Symlink', 'Target', 'Size (Bytes)'],
  ];
  const visit = (folder: FolderNode, parentPath: string): void => {
    for (const node of listed(folder)) {
      const path = forest.path(node);
      const size = node.kind === 'file' ? node.size : null;
      const status = node.kind === 'error' ? node.reason
        : node.kind !== 'folder' ? 'Normal'
        : node.depthLimited ? 'Not opened (max depth)' : node.error ?? 'Normal';
      const link = node.kind === 'folder' || node.kind === 'file' ? node.link : null;
      const target = node.kind === 'error' ? node.target : link?.target ?? null;
      rows.push([
        path, exportName(node), node.kind, size === null ? '' : formatSize(size), parentPath, status,
        target === null ? 'No' : 'Yes', target ?? '', size ?? '',
      ]);
      if (node.kind === 'folder') visit(node, path);
    }
  };
  visit(forest.root, '');
  // The mark at the start lets Excel read accents and symbols correctly
  return `\ufeff${rows.map((row) => `${row.map(safe).join(',')}\r\n`).join('')}`;
}

/** The tree as text lines, for the file and for Copy line. */
export function treeLines(root: FolderNode): string[] {
  const lines: string[] = [];
  const visit = (folder: FolderNode, prefix: string): void => {
    const children = listed(folder);
    children.forEach((node, i) => {
      const last = i === children.length - 1;
      lines.push(`${prefix}${last ? '└── ' : '├── '}${lineFor(node)}`);
      if (node.kind === 'folder') visit(node, prefix + (last ? '    ' : '│   '));
    });
  };
  visit(root, '');
  return lines;
}

function toText(forest: Forest): string {
  const { summary, options } = forest;
  const [day = '', clock = ''] = forest.time.split('T');
  const header = [
    '📂 DIRECTORY MAP',
    '═'.repeat(81),
    '',
    `📁 Root Directory: ${forest.rootPath}`,
    `⏰ Scan Time: ${day} ${clock.slice(0, 8)}`,
    `📄 Total Files: ${count(summary.total_files)}`,
    `📁 Total Folders: ${count(summary.total_folders)}`,
    `💾 Total Size: ${options.sizes ? formatSize(summary.total_size) : 'Size not calculated'}`,
  ];
  if (summary.excluded_items) header.push(`🚫 Excluded Items: ${count(summary.excluded_items)}`);
  if (summary.stopped) header.push('⏹ SCAN STOPPED - Results are incomplete');
  if (summary.unreadable_items) header.push(`❌ Could Not Read: ${count(summary.unreadable_items)}`);
  if (summary.depth_limited_folders) {
    header.push(`⚠️  MAX DEPTH REACHED - ${count(summary.depth_limited_folders)} folder(s) not opened`);
  }
  if (summary.limit_reached) header.push('⚠️  FILE LIMIT REACHED - Results may be incomplete');
  if (summary.symlinks_found) {
    const followed = summary.symlinks_followed ? ` (${count(summary.symlinks_followed)} followed)` : '';
    header.push(`🔗 Symbolic Links: ${count(summary.symlinks_found)}${followed}`);
  }
  if (options.extensions.length) header.push(`🔍 Extension Filter: ${options.extensions.join(', ')}`);
  if (options.exclusions.length) {
    header.push('', '🚫 EXCLUDED FOLDERS:', ...options.exclusions.map((folder) => `   • ${folder}`), '');
  }
  return `${header.join('\n')}\n${'═'.repeat(85)}\n\n${treeLines(forest.root).join('\n')}\n`;
}
