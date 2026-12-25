import { startBackground } from './background'
import type { Renderer } from './gpuRenderer'

// For computers where the graphics chip can't be used. A picture takes many
// times longer this way, but it's made in the background, so the slider and
// the rest of the app stay responsive while the photo catches up.
export function createCpuRenderer(): Renderer {
  // This one doesn't end, because it holds on to the photo.
  const background = startBackground(Infinity)
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d', { alpha: false })

  return {
    canvas,
    setPicture({ pixels }) {
      void background.ask('startEditing', pixels)
    },
    async draw(look, size, level) {
      const picture = await background.ask('edit', look, size, level)
      canvas.width = picture.width
      canvas.height = picture.height
      context?.drawImage(picture, 0, 0)
      picture.close()
    },
  }
}
