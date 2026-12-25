import { background } from './background'
import { createCpuRenderer } from './cpuRenderer'
import { createGpuRenderer, type Picture, type Renderer } from './gpuRenderer'
import type { Photo } from './library'
import { createPacer } from './pacer'
import { fitFrame, frameOf, type Look } from './photoFrame'

export type Scene = {
  photo: Photo
  look: Look
  zoom: number
  // Reads the photo, which may take a moment.
  open: () => Promise<Blob>
  onProblem: (error: unknown) => void
}

// Photos are edited on a copy that is large enough to fill the screen, and at
// least as large as a developed RAW photo.
const copyEdge = () => Math.min(4096, Math.max(2400, Math.max(screen.width, screen.height) * devicePixelRatio))

async function readThumbnail({ thumbnail, width, height }: Photo): Promise<Picture> {
  const image = new Image()
  image.src = thumbnail
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const context = canvas.getContext('2d', { willReadFrequently: true })!
  context.drawImage(image, 0, 0)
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

  function draw(level: number) {
    // Never the photo before with the edits of this one.
    if (!host || !space.width || !scene || !ready || ready.photo.key !== scene.photo.key) return undefined
    const { look, zoom } = scene
    const { width, height, pixels } = ready.picture
    const fit = fitFrame(frameOf(look, width, height), space, { zoom, density: devicePixelRatio, detail: pixels.width / width })
    renderer.canvas.style.width = `${fit.shown.width}px`
    renderer.canvas.style.height = `${fit.shown.height}px`
    renderer.canvas.style.transform = `scale(${zoom})`
    return renderer.draw(look, fit.pixels, level)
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
    if (ready?.photo.key !== photo.key) readThumbnail(photo).then((picture) => finished || use(picture), () => {})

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
      const isNew = scene?.photo !== next.photo
      scene = next
      if (isNew) {
        failed = false
        read(next.photo)
      }
      pacer.request()
    },
  }
}
