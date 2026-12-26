<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/ward-wordmark-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/ward-wordmark-light.svg" />
  <img alt="Ward" src="docs/assets/ward-wordmark-light.svg" width="212" />
</picture>

<br />

**Autonomous incident triage, grounded RAG runbooks, and deterministic command guardrails.**

<br />

[![Python 3.10+](https://img.shields.io/badge/Python-3.10%2B-111214?style=flat-square&logo=python&logoColor=F5F4F2)](https://www.python.org/downloads/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.110%2B-111214?style=flat-square&logo=fastapi&logoColor=F5F4F2)](https://fastapi.tiangolo.com/)
[![PostgreSQL pgvector](https://img.shields.io/badge/PostgreSQL-pgvector-111214?style=flat-square&logo=postgresql&logoColor=F5F4F2)](https://github.com/pgvector/pgvector)
[![Google Gemini](https://img.shields.io/badge/Gemini-2.5%20Flash%20%7C%20Embeddings-111214?style=flat-square&logo=google&logoColor=F5F4F2)](https://deepmind.google/technologies/gemini/)
[![React 19](https://img.shields.io/badge/Frontend-React%2019%20%2B%20Vite-111214?style=flat-square&logo=react&logoColor=F5F4F2)](./Ai_driven_frontend)
[![Telegram HITL](https://img.shields.io/badge/Approval%20Gate-Telegram%20%2B%20Email-111214?style=flat-square&logo=telegram&logoColor=F5F4F2)](https://core.telegram.org/bots/api)
[![License: MIT](https://img.shields.io/badge/License-MIT-111214?style=flat-square)](LICENSE)

<br />

[Overview](#overview) · [Showcase](#product-showcase) · [Architecture](#architecture) · [Quick Start](#quick-start) · [API Surface](#api-surface) · [Safety Guardrails](#safety--security-guardrails)

</div>

<br />

<p align="center">
  <img src="posters/ward_poster_04_laptop.png" alt="Ward Incident Detail running in dark mode on a laptop" width="100%" />
</p>

---

## Overview

**Ward** is an end-to-end Site Reliability Engineering (SRE) and autonomous incident-response platform. It ingests alerts from Prometheus, Grafana, Datadog, or custom webhooks, matches symptoms against Standard Operating Procedures (SOPs) using `pgvector` semantic search, performs root-cause triage with Google Gemini, gates every remediation command through deterministic SafetyGuard rules and human-in-the-loop approvals (Telegram and responsive HTML email links), verifies recovery via multi-protocol health probes, and persists executive RCA post-mortems in PostgreSQL.

The operator console pairs a warm alabaster light theme (`#F7F6F5`) and obsidian dark theme (`#121316`) with an agentic chat workspace (`/api/v1/agent/chat`) emitting allowlisted Generative UI cards, an interactive agentic Flow & Topology graph, a dry-run Chaos Lab, and live `skills.sh` discovery.

---

## Product Showcase

<table>
  <tr>
    <td width="50%">
      <img src="posters/ward_poster_01_bento.png" alt="Ward Bento Showcase — Agent Home, Auto-resolve SLA, and SOP-202 Checklist" width="100%" />
    </td>
    <td width="50%">
      <img src="posters/ward_poster_02_isometric.png" alt="Ward Isometric Architecture — Agentic Flow Graph, Chaos Lab, and Incidents Comparison" width="100%" />
    </td>
  </tr>
  <tr>
    <td align="center"><sub><b>Agent Home, SLO Telemetry &amp; SOP-202 Checklist</b></sub></td>
    <td align="center"><sub><b>Agentic Flow Graph, Chaos Lab &amp; Incidents Table</b></sub></td>
  </tr>
  <tr>
    <td width="50%">
      <img src="posters/ward_poster_03_display.png" alt="Ward Centered Display — Agent Workspace in Light Mode" width="100%" />
    </td>
    <td width="50%">
      <img src="posters/ward_poster_05_mobile.png" alt="Ward Mobile Companion — Dark Agent Home and Light Chaos Lab" width="100%" />
    </td>
  </tr>
  <tr>
    <td align="center"><sub><b>Agent Workspace (Light Mode · 1440×900)</b></sub></td>
    <td align="center"><sub><b>Mobile Companion (Dark &amp; Light · 390×844)</b></sub></td>
  </tr>
</table>

---

## Key Capabilities

- **Multi-Source Alert Ingestion & Deduplication** — Normalizes Prometheus Alertmanager, Grafana, Datadog, and custom JSON webhooks with SHA-256 fingerprint deduplication.
- **Grounded SOP Retrieval (RAG)** — Recursively chunks Markdown/TXT/PDF/DOCX runbooks into `768`-dim `gemini-embedding-001` vectors stored in PostgreSQL with `pgvector` HNSW cosine search (plus hybrid lexical fallback via `/api/v1/runbooks/search`).
- **Gemini AI Triage & Agentic Orchestrator** — Uses `gemini-2.5-flash` for severity classification, root-cause hypotheses, post-mortem synthesis, and multi-turn SRE chat returning allowlisted Generative UI parts (`kpi_grid_card`, `data_table_card`, `steps_checklist_card`, `command_block_card`, `flow_graph_card`, `skills_catalog_grid`, and more).
- **Deterministic SafetyGuard & Quotas** — Evaluates commands before execution against regex allowlists/blocklists, adversarial prompt-injection filters, and per-incident write-action budgets.
- **Dual Human-in-the-Loop Approval Gates** — Supports interactive Telegram inline `[Approve]` / `[Reject]` cards **and** signed HTML email decision links (`incident_alert.html`, `incident_escalation.html`, `incident_resolution.html`).
- **Audited Execution & Recovery Verification** — Runs safe/approved remediations locally or over SSH (with `DRY_RUN_DEFAULT=true` support), writes structured receipts (`stdout`, `stderr`, `exit_code`, `duration_ms`), runs HTTP/DB/system probes with retry backoff, and escalates P1 failures.
- **Operator Console & Chaos Lab** — React 19 + Vite + Tailwind CSS v4 workspace covering 11 dedicated views with real-time WebSocket event streaming (`/api/v1/ws/events`), controlled fault injection, and live `skills.sh` discovery.

---

## Architecture

```mermaid
flowchart LR
  A["Alerts<br/>(Prometheus · Grafana · Datadog · Chaos Lab)"] --> B["Phase 3 · Ingestion<br/>normalizer.py · SHA-256 dedupe"]
  B --> C["Phase 2 · RAG Search<br/>gemini-embedding-001 · pgvector"]
  C --> D["Phase 3 · AI Triage<br/>Gemini 2.5 Flash RCA & plan"]
  D --> E["Phase 4 · SafetyGuard<br/>Allowlist · Injection filter · Budgets"]
  E -->|Safe| F["Execution Runner<br/>Local / SSH · Dry-run receipts"]
  E -->|Destructive| G["HITL Gate<br/>Telegram &amp; Email Decision"]
  G -->|Approved| F
  F --> H["Phase 5 · Verification<br/>HTTP / SQL / System probes"]
  H -->|Healthy| I["Post-Mortem RCA<br/>Stored in PostgreSQL"]
  H -->|Unhealthy| J["P1 Escalation<br/>Telegram &amp; SMTP"]
```

| Phase | Modules | Responsibility |
| :--- | :--- | :--- |
| **1 · Data & Infra** | `db/init.sql`, `docker-compose.yml` | PostgreSQL + `pgvector` schema (`incidents`, `alerts`, `runbooks`, `actions`, `timeline`, `ai_logs`). |
| **2 · RAG Pipeline** | `src/rag/` (`chunker.py`, `embedder.py`, `ingest.py`, `search.py`) | Chunks SOPs from `runbooks/`, computes `768`-dim embeddings, runs cosine similarity search. |
| **3 · Triage & Agent** | `src/triage/` (`normalizer.py`, `classifier.py`, `webhook_service.py`, `ward_routes.py`, `agent_engine.py`) | FastAPI webhook ingestion, Gemini triage, `/api/v1/*` Ward REST/WebSocket APIs, and GenUI orchestrator. |
| **4 · Safety & Execution** | `src/remediation/` (`safety_guard.py`, `budgets.py`, `planner.py`, `runner.py`, `telegram_gate.py`, `telegram_bot.py`, `controller.py`) | Command gating, capability budgets, Telegram approval bot, and audited subprocess/SSH execution. |
| **5 · Verify & Report** | `src/verification/` (`verifier.py`, `postmortem.py`, `notifier.py`, `email_notifier.py`, `coordinator.py`, `templates/`) | Multi-protocol health probes, Markdown RCA post-mortem archival, and branded HTML email/Telegram notifications. |

---

## Frontend Pages

All 11 views live in `Ai_driven_frontend/src/pages/` (React 19, Vite 6, React Router 7, Tailwind CSS v4, Recharts, Motion):

| Route / View | Component | Purpose |
| :--- | :--- | :--- |
| **Agent** | `AgentHomePage.tsx` | Gemini SRE workspace with session history, prompt composer, and allowlisted Generative UI cards |
| **Overview** | `OverviewPage.tsx` | Auto-resolve SLA gauge, MTTR trend chart, and live incident status summary |
| **Incidents** | `IncidentsPage.tsx` | Filterable incident queue with severity/status controls and fault simulation trigger |
| **Incident Detail** | `IncidentDetailPage.tsx` | 6-stage pipeline stepper (`Ingest → Vector → Triage → Guardrail → Execute → Verify`), root cause, SOP match, timeline, and execution actions |
| **Alerts** | `AlertsPage.tsx` | Live normalized alert stream across Prometheus, Envoy, and webhook sources |
| **Approvals** | `ApprovalsPage.tsx` | Human-in-the-loop queue (`Pending / Approved / Rejected / Auto`) |
| **Flow & Topology** | `TopologyPage.tsx` | Directed agentic flow graph with active incident path highlighting and hop inspector |
| **Chaos Lab** | `ChaosPage.tsx` | Controlled dry-run fault scenarios (`Heap Exhaustion`, `DB Pool Saturation`, `Disk Volume Spike`, `Adversarial Ingress`, `Uncataloged Anomaly`) |
| **Runbooks** | `RunbooksPage.tsx` | `pgvector` SOP catalog with hybrid symptom/SOP search |
| **Skills** | `SkillsPage.tsx` | Live `skills.sh` discovery proxy with Verified/Community badges and curated fallback |
| **Settings** | `SettingsPage.tsx` | Workspace appearance (Alabaster Light / Obsidian Dark) and dry-run default mode |

---

## Repository Structure

```text
.
├── db/init.sql                              # PostgreSQL + pgvector schema & HNSW index
├── docker-compose.yml                       # Local pgvector + n8n stack
├── runbooks/                                # Indexed SOP runbooks (SOP-101, 202, 303)
│   ├── high_memory_leak.md
│   ├── database_connection_pool_starvation.md
│   └── disk_space_exhaustion.md
├── src/
│   ├── rag/                                 # Chunker, Gemini embedder, ingestion & search
│   ├── triage/                              # Normalizer, classifier, FastAPI service, Ward API & agent engine
│   ├── remediation/                         # SafetyGuard, budgets, runner, Telegram gate & bot
│   └── verification/                        # Verifier, postmortem generator, email/Telegram notifiers & templates
│       └── templates/
│           ├── incident_alert.html
│           ├── incident_escalation.html
│           ├── incident_resolution.html
│           └── assets/                      # ward_logo.png, ward_hero.jpg, ward_watermark.png
├── Ai_driven_frontend/                      # React 19 + Vite + Tailwind v4 operator dashboard
├── workflows/                               # n8n RAG & webhook orchestration JSON workflows
├── scripts/                                 # Lifecycle runner, alert sender, live Telegram/email test scripts
├── docs/
│   ├── ARCHITECTURE_AND_PHASE_GUIDE.md
│   └── assets/                              # ward-wordmark-light.svg & ward-wordmark-dark.svg
├── posters/                                 # 5 Behance / Dribbble showcase posters (4:3 PNG)
├── tests/                                   # 11 pytest modules (104 tests collected)
├── render.yaml                              # Render backend blueprint
├── vercel.json                              # Vercel frontend config
├── Procfile
├── requirements.txt
└── .env.example
```

---

## Quick Start

### Prerequisites

- **Python** `3.10+` (Render blueprint pins `3.11.9`)
- **Node.js** `18+` / `20+`
- **PostgreSQL 15+** or **Supabase** with `pgvector` enabled
- **Google Gemini API key** (`GEMINI_API_KEY`)
- *(Optional)* Telegram bot token/chat ID (`@BotFather`), SMTP credentials, and Docker Desktop

### 1. Clone & Install Backend

```bash
git clone https://github.com/Venkatasai6789/ward.git
cd ward

python -m venv .venv
# Linux / macOS:
source .venv/bin/activate
# Windows (PowerShell):
.\.venv\Scripts\Activate.ps1

pip install --upgrade pip
pip install -r requirements.txt
```

### 2. Configure Environment

```bash
cp .env.example .env
```

Key variables in `.env`:

| Variable | Purpose |
| :--- | :--- |
| `DATABASE_URL` | PostgreSQL / Supabase connection string (`pgvector` required) |
| `GEMINI_API_KEY` | Google GenAI key for triage, agent chat, post-mortems, and embeddings |
| `GEMINI_MODEL` | LLM model (default `gemini-2.5-flash`) |
| `GEMINI_EMBEDDING_MODEL` | Embedding model (default `gemini-embedding-001`, `768`-dim) |
| `SIMILARITY_THRESHOLD` | Minimum cosine similarity for SOP retrieval (default `0.60`) |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` | Interactive HITL Telegram approval cards & alerts |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASSWORD` / `ONCALL_EMAIL` | Branded HTML email alerts & decision links |
| `DRY_RUN_DEFAULT` | Keep `true` to record execution receipts without mutating host state |
| `API_PORT` | FastAPI listen port (default `8000`) |

### 3. Initialize Database & Ingest Runbooks

```bash
# Optional: start local pgvector + n8n via Docker
docker compose up -d

# Initialize schema (append ?sslmode=require automatically for Supabase URLs)
python -c "import os, psycopg2; from dotenv import load_dotenv; load_dotenv(); url=os.getenv('DATABASE_URL'); conn=psycopg2.connect(url + ('?sslmode=require' if 'supabase' in url and 'sslmode' not in url else '')); cur=conn.cursor(); cur.execute(open('db/init.sql').read()); conn.commit(); cur.close(); conn.close(); print('Schema initialized')"

# Embed and ingest runbooks/ into pgvector
python src/rag/ingest.py
```

### 4. Run Backend & Frontend

```bash
# Terminal 1 — FastAPI backend (port 8000, repo root so .env loads cleanly)
python src/triage/webhook_service.py

# Terminal 2 — React operator dashboard (port 3000)
cd Ai_driven_frontend
npm install
npm run dev
```

Additional runners:

```bash
# Full 5-phase simulated incident lifecycle
python scripts/run_full_incident_lifecycle.py

# Interactive live Telegram approval test
python scripts/interactive_telegram_test.py
```

---

## API Surface

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/health` | Service readiness & health check |
| `POST` | `/webhook/alerts` | Multi-source alert ingestion & Gemini triage |
| `POST` | `/webhook/telegram` | Telegram inline-button callback receiver |
| `GET` | `/api/v1/system/overview` | System snapshot & active status |
| `GET` | `/api/v1/metrics/slo` | Auto-resolve SLA, MTTR & precision metrics |
| `GET` | `/api/v1/topology/mesh` | Directed agentic flow & service topology graph |
| `GET` | `/api/v1/incidents/active` | Active incidents feed |
| `GET` | `/api/v1/incidents/{incident_id}/triage` | Triage hypothesis & matched SOP |
| `GET` | `/api/v1/incidents/{incident_id}/pipeline` | 6-stage remediation pipeline state |
| `POST` | `/api/v1/incidents/{incident_id}/execute` | Dispatch gated remediation plan |
| `GET` | `/api/v1/incidents/{incident_id}/postmortem` | Generated Markdown RCA post-mortem |
| `GET` | `/api/v1/runbooks` · `POST /api/v1/runbooks/search` | SOP catalog & hybrid vector/lexical search |
| `GET` | `/api/v1/approvals` · `POST /api/v1/approvals/{action_id}/decision` | Approval queue & operator decision endpoint |
| `GET` | `/api/v1/actions/{action_id}/email-decision` | HTML email Approve/Decline decision handler |
| `GET` | `/api/v1/skills/search` | Safe server-side `skills.sh` discovery proxy |
| `POST` | `/api/v1/agent/chat` | Agentic SRE chat emitting allowlisted GenUI cards |
| `POST` | `/api/v1/chaos/inject` · `POST /api/v1/system/reset` | Controlled fault injection & baseline reset |
| `WS` | `/api/v1/ws/events` | Real-time lifecycle event stream |

---

## Testing

The test suite spans **11 pytest modules (`104` tests collected)** covering RAG search, triage normalization, SafetyGuard policies, dynamic `/api/v1/*` contracts, email approval links, n8n workflows, verification/post-mortems, and chaos stress scenarios:

```bash
pytest tests/ -v
```

---

## Safety & Security Guardrails

- **Allowlist / Blocklist Classification** — Read-only diagnostics and approved restarts execute directly; destructive patterns (`rm -rf`, `reboot`, `shutdown`, `kill -9`, `DROP TABLE`, `TRUNCATE TABLE`, `iptables -F`) halt behind operator approval.
- **Prompt Injection Filtering** — Sanitizes and blocks adversarial escape patterns and instruction overrides before command planning or dispatch.
- **Write-Action Budgets** — Caps remediation write operations per incident to prevent runaway loops.
- **Dry-Run Mode** — `DRY_RUN_DEFAULT=true` records complete execution plans and receipts without mutating host state.
- **Immutable Audit Trail** — Events, LLM prompts/tokens, decisions, and command receipts persist to PostgreSQL `timeline`, `ai_logs`, and `actions`.

---

## Deployment

- **Frontend (Vercel):** Configured via [vercel.json](vercel.json) (`Ai_driven_frontend` → `dist`).
- **Backend (Render):** Configured via [render.yaml](render.yaml) (`uvicorn src.triage.webhook_service:app --host 0.0.0.0 --port $PORT`, health check `/health`).
- **Deep Dive:** See [docs/ARCHITECTURE_AND_PHASE_GUIDE.md](docs/ARCHITECTURE_AND_PHASE_GUIDE.md).

---

## License

This project is licensed under the **MIT License**. See [LICENSE](LICENSE) for details.
