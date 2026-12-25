/** The folder as a scrolling list. Only the rows in sight exist on the page. */

import { cssColor, make } from './dom';
import { count, formatSize } from './format';
import type { FolderNode, TreeNode } from './model';

export interface OutlineEvents {
  color(node: TreeNode): readonly [number, number, number];
  choose(node: TreeNode): void;
  open(folder: FolderNode): void;
}

export class Outline {
  private rows: { node: TreeNode; depth: number }[] = [];
  private place = new Map<TreeNode, number>();
  private readonly closed = new Set<TreeNode>();
  private readonly sheet = make('div', { className: 'rows' });
  private root: FolderNode | null = null;
  private chosen: TreeNode | null = null;
  private matches: ReadonlySet<TreeNode> = new Set();
  private rowHeight = 30;
  private drawn = '';

  constructor(private readonly list: HTMLElement, private readonly events: OutlineEvents) {
    list.append(this.sheet);
    list.addEventListener('scroll', () => this.draw(), { passive: true });
    list.addEventListener('click', (event) => this.onClick(event));
    list.addEventListener('dblclick', (event) => {
      const node = this.nodeAt(event);
      if (node?.kind === 'folder') this.events.open(node);
    });
    list.addEventListener('contextmenu', (event) => {
      const node = this.nodeAt(event);
      if (!node) return;
      event.preventDefault();
      this.events.choose(node);
    });
    list.addEventListener('keydown', (event) => this.onKey(event));
    new ResizeObserver(() => this.refresh()).observe(list);
  }

  show(root: FolderNode, items: number): void {
    this.root = root;
    this.closed.clear();
    if (items > 300_000) for (const child of root.children) this.closed.add(child);
    this.chosen = null;
    this.list.scrollTop = 0;
    this.layOut();
  }

  /** Close or open every folder at once. */
  foldAll(fold: boolean): void {
    this.closed.clear();
    const visit = (folder: FolderNode): void => {
      for (const child of folder.children) {
        if (child.kind !== 'folder') continue;
        this.closed.add(child);
        visit(child);
      }
    };
    if (fold && this.root) visit(this.root);
    this.layOut();
  }

  setMatches(matches: ReadonlySet<TreeNode>): void {
    this.matches = matches;
    this.refresh();
  }

  choose(node: TreeNode | null): void {
    this.chosen = node;
    if (node) {
      // Open the folders above it, then bring it into view
      let hidden = false;
      for (let up = node.parent; up; up = up.parent) hidden = this.closed.delete(up) || hidden;
      if (hidden) this.layOut();
      const at = this.place.get(node);
      if (at !== undefined) {
        const top = at * this.rowHeight;
        const { scrollTop, clientHeight } = this.list;
        if (top < scrollTop + this.rowHeight || top > scrollTop + clientHeight - this.rowHeight * 2) {
          this.list.scrollTop = top - clientHeight / 2;
        }
      }
    }
    this.refresh();
  }

  refresh(): void {
    this.drawn = '';
    this.draw();
  }

  private layOut(): void {
    this.rows = [];
    this.place = new Map();
    const visit = (folder: FolderNode, depth: number): void => {
      for (const node of folder.children) {
        this.place.set(node, this.rows.length);
        this.rows.push({ node, depth });
        if (node.kind === 'folder' && !this.closed.has(node)) visit(node, depth + 1);
      }
    };
    if (this.root) visit(this.root, 0);
    this.refresh();
  }

  private draw(): void {
    const { list, rows } = this;
    if (!list.clientHeight) return;
    this.rowHeight = parseFloat(getComputedStyle(list).getPropertyValue('--row')) || 30;
    const first = Math.max(0, Math.floor(list.scrollTop / this.rowHeight) - 6);
    const last = Math.min(rows.length, first + Math.ceil(list.clientHeight / this.rowHeight) + 12);
    const key = `${first}-${last}`;
    if (key === this.drawn) return;
    this.drawn = key;
    this.sheet.style.height = `${rows.length * this.rowHeight}px`;
    this.sheet.replaceChildren(...rows.slice(first, last).map(({ node, depth }, i) => this.row(node, depth, first + i)));
    const active = this.chosen && this.place.get(this.chosen);
    if (typeof active === 'number' && active >= first && active < last) list.setAttribute('aria-activedescendant', `row-${active}`);
    else list.removeAttribute('aria-activedescendant');
  }

  private row(node: TreeNode, depth: number, index: number): HTMLElement {
    const folder = node.kind === 'folder' && node.children.length > 0;
    const open = folder && !this.closed.has(node);
    const twist = make('span', { className: folder ? 'twist' : 'twist none' });
    const mark = make('span', { className: `mark ${node.kind}` });
    if (node.kind === 'file' || (node.kind === 'folder' && node.link)) mark.style.background = cssColor(this.events.color(node));
    const note = node.kind === 'folder'
      ? node.error ?? (node.depthLimited ? 'not opened' : node.link && !node.link.followed ? 'link' : `${count(node.totals.files)}`)
      : node.kind === 'file' ? (node.size === null ? '' : formatSize(node.size))
      : node.kind === 'error' ? node.reason : 'left out';
    const row = make('div', {
      id: `row-${index}`,
      className: `row ${node.kind}${node === this.chosen ? ' chosen' : ''}${this.matches.has(node) ? ' match' : ''}`,
      title: node.name,
      aria: {
        role: 'treeitem', level: String(depth + 1), selected: String(node === this.chosen),
        ...(folder ? { expanded: String(open) } : {}),
      },
    }, twist, mark, make('span', { className: 'name', textContent: node.name }), make('span', { className: 'note', textContent: note }));
    row.dataset['index'] = String(index);
    row.style.setProperty('--depth', String(depth));
    row.style.transform = `translateY(${index * this.rowHeight}px)`;
    return row;
  }

  private nodeAt(event: Event): TreeNode | null {
    const row = (event.target as Element).closest<HTMLElement>('.row');
    return row ? this.rows[Number(row.dataset['index'])]?.node ?? null : null;
  }

  private onClick(event: MouseEvent): void {
    const node = this.nodeAt(event);
    if (!node) return;
    if ((event.target as Element).classList.contains('twist') && node.kind === 'folder') this.toggle(node);
    else this.events.choose(node);
  }

  private toggle(node: TreeNode): void {
    if (!this.closed.delete(node)) this.closed.add(node);
    this.layOut();
  }

  private onKey(event: KeyboardEvent): void {
    const at = this.chosen ? this.place.get(this.chosen) ?? -1 : -1;
    const node = this.rows[at]?.node;
    const page = Math.floor(this.list.clientHeight / this.rowHeight) - 1;
    const go = (index: number): void => {
      const next = this.rows[Math.max(0, Math.min(this.rows.length - 1, index))];
      if (next) this.events.choose(next.node);
    };
    const keys: Record<string, () => void> = {
      ArrowDown: () => go(at + 1),
      ArrowUp: () => go(at - 1),
      PageDown: () => go(at + page),
      PageUp: () => go(at - page),
      Home: () => go(0),
      End: () => go(this.rows.length - 1),
      ArrowRight: () => {
        if (node?.kind === 'folder' && this.closed.has(node)) this.toggle(node);
        else go(at + 1);
      },
      ArrowLeft: () => {
        if (node?.kind === 'folder' && node.children.length && !this.closed.has(node)) this.toggle(node);
        else if (node?.parent && this.place.has(node.parent)) this.events.choose(node.parent);
      },
      Enter: () => { if (node?.kind === 'folder') this.events.open(node); },
    };
    const action = keys[event.key];
    if (!action || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    action();
  }
}
