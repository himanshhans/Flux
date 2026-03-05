# Weave
Weave is an AI UI/code generation app built with Next.js, Clerk auth, tRPC, Prisma, Inngest, and E2B sandboxes.

Users create a project, chat with the coding agent, attach references (image/Figma/PDF/text), and get:
- a generated app preview URL (sandbox)
- generated source files
- a chat history of prompts and outputs

## Stack
- Next.js 15 (App Router) + React 19 + TypeScript
- Tailwind CSS + shadcn/ui
- Clerk authentication
- tRPC + TanStack Query
- Prisma + PostgreSQL
- Inngest background workflows
- `@inngest/agent-kit` for agent orchestration
- E2B Code Interpreter sandbox for isolated code execution

## Project Structure
- `src/app`  
  Next.js routes/pages and API routes.
  - `src/app/api/trpc/[trpc]/route.ts`: tRPC HTTP endpoint
  - `src/app/api/inngest/route.ts`: Inngest serve endpoint
  - `src/app/(home)/page.tsx`: dashboard/home
  - `src/app/projects/[projectId]/page.tsx`: project workspace
- `src/modules`  
  Domain modules:
  - `home`: project creation UI
  - `messages`: message schemas + server procedures
  - `projects`: project procedures + workspace UI
- `src/inngest`  
  Inngest client, code-agent function, vision analysis, sandbox helpers.
- `src/trpc`  
  tRPC context/init, router composition, client/server helpers.
- `prisma/schema.prisma`  
  DB schema for projects, messages, fragments, attachments.

## Architecture and Runtime Flow
1. User submits prompt (plus optional attachments) from home or project page.
2. Frontend calls `projects.create` or `messages.create` tRPC mutation.
3. API writes user message + attachments to DB.
4. API emits `code-agent/run` event to Inngest.
5. Inngest function (`src/inngest/functions.ts`):
   - selects mode (`STANDARD` / `CLONE` / `TAILOR`)
   - selects coding provider (`GPT` / `CLAUDE`)
   - loads recent project history from DB
   - optionally runs vision analysis on image references
   - starts/uses E2B sandbox
   - runs agent loop with tools (`terminal`, `readFiles`, `createOrUpdateFiles`)
6. On success, assistant result is saved with:
   - response message
   - fragment metadata (`sandboxUrl`, generated `files`, title)
7. Workspace polls messages and updates preview/code panes in real time.

## Architecture Diagram
```text
[User Input + Attachments]
            |
            v
[Next.js UI (Home / Project Pages)]
            |
            v
[tRPC API (/api/trpc)] ----> [Prisma + PostgreSQL]
            |
            v
[Inngest Event (/api/inngest): code-agent/run]
            |
            v
[Code Agent Orchestrator (Inngest)]
      |               |               |
      |               |               +----> [E2B Sandbox]
      |               |
      |               +----> [Vision Analysis] ----> [LLM Provider]
      |
      +----> [Coding LLM (GPT / Claude)]
            |
            v
[Generated Fragment: sandboxUrl + files]
            |
            v
[Saved Assistant Message + Fragment in DB]
            |
            v
[UI Polling + Preview/Code Update]
            |
            +-------------------- feedback --------------------+
                                                             |
                                                             v
                                     [Next Prompt / Rerun with Context]
```

## Data Model (Prisma)
- `Project`: user-owned project container
- `Message`: chat item (`USER` or `ASSISTANT`, `RESULT` or `ERROR`)
- `MessageAttachment`: attachments (`IMAGE`, `FIGMA`, `PDF`, `TEXT`)
- `Fragment`: generated artifact linked to assistant result (`sandboxUrl`, file tree JSON)

See `prisma/schema.prisma` for exact fields.

## Environment Variables
Create `.env` with at least:

Required:
- `DATABASE_URL`
- `NEXT_PUBLIC_APP_URL`
- `OPENAI_API_KEY`
- `E2B_API_Key`
- `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`
- `CLERK_SECRET_KEY`
- `NEXT_PUBLIC_CLERK_SIGN_IN_URL`
- `NEXT_PUBLIC_CLERK_SIGN_UP_URL`
- `NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL`
- `NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL`

Optional model/runtime tuning:
- `OPENAI_CODE_MODEL`
- `ANTHROPIC_API_KEY` (required only if using Claude)
- `ANTHROPIC_CODE_MODEL`
- `ANTHROPIC_CODE_MAX_TOKENS`
- `OPENAI_VISION_MODEL`
- `OPENAI_VISION_CLONE_MODEL`
- `OPENAI_VISION_REPAIR_MODEL`
- `CODE_AGENT_RUN_TIMEOUT_MS`
- `TAILOR_NETWORK_MAX_ITER`
- `TAILOR_HISTORY_LIMIT`
- `TAILOR_HISTORY_CONTEXT_CHARS`
- `MAX_TAILOR_JSON_INPUT_CHARS`

## Local Setup
1. Install dependencies:
```bash
npm install
```

2. Sync DB schema and generate Prisma client:
```bash
npx prisma db push
npx prisma generate
```

3. Run Next.js app:
```bash
npm run dev
```

4. Run Inngest dev server (separate terminal):
```bash
npx inngest-cli@latest dev -u http://localhost:3000/api/inngest
```

5. Open:
- App: `http://localhost:3000`
- Inngest Dev UI: shown by CLI output (usually `http://localhost:8288`)

## How to Use
1. Sign in.
2. Create a new project from home.
3. Pick:
   - mode: `Standard`, `Clone`, or `Tailor`
   - coding model: `GPT` or `Claude`
4. Attach references as needed:
   - image(s)
   - Figma link
   - PDF/TXT docs
5. Submit prompt.
6. In project workspace:
   - left pane: chat + rerun
   - right pane: `Demo` preview and `Code` explorer

### Tailor Mode Input Contract
Tailor mode is strict. It expects:
- structured JSON config
- visual reference (image or Figma)

If either is missing/invalid, the run returns a deterministic error message instead of generating placeholder code.

## Useful Commands
- `npm run dev`: start app in dev mode
- `npm run lint`: lint project
- `npm run build`: production build
- `npm run start`: run production server

## Troubleshooting
- Prisma drift/client mismatch:
  - run `npx prisma db push`
  - run `npx prisma generate`
  - restart app + Inngest dev server
- Claude selected but fails:
  - ensure `ANTHROPIC_API_KEY` is present for the Inngest runtime
- Long or stuck Tailor runs:
  - reduce input size or tune timeout/iteration env vars
  - restart both dev servers after env changes
