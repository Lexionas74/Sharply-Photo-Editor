import { background } from './background'
import { createCpuRenderer } from './cpuRenderer'
import { createGpuRenderer, type Picture, type Renderer } from './gpuRenderer'
import type { Photo } from './library'
import { createPacer } from './pacer'
import { fitTilted, roomToCrop } from './cropBox'
import { fitFrame, frameOf, turnedSize, type Look } from './photoFrame'

export type Scene = {
  photo: Photo
  look: Look
  zoom: number
  // While the crop is being changed, the whole photo is on show, at this angle.
  tilt?: number
  // Read the photo, which may take a moment, and its small copy.
  open: () => Promise<Blob>
  openSmall: () => Promise<Blob>
  onProblem: (error: unknown) => void
}

// Photos are edited on a copy that is large enough to fill the screen, and at
// least as large as a developed RAW photo.
const copyEdge = () => Math.min(4096, Math.max(2400, Math.max(screen.width, screen.height) * devicePixelRatio))

async function readSmall(file: Blob, { width, height }: Photo): Promise<Picture> {
  const image = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const context = canvas.getContext('2d', { willReadFrequently: true })!
  context.drawImage(image, 0, 0)
  image.close()
  return { pixels: context.getImageData(0, 0, canvas.width, canvas.height), width, height }
}

// Shows the photo being edited. There is one stage for as long as the app runs,
// because starting up the graphics chip takes a moment each time.
export function createStage() {
  let host: HTMLElement | undefined
  let space = { width: 0, height: 0 }
  let scene: Scene | undefined
  // What the renderer has. For a moment, that can still be the photo before.
  let ready: { photo: Photo; picture: Picture } | undefined
  let failed = false
  let losses = 0
  let renderer = pickRenderer()

  function pickRenderer(): Renderer {
    // A graphics chip that keeps failing is no use.
    const next = (losses < 3 && createGpuRenderer()) || createCpuRenderer()
    next.canvas.style.width = '0'
    // The chip can go away at any time, when its driver restarts for example.
    // Everything that was on it is lost, so this starts over.
    next.canvas.addEventListener('webglcontextlost', () => {
      losses += 1
      renderer = pickRenderer()
      host?.replaceChildren(renderer.canvas)
      if (ready) renderer.setPicture(ready.picture)
      pacer.requestNew()
    }, { once: true })
    return next
  }

  // Puts the canvas in place, and tells how many pixels to draw on it.
  function arrange({ look, zoom, tilt }: Scene, { width, height, pixels }: Picture) {
    const room = tilt === undefined ? space : roomToCrop(space)
    const fit = fitFrame(frameOf(look, width, height), room, { zoom, density: devicePixelRatio, detail: pixels.width / width })
    const { style } = renderer.canvas
    style.width = `${fit.shown.width}px`
    style.height = `${fit.shown.height}px`
    style.transform = `scale(${zoom})`
    if (tilt !== undefined) {
      const full = turnedSize(look.rotation, { width, height })
      style.transform = `rotate(${tilt}deg) scale(${fitTilted(full, room, tilt) / fitTilted(full, room)})`
    }
    return fit.pixels
  }

  function draw(level: number) {
    // Never the photo before with the edits of this one.
    if (!host || !space.width || !scene || !ready || ready.photo.key !== scene.photo.key) return undefined
    return renderer.draw(scene.look, arrange(scene, ready.picture), level)
  }

  const pacer = createPacer(draw)

  // Photos are read one at a time, and only if they are still wanted when their
  // turn comes, so going through them quickly doesn't pile up work.
  let reading: Promise<void> = Promise.resolve()

  function read(photo: Photo) {
    const wanted = () => scene?.photo === photo
    const use = (picture: Picture) => {
      if (!wanted()) return
      ready = { photo, picture }
      renderer.setPicture(picture)
      pacer.requestNew()
    }

    // The library's small copy stands in for the time being, unless the photo
    // is on show already and only its camera profile has changed.
    let finished = false
    if (ready?.photo.key !== photo.key) scene!.openSmall().then((file) => readSmall(file, photo)).then((picture) => finished || use(picture), () => {})

    reading = reading.then(async () => {
      if (!wanted()) return
      const file = await scene!.open()
      if (!wanted()) return
      const picture = await background.ask('open', file, copyEdge())
      finished = true
      use(picture)
    }).catch((error) => {
      if (!wanted()) return
      failed = true
      scene!.onProblem(error)
    })
  }

  return {
    // Puts the picture in `element` and keeps it fitted. Returns how to stop.
    attach(element: HTMLElement) {
      host = element
      element.append(renderer.canvas)
      // Another chance for a photo that couldn't be read.
      if (failed) scene = undefined
      const resize = new ResizeObserver(([{ contentRect }]) => {
        space = { width: contentRect.width, height: contentRect.height }
        pacer.request()
      })
      resize.observe(element)
      return () => {
        resize.disconnect()
        host = undefined
      }
    },

    show(next: Scene) {
      const last = scene
      scene = next
      if (last?.photo !== next.photo) {
        failed = false
        read(next.photo)
      } else if (last.tilt !== undefined && next.tilt !== undefined && last.zoom === next.zoom && JSON.stringify(last.look) === JSON.stringify(next.look)) {
        // The browser can turn a finished picture by itself.
        if (host && space.width && ready) arrange(next, ready.picture)
        return
      }
      pacer.request()
    },
  }
}
