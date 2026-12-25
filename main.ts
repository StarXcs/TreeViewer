/** Connects the folder, the tree and the controls. */

import { describeAge, treeAge } from './age';
import { leafColor, legend, type ColorMode } from './colors';
import { copyText, cssColor, elements, make, remember } from './dom';
import { buildExport, treeLines, type ExportFormat } from './exports';
import { count, extensionOf, formatDate, formatSize, lineFor, plural } from './format';
import { clamp } from './math';
import { isInside, lineage, match, type FolderNode, type Forest, type ScanOptions, type TreeNode } from './model';
import { Outline } from './outline';
import { SAMPLE_NAME, sampleSource } from './sample';
import { Scene, type Emphasis, type Insets } from './scene';
import { collect, Engine, MemorySource, type ScanSource } from './sources';

/** claude.ai lends published pages a way to save files. Elsewhere this is missing. */
declare global {
  interface Window {
    claude?: { use(name: 'downloads'): Promise<{ save(file: { filename: string; data: Blob }): Promise<unknown> } | null> };
  }
}

const el = elements({
  view: HTMLCanvasElement, tags: HTMLDivElement, tip: HTMLDivElement, frame: HTMLElement, board: HTMLElement,
  trail: HTMLElement, age: HTMLElement, facts: HTMLElement, notes: HTMLUListElement, tools: HTMLElement,
  openScan: HTMLButtonElement, openFind: HTMLButtonElement, openOutline: HTMLButtonElement,
  openExport: HTMLButtonElement, night: HTMLButtonElement,
  find: HTMLFormElement, query: HTMLInputElement, found: HTMLOutputElement,
  previous: HTMLButtonElement, nextMatch: HTMLButtonElement,
  scan: HTMLElement, scanForm: HTMLFormElement, engineFolder: HTMLElement, folder: HTMLInputElement,
  browse: HTMLButtonElement, picker: HTMLElement, places: HTMLElement, folders: HTMLElement,
  browserFolder: HTMLElement, chooseFolder: HTMLLabelElement, files: HTMLInputElement, browserHint: HTMLElement,
  exclusion: HTMLInputElement, addExclusion: HTMLButtonElement, exclusions: HTMLElement, extensions: HTMLInputElement,
  depth: HTMLInputElement, most: HTMLInputElement, mostHint: HTMLElement, hidden: HTMLInputElement,
  sizes: HTMLInputElement, links: HTMLInputElement, scanProblem: HTMLElement, startScan: HTMLButtonElement,
  outline: HTMLElement, fold: HTMLButtonElement, popOut: HTMLButtonElement, list: HTMLElement,
  export: HTMLElement, copyTree: HTMLButtonElement,
  plate: HTMLElement, closePlate: HTMLButtonElement, plateName: HTMLElement, plateKind: HTMLElement,
  plateFacts: HTMLElement, plateActions: HTMLElement,
  legend: HTMLElement, byAge: HTMLButtonElement, byType: HTMLButtonElement, swatches: HTMLElement,
  progress: HTMLElement, rings: SVGSVGElement, progressText: HTMLElement, stop: HTMLButtonElement, status: HTMLElement,
});

const SHEETS = { scan: el.openScan, outline: el.openOutline, export: el.openExport } as const;
type Sheet = keyof typeof SHEETS;

/** What is lit up on the tree, and why. Only one of these at a time. */
type Spotlight =
  | { readonly by: 'nothing' }
  | { readonly by: 'choice'; readonly node: TreeNode }
  | { readonly by: 'search'; readonly matches: readonly TreeNode[]; readonly set: ReadonlySet<TreeNode>; readonly at: number }
  | { readonly by: 'legend'; readonly index: number; readonly set: ReadonlySet<TreeNode> };

const phone = matchMedia('(max-width: 720px)');
const token = takeToken();
const engine = token ? new Engine(token) : null;

let source: ScanSource = sampleSource();
let forest: Forest | null = null;
let shown: FolderNode | null = null;
let chosen: TreeNode | null = null;
let spotlight: Spotlight = { by: 'nothing' };
let sheet: Sheet | null = null;
let colorMode: ColorMode = 'age';
let exclusions: string[] = [];
let running: AbortController | null = null;
let popped: Window | null = null;
let now = Date.now() / 1000;
let tags: { node: TreeNode; element: HTMLButtonElement }[] = [];

// ---------------------------------------------------------------- the tree

const emphasis = (node: TreeNode): Emphasis => {
  switch (spotlight.by) {
    case 'nothing': return 'plain';
    case 'choice':
      if (node === spotlight.node) return 'lit';
      return isInside(node, spotlight.node) ? 'plain' : 'faded';
    default: return spotlight.set.has(node) ? 'lit' : 'faded';
  }
};

const scene = ((): Scene | null => {
  try {
    return new Scene(el.view, {
      emphasis,
      color: (node) => leafColor(node, colorMode, now),
      size: (node) => (node.kind === 'file' && node.size !== null ? clamp(0.66 + Math.log10(node.size + 1) / 15, 0.66, 1.3) : 1),
    }, placeTags);
  } catch (error) {
    queueMicrotask(() => {
      say(error instanceof Error ? error.message : String(error), 12);
      openSheet('outline');
    });
    return null;
  }
})();

const outline = new Outline(el.list, {
  color: (node) => leafColor(node, colorMode, now),
  choose: (node) => choose(node, 'outline'),
  open: (folder) => show(folder),
});

/** Draw one folder of the scan as the whole tree. */
function show(folder: FolderNode, keepSpotlight = false): void {
  if (!forest) return;
  shown = folder;
  flown = false;
  if (!keepSpotlight) choose(null);
  renderBoard();
  for (const { element } of tags) element.remove();
  tags = [];
  scene?.plant(folder, treeAge(folder, now), () => {
    renderNotes();
    hangTags();
    if (chosen) flyTo(chosen);
  });
}

/** Bring a file or folder close, or the nearest limb that is drawn. */
function flyTo(node: TreeNode): void {
  if (!shown || !isInside(node, shown)) return;
  const drawn = lineage(node).reverse().find((step) => step !== shown && scene?.placeOf(step));
  if (!drawn) return;
  scene?.visit(drawn);
  flown = true;
}
let flown = false;

/** Pick a file or folder, from wherever it was clicked. */
function choose(node: TreeNode | null, from: 'tree' | 'outline' | 'search' | null = null): void {
  if (node === forest?.root) node = null;
  chosen = node;
  if (from !== 'search') {
    if (spotlight.by === 'search') clearSearch();
    spotlight = node ? { by: 'choice', node } : { by: 'nothing' };
  }
  if (node && phone.matches && sheet && from !== 'outline') openSheet(null);
  renderPlate();
  outline.choose(node);
  renderLegend();
  scene?.paint();
  for (const tag of tags) tag.element.classList.toggle('chosen', tag.node === node);
  if (node && from && from !== 'tree') flyTo(node);
  if (!node && flown) {
    scene?.home();
    flown = false;
  }
  measure();
}

// ---------------------------------------------------------------- boards

function renderBoard(): void {
  if (!forest || !shown) return;
  el.trail.replaceChildren(...lineage(shown).flatMap((folder, i, all) => {
    const button = make('button', {
      type: 'button', textContent: folder.name, title: forest!.path(folder),
      onclick: () => (folder === shown ? (choose(null), scene?.home()) : show(folder as FolderNode)),
      ...(i === all.length - 1 ? { aria: { current: 'page' } } : {}),
    });
    return i ? [make('span', { textContent: '/' }), button] : [button];
  }));
  const { files, folders, size } = shown.totals;
  el.facts.textContent = [
    plural(files, 'file'), plural(folders, 'folder'), ...(forest.options.sizes ? [formatSize(size)] : []),
  ].join(', ');
  el.age.textContent = describeAge(treeAge(shown, now));
  renderNotes();
}

function renderNotes(): void {
  if (!forest) return;
  const { summary } = forest;
  const drawn = scene?.tree?.folder === shown ? scene?.tree?.filesDrawn : undefined;
  const files = shown?.totals.files ?? 0;
  const notes = [
    source.id === 'sample' && 'Sample folder, all invented',
    summary.stopped && 'The scan was stopped, so this is only part of the folder.',
    summary.limit_reached && `The scan stopped at ${plural(forest.options.files, 'file')}.`,
    summary.unreadable_items && `${plural(summary.unreadable_items, 'item')} could not be read.`,
    summary.depth_limited_folders && `${plural(summary.depth_limited_folders, 'folder')} not opened: ${plural(forest.options.depth, 'level')} deep is the limit.`,
    drawn !== undefined && drawn < files && `${drawn ? `The tree shows ${count(drawn)} of these files.` : 'There are too many files to draw each one.'} Show one limb to see more of it.`,
  ].filter((note): note is string => typeof note === 'string');
  el.notes.replaceChildren(...notes.map((textContent) => make('li', { textContent })));
}

function renderPlate(): void {
  const node = chosen;
  el.plate.hidden = !node || !forest;
  if (!node || !forest) return;
  const path = forest.path(node);
  el.plateName.textContent = node.name;
  el.plateKind.textContent = match(node, {
    folder: ({ totals, link, depthLimited, error }) =>
      error ? `Folder that could not be read: ${error.toLowerCase()}`
      : depthLimited ? 'Folder, not opened because of the depth limit'
      : link && !link.followed ? 'Link to a folder'
      : `Folder with ${plural(totals.files, 'file')} and ${plural(totals.folders, 'folder')}`,
    file: ({ name, link }) => `${extensionOf(name).slice(1).toUpperCase() || 'Plain'} file${link ? ', reached by a link' : ''}`,
    error: ({ reason }) => reason,
    excluded: () => 'Folder left out of this scan',
  });
  const facts = match<[string, string][]>(node, {
    folder: ({ totals, link }) => [
      ...(forest!.options.sizes && totals.files ? [['Size', formatSize(totals.size)] as [string, string]] : []),
      ...(totals.newest ? [['Newest file', formatDate(totals.newest)] as [string, string]] : []),
      ...(link ? [['Links to', link.target] as [string, string]] : []),
    ],
    file: ({ size, modified, link }) => [
      ...(size === null ? [] : [['Size', formatSize(size)] as [string, string]]),
      ...(modified ? [['Changed', formatDate(modified)] as [string, string]] : []),
      ...(link ? [['Links to', link.target] as [string, string]] : []),
    ],
    error: ({ target }) => (target ? [['Links to', target]] : []),
    excluded: () => [],
  });
  el.plateFacts.replaceChildren(...[...facts, ['Path', path] as const].flatMap(([term, value]) => [
    make('dt', { textContent: term }), make('dd', { textContent: value }),
  ]));

  const action = (textContent: string, onclick: () => void, main = false): HTMLButtonElement =>
    make('button', { type: 'button', textContent, onclick, className: main ? 'main' : '' });
  const actions = [
    action('Copy path', () => void copy(path, 'Path copied')),
    action('Copy line', () => void copy(lineFor(node), 'Line copied')),
  ];
  if (node.kind === 'folder' && node.children.length && node !== shown) {
    actions.unshift(action('Show only this', () => show(node), true));
  }
  if (node.kind === 'folder' && !node.link) actions.push(action('Leave out', () => leaveOut(node)));
  if (node.kind === 'excluded') actions.unshift(action('Include it', () => includeAgain(node), true));
  el.plateActions.replaceChildren(...actions);
}

function renderLegend(): void {
  el.byAge.setAttribute('aria-checked', String(colorMode === 'age'));
  el.byType.setAttribute('aria-checked', String(colorMode === 'type'));
  el.swatches.replaceChildren(...legend(colorMode, now).map(({ label, color, holds }, index) => {
    const active = spotlight.by === 'legend' && spotlight.index === index;
    const swatch = make('i');
    swatch.style.background = cssColor(color);
    return make('button', {
      type: 'button', aria: { pressed: String(active) },
      onclick: () => {
        chosen = null;
        clearSearch();
        spotlight = active || !forest ? { by: 'nothing' }
          : { by: 'legend', index, set: new Set(forest.nodes.filter((node) => node.kind === 'file' && holds(node))) };
        if (spotlight.by === 'legend') say(`${plural(spotlight.set.size, 'file')}: ${label.toLowerCase()}`);
        renderPlate();
        outline.choose(null);
        renderLegend();
        scene?.paint();
      },
    }, swatch, label);
  }));
}

let quiet = 0;
function say(message: string, seconds = 3): void {
  el.status.textContent = message;
  el.status.hidden = false;
  clearTimeout(quiet);
  quiet = window.setTimeout(() => { el.status.hidden = true; }, seconds * 1000);
}

async function copy(text: string, done: string): Promise<void> {
  say(await copyText(text) ? done : 'Your browser blocked copying. Select the text and copy it instead.');
}

function openSheet(name: Sheet | null): void {
  if (popped && name === 'outline') {
    popped.focus();
    return;
  }
  sheet = name;
  for (const [key, button] of Object.entries(SHEETS) as [Sheet, HTMLButtonElement][]) {
    if (key !== 'outline' || !popped) el[key].hidden = key !== name;
    button.setAttribute('aria-expanded', String(key === name));
  }
  if (name && phone.matches) {
    openFind(false);
    if (chosen) choose(null);
  }
  el.legend.hidden = phone.matches && name !== null;
  if (name === 'outline') outline.refresh();
  if (name === 'scan' && !phone.matches && engine) el.folder.focus();
  measure();
}

/** Tell the scene which edges are covered, so the tree stands in the open part. */
function measure(): void {
  const width = innerWidth, height = innerHeight;
  const insets: Insets = phone.matches
    ? {
        left: 0, right: 0, top: el.board.getBoundingClientRect().bottom,
        bottom: height - Math.min(...[el.plate, el.legend, el.tools].filter((board) => !board.hidden)
          .map((board) => board.getBoundingClientRect().top)),
      }
    : {
        top: 0, bottom: 74, left: width > 1000 ? Math.min(160, el.board.getBoundingClientRect().right * 0.35) : 0,
        right: sheet ? width - el[sheet].getBoundingClientRect().left : 0,
      };
  scene?.setInsets(insets);
}

// ---------------------------------------------------------------- hanging labels

function hangTags(): void {
  const tree = scene?.tree;
  if (!tree) return;
  tags = tree.folder.children
    .filter((node) => tree.limbOf.has(node))
    .sort((a, b) => weight(b) - weight(a))
    .slice(0, phone.matches ? 5 : 12)
    .map((node) => {
      const element = make('button', {
        type: 'button', className: 'tag', textContent: node.name,
        onclick: () => choose(node, 'tree'),
        ondblclick: () => { if (node.kind === 'folder') show(node); },
      });
      element.style.visibility = 'hidden';
      return { node, element };
    });
  el.tags.replaceChildren(...tags.map((tag) => tag.element));
}
const weight = (node: TreeNode): number => (node.kind === 'folder' ? node.totals.files + 1 : 0.5);

const labelSizes = new WeakMap<Element, { width: number; height: number }>();
function placeTags(): void {
  if (!tags.length || !scene) return;
  if (!scene.standing) {
    for (const { element } of tags) element.style.visibility = 'hidden';
    return;
  }
  const blocked = [el.board, el.tools, el.find, el.plate, el.legend, el.progress, el.status, el.scan, el.outline, el.export]
    .filter((board) => !board.hidden && board.isConnected && board.ownerDocument === document)
    .map((board) => board.getBoundingClientRect());
  const taken: { left: number; top: number; right: number; bottom: number }[] = [...blocked];
  for (const { node, element } of tags) {
    let size = labelSizes.get(element);
    if (!size?.width) labelSizes.set(element, (size = { width: element.offsetWidth, height: element.offsetHeight }));
    const place = scene.placeOf(node);
    const at = place && scene.toScreen(place);
    if (!at) {
      element.style.visibility = 'hidden';
      continue;
    }
    const left = Math.round(at.x - size.width / 2), top = Math.round(at.y - size.height / 2);
    const box = { left: left - 4, top: top - 3, right: left + size.width + 4, bottom: top + size.height + 3 };
    const clear = box.left > 0 && box.right < innerWidth && box.top > 0 && box.bottom < innerHeight
      && taken.every((other) => box.right < other.left || box.left > other.right || box.bottom < other.top || box.top > other.bottom);
    element.style.visibility = clear ? 'visible' : 'hidden';
    element.style.transform = `translate(${left}px, ${top}px)`;
    if (clear) taken.push(box);
  }
}

// ---------------------------------------------------------------- search

function search(): void {
  const query = el.query.value.trim().toLowerCase();
  const nodes = query && forest ? forest.nodes.filter((node) => node.parent && node.name.toLowerCase().includes(query)) : [];
  if (query) {
    chosen = null;
    renderPlate();
    spotlight = nodes.length ? { by: 'search', matches: nodes, set: new Set(nodes), at: -1 } : { by: 'nothing' };
  } else if (spotlight.by === 'search') spotlight = { by: 'nothing' };
  outline.setMatches(new Set(nodes));
  el.found.textContent = !query ? '' : nodes.length ? count(nodes.length) : 'None';
  el.previous.disabled = el.nextMatch.disabled = !nodes.length;
  renderLegend();
  scene?.paint();
}

function step(by: 1 | -1): void {
  if (spotlight.by !== 'search') search();
  if (spotlight.by !== 'search') return;
  const { matches } = spotlight;
  const at = spotlight.at < 0 && by < 0 ? matches.length - 1 : (spotlight.at + by + matches.length) % matches.length;
  spotlight = { ...spotlight, at };
  const node = matches[at]!;
  if (shown && !isInside(node, shown)) {
    // Outside the part being shown, so go back to the whole tree
    show(forest!.root, true);
  }
  choose(node, 'search');
  el.found.textContent = `${count(at + 1)} of ${count(matches.length)}`;
}

function clearSearch(): void {
  if (!el.query.value && spotlight.by !== 'search') return;
  el.query.value = '';
  el.found.textContent = '';
  el.previous.disabled = el.nextMatch.disabled = true;
  outline.setMatches(new Set());
  if (spotlight.by === 'search') spotlight = { by: 'nothing' };
}

function openFind(open: boolean): void {
  el.find.classList.toggle('open', open);
  el.openFind.setAttribute('aria-expanded', String(open));
  if (open) {
    if (phone.matches) openSheet(null);
    el.query.focus();
    el.query.select();
  }
}

// ---------------------------------------------------------------- scanning

function renderExclusions(): void {
  el.exclusions.replaceChildren(...exclusions.map((folder) => make('button', {
    type: 'button', textContent: folder, aria: { label: `Stop leaving out ${folder}` },
    onclick: () => {
      exclusions = exclusions.filter((other) => other !== folder);
      renderExclusions();
    },
  })));
}

function addExclusion(folder: string): void {
  const name = folder.trim();
  if (name && !exclusions.includes(name)) exclusions = [...exclusions, name];
  el.exclusion.value = '';
  renderExclusions();
}

/** A folder's place inside the scan, such as website/dist. */
const insidePath = (node: TreeNode): string => lineage(node).slice(1).map((step) => step.name).join(forest?.sep ?? '/');

function leaveOut(node: FolderNode): void {
  addExclusion(insidePath(node));
  void scan();
}

function includeAgain(node: TreeNode): void {
  const path = insidePath(node);
  const fold = (text: string): string => text.replaceAll('\\', '/').toLowerCase();
  exclusions = exclusions.filter((folder) =>
    ![fold(node.name), fold(path), fold(forest!.path(node))].includes(fold(folder).replace(/\/+$/, '')));
  renderExclusions();
  void scan();
}

function readOptions(): ScanOptions | string {
  if (el.exclusion.value.trim()) addExclusion(el.exclusion.value);
  const root = source.id === 'engine' ? el.folder.value.trim() : rootName;
  if (!root) return 'Choose a folder to scan.';
  if (!el.depth.checkValidity() || !el.depth.value) return 'Levels deep must be a whole number from 1 to 50.';
  if (!el.most.checkValidity() || !el.most.value) return 'Most files must be a whole number, or 0 for no limit.';
  return {
    root,
    exclusions,
    extensions: el.extensions.value.split(',').map((ext) => ext.trim().replace(/^\*+/, '')).filter(Boolean)
      .map((ext) => (ext.startsWith('.') ? ext : `.${ext}`)),
    hidden: el.hidden.checked,
    sizes: el.sizes.checked,
    links: el.links.checked,
    depth: Number(el.depth.value),
    files: Number(el.most.value),
  };
}
let rootName = SAMPLE_NAME;

function problem(message: string | null): void {
  el.scanProblem.hidden = message === null;
  el.scanProblem.textContent = message ?? '';
}

async function scan(quietly = false): Promise<void> {
  if (running) return;
  const options = readOptions();
  if (typeof options === 'string') {
    openSheet('scan');
    problem(options);
    return;
  }
  problem(null);
  running = new AbortController();
  el.startScan.disabled = true;
  // Quick scans finish before the progress board is worth showing
  const showProgress = window.setTimeout(() => {
    el.progress.hidden = false;
    el.legend.hidden = true;
    if (phone.matches) openSheet(null);
  }, 350);
  el.rings.replaceChildren();
  el.progressText.textContent = 'Starting…';
  try {
    const result = await collect(source, options, running.signal, ({ total_files, total_folders }) => {
      el.progressText.textContent = `${plural(total_files, 'file')}, ${plural(total_folders, 'folder')}`;
      drawRings(total_files);
    });
    forest = result;
    now = Date.now() / 1000;
    clearSearch();
    outline.show(result.root, result.nodes.length);
    if (!quietly && (phone.matches || sheet === 'scan')) openSheet(null);
    show(result.root);
    renderLegend();
    if (!quietly) say(result.summary.stopped ? 'Scan stopped' : result.root.children.length ? 'Scan finished' : 'Nothing in that folder matches');
  } catch (error) {
    openSheet('scan');
    problem(error instanceof Error ? error.message : String(error));
  } finally {
    clearTimeout(showProgress);
    running = null;
    el.startScan.disabled = false;
    el.progress.hidden = true;
    el.legend.hidden = phone.matches && sheet !== null;
    measure();
  }
}

/** The scan's progress, as the rings of a felled trunk: more files, more rings. */
function drawRings(files: number): void {
  const wanted = clamp(Math.round(Math.log2(files + 1) * 1.3), 1, 22);
  while (el.rings.childElementCount < wanted) {
    const ring = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    ring.setAttribute('r', String(2 + el.rings.childElementCount * 2.1));
    el.rings.append(ring);
  }
}

async function browseTo(path: string): Promise<void> {
  if (!engine) return;
  try {
    const listing = await engine.folders(path);
    el.folder.value = listing.path;
    problem(null);
    const { parent } = listing;
    const sep = listing.path.includes('\\') ? '\\' : '/';
    const join = (name: string): string => (listing.path.endsWith(sep) ? listing.path + name : listing.path + sep + name);
    el.folders.replaceChildren(
      ...(parent === null ? [] : [make('button', { type: 'button', className: 'up', textContent: 'Up one level', onclick: () => void browseTo(parent) })]),
      ...listing.folders.map((name) => make('button', { type: 'button', textContent: name, onclick: () => void browseTo(join(name)) })),
      ...(listing.folders.length ? [] : [make('p', { textContent: 'No folders inside this one.' })]),
    );
    el.folders.scrollTop = 0;
  } catch (error) {
    problem(error instanceof Error ? error.message : String(error));
  }
}

function useBrowserFiles(files: readonly (readonly [string, File])[]): void {
  if (!files.length) {
    openSheet('scan');
    problem('That folder has no files your browser can read.');
    return;
  }
  const { name, source: chosenSource } = MemorySource.fromFiles(files);
  source = chosenSource;
  rootName = name;
  void scan();
}

/** Read a dropped folder, including the folders inside it. */
async function readDrop(items: readonly FileSystemEntry[]): Promise<(readonly [string, File])[]> {
  const files: (readonly [string, File])[] = [];
  const visit = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File | null>((resolve) => (entry as FileSystemFileEntry).file(resolve, () => resolve(null)));
      if (file) files.push([entry.fullPath, file]);
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    while (true) {
      const batch = await new Promise<FileSystemEntry[]>((resolve) => reader.readEntries(resolve, () => resolve([])));
      if (!batch.length) return;
      for (const child of batch) await visit(child);
    }
  };
  for (const item of items) await visit(item);
  return files;
}

// ---------------------------------------------------------------- exports

async function save(format: ExportFormat): Promise<void> {
  if (!forest) return;
  const { text, type, extension } = buildExport(forest, format);
  const data = new Blob([text], { type: `${type};charset=utf-8` });
  const filename = `${forest.root.name.replace(/[^\p{L}\p{N} ._-]+/gu, '') || 'folder'}.${extension}`;
  if (window.claude) {
    try {
      const downloads = await window.claude.use('downloads');
      if (!downloads) throw new Error('unavailable');
      await downloads.save({ filename, data });
      say(`Saved ${filename}`);
    } catch {
      say('Saving is not available here. Use Copy as text instead.', 5);
    }
    return;
  }
  const link = make('a', { href: URL.createObjectURL(data), download: filename });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  say(`Saved ${filename}`);
}

// ---------------------------------------------------------------- the outline in its own window

function popOut(): void {
  const child = open('', 'treeviewer-outline', 'width=560,height=820');
  if (!child) {
    say('Your browser blocked the new window. Allow pop-ups for this page, then try again.', 5);
    return;
  }
  child.document.title = 'TreeViewer outline';
  child.document.documentElement.dataset['sky'] = document.documentElement.dataset['sky'] ?? 'day';
  child.document.head.append(Object.assign(child.document.createElement('link'), { rel: 'stylesheet', href: new URL('style.css', location.href).href }));
  child.document.body.className = 'popped';
  openSheet(null);
  popped = child;
  el.outline.hidden = false;
  el.popOut.textContent = 'Put back';
  child.document.body.replaceChildren(el.outline);
  child.addEventListener('resize', () => outline.refresh());
  setTimeout(() => outline.refresh(), 150);
  const back = (): void => {
    if (!popped) return;
    popped = null;
    el.popOut.textContent = 'Pop out';
    el.frame.insertBefore(el.outline, el.export);
    openSheet('outline');
  };
  child.addEventListener('pagehide', back);
  addEventListener('pagehide', () => child.close(), { once: true });
}

// ---------------------------------------------------------------- day and night

function setNight(night: boolean, instantly = false): void {
  document.documentElement.dataset['sky'] = night ? 'night' : 'day';
  if (popped) popped.document.documentElement.dataset['sky'] = night ? 'night' : 'day';
  el.night.setAttribute('aria-pressed', String(night));
  scene?.setNight(night, instantly);
}
function preferredNight(): boolean {
  const saved = remember.get('treeviewer-sky');
  if (saved) return saved === 'night';
  const { theme } = document.documentElement.dataset;
  return theme ? theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
}

/** The secret from the address bar. Kept for reloads, and cleared from view. */
function takeToken(): string | null {
  const fromAddress = /^#([\w-]{30,})$/.exec(location.hash)?.[1];
  if (fromAddress) {
    history.replaceState(null, '', location.pathname);
    try { sessionStorage.setItem('treeviewer-token', fromAddress); } catch { /* a reload will need the address again */ }
    return fromAddress;
  }
  try { return sessionStorage.getItem('treeviewer-token'); } catch { return null; }
}

// ---------------------------------------------------------------- listening

function listen(): void {
  // The tree: a short press picks, a longer drag moves around
  let press: { x: number; y: number; time: number; moved: boolean } | null = null;
  let tapped: { node: TreeNode; time: number } | null = null;
  el.view.addEventListener('pointerdown', ({ clientX: x, clientY: y, isPrimary }) => {
    press = isPrimary ? { x, y, time: performance.now(), moved: false } : null;
    el.tip.hidden = true;
  });
  el.view.addEventListener('pointermove', (event) => {
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 6) press.moved = true;
    if (event.pointerType !== 'mouse' || event.buttons || !scene) return;
    const node = scene.pick(event.clientX, event.clientY, 5);
    el.view.classList.toggle('over', node !== null);
    el.tip.hidden = !node;
    if (!node) return;
    const detail = node.kind === 'file' && node.size !== null ? formatSize(node.size)
      : node.kind === 'folder' ? plural(node.totals.files, 'file') : '';
    el.tip.replaceChildren(node.name, ...(detail ? [make('span', { textContent: detail })] : []));
    const left = Math.min(event.clientX + 16, innerWidth - el.tip.offsetWidth - 8);
    el.tip.style.transform = `translate(${left}px, ${Math.min(event.clientY + 18, innerHeight - 40)}px)`;
  });
  el.view.addEventListener('pointerleave', () => { el.tip.hidden = true; });
  el.view.addEventListener('pointerup', (event) => {
    const released = press;
    press = null;
    if (!released || released.moved || !scene || event.button > 0) return;
    const node = scene.pick(event.clientX, event.clientY, event.pointerType === 'mouse' ? 5 : 16);
    const again = node && tapped?.node === node && performance.now() - tapped.time < 420;
    tapped = node ? { node, time: performance.now() } : null;
    if (again) {
      const folder = node.kind === 'folder' ? node : node.parent;
      if (folder && folder !== shown) show(folder);
      return;
    }
    if (sheet === 'scan' || sheet === 'export') openSheet(null);
    choose(node === shown ? null : node, 'tree');
  });
  el.view.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    const node = scene?.pick(event.clientX, event.clientY, 6);
    if (node && node !== shown) choose(node, 'tree');
  });

  for (const [name, button] of Object.entries(SHEETS) as [Sheet, HTMLButtonElement][]) {
    button.addEventListener('click', () => openSheet(sheet === name ? null : name));
  }
  el.openFind.addEventListener('click', () => openFind(!el.find.classList.contains('open')));
  el.night.addEventListener('click', () => {
    const night = document.documentElement.dataset['sky'] !== 'night';
    remember.set('treeviewer-sky', night ? 'night' : 'day');
    setNight(night);
  });
  el.closePlate.addEventListener('click', () => choose(null));

  el.query.addEventListener('input', search);
  el.find.addEventListener('submit', (event) => { event.preventDefault(); step(1); });
  el.previous.addEventListener('click', () => step(-1));
  el.query.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.shiftKey) { event.preventDefault(); step(-1); }
  });

  el.scanForm.addEventListener('submit', (event) => {
    event.preventDefault();
    if (engine) source = engine;
    void scan();
  });
  el.stop.addEventListener('click', () => running?.abort());
  el.addExclusion.addEventListener('click', () => addExclusion(el.exclusion.value));
  el.exclusion.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    addExclusion(el.exclusion.value);
  });
  el.most.addEventListener('input', () => {
    const most = Number(el.most.value);
    el.mostHint.textContent = most > 0 ? `The scan will stop at ${plural(most, 'file')}, so results may be incomplete.` : '0 means no limit.';
  });
  el.browse.addEventListener('click', () => {
    el.picker.hidden = !el.picker.hidden;
    el.browse.setAttribute('aria-expanded', String(!el.picker.hidden));
    if (!el.picker.hidden) void browseTo(el.folder.value.trim());
  });

  el.files.addEventListener('change', () => {
    useBrowserFiles([...(el.files.files ?? [])].map((file) => [file.webkitRelativePath || file.name, file] as const));
    el.files.value = '';
  });
  if (!engine) {
    addEventListener('dragover', (event) => event.preventDefault());
    addEventListener('drop', (event) => {
      event.preventDefault();
      const entries = [...(event.dataTransfer?.items ?? [])].map((item) => item.webkitGetAsEntry()).filter((entry) => entry !== null);
      if (entries.length) void readDrop(entries).then(useBrowserFiles);
    });
  }

  let folded = false;
  el.fold.addEventListener('click', () => {
    folded = !folded;
    el.fold.textContent = folded ? 'Open all' : 'Close all';
    outline.foldAll(folded);
  });
  el.popOut.addEventListener('click', () => (popped ? popped.close() : popOut()));

  for (const button of el.export.querySelectorAll<HTMLButtonElement>('[data-format]')) {
    button.addEventListener('click', () => void save(button.dataset['format'] as ExportFormat));
  }
  el.copyTree.addEventListener('click', () => {
    if (forest) void copy([`${forest.root.name}/`, ...treeLines(forest.root)].join('\n'), 'Tree copied');
  });

  const setMode = (mode: ColorMode): void => {
    colorMode = mode;
    if (spotlight.by === 'legend') spotlight = { by: 'nothing' };
    renderLegend();
    outline.refresh();
    scene?.paint();
  };
  el.byAge.addEventListener('click', () => setMode('age'));
  el.byType.addEventListener('click', () => setMode('type'));

  addEventListener('resize', () => { measure(); scene?.home(); });
  addEventListener('keydown', onKey);
}

function onKey(event: KeyboardEvent): void {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === 'Escape') {
    if (el.query.value) { clearSearch(); choose(null); }
    else if (el.find.classList.contains('open')) openFind(false);
    else if (chosen) choose(null);
    else if (sheet) openSheet(null);
    else scene?.home();
    return;
  }
  if ((event.target as Element).matches?.('input')) return;
  const keys: Record<string, () => void> = {
    '/': () => openFind(true),
    s: () => openSheet(sheet === 'scan' ? null : 'scan'),
    o: () => openSheet(sheet === 'outline' ? null : 'outline'),
    e: () => openSheet(sheet === 'export' ? null : 'export'),
    n: () => el.night.click(),
    ArrowLeft: () => scene?.orbit(0.12, 0),
    ArrowRight: () => scene?.orbit(-0.12, 0),
    ArrowUp: () => scene?.orbit(0, 0.07),
    ArrowDown: () => scene?.orbit(0, -0.07),
    '+': () => scene?.zoom(0.85),
    '=': () => scene?.zoom(0.85),
    '-': () => scene?.zoom(1.18),
    Backspace: () => { if (shown?.parent) show(shown.parent); },
  };
  const action = keys[event.key];
  if (!action) return;
  event.preventDefault();
  action();
}

// ---------------------------------------------------------------- start

async function start(): Promise<void> {
  setNight(preferredNight(), true);
  new MutationObserver(() => { if (!remember.get('treeviewer-sky')) setNight(preferredNight()); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  listen();
  el.engineFolder.hidden = !engine;
  el.browserFolder.hidden = Boolean(engine);
  el.popOut.hidden = !engine;
  el.links.disabled = !engine;
  if (!engine) {
    el.files.webkitdirectory = true;
  }
  // The sample leaves one folder out, to show what that looks like
  exclusions = ['node_modules'];
  await scan(true);
  if (engine) exclusions = [];
  renderExclusions();
  if (!engine) {
    say(`Drag to walk around. ${matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Click'} a limb or leaf to read about it.`, 7);
    return;
  }
  try {
    const { folder, places } = await engine.start();
    el.places.replaceChildren(...places.map(([name, path]) =>
      make('button', { type: 'button', textContent: name, onclick: () => void browseTo(path) })));
    el.folder.value = folder;
    openSheet('scan');
  } catch (error) {
    openSheet('scan');
    problem(error instanceof Error ? error.message : String(error));
  }
}

Object.assign(window, { treeviewer: { scene, show, get forest() { return forest; } } });
void start();
