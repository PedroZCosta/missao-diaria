// Gera os ícones PNG do app (sem dependências): fundo porcelana, anel de progresso e um raio.
import { deflateSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'

const BG = [248, 246, 242]
const TEAL = [15, 118, 110]
const TRACK = [226, 221, 212]
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc = (buf) => {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (tipo, dados) => {
  const t = Buffer.from(tipo)
  const len = Buffer.alloc(4)
  len.writeUInt32BE(dados.length)
  const c = Buffer.alloc(4)
  c.writeUInt32BE(crc(Buffer.concat([t, dados])))
  return Buffer.concat([len, t, dados, c])
}
// Raio em coordenadas de 0 a 1
const RAIO = [[0.56, 0.3], [0.4, 0.54], [0.5, 0.54], [0.44, 0.72], [0.62, 0.45], [0.52, 0.45]]
const dentro = (x, y, poly) => {
  let r = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) r = !r
  }
  return r
}
function cor(x, y) {
  const dx = x - 0.5, dy = y - 0.5
  const d = Math.hypot(dx, dy)
  if (dentro(x, y, RAIO)) return TEAL
  if (Math.abs(d - 0.3) < 0.035) {
    // anel com abertura no canto superior direito, como um progresso de 78%
    const ang = (Math.atan2(dy, dx) * 180) / Math.PI + 90
    const a = (ang + 360) % 360
    return a <= 280 ? TEAL : TRACK
  }
  return BG
}
function png(tam) {
  const SS = 3
  const linhas = []
  for (let py = 0; py < tam; py++) {
    const linha = Buffer.alloc(1 + tam * 3)
    for (let px = 0; px < tam; px++) {
      let r = 0, g = 0, b = 0
      for (let sy = 0; sy < SS; sy++)
        for (let sx = 0; sx < SS; sx++) {
          const c = cor((px + (sx + 0.5) / SS) / tam, (py + (sy + 0.5) / SS) / tam)
          r += c[0]; g += c[1]; b += c[2]
        }
      const n = SS * SS
      linha[1 + px * 3] = Math.round(r / n)
      linha[2 + px * 3] = Math.round(g / n)
      linha[3 + px * 3] = Math.round(b / n)
    }
    linhas.push(linha)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(tam, 0); ihdr.writeUInt32BE(tam, 4)
  ihdr[8] = 8; ihdr[9] = 2
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(linhas))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
writeFileSync('public/pwa-192.png', png(192))
writeFileSync('public/pwa-512.png', png(512))
writeFileSync('public/apple-touch-icon.png', png(180))
writeFileSync(
  'public/favicon.svg',
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="22" fill="#f8f6f2"/><circle cx="50" cy="50" r="30" fill="none" stroke="#0f766e" stroke-width="7" stroke-dasharray="147 200" transform="rotate(-90 50 50)"/><path d="M56 30L40 54h10l-6 18 18-27H52z" fill="#0f766e"/></svg>\n`,
)
console.log('Ícones gerados em public/')
