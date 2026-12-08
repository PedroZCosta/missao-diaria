# Missão Diária, app local

Versão sem servidor: React 19, Vite, TypeScript, Tailwind v4, PWA (vite-plugin-pwa) e IndexedDB via `idb`. Os dados ficam no aparelho; use Ajustes para exportar e importar backup.

```bash
npm install
npm run dev        # desenvolvimento
npm run lint       # ESLint
npm test           # Vitest (regras puras, gravação local e sincronização com servidor falso)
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

## Agenda

A aba Agenda guarda eventos com hora, criados no app ou importados de arquivos `.ics`. No celular mostra um dia por vez; a partir de 1024 px, a grade da semana (segunda a domingo). Um evento pode repetir em dias da semana, com ou sem data final, e cada dia da série pode ser alterado ou apagado sozinho ("só este") sem mexer nos outros.

- **Onde mora no código:** regras em `src/dominio/agenda.ts` (validação do registro, expansão das repetições, textos, faixas da grade) e `src/dominio/ics.ts` (leitor de `.ics` próprio, sem biblioteca); gravação em `src/dados/banco.ts`; telas em `src/telas/Agenda*.tsx`.
- **Importar `.ics`:** até 20 arquivos de 1 MB por vez. Entram eventos com hora, com repetição semanal ou diária e datas excluídas. Dia inteiro, repetição mensal ou anual, ocorrência alterada no arquivo e evento sem `UID` ficam de fora, com o motivo na prévia. Reimportar o mesmo arquivo não duplica: o `id` sai do `UID`. Alarmes do arquivo são ignorados.
- **Hoje:** com pelo menos um evento cadastrado, "Agenda de hoje" passa a ler os eventos. Sem nenhum, continua valendo a agenda do arquivo de configuração.
- **Banco e backup:** o IndexedDB está na versão 5 (store `events`), e quem vem da versão 4 não perde nada. O backup sai com `schema_version` 5 e inclui os eventos; backups de 1 a 4 continuam sendo aceitos e não mexem nos eventos do aparelho.
- **Sincronização:** os eventos viajam na tabela `events`, com as mesmas regras das outras (a última alteração vence e a versão perdida fica em "Versões substituídas"). O servidor precisa conhecer a tabela **antes** de o app novo ir ao ar: aplique a migração 002 primeiro e publique o app depois. Sem ela, os eventos continuam no aparelho e no backup, e Ajustes mostra cada um como registro que não pôde ser enviado.
- **Testes:** os arquivos `.ics` usados nos testes são sintéticos e ficam em `src/dados/teste/ics-sinteticos.ts`.

Regras e fórmulas ficam em `src/dominio/` (ajustáveis em `config.ts`). Modelo de dados segue `docs/arquitetura.md`.
