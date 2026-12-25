/** Where a scan comes from: the local engine, a folder given to the browser, or the sample. */

import { emptySummary, Flag, Forest, type ScanMessage, type ScanOptions, type Summary, type WireNode } from './model';

export interface ScanSource {
  readonly id: 'engine' | 'browser' | 'sample';
  scan(options: ScanOptions, signal: AbortSignal): AsyncGenerator<ScanMessage>;
}

export interface FolderListing {
  readonly path: string;
  readonly parent: string | null;
  readonly folders: readonly string[];
}
export interface EngineStart {
  readonly folder: string;
  readonly places: readonly (readonly [name: string, path: string])[];
}

/** start.py, running on this computer. */
export class Engine implements ScanSource {
  readonly id = 'engine';
  constructor(private readonly token: string) {}

  private async post(route: string, body: unknown, signal?: AbortSignal): Promise<Response> {
    const response = await fetch(`/api/${route}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-TreeViewer-Token': this.token },
      body: JSON.stringify(body),
      ...(signal ? { signal } : {}),
    }).catch((error: unknown) => {
      if (signal?.aborted) throw error;
      throw new Error('TreeViewer has been closed. Run start.py again.');
    });
    if (!response.ok) {
      const { error } = (await response.json()) as { error: string };
      throw new Error(error);
    }
    return response;
  }

  async start(): Promise<EngineStart> {
    return (await this.post('start', {})).json() as Promise<EngineStart>;
  }

  async folders(path: string): Promise<FolderListing> {
    return (await this.post('folders', { path })).json() as Promise<FolderListing>;
  }

  async *scan(options: ScanOptions, signal: AbortSignal): AsyncGenerator<ScanMessage> {
    const response = await this.post('scan', options, signal);
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let rest = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      const lines = (rest + value).split('\n');
      rest = lines.pop()!;
      for (const line of lines) if (line) yield JSON.parse(line) as ScanMessage;
    }
  }
}

/** A folder held in memory, so the same scan rules can run without the engine. */
export interface MemoryFolder {
  readonly folders: Map<string, MemoryFolder>;
  readonly files: Map<string, { readonly size: number; readonly modified: number }>;
  readonly links?: Map<string, string>;
  readonly locked?: boolean;
}
export const memoryFolder = (): MemoryFolder => ({ folders: new Map(), files: new Map(), links: new Map() });

export class MemorySource implements ScanSource {
  constructor(
    readonly id: 'browser' | 'sample',
    private readonly root: MemoryFolder,
  ) {}

  /** Group the browser's flat file list back into folders. */
  static fromFiles(files: Iterable<readonly [path: string, file: File]>): { name: string; source: MemorySource } {
    const top = memoryFolder();
    for (const [path, file] of files) {
      const parts = path.split('/').filter(Boolean);
      const name = parts.pop();
      if (name === undefined) continue;
      let folder = top;
      for (const part of parts) {
        let next = folder.folders.get(part);
        if (!next) folder.folders.set(part, (next = memoryFolder()));
        folder = next;
      }
      folder.files.set(name, { size: file.size, modified: Math.round(file.lastModified / 1000) });
    }
    const [only] = top.folders;
    return only && top.folders.size === 1 && !top.files.size
      ? { name: only[0], source: new MemorySource('browser', only[1]) }
      : { name: 'Dropped files', source: new MemorySource('browser', top) };
  }

  async *scan(options: ScanOptions, signal: AbortSignal): AsyncGenerator<ScanMessage> {
    const now = new Date();
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().replace('Z', '');
    yield { root: options.root, sep: '/', time: local };

    const summary: Summary = emptySummary();
    const names = new Set(options.exclusions.filter((path) => !/[\\/]/.test(path)));
    const paths = new Set(options.exclusions.filter((path) => /[\\/]/.test(path))
      .map((path) => path.replaceAll('\\', '/').replace(/^\.?\/+|\/+$/g, '')));
    let batch: WireNode[] = [];
    let patches: [number, number, string][] = [];
    let nextId = 1;
    const wanted = (name: string): boolean =>
      !options.extensions.length || options.extensions.some((ext) => name.toLowerCase().endsWith(ext.toLowerCase()));

    function* walk(folder: MemoryFolder, id: number, prefix: string, depth: number): Generator<void> {
      const entries = [...folder.folders.keys(), ...folder.files.keys(), ...(folder.links?.keys() ?? [])].sort();
      for (const name of entries) {
        if (options.files && summary.total_files >= options.files) {
          summary.limit_reached = true;
          return;
        }
        if (!options.hidden && name.startsWith('.')) continue;
        const target = folder.links?.get(name);
        const child = folder.folders.get(name);
        if (target !== undefined) {
          summary.symlinks_found++;
          summary.total_folders++;
          batch.push([id, 0, name, null, null, Flag.Link | Flag.NotFollowed, target]);
          nextId++;
        } else if (child) {
          const path = prefix + name;
          if (names.has(name) || paths.has(path) || paths.has(`${options.root}/${path}`.replace(/^\/+/, ''))) {
            summary.excluded_items++;
            batch.push([id, 3, name, null, null, 0, null]);
            nextId++;
            continue;
          }
          summary.total_folders++;
          const childId = nextId++;
          const limited = depth >= options.depth;
          batch.push([id, 0, name, null, null, limited ? Flag.DepthLimited : 0, null]);
          if (limited) summary.depth_limited_folders++;
          else if (child.locked) {
            patches.push([childId, Flag.Unreadable, 'Permission denied']);
            summary.unreadable_items++;
          } else yield* walk(child, childId, `${path}/`, depth + 1);
        } else if (wanted(name)) {
          const file = folder.files.get(name)!;
          summary.total_files++;
          if (options.sizes) summary.total_size += file.size;
          batch.push([id, 1, name, options.sizes ? file.size : null, file.modified, 0, null]);
          nextId++;
          if (batch.length >= 2000) yield;
        }
      }
    }
    for (const _pause of walk(this.root, 0, '', 1)) {
      yield { nodes: batch, patches, summary: { ...summary } };
      batch = [];
      patches = [];
      await new Promise((resolve) => setTimeout(resolve));
      if (signal.aborted) return;
    }
    yield { nodes: batch, patches, summary: { ...summary } };
    yield { done: true };
  }
}

/** Run a scan to the end, or until it is stopped, and return what was found. */
export async function collect(
  source: ScanSource,
  options: ScanOptions,
  signal: AbortSignal,
  progress: (summary: Summary) => void,
): Promise<Forest> {
  let forest: Forest | null = null;
  let finished = false;
  try {
    for await (const message of source.scan(options, signal)) {
      if ('root' in message) forest = new Forest(message.root, message.sep, message.time, options);
      else if ('error' in message) throw new Error(message.error);
      else if ('done' in message) finished = true;
      else if (forest) {
        for (const node of message.nodes) forest.add(node);
        for (const [id, , error] of message.patches) forest.markUnreadable(id, error);
        forest.summary = message.summary;
        progress(forest.summary);
      }
    }
  } catch (error) {
    if (!signal.aborted) throw error;
  }
  if (!forest) throw new Error(signal.aborted ? 'The scan was stopped before it found anything.' : 'The scan sent nothing back.');
  if (!finished) {
    if (!signal.aborted) throw new Error('The scan ended early. Run start.py again, then rescan.');
    forest.summary = { ...forest.summary, stopped: true };
  }
  forest.tally();
  return forest;
}
