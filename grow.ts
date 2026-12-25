/**
 * Turns a folder into the skeleton of a tree.
 *
 * - One stem runs from the ground to the top. The folder you are looking at is
 *   its base. Where one subfolder outweighs the rest, that subfolder carries
 *   the same stem on upward, so there is never a join.
 * - The other subfolders, and the folder's own files, are limbs around it.
 * - Thickness follows Leonardo's rule: a stem's cross-section is about the sum
 *   of everything it still has to feed, so it thins as each limb leaves.
 * - Limbs leave the wood at the golden angle, as real ones do.
 * - The age of the files sets the habit: a sapling is a thin narrow whip, a
 *   young tree is tall and pointed, an old one is massive, broad and gnarled.
 * - A file is a spur, the short shoot that ginkgo leaves grow from. In a small
 *   folder each file gets several, side by side, so the crown still fills out.
 */

import type { TreeAge } from './age';
import {
  add, clamp, lean, length, mix, mix3, randomFrom, scale, sidesOf, smooth, sub, TAU, unit, type Random, type Vec3,
} from './math';
import type { FileNode, FolderNode, TreeNode } from './model';
import { mound } from './shaders';

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const SPURS_PER_TWIG = 7;
const BUNDLE = 24;
/** Leonardo's exponent. Real trees measure between 1.8 and 2.4. */
const LEONARDO = 1 / 2.3;
/** How much of a limb's remaining reach its leading branch takes over. */
const LEAD = 0.64;

export type Wood = 'live' | 'dead' | 'cut' | 'root' | 'post';

export interface Limb {
  /** What you get when you click it. */
  readonly node: TreeNode;
  readonly wood: Wood;
  readonly points: readonly Vec3[];
  readonly radii: readonly number[];
  /** The limb this one carries on from, as one unbroken piece of wood. */
  readonly continues: Limb | null;
  /** How deep its start is buried in the wood it leaves. */
  readonly inside: number;
  /** When it starts to grow and how long it takes, where 1 is the full animation. */
  birth: number;
  span: number;
  readonly depth: number;
  readonly seed: number;
}

export interface Spur {
  readonly node: TreeNode;
  readonly at: Vec3;
  readonly out: Vec3;
  birth: number;
}

export interface Grown {
  readonly folder: FolderNode;
  readonly age: TreeAge;
  readonly limbs: readonly Limb[];
  readonly spurs: readonly Spur[];
  readonly leavesPerSpur: number;
  readonly leafSize: number;
  /** How far a spur's leaves spread around it. */
  readonly cloud: number;
  readonly center: Vec3;
  readonly radius: number;
  /** How far the crown reaches sideways. */
  readonly spread: number;
  readonly height: number;
  /** 1 for a middling tree. Everything small is measured against this. */
  readonly scale: number;
  readonly trunkRadius: number;
  /** Files with a leaf of their own. Very big folders have more than can be drawn. */
  readonly filesDrawn: number;
  /** Folders drawn with their own limb, or as one bundle of leaves. */
  readonly limbOf: ReadonlyMap<TreeNode, Limb>;
}

export interface Budget {
  readonly limbs: number;
  readonly spurs: number;
  readonly leaves: number;
}

/** How a tree of a certain age holds itself. */
interface Habit {
  readonly height: number;
  readonly trunk: number;
  readonly crown: number;
  /** Where the lowest limb leaves, as a share of the height. */
  readonly bole: number;
  readonly gnarl: number;
  readonly sag: number;
  readonly lowAngle: number;
  readonly highAngle: number;
}

function habitOf(maturity: number, mass: number): Habit {
  // A handful of files can't feed a giant, however old they are
  const fed = clamp(0.5 + 0.25 * Math.log10(1 + mass), 0.55, 1);
  const height = (2.7 + 16.3 * maturity ** 1.25) * fed;
  return {
    height,
    trunk: (0.045 + 1.42 * maturity ** 2.4) * fed,
    crown: height * mix(0.28, 0.60, smooth(0.15, 0.95, maturity)),
    bole: mix(0.24, 0.27, maturity),
    gnarl: mix(0.10, 0.27, maturity),
    sag: mix(0, 0.055, maturity),
    lowAngle: mix(0.80, 1.24, maturity),
    highAngle: mix(0.45, 0.62, maturity),
  };
}

/** The crown's outline: a narrow cone when young, a broad dome when old. */
function outline(up: number, maturity: number): number {
  const cone = 0.16 + 0.84 * (1 - up) ** 0.85;
  const dome = Math.sqrt(Math.max(0.16, 1 - ((up - 0.34) / 0.80) ** 2));
  return mix(cone, dome, smooth(0.2, 0.9, maturity));
}

type Attachment =
  | { readonly kind: 'folder'; readonly node: Exclude<TreeNode, FileNode>; readonly mass: number }
  | { readonly kind: 'spurs'; readonly folder: FolderNode; readonly nodes: readonly TreeNode[]; readonly mass: number };

/** Cut a list into runs of about the same length, keeping neighbours together. */
const split = <T>(list: readonly T[], runs: number): T[][] =>
  Array.from({ length: runs }, (_, i) => list.slice(Math.round((i * list.length) / runs), Math.round(((i + 1) * list.length) / runs)));

interface Place {
  readonly point: Vec3;
  readonly toward: Vec3;
  readonly radius: number;
}

export const grow = (folder: FolderNode, age: TreeAge, budget: Budget): Grown => new Grower(folder, age, budget).finish();

class Grower {
  private readonly limbs: Limb[] = [];
  private readonly spurs: Spur[] = [];
  private readonly limbOf = new Map<TreeNode, Limb>();
  private readonly opened = new Set<FolderNode>();
  private readonly mass = new Map<FolderNode, number>();
  private readonly parts = new Map<FolderNode, Attachment[]>();
  /** The most limbs each opened folder may show. */
  private readonly most = new Map<FolderNode, number>();
  /** The share of files that can be drawn, and how many spurs each one gets. */
  private readonly share: number;
  private readonly repeat: number;
  private readonly random: Random;
  private readonly habit: Habit;
  private readonly size: number;
  private filesDrawn = 0;

  constructor(private readonly folder: FolderNode, private readonly age: TreeAge, private readonly budget: Budget) {
    this.random = randomFrom(folder.name + folder.children.length);

    // Open folders level by level. When a level has more limbs than there is room
    // for, every folder on it gives up the same share, so no side grows bald.
    let room = budget.limbs;
    let wanted = 0;
    for (let level: FolderNode[] = [folder]; level.length;) {
      const inside = (next: FolderNode): number => next.children.reduce((sum, child) => sum + (child.kind === 'file' ? 0 : 1), 0);
      const share = Math.min(1, room / Math.max(1, level.reduce((sum, next) => sum + inside(next), 0)));
      const deeper: FolderNode[] = [];
      for (const next of level) {
        const limbs = inside(next);
        const tooFew = share < 0.5 && Math.floor(limbs * share) < 2;
        if (limbs && next !== folder && (tooFew || room < 1)) {
          wanted += Math.min(BUNDLE, next.totals.files);      // stays closed, as one bundle of leaves
          continue;
        }
        this.opened.add(next);
        this.most.set(next, Math.max(1, Math.floor(limbs * share)));
        wanted += next.children.length - limbs;
        const drawn = this.limbsIn(next);
        room -= drawn.length;
        for (const child of drawn) if (child.kind === 'folder') deeper.push(child);
      }
      level = deeper;
    }
    this.share = Math.min(1, budget.spurs / Math.max(1, wanted));
    this.repeat = clamp(Math.round(mix(70, 850, age.maturity) / Math.max(1, wanted)), 1, 18);

    this.weigh(folder);
    this.habit = habitOf(age.maturity, folder.totals.files + folder.totals.folders);
    this.size = this.habit.height / 12;
    this.growStem();
    this.growRoots();
    if (age.stage === 'sapling') this.addStake();
  }

  finish(): Grown {
    // Fit the whole of growing into the animation, leaving a moment for the last leaves
    const end = Math.max(0.01, this.limbs.reduce((most, limb) => Math.max(most, limb.birth + limb.span), 0));
    for (const limb of this.limbs) {
      limb.birth *= 0.86 / end;
      limb.span *= 0.86 / end;
    }
    for (const spur of this.spurs) spur.birth *= 0.86 / end;

    let low: Vec3 = [Infinity, Infinity, Infinity];
    let high: Vec3 = [-Infinity, -Infinity, -Infinity];
    const points = [...this.spurs.map((spur) => spur.at), ...this.limbs.filter((limb) => limb.wood !== 'root').map((limb) => limb.points.at(-1)!)];
    for (const p of points) {
      low = [Math.min(low[0], p[0]), Math.min(low[1], p[1]), Math.min(low[2], p[2])];
      high = [Math.max(high[0], p[0]), Math.max(high[1], p[1]), Math.max(high[2], p[2])];
    }
    const center = mix3(low, high, 0.5);
    const reaches = points.map((p) => Math.hypot(p[0] - center[0], p[2] - center[2])).sort((a, b) => b - a);
    const spread = Math.max(0.4 * this.size, reaches[Math.floor(reaches.length * 0.01)] ?? 0) + 0.3 * this.size;

    // Leaves keep about the same size on every tree, so there are as many as the crown needs
    const crown = 12 * spread * Math.max(spread, (high[1] - low[1]) / 2);
    const spurs = Math.max(1, this.spurs.length);
    const leavesPerSpur = clamp(Math.round(Math.min(this.budget.leaves, crown / 0.165 ** 2) / spurs), 1, 26);
    return {
      folder: this.folder,
      age: this.age,
      limbs: this.limbs,
      spurs: this.spurs,
      leavesPerSpur,
      leafSize: clamp(Math.sqrt(crown / (spurs * leavesPerSpur)), 0.075, 0.27),
      cloud: clamp(0.05 * spread + 0.05, 0.07, 0.46) * Math.min(1, 0.35 + leavesPerSpur / 9),
      center,
      radius: Math.max(0.6, length(sub(high, low)) / 2),
      spread,
      height: high[1] + 0.25 * this.size,
      scale: this.size,
      trunkRadius: this.habit.trunk,
      filesDrawn: this.filesDrawn,
      limbOf: this.limbOf,
    };
  }

  // ---- how heavy each folder is

  private filesOf(folder: FolderNode): FileNode[] {
    const files = folder.children.filter((child): child is FileNode => child.kind === 'file');
    if (this.share === 1 || !files.length) return files;
    // Too many to draw: keep an even sample, and at least one
    const keep = Math.max(1, Math.round(files.length * this.share));
    return Array.from({ length: keep }, (_, i) => files[Math.floor((i * files.length) / keep)]!);
  }

  /** Subfolders to draw. If a folder has more than it has room for, the biggest win. */
  private limbsIn(folder: FolderNode): Exclude<TreeNode, FileNode>[] {
    const inside = folder.children.filter((child) => child.kind !== 'file');
    const most = this.most.get(folder) ?? 0;
    if (inside.length <= most) return inside;
    const files = (node: TreeNode): number => (node.kind === 'folder' ? node.totals.files : 0);
    return inside.sort((a, b) => files(b) - files(a)).slice(0, most);
  }

  private bundleSize(folder: FolderNode): number {
    return Math.max(1, Math.ceil(Math.min(BUNDLE, folder.totals.files) * this.share));
  }

  private weigh(folder: FolderNode): number {
    let mass = 1.5;
    if (!this.opened.has(folder)) mass += this.bundleSize(folder) * this.repeat;
    else {
      mass += this.filesOf(folder).length * this.repeat;
      for (const child of this.limbsIn(folder)) mass += child.kind === 'folder' ? this.weigh(child) : 1;
    }
    this.mass.set(folder, mass);
    return mass;
  }

  /** What grows from a folder: its subfolders, and its own files in groups. Heaviest first. */
  private partsOf(folder: FolderNode, onStem = false): Attachment[] {
    const known = this.parts.get(folder);
    if (known) return known;
    const found: Attachment[] = [];
    let spurs: TreeNode[];
    if (this.opened.has(folder)) {
      for (const node of this.limbsIn(folder)) {
        found.push({ kind: 'folder', node, mass: node.kind === 'folder' ? this.mass.get(node)! : 1.6 });
      }
      const files = this.filesOf(folder);
      this.filesDrawn += files.length;
      spurs = files.flatMap((file) => Array.from({ length: this.repeat }, () => file));
    } else {
      const small = folder.link || folder.depthLimited;
      spurs = Array.from({ length: (small ? 2 : this.bundleSize(folder)) * this.repeat }, () => folder);
    }
    if (spurs.length) {
      // The stem has room for many small groups all round it. A limb takes a few.
      const most = onStem ? (found.length ? 10 : 18) : found.length ? clamp(Math.ceil(found.length * 0.6), 2, 9) : 5;
      const each = clamp(spurs.length / (onStem ? 9 : 4), 2, SPURS_PER_TWIG);
      const groups = clamp(Math.ceil(spurs.length / each), 1, most);
      for (const nodes of split(spurs, groups)) {
        found.push({ kind: 'spurs', folder, nodes, mass: nodes.length + 0.5 });
      }
    }
    found.sort((a, b) => b.mass - a.mass);
    this.parts.set(folder, found);
    return found;
  }

  private static canLead = (part: Attachment): boolean =>
    part.kind === 'spurs' || (part.node.kind === 'folder' && !part.node.error);

  /** The part that carries a limb on from its tip: the heaviest living one. */
  private leaderOf(parts: readonly Attachment[]): Attachment | null {
    return parts.find(Grower.canLead) ?? null;
  }

  /** How many times its own first length a part will reach, with all that leads on from it. */
  private reachOf(part: Attachment): number {
    if (part.kind === 'folder') {
      if (part.node.kind !== 'folder') return 1;
      const leader = this.leaderOf(this.partsOf(part.node));
      return leader ? 1 + LEAD * this.reachOf(leader) : 1;
    }
    let reach = 1;
    for (let n = part.nodes.length; n > SPURS_PER_TWIG; n /= clamp(Math.ceil(n / SPURS_PER_TWIG), 2, 5)) reach = 1 + LEAD * reach;
    return reach;
  }

  // ---- wood

  private addLimb(limb: Omit<Limb, 'seed' | 'continues' | 'inside'> & Partial<Pick<Limb, 'continues' | 'inside'>>): Limb {
    const whole: Limb = { ...limb, continues: limb.continues ?? null, inside: limb.inside ?? 0, seed: this.random() };
    this.limbs.push(whole);
    return whole;
  }

  /** A place part of the way along a line of points. */
  private static along(points: readonly Vec3[], radii: readonly number[], t: number): Place {
    const last = points.length - 1;
    const place = clamp(t, 0, 1) * last;
    const i = Math.min(last - 1, Math.floor(place));
    return {
      point: mix3(points[i]!, points[i + 1]!, place - i),
      toward: unit(sub(points[Math.min(last, i + 2)]!, points[Math.max(0, i - 1)]!)),
      radius: mix(radii[i]!, radii[i + 1]!, place - i),
    };
  }

  /** The one stem, from the ground to the top, and everything that leaves it. */
  private growStem(): void {
    const { habit, random, age } = this;
    interface Section { readonly node: FolderNode; readonly from: number; to: number }
    const sections: Section[] = [];
    const sides: { readonly part: Attachment; readonly at: number }[] = [];
    let top: Attachment | null = null;
    let node = this.folder;
    let from = 0;
    let low = habit.bole;

    const hang = (parts: readonly Attachment[], start: number, end: number): void => {
      parts.forEach((part, i) => sides.push({ part, at: mix(start, end, (i + 0.25 + random() * 0.5) / parts.length) }));
    };
    while (true) {
      const parts = this.partsOf(node, true);
      const total = parts.reduce((sum, part) => sum + part.mass, 0);
      const heir = parts.find((part): part is Attachment & { node: FolderNode } =>
        part.kind === 'folder' && part.node.kind === 'folder' && Grower.canLead(part));
      const share = heir ? heir.mass / total : 0;
      if (heir && low < 0.9 && (share > 0.34 || (parts.length < 7 && share > 0.2))) {
        // One subfolder carries the stem on. The rest leave just below it.
        const rest = parts.filter((part) => part !== heir);
        const to = low + (1 - low) * (rest.length ? clamp((1 - share) * 0.85, 0.07, 0.5) : 0.05);
        // Heavy ones may reach up beside the new leader, so the crown has no gaps
        const reach = rest[0] && rest[0].mass > heir!.mass * 0.4 ? mix(to, 1, 0.45) : to;
        hang(rest, low, reach);
        sections.push({ node, from, to });
        node = heir.node;
        from = low = to;
        continue;
      }
      // Nothing outweighs the rest, so this folder has the stem to the very top
      top = parts.find((part) => part.kind === 'spurs')
        ?? [...parts].reverse().find((part) => Grower.canLead(part) && part.mass > parts[0]!.mass * 0.25) ?? null;
      hang(parts.filter((part) => part !== top), low, 0.985);
      sections.push({ node, from, to: 1 });
      break;
    }

    // A gentle wander that always comes back over the roots
    const swing = habit.height * mix(0.012, 0.034, age.maturity);
    const [a, b, c, d] = [random() * TAU, random() * TAU, random() * TAU, random() * TAU];
    const long = habit.height * 0.93;
    const ground = mound(0) - 0.3 * habit.trunk - 0.12;
    const center = (t: number): Vec3 => {
      const free = smooth(0, 0.35, t);
      return [
        free * swing * (Math.sin(t * 6.2 + a) + 0.4 * Math.sin(t * 13 + b)),
        ground + t * long,
        free * swing * (Math.sin(t * 5.4 + c) + 0.4 * Math.sin(t * 12 + d)),
      ];
    };

    // Thickness: what is still above decides, smoothed so no limb leaves a step
    const total = sides.reduce((sum, side) => sum + side.part.mass, 0) + (top?.mass ?? 1);
    const fine = 120;
    let load = Array.from({ length: fine + 1 }, (_, i) =>
      sides.reduce((sum, side) => sum + (side.at >= i / fine ? side.part.mass : 0), top?.mass ?? 1) / total);
    for (let pass = 0; pass < 3; pass++) {
      load = load.map((_, i) => {
        const near = load.slice(Math.max(0, i - 6), i + 7);
        return near.reduce((sum, value) => sum + value, 0) / near.length;
      });
    }
    const thickness = (t: number): number =>
      Math.max(0.011 * this.size, habit.trunk * load[Math.round(t * fine)]! ** (LEONARDO * 0.8) * mix(1, 0.42, t ** 0.9));

    let below = null as Limb | null;
    sections.forEach(({ node: owner, from: start, to: end }, depth) => {
      const steps = Math.max(2, Math.round((end - start) * 26));
      const places = Array.from({ length: steps + 1 }, (_, i) => mix(start, end, i / steps));
      below = this.addLimb({
        node: owner, wood: 'live', depth, continues: below, points: places.map(center), radii: places.map(thickness),
        birth: start * 0.5, span: (end - start) * 0.5,
      });
      this.limbOf.set(owner, below);
    });

    const heaviest = sides.reduce((most, { part }) => Math.max(most, part.mass), 1);
    const turn = random() * TAU;
    sides.sort((x, y) => x.at - y.at).forEach(({ part, at }, i) => {
      const up = clamp((at - habit.bole) / (1 - habit.bole), 0, 1);
      const angle = mix(habit.lowAngle, habit.highAngle, up ** 0.8) + (random() - 0.5) * 0.2;
      const { point, toward, radius } = {
        point: center(at), toward: unit(sub(center(Math.min(1, at + 0.02)), center(at - 0.02))), radius: thickness(at),
      };
      const weight = (part.mass / heaviest) ** 0.2;
      const reach = habit.crown * outline(up, age.maturity) * clamp(weight, 0.5, 1) * mix(1.0, 1.3, random());
      const thick = radius * clamp((part.mass / (load[Math.round(at * fine)]! * total)) ** LEONARDO, 0.16, 0.62);
      this.growPart(part, point, lean(toward, angle, turn + i * GOLDEN_ANGLE), reach, thick, at * 0.5, 1, null, radius);
    });
    if (top) {
      const tip = Grower.along(below!.points, below!.radii, 1);
      const reach = Math.max(habit.height * 0.07, habit.crown * outline(1, age.maturity) * 0.8);
      this.growPart(top, tip.point, tip.toward, reach, tip.radius, 0.5, sections.length, below);
    }
  }

  private growPart(
    part: Attachment, from: Vec3, toward: Vec3, reach: number, thick: number, birth: number, depth: number, continues: Limb | null,
    inside = 0,
  ): void {
    const far = Math.max(reach, 0.32 * this.size);
    const girth = Math.max(0.011 * this.size, thick);
    if (part.kind === 'spurs') this.bear(part.folder, part.nodes, from, toward, far / this.reachOf(part), girth, birth, depth, continues, inside);
    else if (part.node.kind === 'folder' && Grower.canLead(part)) {
      this.growLimb(part.node, from, toward, far, far / this.reachOf(part), girth, birth, depth, continues, inside);
    } else this.growBare(part.node, from, toward, far, girth, birth, depth, inside);
  }

  /** Lay down a line of wood that wanders, sags and turns up toward the light. */
  private layLine(from: Vec3, toward: Vec3, long: number, steps: number, gnarl: number, sag: number, lift: number): Vec3[] {
    const { random } = this;
    const points: Vec3[] = [from];
    let drift: Vec3 = [0, 0, 0];
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const kick: Vec3 = [random() - 0.5, (random() - 0.5) * 0.7, random() - 0.5];
      drift = add(scale(drift, 0.6), scale(kick, gnarl));
      // Limbs already pointing up need less lifting
      const rise = (t < 0.4 ? -sag : lift * t) * (1.15 - Math.max(0, toward[1]));
      toward = unit(add(add(toward, i > 1 ? drift : [0, 0, 0]), [0, rise, 0]));
      // However heavy, a living limb never dives for the ground
      if (toward[1] < -0.1) toward = unit([toward[0], -0.1, toward[2]]);
      points.push(add(points[i - 1]!, scale(toward, long / steps)));
    }
    return points;
  }

  /** A subfolder's limb. Its heaviest part leads on from the tip; the others leave at the sides. */
  private growLimb(
    node: FolderNode, from: Vec3, toward: Vec3, reach: number, long: number, thick: number, birth: number, depth: number,
    continues: Limb | null, inside: number,
  ): void {
    const { habit, random } = this;
    const parts = this.partsOf(node);
    const leader = this.leaderOf(parts);
    const total = parts.reduce((sum, part) => sum + part.mass, 0) || 1;
    const steps = clamp(Math.round((long / this.size) * 4), 4, 12);
    const points = this.layLine(from, toward, long, steps, habit.gnarl, depth < 3 ? habit.sag : 0, 0.13);
    const tip = Math.max(0.010 * this.size, thick * clamp(((leader?.mass ?? 0.4) / total) ** LEONARDO, 0.3, 0.9) * 0.88);
    const radii = this.taper(steps, thick, tip);
    const span = Math.min(0.2, 0.035 + 0.17 * (long / habit.crown));
    const limb = this.addLimb({ node, wood: 'live', points, radii, continues, inside, birth, span, depth });
    this.limbOf.set(node, limb);

    const start = random() * TAU;
    const sides = parts.filter((part) => part !== leader);
    const heaviest = sides[0]?.mass ?? 1;
    sides.forEach((part, i) => {
      const t = mix(0.24, 0.97, (i + 0.3 + random() * 0.4) / sides.length);
      const place = Grower.along(points, radii, t);
      let out = lean(place.toward, mix(0.98, 0.72, t) + (random() - 0.5) * 0.2, start + i * GOLDEN_ANGLE);
      if (out[1] < -0.1) out = unit([out[0], Math.abs(out[1]) * 0.6, out[2]]);
      const far = reach * mix(0.66, 0.44, t) * clamp((part.mass / heaviest) ** 0.2, 0.55, 1) * mix(0.88, 1.12, random());
      const girth = place.radius * clamp((part.mass / total) ** LEONARDO, 0.24, 0.72);
      this.growPart(part, place.point, out, far, girth, birth + span * t, depth + 1, null, place.radius);
    });
    if (leader) {
      const end = Grower.along(points, radii, 1);
      this.growPart(leader, end.point, end.toward, Math.max(reach - long, long * 0.5), end.radius, birth + span, depth + 1, limb);
    }
  }

  private taper(steps: number, thick: number, tip: number): number[] {
    return Array.from({ length: steps + 1 }, (_, i) => mix(thick, tip, (i / steps) ** 0.8));
  }

  /** Twigs that hold a folder's own files, splitting until each is lightly loaded. */
  private bear(
    folder: FolderNode, nodes: readonly TreeNode[], from: Vec3, toward: Vec3, long: number, thick: number,
    birth: number, depth: number, continues: Limb | null, inside: number,
  ): void {
    const { habit, random } = this;
    const many = nodes.length > SPURS_PER_TWIG;
    const steps = many ? 6 : 5;
    const span = Math.min(0.14, 0.03 + 0.14 * (long / habit.crown));
    const points = this.layLine(from, toward, long, steps, habit.gnarl, 0, 0.11);
    const groups = many ? clamp(Math.ceil(nodes.length / SPURS_PER_TWIG), 2, 5) : 1;
    const radii = this.taper(steps, thick, many ? thick * 0.62 : 0.006 * this.size);
    const limb = this.addLimb({ node: folder, wood: 'live', points, radii, continues, inside, birth, span, depth });
    const start = random() * TAU;
    if (many) {
      split(nodes, groups).forEach((share, g) => {
        const last = g === groups - 1;
        const place = Grower.along(points, radii, last ? 1 : mix(0.3, 0.92, g / (groups - 1)));
        let out = last ? place.toward : lean(place.toward, mix(0.7, 0.92, this.age.maturity), start + g * GOLDEN_ANGLE);
        if (out[1] < -0.12) out = unit([out[0], -out[1] * 0.5, out[2]]);
        this.bear(
          folder, share, place.point, out, Math.max(0.22 * this.size, long * LEAD),
          Math.max(0.009 * this.size, place.radius * (last ? 1 : 0.68)), birth + span * (last ? 1 : 0.7), depth + 1, last ? limb : null,
          last ? 0 : place.radius,
        );
      });
      return;
    }
    nodes.forEach((node, i) => {
      const t = nodes.length === 1 ? 1 : mix(0.28, 1, i / (nodes.length - 1));
      const place = Grower.along(points, radii, t);
      const out = lean(place.toward, t === 1 ? 0.2 : 1.05, start + i * GOLDEN_ANGLE);
      this.spurs.push({ node, at: add(place.point, scale(out, 0.11 * this.size)), out, birth: birth + span * mix(0.5, 1, t) });
    });
  }

  /** Folders with nothing to show: clean stubs where one was left out, bare dead wood where one was locked. */
  private growBare(
    node: Exclude<TreeNode, FileNode>, from: Vec3, toward: Vec3, reach: number, thick: number, birth: number, depth: number, inside: number,
  ): void {
    const cut = node.kind === 'excluded';
    const { size } = this;
    const girth = Math.max(thick, 0.03 * size) * (cut ? 1.25 : 1);
    const long = cut ? girth * 4 + 0.16 * size + thick * 2 : Math.min(reach, 2.2 * size) * 0.85;
    const steps = cut ? 3 : 7;
    const points = this.layLine(from, toward, long, steps, cut ? 0.04 : 0.32, 0, 0.04);
    const radii = this.taper(steps, girth, cut ? girth * 0.86 : girth * 0.3);
    const span = cut ? 0.05 : 0.1;
    this.limbOf.set(node, this.addLimb({ node, wood: cut ? 'cut' : 'dead', points, radii, inside, birth, span, depth }));
    if (cut) return;
    for (let i = 0; i < 4; i++) {
      const place = Grower.along(points, radii, 0.35 + i * 0.17);
      this.addLimb({
        node, wood: 'dead', depth: depth + 1, birth: birth + span * 0.6, span: span * 0.6,
        points: this.layLine(place.point, lean(place.toward, 0.8, i * GOLDEN_ANGLE), long * 0.34, 4, 0.3, 0, 0),
        radii: this.taper(4, place.radius * 0.6, 0.006 * size),
      });
    }
  }

  /** Old trees grip the ground. Saplings barely show a root. */
  private growRoots(): void {
    const { random, age } = this;
    const { trunk } = this.habit;
    const grip = smooth(0.3, 0.95, age.maturity);
    if (grip < 0.05) return;
    const roots = 6 + Math.round(random() * 2);
    const start = random() * TAU;
    for (let i = 0; i < roots; i++) {
      const around = start + (i / roots) * TAU + (random() - 0.5) * 0.45;
      const out: Vec3 = [Math.cos(around), 0, Math.sin(around)];
      const long = trunk * mix(1.4, mix(2.6, 4.4, random()), grip);
      const [side] = sidesOf(out);
      const bend = (random() - 0.5) * 0.9;
      const points: Vec3[] = [];
      const radii: number[] = [];
      for (let s = 0; s <= 10; s++) {
        const t = s / 10;
        const spread = add(scale(out, trunk * 0.5 + long * t), scale(side, bend * long * t * t));
        const far = Math.hypot(spread[0], spread[2]);
        points.push([spread[0], mound(far) + trunk * (0.75 * (1 - t) ** 3 - 0.05 - 0.16 * t ** 2), spread[2]]);
        radii.push(trunk * mix(0.42, 0.05, t ** 0.65));
      }
      this.addLimb({ node: this.folder, wood: 'root', points, radii, birth: 0.02, span: 0.35, depth: 0 });
    }
  }

  /** New trees are tied to a stake. Only for show. */
  private addStake(): void {
    const { height, trunk } = this.habit;
    const away = trunk * 2 + 0.13;
    const base = mound(0);
    const post = (points: Vec3[], radius: number): Limb => this.addLimb({
      node: this.folder, wood: 'post', points, radii: points.map(() => radius), birth: 0, span: 0.06, depth: 0,
    });
    const tall = height * 0.46;
    post([[away, base - 0.2, 0.02], [away, base + tall * 0.5, 0.02], [away, base + tall, 0.02]], 0.034);
    const stem = this.limbs[0]!;
    const tie = stem.points.find((point) => point[1] > base + tall * 0.86) ?? stem.points.at(-1)!;
    post([[away + 0.04, tie[1], 0.02], [(away + tie[0]) / 2, tie[1] - 0.015, 0.02], [tie[0] - trunk * 0.8, tie[1], tie[2]]], 0.014);
  }
}
