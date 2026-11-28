<p align="center">
  <img src="docs/assets/banner.jpg" alt="Leilão Tracker — Análise financeira, coleta automática e inteligência de mercado para leilões de veículos" width="100%" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Next.js-16-15171C?style=flat-square&logo=nextdotjs&logoColor=white" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/React-19-15171C?style=flat-square&logo=react&logoColor=white" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-Strict-2B45C8?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript Strict" />
  <img src="https://img.shields.io/badge/Prisma-7-15171C?style=flat-square&logo=prisma&logoColor=white" alt="Prisma 7" />
  <img src="https://img.shields.io/badge/Supabase-PostgreSQL-15171C?style=flat-square&logo=supabase&logoColor=white" alt="Supabase" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-4-15171C?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS 4" />
</p>

# Leilão Tracker

Aplicação web para estudar e acompanhar leilões de veículos no Brasil, calcular o **limite de lance** antes do encerramento, preservar o histórico imutável de decisões e comparar estimativas com os preços reais de arremate.

> **Pergunta central do produto:**
> *“Considerando minhas estimativas de valor, custos e margem, quanto posso pagar por este lote?”*

---

## Principais funcionalidades

### 1. Coleta automática de leilões e tabela FIPE
- **11 fontes integradas** em paralelo (`src/sources/`): **Leilo**, **Pátio Estadual São Carlos**, **Freitas**, **Detran-MG**, **Leilão Online**, **Detran-SC**, **Superbid**, **Leilões PB**, **Leilões Freire**, **Lance Certo** e **Leilão Brasil** (com suporte a flag `supportsFinalPrice` para expandir o catálogo sem poluir estimativas).
- **Casamento automático com a FIPE:** anúncios sem valor de mercado informado pela fonte são associados automaticamente à tabela FIPE oficial do mês (via dataset público *fipeX*), com reaproveitamento de correlações e ajuste manual quando necessário.
- **Coleta em 2 modos + Refresh sob demanda:** coleta completa (`full`) 3×/dia (06h17, 14h17 e 22h17 BRT), coleta expressa de lotes acompanhados (`tracked`) de hora em hora em horário comercial (seg–sex, 09h–19h BRT) e botão **"Atualizar agora"** com cooldown atômico de 3 min por anúncio.

### 2. Análise financeira v3, Pós-Arremate e Dossiê PDF
- **Calculadora de lance máximo v3 (`FORMULA_VERSION = 3`):** estima o maior lance viável considerando valor de venda esperado, reparos, documentação, transporte/guincho, pneus, revisão, comissão, débitos/IPVA, custos de venda, impostos, reserva para imprevistos, margem desejada (por perfil operacional: *Revendedor*, *Assessor* ou *Uso próprio*) e prazo de giro (ROI total, mensal e lucro/dia) — tudo em centavos inteiros (`Cents`).
- **Auditoria determinística de edital + Checklist de diligência:** analisa PDFs ou texto colado do edital no servidor (sem LLM pago) destacando débitos, taxas extras e prazos com citação literal, além de checklist de 7 verificações pré-lance.
- **Snapshots imutáveis e Dossiê A4 imprimível (`/lotes/[id]/dossie`):** ao **fixar** uma análise antes do leilão, as premissas e o limite ficam congelados; qualquer lote gera um dossiê limpo pronto para impressão/PDF via `@media print`.
- **Carteira Pós-Arremate (`/minhas-analises?vista=carteira`):** acompanha lotes arrematados da aquisição à revenda com despesas reais por categoria, P&L realizado e comparativo Previsto × Realizado.

### 3. Importador Universal, API v1 e Modo "Dia de Pregão"
- **Importador Universal (`/minhas-analises/importar`):** importa lotes por URL ou texto colado de qualquer leiloeiro brasileiro (Copart, Sodré Santoro, Freitas, Milan, Loop, VIP, Palácio e genérico) com proteção SSRF, busca automática na FIPE e criação transacional de leilão + lote + rascunho.
- **API v1 autenticada por Bearer (`/api/v1/`):** `POST /api/v1/lots/import`, `GET /api/v1/market/evaluate` e `GET /api/v1/openapi.json` (OpenAPI 3.1.0 gerado dos schemas Zod).
- **Modo "Dia de Pregão" + Monitores e alertas:** faixa **Encerra hoje** no Dashboard com contagem regressiva ao vivo (`tabular-nums`), link em 1 clique para o pregão e notificações nativas opt-in no navegador (`window.Notification`).

### 4. Inteligência de mercado 2.0
- **Avaliar (`/mercado`):** faixa típica de arremate, mediana, % da FIPE, confiança estatística, **taxa de venda (liquidez)**, mediana de lances e **escalada nas últimas 24h**.
- **Panorama (`/mercado/panorama`):** distribuição do % da FIPE por condição e origem, ranking explorável de modelos, curva de subida de lances e **mapa interativo do Brasil** com sinalização transparente de **viés geográfico de fonte única**.
- **Calibração 2.0 (`/mercado/calibracao`):** mede a precisão das análises fixadas contra arremates reais, cruza despesas/revenda reais da Carteira contra o previsto e propõe ajustes explícitos nas preferências do usuário.

---

## Arquitetura

O projeto segue uma arquitetura em camadas estrita, verificada pelo ESLint:

```text
src/
├── app/          # Rotas App Router (Next.js 16 + Cache Components + Suspense)
├── features/     # Módulos de negócio (actions, queries, mutations, schemas, UI)
├── domain/       # Regras puras de domínio (cálculo financeiro, FIPE, saúde, mercado)
├── server/       # Infraestrutura server-only (Prisma, Supabase Auth/Storage, coletor)
├── sources/      # Adaptadores das 11 casas de leilão + fixtures e testes
├── components/   # Design System próprio ("Cirúrgico & Monocromático") e gráficos
└── lib/          # Utilitários puros (formatação pt-BR, datas UTC, ActionState)
```

- **Sem estado implícito:** dinheiro sempre em `Cents` (inteiro), taxas em *basis points* e datas em UTC (exibidas em `America/Sao_Paulo`).
- **Segurança por padrão:** toda query e mutation exige sessão autenticada (`requireUser()`) e filtra por `ownerId`; Server Actions validam entradas com Zod.
- **Coleta agendada:** o workflow [collect.yml](.github/workflows/collect.yml) no GitHub Actions executa coleta completa (`full`) 3×/dia e coleta expressa de acompanhados (`tracked`) de hora em hora em horário comercial (seg–sex).

---

## Stack

| Camada | Tecnologia |
| --- | --- |
| Framework | Next.js 16 (App Router, Cache Components, React Compiler) · React 19 |
| Linguagem | TypeScript 6 (estrito) |
| Estilo & UI | Tailwind CSS 4 · Radix UI · Lucide · Design System próprio ([DESIGN.md](DESIGN.md)) |
| Banco & ORM | PostgreSQL 17 (Supabase) · Prisma 7 (`@prisma/adapter-pg`) |
| Auth & Storage | Supabase Auth (`@supabase/ssr`) · Supabase Storage (bucket privado) |
| Validação | Zod 4 |
| Testes | Vitest (unitários e domínio) · Playwright (E2E) |
| CI & Coleta | GitHub Actions · Supabase `pg_cron` · Vercel |

---

## Como rodar localmente

### Pré-requisitos
- **Node.js ≥ 22**
- Um projeto no **Supabase** (PostgreSQL + Auth + Storage)

### Passo a passo

1. **Instale as dependências:**
   ```bash
   npm ci
   ```

2. **Configure as variáveis de ambiente:**
   ```bash
   cp .env.example .env.local
   ```
   Preencha `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `DATABASE_URL` (pooler, porta `6543`) e `DIRECT_URL` (sessão, porta `5432`).

3. **Aplique as migrations, políticas de Storage e municípios:**
   ```bash
   npm run db:release
   npm run db:seed
   ```

4. **Inicie o servidor de desenvolvimento:**
   ```bash
   npm run dev
   ```
   Acesse [http://localhost:3000](http://localhost:3000).

---

## Comandos úteis

| Comando | Descrição |
| --- | --- |
| `npm run check` | Typecheck (`next typegen` + `tsc`), ESLint, Prettier e Vitest |
| `npm run build` | Build de produção do Next.js |
| `npm run test:e2e` | Testes ponta a ponta com Playwright |
| `npm run collect` | Executa a coleta manual de todas as fontes (aceita `--source <id>`) |
| `npm run db:cron` | Configura ou atualiza o agendamento da coleta no `pg_cron` do Supabase |
| `npm run backup` | Gera backup consistente do banco e fotos em `backups/<data>/` |
| `npm run restore -- backups/<data>` | Simula (ou aplica com `--apply`) a restauração de um backup |

---

## Documentação

- [Guia de uso](docs/GUIA.md) — fluxo completo do dia a dia na aplicação
- [Arquitetura e decisões](docs/ARCHITECTURE.md) — system design e registro de decisões (D-01+)
- [Design System](DESIGN.md) — tokens, tipografia, superfícies e padrões de UI
- [Especificação do produto](SPEC.md) — visão original e modelo de domínio
- [Operação e deploy](docs/OPERACAO.md) — Vercel, Supabase, backup, restauração e monitoramento
