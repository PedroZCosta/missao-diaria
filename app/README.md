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

## Sincronização entre aparelhos (opcional)

Sem configuração, o app não fala com servidor nenhum. Para ligar a sincronização, o build precisa de duas variáveis do Vite (modelo em `.env.example`):

| Variável | Valor |
|---|---|
| `VITE_SUPABASE_URL` | endereço do seu projeto Supabase |
| `VITE_SUPABASE_KEY` | chave pública do projeto (a `sb_publishable_...`, nunca a secreta) |

Em desenvolvimento, copie `.env.example` para `.env.local` e preencha. Sem as duas, a seção "Sincronização" não aparece em Ajustes e nada muda no app. Com elas, o login é por e-mail e senha (o usuário é criado por você no painel do Supabase, em Authentication; o app não cria conta, não troca nem recupera senha, e nunca guarda a senha) e os dados seguem o protocolo de `src/dados/sync.ts`. Tudo o que depende do Supabase fica em `src/dados/sync-http.ts`.

Regras e fórmulas ficam em `src/dominio/` (ajustáveis em `config.ts`). Modelo de dados segue `docs/arquitetura.md`.
