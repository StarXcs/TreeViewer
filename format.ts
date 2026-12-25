/** Words and numbers shown on screen and in exports. */

import { match, type FileNode, type TreeNode } from './model';

export const count = (value: number): string => value.toLocaleString('en-US');

export const plural = (value: number, one: string, many = `${one}s`): string =>
  `${count(value)} ${value === 1 ? one : many}`;

/** One decimal, with exact halves going to the even digit as Python does. */
function oneDecimal(value: number): string {
  const tenths = value * 10;
  const floor = Math.floor(tenths);
  const rounded = tenths - floor === 0.5 ? floor + (floor % 2) : Math.round(tenths);
  return (rounded / 10).toFixed(1);
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'] as const;
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${oneDecimal(value)} ${units[unit]}`;
}

export const formatDate = (seconds: number): string =>
  new Date(seconds * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

export const extensionOf = (name: string): string => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
};

/** A node as one line of the text tree, without its branches. */
export const lineFor = (node: TreeNode): string =>
  match(node, {
    folder: (folder) => {
      const mark = folder.link && !folder.link.followed ? ' 🔗' : '';
      const note = folder.error ? ` ❌ ${folder.error}` : folder.depthLimited ? ' (not opened: max depth)' : '';
      return `📁 ${folder.name}${mark}/${note}`;
    },
    file: (file) => {
      const mark = file.link && !file.link.followed ? ' 🔗' : '';
      return `📄 ${file.name}${mark}${file.size === null ? '' : ` (${formatSize(file.size)})`}`;
    },
    error: (error) => `❌ ${error.name}${error.target === null ? '' : ' 🔗🔄'} (${error.reason})`,
    excluded: (excluded) => `🚫 ${excluded.name}/ (excluded)`,
  }).replaceAll('\n', ' ');

/** Kinds of file, used to color leaves by type. */
export const FILE_TYPES = {
  code: ['.py', '.js', '.ts', '.tsx', '.jsx', '.mjs', '.c', '.h', '.cpp', '.cs', '.java', '.go', '.rs', '.rb', '.php',
    '.swift', '.kt', '.sh', '.ps1', '.psm1', '.bat', '.cmd', '.html', '.css', '.scss', '.vue', '.sql', '.lua', '.r'],
  documents: ['.md', '.txt', '.pdf', '.doc', '.docx', '.odt', '.rtf', '.ppt', '.pptx', '.tex', '.epub', '.log'],
  images: ['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.bmp', '.ico', '.tif', '.tiff', '.heic', '.psd', '.ai',
    '.mp4', '.mov', '.avi', '.mkv', '.webm', '.mp3', '.wav', '.flac', '.m4a', '.ogg'],
  data: ['.json', '.csv', '.xml', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.xlsx', '.xls', '.db', '.sqlite',
    '.parquet', '.lock', '.env', '.reg', '.tsv'],
  other: [],
} as const satisfies Record<string, readonly string[]>;
export type FileType = keyof typeof FILE_TYPES;

const TYPE_BY_EXTENSION = new Map<string, FileType>(
  (Object.keys(FILE_TYPES) as FileType[]).flatMap((type) => FILE_TYPES[type].map((ext) => [ext, type] as const)),
);
export const typeOf = (file: FileNode): FileType => TYPE_BY_EXTENSION.get(extensionOf(file.name)) ?? 'other';
