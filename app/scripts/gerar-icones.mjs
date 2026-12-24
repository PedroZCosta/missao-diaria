// Gera os ícones PNG do app a partir do SVG mestre (scripts/icone.svg), renderizando no Chromium.
// Os filtros de luz do desenho variam entre renderizadores; o Chromium é a referência.
// O Playwright não é dependência do projeto: roda via npx, com a versão fixada abaixo
// (a mesma dos navegadores já baixados na máquina):
//   npm run icons
//   (equivale a: npx -y -p playwright@1.66.1 node scripts/gerar-icones.mjs)
// Os PNGs gerados ficam commitados em public/, então o build e o CI não dependem do Playwright.
// O favicon.svg é uma versão simplificada do mesmo desenho, mantida à mão em public/.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const aqui = dirname(fileURLToPath(import.meta.url))
const publico = join(aqui, '..', 'public')
const mestre = readFileSync(join(aqui, 'icone.svg'), 'utf8')

// O npx só põe o node_modules/.bin do pacote no PATH; a partir dele achamos o Playwright.
function carregarPlaywright() {
  const pastas = (process.env.PATH ?? '').split(':').filter((p) => p.endsWith(join('node_modules', '.bin')))
  for (const bin of pastas) {
    try {
      return createRequire(join(bin, '..', 'x.js'))('playwright')
    } catch {
      // tenta a próxima pasta do PATH
    }
  }
  console.error('Playwright não encontrado. Rode com: npx -y -p playwright@1.66.1 node scripts/gerar-icones.mjs')
  process.exit(1)
}

// Na versão maskable o check precisa caber na zona segura central (círculo de 80% do lado):
// reduzimos só o grupo da forma, sobre o mesmo fundo, sem cortar nada.
const ESCALA_MASKABLE = 0.8

const saidas = [
  { arquivo: 'apple-touch-icon.png', lado: 180, escala: 1 },
  { arquivo: 'pwa-192.png', lado: 192, escala: 1 },
  { arquivo: 'pwa-512.png', lado: 512, escala: 1 },
  { arquivo: 'pwa-maskable-512.png', lado: 512, escala: ESCALA_MASKABLE },
]

const { chromium } = carregarPlaywright()
const navegador = await chromium.launch()
try {
  for (const { arquivo, lado, escala } of saidas) {
    const pagina = await navegador.newPage({ viewport: { width: lado, height: lado } })
    let svg = mestre.replace('width="1024" height="1024"', `width="${lado}" height="${lado}"`)
    if (escala !== 1) {
      const t = `translate(512 512) scale(${escala}) translate(-512 -512)`
      svg = svg.replace('<g id="forma">', `<g id="forma" transform="${t}">`)
    }
    await pagina.setContent(`<!doctype html><body style="margin:0;background:#fff">${svg}</body>`)
    await pagina.waitForTimeout(300)
    // Sem omitBackground: o PNG sai opaco, como o iOS espera no apple-touch-icon.
    await pagina.screenshot({ path: join(publico, arquivo), clip: { x: 0, y: 0, width: lado, height: lado } })
    await pagina.close()
    console.log(`${arquivo} ${lado}x${lado}`)
  }
} finally {
  await navegador.close()
}
