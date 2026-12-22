import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { faseDoCeu, type FaseDoCeu } from '../dominio/ceu'

// Céu de ambiente no topo de todas as telas: muda com a hora e fica claro o bastante para o texto escuro por cima.
// Só decoração: fica atrás do conteúdo, fora da leitura de tela e dos toques. As cores vivem no CSS (.ceu).
// As nuvens, as estrelas e a lua são pintadas UMA vez num canvas fora da tela (ruído fractal com luz por cima e
// sombra na base) e viram imagem de fundo; depois só transform e opacity animam, o que custa pouco no Safari do iPhone.
const REAVALIAR_MS = 5 * 60 * 1000

type Camada = {
  nome: 'fundo' | 'meio' | 'frente'
  larg: number; alt: number // tamanho da faixa na tela, em px; ela repete na horizontal
  nuvens: number; largura: [number, number] // quantas nuvens por faixa e a largura delas, em px
  cirros: boolean // véu fino e esticado bem alto, só na camada de trás
  semente: number
}

/** Três profundidades: as de trás menores, mais apagadas e mais lentas (velocidade e opacidade no CSS). */
const CAMADAS: Camada[] = [
  { nome: 'fundo', larg: 640, alt: 120, nuvens: 4, largura: [70, 130], cirros: true, semente: 11 },
  { nome: 'meio', larg: 880, alt: 150, nuvens: 3, largura: [130, 210], cirros: false, semente: 23 },
  { nome: 'frente', larg: 1180, alt: 210, nuvens: 3, largura: [210, 320], cirros: false, semente: 41 },
]
/** Resolução da textura em relação ao tamanho na tela: nuvem é difusa, não precisa de mais. */
const ESCALA = 0.7

type Texturas = { fase: FaseDoCeu; nuvens: Partial<Record<Camada['nome'], string>>; estrelas: string[]; lua?: string }
const cache = new Map<string, Texturas>()

// ---------- ruído fractal periódico na horizontal (a faixa de nuvens emenda sem costura ao repetir) ----------
function sorteio(x: number, y: number, s: number) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1442695041)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
function ruido(x: number, y: number, periodo: number, s: number) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi
  const x0 = ((xi % periodo) + periodo) % periodo, x1 = (x0 + 1) % periodo
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10)
  const a = sorteio(x0, yi, s), b = sorteio(x1, yi, s), c = sorteio(x0, yi + 1, s), d = sorteio(x1, yi + 1, s)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}
function fractal(x: number, y: number, periodo: number, oitavas: number, s: number) {
  let soma = 0, amp = 0.5, norma = 0
  for (let o = 0; o < oitavas; o++) {
    soma += amp * ruido(x, y, periodo, s + o * 101)
    norma += amp
    x *= 2; y *= 2; periodo *= 2; amp *= 0.5
  }
  return soma / norma
}
const suave = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
function rgb(cor: string): [number, number, number] {
  const h = cor.trim().replace('#', '')
  return h.length === 6 ? [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number] : [255, 255, 255]
}
function tela(l: number, a: number) {
  const c = document.createElement('canvas')
  c.width = l; c.height = a
  return c
}

/** Sorteio repetível: a mesma semente desenha sempre o mesmo céu. */
function sorteador(semente: number) {
  let s = semente >>> 0
  return () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296)
}

/** Gomos: duas grades de ruído com passos diferentes, para a luz não denunciar a malha quadrada. */
function relevoEm(u: number, v: number, periodo: number, s: number) {
  const a = Math.max(2, Math.round(periodo / 2)), b = Math.max(3, Math.round(periodo * 0.71))
  return fractal(u * a, v * a, a, 3, s + 9) + fractal(u * b + 0.37, v * b + 0.61, b, 3, s + 13)
}

/** Faixa de nuvens: cúmulos de base reta e topo em torres, contorno esgarçado pelo ruído, e luz vinda de cima. */
function pintarNuvens(cam: Camada, luz: [number, number, number], sombra: [number, number, number]) {
  const L = Math.round(cam.larg * ESCALA), A = Math.round(cam.alt * ESCALA)
  const c = tela(L, A), g = c.getContext('2d')
  if (!g) return undefined
  const dens = new Float32Array(L * A)
  const relevo = new Float32Array(L * A) // gomos dentro da nuvem: positivo onde a superfície olha para cima
  const sorte = sorteador(cam.semente)
  // véu de cirros: ruído esticado na horizontal, bem ralo, na metade de cima da faixa
  if (cam.cirros) {
    for (let y = 0; y < A; y++) {
      const v = y / A, env = suave(0, 0.25, v) * (1 - suave(0.35, 0.7, v))
      if (env <= 0) continue
      for (let x = 0; x < L; x++) {
        const n = fractal((x / L) * 5 + fractal((x / L) * 3, v * 2, 3, 2, cam.semente) * 0.6, v * 3.5, 5, 5, cam.semente + 5)
        dens[y * L + x] = suave(0.46, 0.8, n) * env * 0.5
      }
    }
  }
  for (let k = 0; k < cam.nuvens; k++) {
    const w = (cam.largura[0] + sorte() * (cam.largura[1] - cam.largura[0])) * ESCALA
    const h = w * (0.34 + sorte() * 0.14)
    const cx = ((k + 0.25 + sorte() * 0.5) / cam.nuvens) * L
    const base = A * (0.62 + sorte() * 0.22)
    // torres do topo: cada uma é uma cúpula; o contorno final é a maior delas em cada ponto
    const torres = Array.from({ length: 5 }, () => ({ o: (sorte() - 0.5) * 1.2, l: 0.22 + sorte() * 0.3, a: 0.4 + sorte() * 0.45 }))
    torres.push({ o: 0, l: 1, a: 0.38 })
    const sem = cam.semente + k * 31
    const periodo = Math.round(cam.larg / ((cam.largura[0] + cam.largura[1]) / 14))
    const y0 = Math.max(0, Math.floor(base - h * 1.25)), y1 = Math.min(A, Math.ceil(base + h * 0.25))
    for (let y = y0; y < y1; y++) {
      const sobe = (base - y) / h // altura acima da base, em alturas de nuvem
      for (let xi = Math.floor(cx - w * 0.6); xi < Math.ceil(cx + w * 0.6); xi++) {
        const x = ((xi % L) + L) % L
        const dx = (xi - cx) / (w / 2)
        let topo = 0
        for (const t of torres) {
          const q = (dx - t.o) / t.l
          if (q > -1 && q < 1) topo = Math.max(topo, t.a * Math.sqrt(1 - q * q))
        }
        const n = fractal((x / L) * periodo, (y / L) * periodo, periodo, 5, sem)
        const borda = topo - sobe + (n - 0.5) * 0.5
        const fundoReto = suave(-0.04, 0.07, sobe + (n - 0.5) * 0.08)
        const d = suave(0, 0.2, borda) * fundoReto * (0.75 + 0.5 * n)
        if (d <= 0) continue
        const gomo = relevoEm(x / L, y / L, periodo, sem) - relevoEm(x / L, (y - 4 * ESCALA) / L, periodo, sem)
        const i = y * L + x
        if (d > dens[i]) relevo[i] = gomo
        dens[i] = 1 - (1 - dens[i]) * (1 - Math.min(1, d))
      }
    }
  }
  // luz de cima: quanto mais nuvem acima do ponto, mais sombra (topo claro, base cinza, bordas finas translúcidas)
  const passos = [2, 4, 7, 11, 16, 23, 32].map((p) => Math.max(1, Math.round(p * ESCALA * (cam.alt / 200))))
  const img = g.createImageData(L, A), px = img.data
  for (let y = 0; y < A; y++) {
    for (let x = 0; x < L; x++) {
      const d = dens[y * L + x]
      if (d <= 0.003) continue
      let acima = 0
      for (const p of passos) if (y - p >= 0) acima += dens[(y - p) * L + x]
      const s = Math.min(1, Math.max(0, Math.pow(1 - Math.exp(-acima * 0.45), 1.3) * 0.85 - relevo[y * L + x] * 4))
      const i = (y * L + x) * 4
      px[i] = luz[0] + (sombra[0] - luz[0]) * s
      px[i + 1] = luz[1] + (sombra[1] - luz[1]) * s
      px[i + 2] = luz[2] + (sombra[2] - luz[2]) * s
      px[i + 3] = 255 * Math.min(1, Math.pow(d, 0.8))
    }
  }
  g.putImageData(img, 0, 0)
  return c.toDataURL('image/png')
}

/** Três camadas de estrelas de tamanhos e brilhos variados; cada uma cintila no seu ritmo (CSS). */
function pintarEstrelas(cor: [number, number, number], dpr: number) {
  const aleatorio = sorteador(9301)
  const L = 420, A = 240
  const urls: string[] = []
  for (let k = 0; k < 3; k++) {
    const c = tela(L * dpr, A * dpr), g = c.getContext('2d')
    if (!g) return []
    g.scale(dpr, dpr)
    for (let i = 0; i < 26; i++) {
      const x = aleatorio() * L, y = Math.pow(aleatorio(), 1.3) * A
      const r = 0.35 + Math.pow(aleatorio(), 3) * 1.1, a = 0.45 + aleatorio() * 0.55
      if (r > 0.8) {
        const halo = g.createRadialGradient(x, y, 0, x, y, r * 4)
        halo.addColorStop(0, `rgba(${cor.join(',')},${a * 0.35})`)
        halo.addColorStop(1, `rgba(${cor.join(',')},0)`)
        g.fillStyle = halo
        g.fillRect(x - r * 4, y - r * 4, r * 8, r * 8)
      }
      g.fillStyle = `rgba(${cor.join(',')},${a})`
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill()
    }
    urls.push(c.toDataURL('image/png'))
  }
  return urls
}

/** Lua cheia esférica: luz de lado, borda escurecida e mares em tom mais frio. */
function pintarLua(dpr: number) {
  const R = 20 * dpr, T = R * 2 + 2
  const c = tela(T, T), g = c.getContext('2d')
  if (!g) return undefined
  const img = g.createImageData(T, T), px = img.data
  const lx = 0.45, ly = -0.25, lz = Math.sqrt(1 - lx * lx - ly * ly)
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < T; x++) {
      const nx = (x + 0.5 - T / 2) / R, ny = (y + 0.5 - T / 2) / R, r2 = nx * nx + ny * ny
      if (r2 > 1) continue
      const nz = Math.sqrt(1 - r2)
      const luz = 0.8 + 0.2 * Math.max(0, nx * lx + ny * ly + nz * lz)
      const mar = suave(0.48, 0.64, fractal(nx * 2.2 + 3, ny * 2.2 + 3, 64, 4, 5)) * 0.14
      const k = Math.min(1, luz * (1 - mar) * (0.9 + 0.1 * nz))
      const i = (y * T + x) * 4
      px[i] = 252 * k; px[i + 1] = 249 * k; px[i + 2] = 238 * k
      px[i + 3] = 255 * Math.min(1, (1 - Math.sqrt(r2)) * R * 1.2)
    }
  }
  g.putImageData(img, 0, 0)
  return c.toDataURL('image/png')
}

function gerarTexturas(el: HTMLElement, fase: FaseDoCeu): Texturas {
  const css = getComputedStyle(el)
  const luz = rgb(css.getPropertyValue('--ceu-luz')), sombra = rgb(css.getPropertyValue('--ceu-sombra'))
  const dpr = Math.min(3, Math.max(1, Math.round(window.devicePixelRatio || 1)))
  const chave = `${fase}|${luz}|${sombra}|${dpr}`
  const pronto = cache.get(chave)
  if (pronto) return pronto
  const noite = fase === 'noite'
  const nuvens: Texturas['nuvens'] = {}
  for (const cam of CAMADAS) if (!noite || cam.nome !== 'frente') nuvens[cam.nome] = pintarNuvens(cam, luz, sombra)
  const t: Texturas = {
    fase,
    nuvens,
    estrelas: noite ? pintarEstrelas(rgb(css.getPropertyValue('--ceu-estrela')), dpr) : [],
    lua: noite ? pintarLua(dpr) : undefined,
  }
  cache.set(chave, t)
  return t
}

const fundo = (url?: string): CSSProperties | undefined => (url ? { backgroundImage: `url(${url})` } : undefined)

/** `fase` fixa o céu numa fase (vitrine e prints); sem ela, segue o relógio. */
export function Ceu({ forte = false, fase: faseFixa }: { forte?: boolean; fase?: FaseDoCeu }) {
  const [faseDoRelogio, setFase] = useState<FaseDoCeu>(() => faseDoCeu(new Date()))
  const fase = faseFixa ?? faseDoRelogio
  const ref = useRef<HTMLDivElement>(null)
  const [tex, setTex] = useState<Texturas | null>(null)
  useEffect(() => {
    const id = window.setInterval(() => setFase(faseDoCeu(new Date())), REAVALIAR_MS)
    return () => window.clearInterval(id)
  }, [])
  // pinta fora do primeiro quadro; as camadas entram com um fade quando a imagem fica pronta
  useEffect(() => {
    const id = window.setTimeout(() => {
      if (ref.current) setTex(gerarTexturas(ref.current, fase))
    }, 30)
    return () => window.clearTimeout(id)
  }, [fase])
  const atual = tex?.fase === fase ? tex : null
  const noite = fase === 'noite'
  return (
    <div ref={ref} className={`ceu ${fase}${forte ? ' forte' : ''}${atual ? ' pronto' : ''}`} aria-hidden="true" data-fase={fase}>
      <div className="astro" />
      {noite && atual && (
        <>
          {atual.estrelas.map((url, i) => <div key={i} className={`estrelas e${i + 1}`} style={fundo(url)} />)}
          {atual.lua && <div className="lua" style={fundo(atual.lua)} />}
        </>
      )}
      {CAMADAS.filter((c) => !noite || c.nome !== 'frente').map((c) => (
        <div
          key={c.nome}
          className={`camada ${c.nome}`}
          style={{ ...fundo(atual?.nuvens[c.nome]), ['--tile' as string]: `${c.larg}px`, ['--alt' as string]: `${c.alt}px` }}
        />
      ))}
    </div>
  )
}
