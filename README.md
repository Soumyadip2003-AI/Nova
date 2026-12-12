# Nova

Describe an app in plain words. Nova's multi-agent pipeline writes the code, runs it in an isolated cloud sandbox, checks it with TypeScript and Playwright, repairs what breaks, and shows you a live preview.

**Live:** https://nova-five-black.vercel.app

![Nova demo: type an idea, Nova builds it, checks it and shows the live app](docs/demo.gif)

## What it does

- **Multi-agent builds.** New apps run through a 3-stage Architect → Backend → Frontend pipeline (with a fast path for small follow-up edits) inside an isolated E2B sandbox.
- **4-stage self-check and auto-repair.** Every build runs `tsc --noEmit`, multi-route HTTP checks, API route checks, and active Playwright click-through QA (exercising interactive controls and catching console/hydration errors) with up to 2 self-healing rounds before previewing.
- **Full-stack & managed databases.** Ships apps with API routes and SQLite out of the box, plus 1-click Neon Postgres provisioning, BYO Supabase connection, built-in auth blueprints, and AES-256-GCM encrypted per-project secrets.
- **Remote MCP servers & reusable skills.** Connect remote HTTPS MCP servers (`@modelcontextprotocol/sdk`) with DNS/IPv4/IPv6 SSRF protection and toggle reusable `SKILL.md` playbooks from the composer (`+` menu or `/` slash commands).
- **Two-way GitHub sync & Vercel deploy.** Push incremental commits to GitHub, pull remote edits back into a Nova version, and continuously re-deploy to Vercel with custom domain support.
- **Workspace tools.** Responsive preview switcher, click-to-edit visual element picker, inline live-synced code editor, version diffs and restore/fork, live dev-server logs, shared team workspaces, and read-only `/share/[slug]` demos.
- **Design references & presets.** Attach screenshots, screen recordings, PDFs, code files, and links, or pick from 6 curated design presets.
- **Multi-provider models & calm usage.** Unified model and reasoning-effort picker across OpenAI, Anthropic Claude, and Google Gemini, with a calm usage modal (5 free builds/month, 100 on Pro; failed builds are refunded).

## How a build works

```mermaid
flowchart LR
    U([Prompt + Skills / MCP]) --> C{Credit left?}
    C -- no --> P[Upgrade prompt]
    C -- yes --> E[Inngest event]
    E --> A[Multi-agent pipeline<br/>Architect → Backend → Frontend]
    A <-- "terminal, files,<br/>SSRF-safe MCP tools" --> S[(E2B sandbox<br/>Next.js app)]
    A --> V{4-stage self-check:<br/>tsc + routes + APIs + Playwright QA}
    V -- problems --> R[Repair round<br/>up to 2] --> A
    V -- passes --> L[Save snapshot<br/>and live preview]
    R -. still broken .-> F[Report diagnostics<br/>and refund credit]
```

Every step the agent takes streams to the thinking log so you watch real progress, not a spinner.

## Architecture

```mermaid
flowchart TB
    subgraph Browser
        UI[Next.js 15 / React 19 UI<br/>chat, slash commands, preview, inline code]
    end
    subgraph Vercel
        API[tRPC v11 API]
        PX[Model proxy<br/>/api/ai/openai]
        IN[Inngest workflows]
    end
    UI -- tRPC --> API
    API -- auth, billing --> CL[Clerk]
    API -- projects, versions,<br/>skills, encrypted secrets --> DB[(Neon Postgres<br/>via Prisma)]
    API -- build event --> IN
    IN -- OpenAI / Claude / Gemini --> PX
    IN -- SSRF-checked HTTPS --> MCP[Remote MCP Servers]
    IN -- execute + Playwright QA --> SB[(E2B sandbox)]
    IN -- thinking steps, result --> DB
    UI -- live preview iframe --> SB
    API -- sync / deploy --> GH[GitHub & Vercel APIs]
```

### Model routing

Models that combine tools with reasoning effort (e.g. GPT-6.2 Sol/Astra) require OpenAI's Responses API, while AgentKit speaks Chat Completions. Nova's proxy translates requests and responses transparently in both directions while routing Anthropic and Gemini providers cleanly when configured.

## Stack

Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS 4, tRPC v11, TanStack Query, Prisma on Neon Postgres, Clerk, Inngest + AgentKit, E2B Sandboxes, Playwright, `@modelcontextprotocol/sdk`, Vercel Blob, OpenAI / Anthropic / Google Gemini.

## Run it locally

Requires Node.js 20+ and accounts for Clerk, Neon (or any Postgres), Inngest, E2B, and OpenAI (Anthropic and Gemini keys are optional).

1. Install:
   ```bash
   git clone https://github.com/Soumyadip2003-AI/Nova.git
   cd Nova
   npm install
   ```
2. Configure environment variables in `.env.local`:
   ```bash
   DATABASE_URL
   OPENAI_API_KEY
   NOVA_ENV_ENCRYPTION_KEY   # openssl rand -base64 32
   E2B_API_KEY
   E2B_TEMPLATE_ID
   NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
   CLERK_SECRET_KEY
   CLERK_WEBHOOK_SIGNING_SECRET
   CLERK_PRO_PLAN_ID
   CLERK_PRO_PLAN_SLUG
   CLERK_PRO_PLAN_NAME
   INNGEST_EVENT_KEY
   INNGEST_SIGNING_KEY
   NEXT_PUBLIC_APP_URL=http://localhost:3000
   # Optional: ANTHROPIC_API_KEY, GEMINI_API_KEY, BLOB_READ_WRITE_TOKEN, NEON_API_KEY
   ```
3. Run database migrations:
   ```bash
   npx prisma migrate deploy
   ```
4. Start Next.js and the Inngest dev server:
   ```bash
   npm run dev
   npx inngest-cli@latest dev
   ```

The sandbox template lives in `sandbox-templates/nextjs`. Build it with the E2B CLI and set its ID in `E2B_TEMPLATE_ID`.

## Checks

```bash
npm test      # ESLint + TypeScript typecheck
npm run build
```

## Contact

Built by Soumyadip Sarkar. Email soumyadip.0202@gmail.com or open an issue at https://github.com/Soumyadip2003-AI/Nova/issues.

## License

MIT. See [LICENSE](LICENSE).
