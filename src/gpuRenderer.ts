import { detailPasses, MOST_TAPS, type Blur } from './gpuPasses'
import type { Adjustments, PixelBuffer } from './imageAdjustments'
import { frameOf, type Look } from './photoFrame'

// Draws the edited photo on the graphics chip, where a slider move takes a few
// milliseconds instead of seconds. The maths are those of imageAdjustments.ts,
// and gpuRenderer.test.ts holds the two together: change one, change both.

export type Size = { width: number; height: number }

// A photo, or a smaller copy of it. `width` and `height` are the photo's own.
export type Picture = Size & { pixels: PixelBuffer }

export type Renderer = {
  canvas: HTMLCanvasElement
  setPicture: (picture: Picture) => void
  // Draws the picture on a canvas of `size` and resolves once that is done.
  // Every `level` halves the resolution that the edits are worked out at, unless
  // there is a finer picture of the same edits already.
  draw: (look: Look, size: Size, level: number) => Promise<void>
}

const VERTEX_SHADER = `#version 300 es
// One triangle that covers everything.
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1); }`

// Offscreen pictures are stored top row first, like image files.
const COMMON = `#version 300 es
precision highp float;
precision highp sampler2D;
const vec3 LUMA = vec3(.2126, .7152, .0722);
out vec4 color;

uniform sampler2D source;
// Where in the source this picture starts, and the step from pixel to pixel.
uniform vec2 corner, across, down;
uniform int samples;

vec2 place(vec2 pixel) { return corner + across * pixel.x + down * pixel.y; }

// The average of the part of the source that this pixel covers.
vec3 area() {
  vec3 sum = vec3(0);
  for (int y = 0; y < samples; y++) {
    for (int x = 0; x < samples; x++) sum += texture(source, place(gl_FragCoord.xy + (vec2(x, y) + .5) / float(samples) - .5)).rgb;
  }
  return sum / float(samples * samples);
}

uniform vec2 along;
uniform float centre;
uniform vec2 taps[${MOST_TAPS}];
uniform int tapCount;

vec3 blur(sampler2D from, vec2 at) {
  vec3 sum = texture(from, at).rgb * centre;
  for (int i = 0; i < tapCount; i++) {
    vec2 offset = along * taps[i].x;
    sum += (texture(from, at + offset).rgb + texture(from, at - offset).rgb) * taps[i].y;
  }
  return sum;
}
`

const TONE_SHADER = `${COMMON}
uniform vec3 balance, curve;
uniform float light, highlights, shadows, blackPoint, range, vibrance, saturation;

vec3 toLinear(vec3 c) { return mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c)); }
vec3 toGamma(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c)); }

void main() {
  vec3 c = clamp(area() * balance, 0., 1.);
  if (light != 1.) c = toGamma(toLinear(c) * light);
  float luma = dot(c, LUMA);
  c += highlights * smoothstep(.45, 1., luma) + shadows * (1. - smoothstep(0., .55, luma));
  c = clamp((c - blackPoint) / range, 0., 1.);
  // A flat curve would divide by nothing.
  if (abs(curve.z - curve.y) >= 1e-5) c = clamp((1. / (1. + exp(-curve.x * (c - .5))) - curve.y) / (curve.z - curve.y), 0., 1.);
  luma = dot(c, LUMA);
  float chroma = max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b);
  c = luma + (c - luma) * (1. + vibrance * (1. - chroma));
  luma = dot(c, LUMA);
  color = vec4(clamp(luma + (c - luma) * saturation, 0., 1.), 1);
}`

const BLUR_SHADER = `${COMMON}
void main() { color = vec4(blur(source, place(gl_FragCoord.xy)), 1); }`

const DETAIL_SHADER = `${COMMON}
uniform sampler2D blurred;
uniform vec2 blurredStep;
uniform float amount, crush, boost;
uniform bool perChannel;

void main() {
  vec3 c = texelFetch(source, ivec2(gl_FragCoord.xy), 0).rgb;
  vec3 difference = c - blur(blurred, gl_FragCoord.xy * blurredStep);
  c = clamp(c + (perChannel ? difference : vec3(dot(difference, LUMA))) * amount, 0., 1.);
  c = clamp((c - crush) / (1. - crush), 0., 1.);
  float luma = dot(c, LUMA);
  color = vec4(clamp(luma + (c - luma) * boost, 0., 1.), 1);
}`

const COPY_SHADER = `${COMMON}
uniform vec2 frame;
uniform float vignette;

void main() {
  vec2 middle = place(gl_FragCoord.xy) * frame - .5 - frame / 2.;
  float edge = smoothstep(.4, 1.1, length(middle) / length(frame / 2.));
  color = vec4(area() * (1. - edge * vignette), 1);
}`

type Uniforms = Record<string, number | number[]>
type Target = Size & { texture: WebGLTexture; framebuffer: WebGLFramebuffer; lastUsed: number }
type Finished = { key: string; level: number; target: Target }

// The numbers the tone shader needs, worked out once instead of per pixel.
function toneUniforms(adjustments: Adjustments): Uniforms {
  const { exposure, contrast, highlights, shadows, whites, blacks, temperature, tint, vibrance, saturation } = adjustments
  const blackPoint = (blacks / 100) * -0.15
  const steepness = (contrast / 100) * 3.4
  const sigmoid = (value: number) => 1 / (1 + Math.exp(-steepness * (value - 0.5)))
  return {
    balance: [1 + (temperature / 100) * 0.3, 1 - (tint / 100) * 0.25, 1 - (temperature / 100) * 0.3],
    light: 2 ** (exposure / 50),
    highlights: (highlights / 100) * 0.5,
    shadows: (shadows / 100) * 0.5,
    blackPoint,
    range: Math.max(0.05, 1 - (whites / 100) * 0.15 - blackPoint),
    curve: [steepness, sigmoid(0), sigmoid(1)],
    vibrance: (vibrance / 100) * 0.8,
    saturation: 1 + (saturation / 100) * 0.8,
  }
}

const blurUniforms = ({ centre, taps }: Blur): Uniforms => ({
  centre,
  tapCount: taps.length,
  taps: Array.from({ length: MOST_TAPS }, (_, index) => taps[index] ?? [0, 0]).flat(),
})

// Returns nothing when the graphics chip or its driver can't do this.
export function createGpuRenderer(): Renderer | undefined {
  const canvas = document.createElement('canvas')
  // The picture has to stay. Browser engines that draw the window without a
  // graphics chip read it again whenever they repaint, and would find it black.
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: true })
  if (!gl || gl.getParameter(gl.MAX_TEXTURE_SIZE) < 4096) return undefined

  function build(fragmentShader: string) {
    const program = gl!.createProgram()
    for (const [type, code] of [[gl!.VERTEX_SHADER, VERTEX_SHADER], [gl!.FRAGMENT_SHADER, fragmentShader]] as const) {
      const shader = gl!.createShader(type)!
      gl!.shaderSource(shader, code)
      gl!.compileShader(shader)
      gl!.attachShader(program, shader)
    }
    gl!.linkProgram(program)
    if (!gl!.getProgramParameter(program, gl!.LINK_STATUS)) return undefined

    const setters = new Map<string, (value: number | number[]) => void>()
    for (let index = 0; index < gl!.getProgramParameter(program, gl!.ACTIVE_UNIFORMS); index += 1) {
      const { name, type } = gl!.getActiveUniform(program, index)!
      const at = gl!.getUniformLocation(program, name)
      setters.set(name.replace('[0]', ''), (value) => {
        if (type === gl!.FLOAT) gl!.uniform1f(at, value as number)
        else if (type === gl!.FLOAT_VEC2) gl!.uniform2fv(at, value as number[])
        else if (type === gl!.FLOAT_VEC3) gl!.uniform3fv(at, value as number[])
        else gl!.uniform1i(at, value as number)
      })
    }
    return { program, setters }
  }

  const [tone, blur, detail, copy] = [TONE_SHADER, BLUR_SHADER, DETAIL_SHADER, COPY_SHADER].map(build)
  if (!tone || !blur || !detail || !copy) return undefined

  function createTexture(): WebGLTexture {
    const texture = gl!.createTexture()
    gl!.bindTexture(gl!.TEXTURE_2D, texture)
    for (const filter of [gl!.TEXTURE_MIN_FILTER, gl!.TEXTURE_MAG_FILTER]) gl!.texParameteri(gl!.TEXTURE_2D, filter, gl!.LINEAR)
    for (const wrap of [gl!.TEXTURE_WRAP_S, gl!.TEXTURE_WRAP_T]) gl!.texParameteri(gl!.TEXTURE_2D, wrap, gl!.CLAMP_TO_EDGE)
    return texture
  }

  // Pictures to work in, kept from frame to frame. Ten bits per colour instead
  // of eight, so that several adjustments in a row don't leave bands in a sky.
  const targets = new Map<string, Target>()
  let frames = 0
  function target(name: string, { width, height }: Size): Target {
    const key = `${name} ${width}x${height}`
    let found = targets.get(key)
    if (!found) {
      const texture = createTexture()
      gl!.texStorage2D(gl!.TEXTURE_2D, 1, gl!.RGB10_A2, width, height)
      const framebuffer = gl!.createFramebuffer()
      gl!.bindFramebuffer(gl!.FRAMEBUFFER, framebuffer)
      gl!.framebufferTexture2D(gl!.FRAMEBUFFER, gl!.COLOR_ATTACHMENT0, gl!.TEXTURE_2D, texture, 0)
      found = { width, height, texture, framebuffer, lastUsed: frames }
      targets.set(key, found)
    }
    found.lastUsed = frames
    return found
  }

  function freeUnusedTargets() {
    for (const [key, { texture, framebuffer, lastUsed }] of targets) {
      if (frames - lastUsed < 30) continue
      gl!.deleteFramebuffer(framebuffer)
      gl!.deleteTexture(texture)
      targets.delete(key)
    }
  }

  function run({ program, setters }: NonNullable<typeof tone>, to: Target | HTMLCanvasElement, textures: WebGLTexture[], uniforms: Uniforms) {
    gl!.bindFramebuffer(gl!.FRAMEBUFFER, 'framebuffer' in to ? to.framebuffer : null)
    gl!.viewport(0, 0, to.width, to.height)
    gl!.useProgram(program)
    textures.forEach((texture, unit) => {
      gl!.activeTexture(gl!.TEXTURE0 + unit)
      gl!.bindTexture(gl!.TEXTURE_2D, texture)
    })
    gl!.activeTexture(gl!.TEXTURE0)
    for (const [name, value] of Object.entries({ source: 0, blurred: 1, ...uniforms })) setters.get(name)?.(value)
    gl!.drawArrays(gl!.TRIANGLES, 0, 3)
  }

  // The whole of the source, `shrink` of its pixels to each new one.
  const all = ({ width, height }: Size, shrink = 1): Uniforms => ({ corner: [0, 0], across: [shrink / width, 0], down: [0, shrink / height] })

  const photo = createTexture()
  let picture: Picture | undefined
  let finished: Finished | undefined

  // Everything but the vignette, which costs nothing to do while showing it.
  function work(look: Look, { pixels, width, height }: Picture, level: number): Finished {
    const { vignette, ...adjustments } = look.adjustments
    const key = JSON.stringify([adjustments, look.rotation, look.crop, look.straighten, look.place])
    if (finished?.key === key && finished.level <= level) {
      finished.target.lastUsed = frames
      return finished
    }

    const frame = frameOf(look, width, height)
    const scale = pixels.width / width / 2 ** level
    const size = { width: Math.max(1, Math.round(frame.width * scale)), height: Math.max(1, Math.round(frame.height * scale)) }
    let [result, spare] = [target('a', size), target('b', size)]
    run(tone!, result, [photo], {
      ...toneUniforms(look.adjustments),
      corner: frame.corner,
      across: frame.across.map((value) => value / size.width),
      down: frame.down.map((value) => value / size.height),
      samples: Math.max(1, 2 ** (level - 1)),
    })

    for (const pass of detailPasses(look.adjustments, frame, scale)) {
      const { shrink } = pass.blur
      const small = { width: Math.ceil(size.width / shrink), height: Math.ceil(size.height / shrink) }
      const rows = target('rows', small)
      const taps = blurUniforms(pass.blur)
      let columns: Uniforms = { ...taps, along: [0, 1 / small.height] }
      let blurred = rows
      if (shrink === 1) {
        run(blur!, rows, [result.texture], { ...all(size), ...taps, along: [1 / small.width, 0] })
      } else {
        blurred = target('small', small)
        run(copy!, blurred, [result.texture], { ...all(size, shrink), samples: shrink / 2, frame: [1, 1], vignette: 0 })
        run(blur!, rows, [blurred.texture], { ...all(small), ...taps, along: [1 / small.width, 0] })
        run(blur!, blurred, [rows.texture], { ...all(small), ...columns })
        columns = { centre: 1, tapCount: 0 }
      }
      run(detail!, spare, [result.texture, blurred.texture], {
        ...columns,
        blurredStep: [1 / shrink / small.width, 1 / shrink / small.height],
        amount: pass.amount,
        crush: pass.crush,
        boost: pass.boost,
        perChannel: Number(pass.perChannel),
      })
      ;[result, spare] = [spare, result]
    }
    finished = { key, level, target: result }
    return finished
  }

  function whenDone(): Promise<void> {
    const fence = gl!.fenceSync(gl!.SYNC_GPU_COMMANDS_COMPLETE, 0)
    gl!.flush()
    return new Promise((resolve) => {
      const check = () => {
        if (fence && !gl!.isContextLost() && gl!.getSyncParameter(fence, gl!.SYNC_STATUS) !== gl!.SIGNALED) return void setTimeout(check, 1)
        gl!.deleteSync(fence)
        resolve()
      }
      setTimeout(check, 1)
    })
  }

  return {
    canvas,
    setPicture(next) {
      picture = next
      finished = undefined
      const { data, width, height } = next.pixels
      gl.bindTexture(gl.TEXTURE_2D, photo)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, data)
    },
    draw(look, size, level) {
      if (!picture) return Promise.resolve()
      frames += 1
      const { target: result, level: finestLevel } = work(look, picture, level)
      // Setting the size clears the canvas, even to what it already was.
      if (canvas.width !== size.width) canvas.width = size.width
      if (canvas.height !== size.height) canvas.height = size.height
      const frame = frameOf(look, picture.width, picture.height)
      run(copy, canvas, [result.texture], {
        // The canvas counts its rows from the bottom.
        corner: [0, 1],
        across: [1 / size.width, 0],
        down: [0, -1 / size.height],
        // One for each pixel of a picture of this level, even if it's a finer one.
        samples: Math.min(8, Math.max(1, Math.ceil(result.width / size.width / 2 ** (level - finestLevel) - 0.01))),
        frame: [frame.width, frame.height],
        vignette: (Math.max(0, look.adjustments.vignette) / 100) * 0.7,
      })
      freeUnusedTargets()
      return whenDone()
    },
  }
}
