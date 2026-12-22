// Original dusk panorama, drawn at half resolution for crisp stepped ridges.
export function draw(canvas: HTMLCanvasElement) {
  const w = (canvas.width = Math.ceil((canvas.clientWidth * 210) / canvas.clientHeight)),
    h = (canvas.height = 210)
  const c = canvas.getContext('2d')!
  let seed = 421
  function rand() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const sky = c.createLinearGradient(0, 0, 0, 174)
  ;['#101733', '#203363', '#4559a0', '#978ad1', '#f5a997', '#ffc797'].forEach((v, i) =>
    sky.addColorStop(i / 5, v),
  )
  c.fillStyle = sky
  c.fillRect(0, 0, w, h)
  const sx = Math.floor(w * (w < 570 ? 0.846 : 0.79)),
    sy = 86
  const glow = c.createRadialGradient(sx, sy, 15, sx, sy, 120)
  glow.addColorStop(0, '#ffccac77')
  glow.addColorStop(1, '#f998de00')
  c.fillStyle = glow
  c.fillRect(0, 0, w, h)
  function dot(x: number, y: number, r: number, color: string) {
    c.fillStyle = color
    for (let k = -r; k <= r; k++) {
      let s = Math.round(Math.sqrt(r * r - k * k))
      c.fillRect(x - s, y + k, 2 * s + 1, 1)
    }
  }
  for (let i = 0; i < w * 0.32; i++) {
    const x = Math.floor(rand() * w),
      y = Math.floor(rand() * 104)
    c.fillStyle = 'rgba(255,255,255,' + (0.26 + 0.72 * rand()) + ')'
    c.fillRect(x, y, 1, 1)
    if (i % 23 === 0) {
      c.fillRect(x - 1, y, 3, 1)
      c.fillRect(x, y - 2, 1, 5)
    }
  }
  for (const [x, y] of [
    [0.62, 64],
    [0.89, 38],
    [0.09, 65],
  ])
    for (let t = 0; t < 36; t++) {
      c.fillStyle = 'rgba(222,245,255,' + 0.84 * (1 - t / 36) + ')'
      c.fillRect(Math.round(x * w) + t, y - Math.round(t * 0.39), 1, 1)
    }
  dot(sx, sy, 18, '#fff4d2')
  for (let i = 0; i < 26; i++) {
    const x = Math.floor(rand() * w),
      y = 89 + Math.floor(rand() * 38)
    for (let j = 0; j < 6; j++) {
      c.fillStyle = '#ffd0bd44'
      c.fillRect(x + Math.floor(rand() * 30), y + Math.floor(rand() * 4), Math.floor(rand() * 36), 1)
    }
  }
  for (let layer = 0; layer < 4; layer++) {
    let noise = 0
    for (let x = 0; x < w; x++) {
      noise = noise * 0.96 + rand() * 2.8 - 1.4
      const y = Math.round(
        115 +
          layer * 20 +
          Math.sin(x / 59 + layer * 2) * 11 +
          Math.sin(x / 23 + layer) * 5 +
          noise -
          20 * Math.abs(x / w - 0.55),
      )
      c.fillStyle = ['#746da9', '#484d8b', '#293869', '#13224a'][layer]
      c.fillRect(x, y, 1, h)
      if (layer >= 2 && rand() < 0.18) {
        const size = Math.floor(rand() * (layer === 3 ? 36 : 12)) + 6
        for (let i = 0; i < size; i++) {
          const side = Math.round((((i % 5) * 0.5 + i * 0.09) * size) / 36)
          c.fillRect(x - side, y - size + i, 1 + side * 2, 1)
        }
      }
    }
  }
}
