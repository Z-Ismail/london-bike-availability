// Draws every dock as a glass column standing in the city: taller for more bikes, orange when it runs out.
// All the columns are one shape drawn many times by the graphics chip, so moving 802 of them stays cheap.

const SIDES = 20;
const VERTEX = `#version 300 es
uniform mat4 matrix; uniform float radius, tall; uniform vec3 sun;
in vec3 shape; in vec4 dock; in float seen;
out float lit, up, top, gone, there;
void main() {
  float high = dock.z * tall;
  vec2 at = dock.xy + shape.xy * radius * mix(0.55, 1.0 + 0.45 * dock.w, seen);
  gl_Position = matrix * vec4(at, shape.z > 0.5 ? high : 0.0, 1.0);
  top = shape.z > 1.5 ? 1.0 : 0.0;
  lit = top > 0.5 ? 1.0 : 0.72 + 0.28 * dot(shape.xy, sun.xy);
  up = min(shape.z, 1.0); gone = dock.w; there = seen;
}`;
const FRAGMENT = `#version 300 es
precision mediump float;
uniform float night, solid;
in float lit, up, top, gone, there; out vec4 colour;
void main() {
  vec3 bike = mix(vec3(0.14, 0.42, 1.0), vec3(0.30, 0.56, 1.0), night);
  vec3 half_ = vec3(1.0, 0.84, 0.62);
  vec3 none = vec3(1.0, 0.32, 0.08);
  vec3 c = gone < 0.5 ? mix(bike, half_, smoothstep(0.04, 0.5, gone)) : mix(half_, none, smoothstep(0.5, 0.9, gone));
  c = mix(vec3(0.42, 0.45, 0.50), c, there);
  c *= mix(lit, 0.8 + 0.2 * lit, night) * mix(0.62, 1.0, up);
  c = mix(c, min(c * 1.12 + 0.22, vec3(1.0)), top);
  colour = vec4(c * solid, solid);
}`;

export class Columns {
  constructor(spots, unit) {
    Object.assign(this, { id: "columns", type: "custom", renderingMode: "3d", spots, unit });
    this.data = new Float32Array(spots.length * 5);
    this.radius = this.tall = 1;
    this.night = 0;
  }

  onAdd(map, gl) {
    const shader = (type, code) => {
      const made = gl.createShader(type);
      gl.shaderSource(made, code);
      gl.compileShader(made);
      if (!gl.getShaderParameter(made, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(made));
      return made;
    };
    const program = gl.createProgram();
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    this.program = program;
    this.at = Object.fromEntries(["matrix", "radius", "tall", "sun", "night", "solid"].map((n) => [n, gl.getUniformLocation(program, n)]));

    // Walls from z 0 to 1, then the lid at z 2.
    const points = [];
    for (let i = 0; i < SIDES; i++) {
      const [a, b] = [i, i + 1].map((k) => [Math.cos((2 * Math.PI * k) / SIDES), Math.sin((2 * Math.PI * k) / SIDES)]);
      points.push(...a, 0, ...b, 0, ...b, 1, ...a, 0, ...b, 1, ...a, 1, 0, 0, 2, ...a, 2, ...b, 2);
    }
    this.count = points.length / 3;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const attribute = (name, size, stride, offset, each) => {
      const at = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, size, gl.FLOAT, false, stride, offset);
      gl.vertexAttribDivisor(at, each);
    };
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points), gl.STATIC_DRAW);
    attribute("shape", 3, 0, 0, 0);
    this.buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    attribute("dock", 4, 20, 0, 1);
    attribute("seen", 1, 20, 16, 1);
    gl.bindVertexArray(null);
  }

  /** Each column's place, height in bikes, share that is orange, and whether the dock is open. */
  set(docks) {
    docks.forEach((d, i) => {
      this.data.set([this.spots[i].x, this.spots[i].y, d.high, d.gone, d.seen], i * 5);
    });
    this.changed = true;
  }

  render(gl, { defaultProjectionData }) {
    // Measure from the middle of London, because the chip's numbers aren't fine enough for the whole world.
    const m = Array.from(defaultProjectionData.mainMatrix);
    const { x, y } = this.unit;
    for (let i = 0; i < 4; i++) m[12 + i] += m[i] * x + m[4 + i] * y;
    this.matrix = m;
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    if (this.changed) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data);
      this.changed = false;
    }
    gl.uniformMatrix4fv(this.at.matrix, false, new Float32Array(m));
    gl.uniform1f(this.at.radius, this.radius);
    gl.uniform1f(this.at.tall, this.tall);
    gl.uniform3f(this.at.sun, 0.6, 0.8, 0);
    gl.uniform1f(this.at.night, this.night);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.DEPTH_TEST);
    const draw = () => gl.drawArraysInstanced(gl.TRIANGLES, 0, this.count, this.spots.length);
    // First the parts hidden by buildings, faintly, so that no dock disappears behind a tower.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.depthFunc(gl.GREATER);
    gl.uniform1f(this.at.solid, 0.38);
    draw();
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.depthFunc(gl.LEQUAL);
    gl.uniform1f(this.at.solid, 1);
    draw();
    gl.bindVertexArray(null);
    this.onDraw?.();
  }

  /** Where a point at this height above dock i lands on the screen, or null if it is behind the camera. */
  project(i, high, width, height) {
    const m = this.matrix;
    if (!m) return null;
    const { x, y } = this.spots[i], z = high * this.tall;
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (w <= 0) return null;
    return {
      x: ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w + 1) * width / 2,
      y: (1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) * height / 2,
    };
  }
}
