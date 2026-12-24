// A saved rotation is measured from the way the photo opens. When Sharply starts
// turning a photo upright by itself, a rotation chosen before that has to be
// measured again, or the photo would be turned twice. A photo that was never
// turned by hand stays at 0, so it simply opens upright.
export function remeasureRotation(rotation: number, openedAt: number, opensAt: number): number {
  if (rotation % 360 === 0) return 0
  return (((rotation - (opensAt - openedAt)) % 360) + 360) % 360
}
