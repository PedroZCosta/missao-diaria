# Missão Diária

App pessoal de metas e check-ins em estilo mini-game (XP, níveis por área, sequências), instalável no iPhone como PWA. Também é projeto de portfólio (Node/NestJS, Postgres, nuvem e IA).

## Status

Versão local em `app/`: PWA que salva os dados só no aparelho (IndexedDB), com check-ins da manhã e da noite, água, XP, sequência, gastos e backup em JSON. A API (NestJS e Postgres) vem depois.

## Configuração pessoal

O código não tem dados pessoais. Nome, nomes das áreas, metas sugeridas e agenda entram por um arquivo JSON importado em Ajustes > Importar configuração, e ficam só no aparelho. Veja o formato em `docs/exemplo-configuracao.json`.

## Rodar o app local

```bash
cd app
npm install
npm run dev
```

## Publicar no GitHub Pages

1. Criar um repositório público no GitHub.
2. Fazer o push da branch `main`.
3. Em Settings > Pages, escolher Source: GitHub Actions.

O workflow `.github/workflows/deploy-pages.yml` roda os testes, gera o build e publica a cada push na `main` (ou manualmente, pela aba Actions).

## Instalar no iPhone

1. Abrir o endereço do app no Safari.
2. Tocar em Compartilhar e depois em Adicionar à Tela de Início.
3. Abrir sempre pelo ícone da Tela de Início, nunca pelo Safari.

## Privacidade

Os dados ficam só no aparelho. O repositório público contém apenas o código.

## Backup

Exportar o JSON toda semana pela tela de Ajustes. Trocar de endereço (outro domínio ou repositório) cria um armazenamento novo e vazio, então é preciso exportar antes e importar depois.
