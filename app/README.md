# Missão Diária, app local

Versão sem servidor: React 19, Vite, TypeScript, Tailwind v4, PWA (vite-plugin-pwa) e IndexedDB via `idb`. Os dados ficam no aparelho; use Ajustes para exportar e importar backup.

```bash
npm install
npm run dev        # desenvolvimento
npm run lint       # ESLint
npm test           # Vitest (regras puras e gravação local)
npm run build      # tsc + vite build, gera dist/ e o service worker
npm run preview    # serve o build
npm run icons      # regenera os PNGs de public/
```

Base de publicação: `BASE_PATH=/missao-diaria/ npm run build` (padrão `/`). Requer Node 22.

Regras e fórmulas ficam em `src/dominio/` (ajustáveis em `config.ts`). Modelo de dados segue `docs/arquitetura.md`.
