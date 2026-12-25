/** Turns a grown skeleton into triangles. */

import type { MeshSource } from './gl';
import type { Grown, Limb, Spur } from './grow';
import {
  add, cross, dot, lean, mix, randomFrom, scale, sidesOf, smooth, sub, TAU, unit, type Vec3,
} from './math';
import { mound } from './shaders';

export interface WoodMesh extends MeshSource {
  readonly live: Uint8Array;
  /** Which limb each vertex belongs to. */
  readonly owner: Uint32Array;
}
export interface LeafMesh extends MeshSource {
  readonly live: Uint8Array;
  /** Which spur each leaf belongs to. */
  readonly owner: Uint32Array;
}

const WOOD = { aPosition: 3, aNormal: 3, aBark: 2, aLife: 4 } as const;
const LEAF = { aPoint: 3 } as const;
const LEAF_COPY = { aPlace: 4, aStem: 4, aFace: 4 } as const;
export const attributesOf = {
  wood: [...Object.keys(WOOD), 'aState'],
  leaf: [...Object.keys(LEAF), ...Object.keys(LEAF_COPY), 'aTint'],
} as const;

const WOOD_KIND = { live: 0, dead: 1, cut: 2, root: 3, post: 4 } as const satisfies Record<Limb['wood'], number>;

const ringSize = (radius: number): number =>
  radius > 0.45 ? 44 : radius > 0.2 ? 22 : radius > 0.08 ? 12 : radius > 0.03 ? 7 : radius > 0.014 ? 5 : 4;

interface Joint {
  readonly point: Vec3;
  readonly radius: number;
  readonly birth: number;
  readonly owner: number;
}

/** Limbs that carry on from one another, joined into single unbroken lines. */
function unbroken(limbs: readonly Limb[]): Joint[][] {
  const next = new Map<Limb, number>();
  limbs.forEach((limb, i) => { if (limb.continues) next.set(limb.continues, i); });
  return limbs.flatMap((head, i) => {
    if (head.continues) return [];
    const line: Joint[] = [];
    for (let at: number | undefined = i; at !== undefined; at = next.get(limbs[at]!)) {
      const limb: Limb = limbs[at]!;
      const last = limb.points.length - 1;
      limb.points.forEach((point, k) => {
        if (line.length && k === 0) return;     // the same place as the end of the limb before
        line.push({ point, radius: limb.radii[k]!, birth: limb.birth + (limb.span * k) / last, owner: at! });
      });
    }
    return [line];
  });
}

/** Smooth a line's joints into a flowing curve, with extra detail over the first few if asked. */
function curve(line: readonly Joint[], usual: number, collar: boolean): Joint[] {
  if (usual === 1 && !collar) return [...line];
  const last = line.length - 1;
  const out: Joint[] = [];
  for (let i = 0; i < last; i++) {
    const a = line[Math.max(0, i - 1)]!, b = line[i]!, c = line[i + 1]!, d = line[Math.min(last, i + 2)]!;
    const cuts = collar && i < 3 ? Math.max(4, usual) : usual;
    for (let s = 0; s < cuts; s++) {
      const t = s / cuts, t2 = t * t, t3 = t2 * t;
      const blend = (k: 0 | 1 | 2): number => 0.5 * (2 * b.point[k] + (c.point[k] - a.point[k]) * t
        + (2 * a.point[k] - 5 * b.point[k] + 4 * c.point[k] - d.point[k]) * t2
        + (3 * b.point[k] - a.point[k] - 3 * c.point[k] + d.point[k]) * t3);
      out.push({
        point: [blend(0), blend(1), blend(2)], radius: mix(b.radius, c.radius, t), birth: mix(b.birth, c.birth, t), owner: c.owner,
      });
    }
  }
  out.push(line[last]!);
  return out;
}

export function woodMesh(tree: Grown): WoodMesh {
  const vertices: number[] = [];
  const indices: number[] = [];
  const owner: number[] = [];
  const old = smooth(0.25, 0.95, tree.age.maturity);
  const foot = mound(0);

  for (const line of unbroken(tree.limbs)) {
    const head = tree.limbs[line[0]!.owner]!;
    const stem = head.depth === 0 && head.wood === 'live';
    // Measured against the tree, so a sapling seen up close is as smooth as a giant
    const thickest = line.reduce((most, joint) => Math.max(most, joint.radius), 0) / tree.scale;
    const joints = curve(line, stem ? 4 : thickest > 0.1 ? 3 : thickest > 0.03 ? 2 : 1, head.inside > 0 && thickest > 0.02);
    const around = ringSize(thickest);
    const ridges = Math.max(3, Math.round(head.radii[0]! * (stem ? 21 : 28)));
    const kind = WOOD_KIND[head.wood];
    const phase = head.seed * TAU;
    const last = joints.length - 1;
    const thick = head.radii[0]!;
    let along = head.seed * 20;
    let out = 0;
    let side: Vec3 | null = null;
    const first = vertices.length / 12;

    joints.forEach(({ point, radius: plain, birth, owner: limb }, ring) => {
      const axis = unit(sub(joints[Math.min(last, ring + 1)]!.point, joints[Math.max(0, ring - 1)]!.point));
      // Carry the ring's direction forward so the bark doesn't twist
      side = side ? unit(sub(side, scale(axis, dot(side, axis)))) : sidesOf(axis)[0];
      const front = cross(axis, side);
      const step = ring ? Math.hypot(...sub(point, joints[ring - 1]!.point)) : 0;
      along += step;
      out += step;
      // A limb swells into a collar where it leaves the wood, and is slim inside, out of sight
      const collar = !head.inside ? 1
        : out < head.inside ? mix(0.5, 1.5, out / head.inside)
        : 1 + 0.5 * Math.exp((head.inside - out) / (thick * 1.1));
      const radius = plain * collar;
      // Old wood is never round: long flutes, a slow twist, and burls. Young wood is.
      const rough = head.wood === 'post' ? 0 : smooth(0.04, 0.42, radius) * mix(0.15, 1, old);
      const flare = stem ? Math.exp(-Math.max(0, point[1] - foot) / (tree.trunkRadius * 0.95)) * mix(0.25, 1, old) : 0;
      for (let s = 0; s <= around; s++) {
        const angle = (s / around) * TAU;
        const twist = angle + along * 0.13;
        const bulge = 1
          + rough * (0.085 * Math.sin(twist * 3 + phase) + 0.055 * Math.sin(twist * 5 - phase * 2 + along * 0.4)
            + 0.03 * Math.sin(twist * 9 + along * 1.3))
          + flare * (0.55 + 0.36 * Math.sin(twist * 7 + phase * 3));
        const normal = unit(add(scale(side, Math.cos(angle)), scale(front, Math.sin(angle))));
        const place = add(point, scale(normal, radius * bulge));
        vertices.push(...place, ...normal, s / around, along, birth, radius * bulge, ridges, kind);
        owner.push(limb);
      }
    });
    const wide = around + 1;
    for (let ring = 0; ring < last; ring++) {
      for (let s = 0; s < around; s++) {
        const a = first + ring * wide + s;
        indices.push(a, a + 1, a + wide, a + 1, a + wide + 1, a + wide);
      }
    }
    // Close the end so cut limbs show a face
    const tip = first + last * wide;
    for (let s = 1; s < around - 1; s++) indices.push(tip, tip + s, tip + s + 1);
  }

  return {
    layout: WOOD, vertices: new Float32Array(vertices), indices: new Uint32Array(indices),
    owner: new Uint32Array(owner), live: new Uint8Array(owner.length * 4),
  };
}

/** One ginkgo leaf: a stem opening into a notched fan. */
const GINKGO = ((): { vertices: Float32Array; indices: Uint32Array } => {
  const vertices: number[] = [-0.018, 0, 0, 0.018, 0, 0, 0, 0.46, 0];
  const indices: number[] = [0, 1, 2];
  const parts = 10;
  const apex = 2;
  for (let i = 0; i <= parts; i++) {
    const t = i / parts;
    const angle = mix(-1.28, 1.28, t);
    const fromMiddle = Math.abs(t - 0.5) * 2;
    const notch = 0.24 * Math.max(0, 1 - fromMiddle * 4.2);
    const reach = 0.62 * (1 - 0.12 * fromMiddle ** 3) - notch + (i % 2 ? 0.02 : 0);
    const x = Math.sin(angle) * reach;
    vertices.push(x, 0.42 + Math.cos(angle) * reach, 0.16 * fromMiddle ** 2 + (i % 2 ? 0.018 : -0.018));
    if (i) indices.push(apex, apex + i, apex + i + 1);
  }
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
})();

export function leafMesh(tree: Grown, sizeOf: (spur: Spur) => number): LeafMesh {
  const copies = tree.spurs.length * tree.leavesPerSpur;
  const data = new Float32Array(copies * 12);
  const owner = new Uint32Array(copies);
  const random = randomFrom(`${tree.folder.name}leaves`);
  let at = 0;
  tree.spurs.forEach((spur, spurIndex) => {
    const size = tree.leafSize * sizeOf(spur);
    for (let i = 0; i < tree.leavesPerSpur; i++) {
      const out = lean(spur.out, Math.sqrt(random()) * 1.5, random() * TAU);
      const place = add(spur.at, scale(out, tree.cloud * Math.cbrt(random())));
      const stem = unit(add(out, [0, random() * 0.5 - 0.38, 0]));
      const face = lean(unit(add(out, [0, 0.9, 0])), random() * 0.9, random() * TAU);
      data.set([
        ...place, Math.min(0.9, spur.birth + random() * 0.05), ...stem, size * mix(0.72, 1.22, random()), ...face, random(),
      ], at * 12);
      owner[at++] = spurIndex;
    }
  });
  return {
    layout: LEAF, ...GINKGO, instances: { layout: LEAF_COPY, data }, owner, live: new Uint8Array(copies * 4),
  };
}

/** Leaves that have already dropped, and a few on their way. Decoration only. */
export function litterMesh(tree: Grown, count: number, falling: boolean): MeshSource {
  const data = new Float32Array(count * 12);
  const live = new Uint8Array(count * 4);
  const random = randomFrom(`${tree.folder.name}${falling}`);
  for (let i = 0; i < count; i++) {
    const angle = random() * TAU;
    const far = falling ? tree.spread * (0.3 + 0.7 * random()) : tree.trunkRadius + tree.spread * 1.7 * random() ** 0.8;
    const x = Math.cos(angle) * far, z = Math.sin(angle) * far;
    const flat = falling ? 1.2 : 0.35;
    const face = lean([0, 1, 0], random() * flat, random() * TAU);
    const stem = lean(face, Math.PI / 2, random() * TAU);
    data.set([
      x, falling ? tree.center[1] + (random() - 0.4) * tree.height * 0.5 : mound(far) + 0.015 + random() * 0.03, z, 0,
      ...stem, tree.leafSize * mix(0.9, 1.35, random()), ...face, random(),
    ], i * 12);
    const old = random();
    live.set([mix(214, 150, old), mix(158, 92, old), mix(34, 30, old), 0], i * 4);
  }
  return { layout: LEAF, ...GINKGO, instances: { layout: LEAF_COPY, data }, live };
}

/** One blade of grass, bending over. */
const BLADE = {
  vertices: new Float32Array([-0.035, 0, 0, 0.035, 0, 0, -0.026, 0.55, 0.05, 0.026, 0.55, 0.05, 0, 1, 0.2]),
  indices: new Uint32Array([0, 1, 2, 1, 3, 2, 2, 3, 4]),
} as const;

/** Grass around the tree, always the same height, which shows how big each tree really is. */
export function grassMesh(tree: Grown, tufts: number): MeshSource {
  const blades = 6;
  const data = new Float32Array(tufts * blades * 12);
  const live = new Uint8Array(tufts * blades * 4);
  const random = randomFrom('grass');
  const field = 5 + tree.spread * 1.5;
  for (let t = 0, i = 0; t < tufts; t++) {
    const angle = random() * TAU;
    const far = tree.trunkRadius * 1.5 + 0.12 + field * random() ** 0.62;
    const tall = mix(0.13, 0.34, random() ** 2);
    const dry = random();
    for (let b = 0; b < blades; b++, i++) {
      const x = Math.cos(angle) * far + (random() - 0.5) * 0.16, z = Math.sin(angle) * far + (random() - 0.5) * 0.16;
      const stem = lean([0, 1, 0], random() * 0.5, random() * TAU);
      const face = lean([0, 1, 0], Math.PI / 2, random() * TAU);
      data.set([x, mound(Math.hypot(x, z)) - 0.01, z, 0, ...stem, tall * mix(0.7, 1.2, random()), ...face, random()], i * 12);
      live.set([mix(92, 142, dry), mix(104, 122, dry), mix(48, 62, dry), 0], i * 4);
    }
  }
  return { layout: LEAF, ...BLADE, instances: { layout: LEAF_COPY, data }, live };
}

export function groundMesh(): MeshSource {
  const vertices: number[] = [];
  const indices: number[] = [];
  const rings = 40, around = 72;
  for (let r = 0; r <= rings; r++) {
    const far = (r / rings) ** 2.2 * 190;
    for (let s = 0; s < around; s++) {
      const angle = (s / around) * TAU;
      vertices.push(Math.cos(angle) * far, mound(far) - Math.max(0, far - 40) * 0.012, Math.sin(angle) * far);
      if (r < rings) {
        const a = r * around + s, b = r * around + ((s + 1) % around);
        indices.push(a, a + around, b, b, a + around, b + around);
      }
    }
  }
  return { layout: { aPosition: 3 }, vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}
