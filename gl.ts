/** A thin, strictly typed layer over WebGL2. */

import type { Mat4, Vec3 } from './math';

interface GlslTypes {
  float: number;
  vec2: readonly [number, number];
  vec3: Vec3;
  mat4: Mat4;
  sampler2DShadow: WebGLTexture;
}

/**
 * Reads uniform declarations out of GLSL source at compile time, so setting one
 * that doesn't exist, or with the wrong kind of value, is a type error.
 *
 *   UniformsOf<'uniform float uTime; uniform vec3 uSun;'>
 *     -> { uTime: number } & { uSun: Vec3 }
 */
export type UniformsOf<Source extends string> =
  Source extends `${string}uniform ${infer Type} ${infer Name};${infer Rest}`
    ? { readonly [K in Name]: Type extends keyof GlslTypes ? GlslTypes[Type] : never } & UniformsOf<Rest>
    : unknown;

/** Vertex attributes and how many numbers each one holds. */
export type Layout = Readonly<Record<string, 1 | 2 | 3 | 4>>;

const sizeOf = (layout: Layout): number => Object.values(layout).reduce<number>((sum, size) => sum + size, 0);

export class Program<Uniforms extends string> {
  private readonly program: WebGLProgram;
  private readonly setters = new Map<string, (value: never) => void>();

  constructor(
    private readonly gl: WebGL2RenderingContext,
    uniforms: Uniforms,
    attributes: readonly string[],
    vertex: string,
    fragment: string,
  ) {
    const head = `#version 300 es\nprecision highp float;\nprecision highp sampler2DShadow;\n${uniforms}\n`;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, head + source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        throw new Error(`Shader: ${gl.getShaderInfoLog(shader)}`);
      }
      gl.attachShader(program, shader);
    }
    attributes.forEach((name, i) => gl.bindAttribLocation(program, i, name));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`Shader link: ${gl.getProgramInfoLog(program)}`);
    }
    this.program = program;

    const total = (gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number | null) ?? 0;
    for (let i = 0; i < total; i++) {
      const { name, type } = gl.getActiveUniform(program, i)!;
      this.setters.set(name, this.setterFor(gl.getUniformLocation(program, name)!, type));
    }
  }

  private setterFor(at: WebGLUniformLocation, type: number): (value: never) => void {
    const { gl } = this;
    switch (type) {
      case gl.FLOAT: return (value: number) => gl.uniform1f(at, value);
      case gl.FLOAT_VEC2: return (value: readonly [number, number]) => gl.uniform2f(at, ...value);
      case gl.FLOAT_VEC3: return (value: Vec3) => gl.uniform3f(at, ...value);
      case gl.FLOAT_MAT4: return (value: Mat4) => gl.uniformMatrix4fv(at, false, value);
      case gl.SAMPLER_2D_SHADOW: return (value: WebGLTexture) => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, value);
        gl.uniform1i(at, 0);
      };
      default: throw new Error(`No setter for uniform type ${type}`);
    }
  }

  use(values: Partial<UniformsOf<Uniforms>>): void {
    this.gl.useProgram(this.program);
    for (const [name, value] of Object.entries(values)) this.setters.get(name)?.(value as never);
  }
}

export interface MeshSource {
  readonly layout: Layout;
  readonly vertices: Float32Array;
  readonly indices: Uint32Array;
  /** Numbers that change per copy, when the mesh is drawn many times. */
  readonly instances?: { readonly layout: Layout; readonly data: Float32Array };
  /** Four bytes per vertex, or per copy, that can be rewritten cheaply. */
  readonly live?: Uint8Array;
}

export class Mesh {
  private readonly gl: WebGL2RenderingContext;
  private readonly array: WebGLVertexArrayObject;
  private readonly buffers: WebGLBuffer[] = [];
  private readonly liveBuffer: WebGLBuffer | null = null;
  private readonly indexCount: number;
  readonly copies: number;

  constructor(gl: WebGL2RenderingContext, source: MeshSource) {
    this.gl = gl;
    this.array = gl.createVertexArray();
    gl.bindVertexArray(this.array);
    let slot = this.attach(source.layout, source.vertices, 0, 0);
    this.copies = 1;
    if (source.instances) {
      slot = this.attach(source.instances.layout, source.instances.data, slot, 1);
      this.copies = source.instances.data.length / sizeOf(source.instances.layout);
    }
    if (source.live) {
      this.liveBuffer = this.buffer(gl.ARRAY_BUFFER, source.live, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(slot);
      gl.vertexAttribPointer(slot, 4, gl.UNSIGNED_BYTE, true, 0, 0);
      gl.vertexAttribDivisor(slot, source.instances ? 1 : 0);
    }
    this.buffer(gl.ELEMENT_ARRAY_BUFFER, source.indices, gl.STATIC_DRAW);
    this.indexCount = source.indices.length;
    gl.bindVertexArray(null);
  }

  private buffer(target: number, data: ArrayBufferView, usage: number): WebGLBuffer {
    const buffer = this.gl.createBuffer();
    this.gl.bindBuffer(target, buffer);
    this.gl.bufferData(target, data, usage);
    this.buffers.push(buffer);
    return buffer;
  }

  private attach(layout: Layout, data: Float32Array, slot: number, divisor: 0 | 1): number {
    const { gl } = this;
    this.buffer(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const stride = sizeOf(layout) * 4;
    let offset = 0;
    for (const size of Object.values(layout)) {
      gl.enableVertexAttribArray(slot);
      gl.vertexAttribPointer(slot, size, gl.FLOAT, false, stride, offset);
      gl.vertexAttribDivisor(slot, divisor);
      offset += size * 4;
      slot++;
    }
    return slot;
  }

  updateLive(data: Uint8Array): void {
    if (!this.liveBuffer) return;
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.liveBuffer);
    this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, data);
  }

  draw(): void {
    if (!this.copies || !this.indexCount) return;
    this.gl.bindVertexArray(this.array);
    this.gl.drawElementsInstanced(this.gl.TRIANGLES, this.indexCount, this.gl.UNSIGNED_INT, 0, this.copies);
  }

  free(): void {
    for (const buffer of this.buffers) this.gl.deleteBuffer(buffer);
    this.gl.deleteVertexArray(this.array);
  }
}

/** A depth picture taken from the sun, used to find shadows. */
export class ShadowMap {
  readonly texture: WebGLTexture;
  private readonly target: WebGLFramebuffer;

  constructor(private readonly gl: WebGL2RenderingContext, private readonly size: number) {
    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, size, size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    this.target = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  capture(draw: () => void): void {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target);
    gl.viewport(0, 0, this.size, this.size);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(2, 4);
    draw();
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
}
