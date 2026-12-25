/** Draws the tree, moves around it, and finds what is under the pointer. */

import type { TreeAge } from './age';
import { Mesh, Program, ShadowMap } from './gl';
import { grow, type Budget, type Grown, type Spur } from './grow';
import {
  add, clamp, lookAt, mix, mix3, multiply, orthographic, perspective, project, scale, smooth, unit, type Mat4, type Vec3,
} from './math';
import {
  attributesOf, grassMesh, groundMesh, leafMesh, litterMesh, woodMesh, type LeafMesh, type WoodMesh,
} from './mesh';
import type { FolderNode, TreeNode } from './model';
import * as shader from './shaders';

export type Emphasis = 'plain' | 'faded' | 'lit';
const STATE = { plain: 0, faded: 1, lit: 2 } as const satisfies Record<Emphasis, number>;
type Rgb = readonly [red: number, green: number, blue: number];

/** How each leaf should look. The scene asks again whenever paint() is called. */
export interface Painter {
  color(node: TreeNode): Rgb;
  size(node: TreeNode): number;
  emphasis(node: TreeNode): Emphasis;
}

/** Parts of the window covered by panels, in pixels, so the tree can sit in the clear part. */
export interface Insets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

interface View {
  yaw: number;
  pitch: number;
  distance: number;
  target: Vec3;
}

interface Growing {
  tree: Grown;
  wood: Mesh;
  woodSource: WoodMesh;
  leaves: Mesh;
  leafSource: LeafMesh;
  litter: Mesh;
  falling: Mesh;
  grass: Mesh;
}

const START = 0.5;
/** Light from a direction around the tree, measured from where the camera starts. */
const lightFrom = (degrees: number, high: number): Vec3 => {
  const around = START + (degrees * Math.PI) / 180;
  return unit([Math.sin(around), high, Math.cos(around)]);
};
const DAY_SUN = lightFrom(-84, 0.72);
const MOON = lightFrom(-171, 0.50);
const FOV = 0.56;

export class Scene {
  private readonly gl: WebGL2RenderingContext;
  private readonly sky;
  private readonly ground;
  private readonly wood;
  private readonly leaf;
  private readonly corner: Mesh;
  private readonly field: Mesh;
  private readonly shadows: ShadowMap;
  private readonly budget: Budget & { readonly grass: number };
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)');

  private now: Growing | null = null;
  private next: { folder: FolderNode; age: TreeAge; started: () => void } | null = null;
  private view: View = { yaw: START, pitch: 0.09, distance: 20, target: [0, 5, 0] };
  private aim: View = { ...this.view };
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private shift: [number, number] = [0, 0];
  private grown = 0;
  private shed = 0;
  private night = 0;
  private nightAim = 0;
  private focus = 0;
  private focusAim = 0;
  private time = 0;
  private last = 0;
  private slow = 0;
  private sharpness = Math.min(devicePixelRatio || 1, 2);
  private frame = 0;
  private dirty = 3;
  private camera: Mat4 = new Float32Array(16);

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly painter: Painter,
    private readonly afterDraw: () => void,
  ) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('This browser has no WebGL 2, which drawing the tree needs. The outline still works.');
    this.gl = gl;
    this.sky = new Program(gl, shader.SKY, ['aCorner'], shader.SKY_VERTEX, shader.SKY_FRAGMENT);
    this.ground = new Program(gl, shader.WORLD, ['aPosition'], shader.GROUND_VERTEX, shader.GROUND_FRAGMENT);
    this.wood = new Program(gl, shader.WORLD, attributesOf.wood, shader.WOOD_VERTEX, shader.WOOD_FRAGMENT);
    this.leaf = new Program(gl, shader.LEAF, attributesOf.leaf, shader.LEAF_VERTEX, shader.LEAF_FRAGMENT);
    this.corner = new Mesh(gl, {
      layout: { aCorner: 2 }, vertices: new Float32Array([-1, -1, 3, -1, -1, 3]), indices: new Uint32Array([0, 1, 2]),
    });
    this.field = new Mesh(gl, groundMesh());
    const small = Math.min(screen.width, screen.height) < 600;
    this.shadows = new ShadowMap(gl, small ? 1024 : 2048);
    this.budget = small ? { limbs: 420, spurs: 3200, leaves: 7000, grass: 700 } : { limbs: 900, spurs: 7000, leaves: 18000, grass: 1500 };
    gl.enable(gl.DEPTH_TEST);
    this.listen();
    requestAnimationFrame(this.tick);
  }

  get tree(): Grown | null {
    return this.now?.tree ?? null;
  }

  /** True once enough has grown to hang labels on. */
  get standing(): boolean {
    return this.grown > 0.45 && !this.next;
  }

  // ---- what to show

  /** Grow a new tree. The old one drops its leaves first. */
  plant(folder: FolderNode, age: TreeAge, started: () => void): void {
    this.next = { folder, age, started };
    if (!this.now || this.calm.matches) this.replant();
    this.dirty = 3;
  }

  private replant(): void {
    const { folder, age, started } = this.next!;
    this.next = null;
    if (this.now) for (const mesh of [this.now.wood, this.now.leaves, this.now.litter, this.now.falling, this.now.grass]) mesh.free();
    const tree = grow(folder, age, this.budget);
    const woodSource = woodMesh(tree);
    const leafSource = leafMesh(tree, (spur: Spur) => this.painter.size(spur.node));
    const { gl } = this;
    this.now = {
      tree, woodSource, leafSource,
      wood: new Mesh(gl, woodSource),
      leaves: new Mesh(gl, leafSource),
      litter: new Mesh(gl, litterMesh(tree, clamp(tree.spurs.length * tree.leavesPerSpur * 0.4 * age.maturity, 12, 3200) | 0, false)),
      falling: new Mesh(gl, litterMesh(tree, Math.round(2 + 14 * age.maturity), true)),
      grass: new Mesh(gl, grassMesh(tree, this.budget.grass)),
    };
    this.shed = 0;
    this.grown = this.calm.matches ? 1 : 0;
    this.paint();
    this.home(true);
    started();
  }

  /** Read colors and emphasis again from the painter. */
  paint(): void {
    if (!this.now) return;
    const { tree, wood, woodSource, leaves, leafSource } = this.now;
    const limbStates = tree.limbs.map((limb) => STATE[this.painter.emphasis(limb.node)]);
    woodSource.owner.forEach((limb, i) => { woodSource.live[i * 4] = limbStates[limb]!; });
    wood.updateLive(woodSource.live);
    const looks = tree.spurs.map((spur) => [...this.painter.color(spur.node), STATE[this.painter.emphasis(spur.node)]]);
    leafSource.owner.forEach((spur, i) => {
      const [r, g, b, state] = looks[spur]!;
      // Neighbours differ slightly, as real leaves do
      const vary = 0.86 + 0.22 * (((i * 2654435761) >>> 0) / 4294967296);
      leafSource.live.set([Math.min(255, r! * vary), Math.min(255, g! * vary), b! * vary, state!], i * 4);
    });
    leaves.updateLive(leafSource.live);
    this.focusAim = limbStates.some((state) => state !== STATE.plain) || looks.some((look) => look[3] !== STATE.plain) ? 1 : 0;
    this.dirty = 3;
  }

  setNight(night: boolean, instantly = false): void {
    this.nightAim = night ? 1 : 0;
    if (instantly || this.calm.matches) this.night = this.nightAim;
    this.dirty = 3;
  }

  setInsets(insets: Insets): void {
    this.insets = insets;
    this.dirty = 3;
  }

  // ---- moving around

  /** Stand back far enough to see the whole tree. */
  home(instantly = false): void {
    const { tree } = this.now ?? {};
    if (!tree) return;
    const { clientWidth: width, clientHeight: height } = this.canvas;
    const free = {
      width: Math.max(160, width - this.insets.left - this.insets.right),
      height: Math.max(160, height - this.insets.top - this.insets.bottom),
    };
    const half = Math.tan(FOV / 2);
    // Small trees are not brought all the way up to full size, so you can see that they are small
    const frame = this.frameOf(tree);
    const wide = tree.spread * 1.06 + (frame - tree.height) * 0.12, tall = frame * 0.545;
    const distance = Math.max(wide / (half * (free.width / height)), tall / (half * (free.height / height))) + tree.spread * 0.4;
    this.aim = { ...this.aim, pitch: 0.05, distance, target: [tree.center[0] * 0.6, frame * 0.475, tree.center[2] * 0.6] };
    if (instantly) {
      this.view = { ...this.aim, distance: this.calm.matches ? distance : distance * 1.16, yaw: this.aim.yaw - (this.calm.matches ? 0 : 0.35) };
    }
    this.dirty = 3;
  }

  private frameOf(tree: Grown): number {
    return tree.height + Math.max(0, 20 - tree.height) * 0.2;
  }

  /** Move in close to one limb or leaf. */
  visit(node: TreeNode): void {
    const place = this.placeOf(node);
    const { tree } = this.now ?? {};
    if (!place || !tree) return;
    const limb = tree.limbOf.get(node);
    const room = Math.max(1, limb ? tree.radius * mix(0.95, 0.42, clamp((limb.depth - 1) / 4, 0, 1)) : tree.radius * 0.45);
    const target = mix3(place, tree.center, 0.08);
    // Narrow screens see less sideways, so stand further back
    const narrow = clamp((this.canvas.clientWidth / this.canvas.clientHeight) * 1.25, 0.55, 1);
    // Come round to the side the limb is on
    const yaw = Math.atan2(place[0] - tree.center[0] * 0.5, place[2] - tree.center[2] * 0.5);
    const turn = Math.atan2(Math.sin(yaw - this.aim.yaw), Math.cos(yaw - this.aim.yaw));
    this.aim = { yaw: this.aim.yaw + turn * 0.94, pitch: 0.06, distance: (room / Math.tan(FOV / 2)) * (0.62 / narrow), target };
    this.dirty = 3;
  }

  orbit(across: number, up: number): void {
    this.aim.yaw -= across;
    this.aim.pitch = clamp(this.aim.pitch + up, -0.02, 1.25);
    this.dirty = 3;
  }

  zoom(by: number): void {
    const reach = this.now?.tree.radius ?? 6;
    this.aim.distance = clamp(this.aim.distance * by, 1.2, 25 + reach * 8);
    this.dirty = 3;
  }

  private pan(across: number, up: number): void {
    const { yaw, distance, target } = this.aim;
    const by = (distance * Math.tan(FOV / 2) * 2) / this.canvas.clientHeight;
    const reach = (this.now?.tree.radius ?? 6) + 1;
    const moved = add(target, [-Math.cos(yaw) * across * by, up * by, Math.sin(yaw) * across * by]);
    this.aim.target = [clamp(moved[0], -reach, reach), clamp(moved[1], 0.3, (this.now?.tree.height ?? 9) + 1), clamp(moved[2], -reach, reach)];
    this.dirty = 3;
  }

  private listen(): void {
    const { canvas } = this;
    const down = new Map<number, { x: number; y: number }>();
    canvas.addEventListener('pointerdown', (event) => {
      canvas.setPointerCapture(event.pointerId);
      down.set(event.pointerId, { x: event.clientX, y: event.clientY });
    });
    canvas.addEventListener('pointermove', (event) => {
      const from = down.get(event.pointerId);
      if (!from) return;
      const dx = event.clientX - from.x, dy = event.clientY - from.y;
      const others = [...down].filter(([id]) => id !== event.pointerId).map(([, point]) => point);
      const [other] = others;
      if (other) {
        const before = Math.hypot(from.x - other.x, from.y - other.y);
        const after = Math.hypot(event.clientX - other.x, event.clientY - other.y);
        if (before > 8 && after > 8) this.zoom(before / after);
        this.pan(dx / 2, dy / 2);
      } else if (event.buttons & 6 || event.shiftKey) this.pan(dx, dy);
      else this.orbit(dx * 0.006, dy * 0.004);
      down.set(event.pointerId, { x: event.clientX, y: event.clientY });
    });
    for (const type of ['pointerup', 'pointercancel'] as const) {
      canvas.addEventListener(type, (event) => { down.delete(event.pointerId); });
    }
    canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      this.zoom(Math.exp(clamp(event.deltaY, -120, 120) * (event.ctrlKey ? 0.008 : 0.0016)));
    }, { passive: false });
    new ResizeObserver(() => { this.dirty = 3; }).observe(canvas);
  }

  // ---- finding things

  placeOf(node: TreeNode): Vec3 | null {
    const { tree } = this.now ?? {};
    if (!tree) return null;
    const limb = tree.limbOf.get(node);
    if (limb) return limb.points[Math.floor(limb.points.length * 0.62)]!;
    return tree.spurs.find((spur) => spur.node === node)?.at ?? null;
  }

  /** Where a point is in the window, or null when it is out of sight. */
  toScreen(point: Vec3): { x: number; y: number; depth: number } | null {
    const [x, y, depth] = project(this.camera, point);
    if (depth <= 0 || Math.abs(x) > 1.05 || Math.abs(y) > 1.05) return null;
    return { x: (x * 0.5 + 0.5) * this.canvas.clientWidth, y: (0.5 - y * 0.5) * this.canvas.clientHeight, depth };
  }

  /** The limb or leaf under a point in the window. */
  pick(x: number, y: number, reach: number): TreeNode | null {
    const { tree } = this.now ?? {};
    if (!tree || this.grown < 0.5) return null;
    const { clientHeight: height } = this.canvas;
    const perUnit = height / 2 / Math.tan(FOV / 2);
    let best: TreeNode | null = null;
    let bestScore = Infinity;
    const offer = (node: TreeNode, away: number, size: number, depth: number, weight: number): void => {
      if (away > size + reach) return;
      // Nearer to the pointer wins, then nearer to the eye
      const score = depth * weight + (away / (size + reach)) * tree.radius * 0.55;
      if (score < bestScore) {
        bestScore = score;
        best = node;
      }
    };
    for (const spur of tree.spurs) {
      const at = this.toScreen(spur.at);
      if (at) offer(spur.node, Math.hypot(at.x - x, at.y - y), (tree.cloud * perUnit) / at.depth, at.depth, 1);
    }
    for (const limb of tree.limbs) {
      let from = this.toScreen(limb.points[0]!);
      for (let i = 1; i < limb.points.length; i++) {
        const to = this.toScreen(limb.points[i]!);
        if (from && to) {
          const dx = to.x - from.x, dy = to.y - from.y;
          const t = clamp(((x - from.x) * dx + (y - from.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
          const depth = mix(from.depth, to.depth, t);
          const size = (limb.radii[i]! * 1.1 * perUnit) / depth;
          const away = Math.hypot(x - from.x - dx * t, y - from.y - dy * t);
          if (away < size + reach * 0.5) offer(limb.node, away, size, depth - limb.radii[i]! * 2, 1);
        }
        from = to;
      }
    }
    return best;
  }

  // ---- drawing

  private readonly tick = (stamp: number): void => {
    requestAnimationFrame(this.tick);
    // With only the wind moving, half the frames are plenty and save battery
    const busy = this.dirty > 0 || this.grown < 1 || this.next !== null;
    if (!busy && stamp - this.last < 30) return;
    const step = Math.min(0.05, (stamp - this.last) / 1000);
    if (busy) this.adapt(stamp - this.last);
    this.last = stamp;
    this.advance(step);
    if (this.calm.matches && this.dirty <= 0) return;
    this.dirty--;
    this.draw();
    this.afterDraw();
  };

  /** Jump the animation forward. Used for still pictures and tests. */
  settle(seconds: number): void {
    for (let t = 0; t < seconds; t += 1 / 30) this.advance(1 / 30);
    this.draw();
    this.afterDraw();
  }

  /** Lower the sharpness a little when the computer can't keep up. */
  private adapt(milliseconds: number): void {
    if (milliseconds > 200) return;
    this.slow = clamp(this.slow + (milliseconds > 30 ? 1 : -0.5), 0, 60);
    if (this.slow >= 60 && this.sharpness > 0.8) {
      this.sharpness = Math.max(0.8, this.sharpness * 0.82);
      this.slow = 0;
    }
  }

  private advance(step: number): void {
    this.time += this.calm.matches ? 0 : step;
    if (this.next) {
      this.shed += step / 0.95;
      if (this.shed >= 1) this.replant();
    } else if (this.now) this.grown = Math.min(1, this.grown + step / mix(2.4, 5, this.now.tree.age.maturity));
    const ease = this.calm.matches ? 1 : 1 - Math.exp(-step * 4.2);
    const before = { ...this.view };
    this.view = {
      yaw: mix(this.view.yaw, this.aim.yaw, ease),
      pitch: mix(this.view.pitch, this.aim.pitch, ease),
      distance: mix(this.view.distance, this.aim.distance, ease),
      target: mix3(this.view.target, this.aim.target, ease),
    };
    this.night = mix(this.night, this.nightAim, this.calm.matches ? 1 : 1 - Math.exp(-step * 2.6));
    this.focus = mix(this.focus, this.focusAim, this.calm.matches ? 1 : 1 - Math.exp(-step * 7));
    const { clientWidth: width, clientHeight: height } = this.canvas;
    const shift = [(this.insets.left - this.insets.right) / (width || 1), (this.insets.bottom - this.insets.top) / (height || 1)] as const;
    this.shift = [mix(this.shift[0], shift[0], ease), mix(this.shift[1], shift[1], ease)];
    const moved = Math.abs(before.yaw - this.view.yaw) + Math.abs(before.distance - this.view.distance)
      + Math.abs(before.pitch - this.view.pitch) + Math.abs(this.focus - this.focusAim) + Math.abs(this.night - this.nightAim);
    if (moved > 2e-3) this.dirty = 3;
  }

  private draw(): void {
    const { gl, canvas, now } = this;
    const width = Math.max(1, Math.round(canvas.clientWidth * this.sharpness));
    const height = Math.max(1, Math.round(canvas.clientHeight * this.sharpness));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const { yaw, pitch, distance, target } = this.view;
    let eye: Vec3 = add(target, scale([Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)], distance));
    if (eye[1] < 0.6) eye = [eye[0], 0.6, eye[2]];
    const seen = lookAt(eye, target);
    this.camera = multiply(perspective(FOV, width / height, 0.2, 420, this.shift), seen);
    const sun = unit(mix3(DAY_SUN, MOON, this.night));
    const center = now?.tree.center ?? [0, 5, 0];
    const radius = now?.tree.radius ?? 6;
    const reach = radius * 1.75;
    const sunView = multiply(orthographic(reach, 1, reach * 5), lookAt(add(scale(center, 0.8), scale(sun, reach * 2.5)), scale(center, 0.8)));
    const world = {
      uCamera: this.camera, uSunView: sunView, uEye: eye, uSun: sun, uNight: smooth(0, 1, this.night),
      uTime: this.time, uGrow: this.grown, uShed: this.shed, uWind: this.calm.matches ? 0 : 1, uFocus: this.focus,
      uCenter: center, uRadius: radius, uAge: now?.tree.age.maturity ?? 1, uTall: now?.tree.height ?? 10, uShadows: this.shadows.texture,
    };

    if (now && (this.grown < 1 || this.next || this.frame % 2 === 0)) {
      this.shadows.capture(() => {
        const { uShadows: _unused, ...rest } = world;
        this.wood.use({ ...rest, uDepthOnly: 1 });
        now.wood.draw();
        this.leaf.use({ ...rest, uDepthOnly: 1, uMode: 0 });
        now.leaves.draw();
      });
    }
    this.frame++;

    gl.viewport(0, 0, width, height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.depthFunc(gl.LEQUAL);
    this.ground.use({ ...world, uDepthOnly: 0 });
    this.field.draw();
    if (now) {
      this.wood.use({ ...world, uDepthOnly: 0 });
      now.wood.draw();
      this.leaf.use({ ...world, uDepthOnly: 0, uMode: 0 });
      now.leaves.draw();
      this.leaf.use({ uMode: 1 });
      now.litter.draw();
      this.leaf.use({ uMode: 3 });
      now.grass.draw();
      if (!this.calm.matches) {
        this.leaf.use({ uMode: 2 });
        now.falling.draw();
      }
    }
    const inverse = unproject(FOV, width / height, this.shift, seen, eye);
    this.sky.use({ ...world, uUnproject: inverse, uPixels: (2 * Math.tan(FOV / 2)) / height });
    this.corner.draw();
  }
}

/** The matrix that turns a corner of the screen back into a point in the world. */
function unproject(fov: number, aspect: number, shift: readonly [number, number], view: Mat4, eye: Vec3): Mat4 {
  const f = Math.tan(fov / 2);
  const axis = (i: 0 | 1 | 2): Vec3 => [view[i]!, view[4 + i]!, view[8 + i]!];
  const right = scale(axis(0), f * aspect), up = scale(axis(1), f), ahead = scale(axis(2), -1);
  const middle = add(add(add(ahead, scale(right, -shift[0])), scale(up, -shift[1])), eye);
  return new Float32Array([...right, 0, ...up, 0, 0, 0, 0, 0, ...middle, 1]);
}
