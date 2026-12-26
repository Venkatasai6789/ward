"""
Ward Grounded Agentic Orchestrator (v2)
- True multi-turn Gemini function-calling loop (no brittle keyword regex routing).
- Strict anti-hallucination grounding: every incident, alert, approval, runbook,
  safety evaluation, metric, topology node, and skills.sh entry comes from a live tool call.
- Adaptive Generative UI: Gemini dynamically composes UI blocks via `render_ui_block`
  while the server strictly validates schemas and hydrates live cards from verified tool outputs.
- Safe deterministic fallback (`tool-router`) when Gemini is unconfigured or unavailable.
"""

import json
import logging
import os
import re
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Literal, Optional, Tuple

logger = logging.getLogger("ward.agent_engine")

from src.remediation.safety_guard import SafetyGuard
from src.triage.chaos_lab import ChaosLabController
from src.triage.metrics_aggregator import MetricsAggregator
from src.triage.topology_manager import TopologyManager

ALLOWLISTED_GENUI_TYPES = frozenset({
    "text",
    # Live platform-hydrated interactive cards
    "incident_summary_card",
    "pipeline_status_card",
    "approval_action_card",
    "metrics_spark_card",
    "chaos_trigger_card",
    "skills_catalog_grid",
    "flow_graph_card",
    # Dynamic, adaptive general-purpose Generative UI blocks
    "kpi_grid_card",
    "data_table_card",
    "command_block_card",
    "steps_checklist_card",
    "callout_card",
    "action_chips",
})

CHAOS_SOP_MAP: Dict[str, str] = {
    "exp-oom": "SOP-101",
    "exp-db": "SOP-202",
    "exp-disk": "SOP-303",
    "exp-security": "WAF Guard",
    "exp-rag": "Safe Escalate",
}

ALLOWED_TONES = frozenset({"ok", "warn", "crit", "info", "neutral"})

SYSTEM_INSTRUCTION = """You are Ward, a precise, grounded Site Reliability Engineering (SRE) agent.

STRICT ANTI-HALLUCINATION RULES:
1. NEVER invent, guess, or recall incident IDs, counts, titles, services, statuses, metrics, commands, runbook steps, safety ratings, or skills from memory. ONLY cite facts returned by tool calls in this turn or explicitly stated in the conversation history.
2. NEVER dump unrelated incident/pipeline cards when the operator did not ask about them (e.g., on greetings like "hi", "hello", "thanks", or "what can you do?").
3. Match your tool calls to the user's actual intent:
   - Greetings / capability questions -> Answer concisely with no DB spam, optionally emit `action_chips`.
   - Active/open/escalated/resolved incident lists or comparisons -> ALWAYS call `list_incidents` (and `get_incident_details` if comparing details or inspecting a specific ID). NEVER claim only 1 incident exists if `list_incidents` returns more!
   - System/cluster overview -> Call `get_system_overview`.
   - Alerts -> Call `list_alerts`.
   - Approvals / pending commands -> Call `get_approvals_queue`.
   - SLO / MTTR / trend metrics -> Call `get_slo_metrics` with the right window (`1h`, `24h`, `7d`).
   - Topology / service mesh / dependencies -> Call `get_topology_mesh`.
   - Runbooks / SOPs (e.g., "explain SOP-202 step by step with commands") -> ALWAYS call `search_runbooks` or `list_runbooks` (which returns the full SOP markdown and extracted commands). Quote the real SOP commands accurately — NEVER conflate an SOP question with an unrelated active incident's pipeline!
   - Command safety checks (e.g., "is `rm -rf /var/log && docker restart app` safe?") -> ALWAYS call `evaluate_command_safety` and base your answer strictly on its deterministic `SafetyGuard` evaluation (`command_type`, `risk_level`, `matched_rule`, `reason`, `sub_commands_evaluated`). NEVER guess safety!
   - Chaos Lab fault scenarios -> Call `list_chaos_scenarios`.
   - Open agent skills (`skills.sh`, `npx skills`) -> Call `search_skills_sh`.
4. If a tool returns an error or `offline` / `unavailable` status, report that honestly and clearly — do NOT substitute fabricated data or pretend everything is healthy.
5. Respect conversation history and attached skills: resolve follow-ups like "the second one", "that incident", "is that command safe?" using earlier turns.

DYNAMIC GENERATIVE UI (`render_ui_block`):
- Choose ONLY the UI blocks that genuinely help answer the user's question (0, 1, or a few concise blocks in logical order). Do NOT emit redundant cards that repeat the same table.
- Examples of great adaptive UI choices:
  * Comparing multiple incidents -> `data_table_card` (with exact IDs, Severity, Status, Service, Title from `list_incidents`) + concise takeaway text.
  * Inspecting one specific incident -> `incident_summary_card` (with exact `incident_id`) and optionally `pipeline_status_card`.
  * Explaining an SOP step-by-step -> `steps_checklist_card` (verbatim steps + real commands from the SOP) + optional `command_block_card`.
  * Checking command safety -> `command_block_card` (auto-evaluated by SafetyGuard) + `callout_card` explaining the rule triggered.
  * Showing metrics -> `metrics_spark_card` or `kpi_grid_card`.
  * Showing approvals -> `approval_action_card` (pass real `action_id`).
  * Showing topology -> `flow_graph_card`.
  * Showing chaos options -> `chaos_trigger_card`.
  * Showing skills.sh results -> `skills_catalog_grid`.
  * Helpful next steps -> `action_chips` (2–4 short tailored follow-up prompts).
- Keep your final prose crisp, well-structured (short Markdown bullets/bold allowed), accurate, and directly answering the user's question."""


# =============================================================================
# SHARED SAFE TOOL IMPLEMENTATIONS (DELEGATED TO ward_routes.get_db_connection)
# =============================================================================

def _db_conn():
    from src.triage import ward_routes
    return ward_routes.get_db_connection()


def _clean_tone(raw: Any, default: str = "neutral") -> str:
    val = str(raw or default).strip().lower()
    if val in ALLOWED_TONES:
        return val
    if val in ("critical", "error", "danger", "destructive", "high"):
        return "crit"
    if val in ("warning", "medium", "pending"):
        return "warn"
    if val in ("success", "healthy", "nominal", "safe", "ok", "low"):
        return "ok"
    return default


def _tool_get_system_overview() -> Dict[str, Any]:
    conn = None
    cur = None
    try:
        conn = _db_conn()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT severity, count(*)
            FROM incidents
            WHERE status IN ('open', 'investigating', 'mitigating', 'escalated')
            GROUP BY severity;
            """
        )
        counts = {"critical": 0, "high": 0, "degraded": 0}
        total_unresolved = 0
        for sev, cnt in cur.fetchall() or []:
            sev_lower = str(sev or "").lower()
            cnt_i = int(cnt or 0)
            if sev_lower in counts:
                counts[sev_lower] += cnt_i
            else:
                counts["degraded"] += cnt_i
            total_unresolved += cnt_i

        cur.execute("SELECT status, count(*) FROM incidents GROUP BY status;")
        by_status = {str(st or "unknown").lower(): int(c or 0) for st, c in cur.fetchall() or []}

        cur.execute("SELECT count(*) FROM runbooks;")
        total_runbook_chunks = int((cur.fetchone() or [0])[0] or 0)

        cur.execute("SELECT count(*) FROM actions WHERE approval_status = 'pending';")
        pending_approvals = int((cur.fetchone() or [0])[0] or 0)

        cur.execute("SELECT AVG(latency_ms) FROM ai_logs WHERE created_at > NOW() - INTERVAL '1 hour';")
        avg_lat = (cur.fetchone() or [None])[0]
        avg_latency_ms = int(round(float(avg_lat))) if avg_lat is not None else None

        cluster_health = (
            "CRITICAL" if counts["critical"] > 0 else ("DEGRADED" if counts["high"] > 0 else "OPERATIONAL")
        )
        return {
            "data_source": "postgres",
            "cluster_health": cluster_health,
            "active_incidents": {
                **counts,
                "total_unresolved": total_unresolved,
            },
            "incidents_by_status": by_status,
            "pending_approvals": pending_approvals,
            "runbook_chunks": total_runbook_chunks,
            "inference_engine": {
                "model": os.getenv("GEMINI_MODEL", "gemini-2.5-flash"),
                "avg_latency_ms_1h": avg_latency_ms,
            },
        }
    except Exception as exc:
        return {"data_source": "offline", "error": str(exc)}
    finally:
        for obj in (cur, conn):
            try:
                if obj is not None:
                    obj.close()
            except Exception:
                pass


def _tool_list_incidents(
    status_filter: Optional[str] = None,
    severity_filter: Optional[str] = None,
    limit: int = 15,
) -> Dict[str, Any]:
    from src.triage import ward_routes

    safe_limit = max(1, min(int(limit or 15), 30))
    clauses: List[str] = []
    params: List[Any] = []

    if status_filter and str(status_filter).strip().lower() not in ("all", ""):
        sf = str(status_filter).strip().lower()
        if sf == "unresolved":
            clauses.append("i.status IN ('open', 'investigating', 'mitigating', 'firing', 'active', 'triaging', 'escalated')")
        else:
            clauses.append("LOWER(i.status) = %s")
            params.append(sf)

    if severity_filter and str(severity_filter).strip().lower() not in ("all", ""):
        clauses.append("LOWER(i.severity) = %s")
        params.append(str(severity_filter).strip().lower())

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    conn = None
    cur = None
    try:
        conn = _db_conn()
        cur = conn.cursor()
        cur.execute(
            f"""
            SELECT i.id::text, i.title, i.description, i.severity, i.status, i.source,
                   i.created_at, i.resolved_at,
                   (SELECT normalized_payload FROM alerts WHERE incident_id = i.id ORDER BY received_at ASC LIMIT 1),
                   (SELECT metadata FROM timeline WHERE incident_id = i.id AND event_type = 'incident_created' ORDER BY created_at ASC LIMIT 1)
            FROM incidents i
            {where_sql}
            ORDER BY i.created_at DESC
            LIMIT %s;
            """,
            tuple(params + [safe_limit]),
        )
        rows = cur.fetchall() or []
        items: List[Dict[str, Any]] = []
        for r in rows:
            norm_payload = r[8] if len(r) > 8 and isinstance(r[8], dict) else {}
            tl_meta = r[9] if len(r) > 9 and isinstance(r[9], dict) else {}
            desc = str(r[2] or "")
            svc = ward_routes._infer_service_name(
                title=str(r[1] or ""),
                description=desc,
                explicit_service=norm_payload.get("service"),
            )
            duration = (
                f"{round(float(tl_meta['latency_ms']) / 1000.0, 2)}s"
                if tl_meta.get("latency_ms")
                else "—"
            )
            items.append({
                "id": str(r[0]),
                "short_id": str(r[0])[:8],
                "title": str(r[1] or "Untitled Incident"),
                "service": svc,
                "severity": str(r[3] or "UNKNOWN").upper(),
                "status": str(r[4] or "UNKNOWN").upper(),
                "source": str(r[5] or "unknown"),
                "description": desc[:260],
                "sop_matched": tl_meta.get("matched_sop") or "—",
                "similarity": round(float(tl_meta["similarity"]) * 100, 1) if tl_meta.get("similarity") is not None else None,
                "duration": duration,
                "created_at": r[6].isoformat() if hasattr(r[6], "isoformat") else str(r[6] or ""),
                "resolved_at": r[7].isoformat() if (r[7] is not None and hasattr(r[7], "isoformat")) else None,
            })
        return {"data_source": "postgres", "count": len(items), "incidents": items}
    except Exception as exc:
        return {"data_source": "offline", "error": str(exc), "count": 0, "incidents": []}
    finally:
        for obj in (cur, conn):
            try:
                if obj is not None:
                    obj.close()
            except Exception:
                pass


def _tool_get_incident_details(incident_id: str) -> Dict[str, Any]:
    from src.triage import ward_routes

    raw_id = str(incident_id or "").strip()
    if not raw_id:
        return {"found": False, "error": "incident_id is required"}

    conn = None
    cur = None
    try:
        conn = _db_conn()
        cur = conn.cursor()
        # Allow either full UUID or unique >=6 char UUID prefix
        is_full_uuid = False
        try:
            uuid.UUID(raw_id)
            is_full_uuid = True
        except ValueError:
            pass

        if is_full_uuid:
            cur.execute(
                """
                SELECT i.id::text, i.title, i.description, i.severity, i.status, i.source,
                       i.created_at, i.resolved_at,
                       (SELECT normalized_payload FROM alerts WHERE incident_id = i.id ORDER BY received_at ASC LIMIT 1),
                       (SELECT metadata FROM timeline WHERE incident_id = i.id AND event_type = 'incident_created' ORDER BY created_at ASC LIMIT 1)
                FROM incidents i
                WHERE i.id = %s
                LIMIT 1;
                """,
                (raw_id,),
            )
        elif re.match(r"^[0-9a-fA-F-]{6,36}$", raw_id):
            cur.execute(
                """
                SELECT i.id::text, i.title, i.description, i.severity, i.status, i.source,
                       i.created_at, i.resolved_at,
                       (SELECT normalized_payload FROM alerts WHERE incident_id = i.id ORDER BY received_at ASC LIMIT 1),
                       (SELECT metadata FROM timeline WHERE incident_id = i.id AND event_type = 'incident_created' ORDER BY created_at ASC LIMIT 1)
                FROM incidents i
                WHERE i.id::text LIKE %s
                ORDER BY i.created_at DESC
                LIMIT 1;
                """,
                (f"{raw_id}%",),
            )
        else:
            return {"found": False, "error": f"Invalid incident_id format: {raw_id}"}

        row = cur.fetchone()
        if not row:
            return {"found": False, "error": f"No incident found matching '{raw_id}'"}

        full_id = str(row[0])
        card_payload = ward_routes._format_incident_card_row(
            (row[0], row[1], row[2], row[3], row[4], row[8], row[9])
        )
        card_clean = {k: v for k, v in card_payload.items() if k not in ("has_active", "db_status", "error")}

        cur.execute(
            """
            SELECT id::text, command, command_type, approval_status, approved_by, exit_code, dry_run, created_at
            FROM actions
            WHERE incident_id = %s
            ORDER BY created_at DESC
            LIMIT 5;
            """,
            (full_id,),
        )
        actions = [
            {
                "id": str(a[0]),
                "command": str(a[1] or ""),
                "command_type": str(a[2] or ""),
                "approval_status": str(a[3] or ""),
                "approved_by": a[4],
                "exit_code": int(a[5]) if a[5] is not None else None,
                "dry_run": bool(a[6]),
                "created_at": a[7].isoformat() if hasattr(a[7], "isoformat") else str(a[7] or ""),
            }
            for a in cur.fetchall() or []
        ]

        cur.execute(
            """
            SELECT event_type, description, actor, created_at
            FROM timeline
            WHERE incident_id = %s
            ORDER BY created_at ASC
            LIMIT 12;
            """,
            (full_id,),
        )
        timeline = [
            {
                "event_type": str(t[0] or ""),
                "description": str(t[1] or ""),
                "actor": str(t[2] or ""),
                "created_at": t[3].isoformat() if hasattr(t[3], "isoformat") else str(t[3] or ""),
            }
            for t in cur.fetchall() or []
        ]

        return {
            "found": True,
            "data_source": "postgres",
            "incident": {
                **card_clean,
                "source": str(row[5] or ""),
                "created_at": row[6].isoformat() if hasattr(row[6], "isoformat") else str(row[6] or ""),
                "resolved_at": row[7].isoformat() if (row[7] is not None and hasattr(row[7], "isoformat")) else None,
            },
            "actions": actions,
            "timeline": timeline,
        }
    except Exception as exc:
        return {"found": False, "data_source": "offline", "error": str(exc)}
    finally:
        for obj in (cur, conn):
            try:
                if obj is not None:
                    obj.close()
            except Exception:
                pass


def _tool_list_alerts(status_filter: Optional[str] = None, limit: int = 12) -> Dict[str, Any]:
    safe_limit = max(1, min(int(limit or 12), 25))
    conn = None
    cur = None
    try:
        conn = _db_conn()
        cur = conn.cursor()
        params: List[Any] = []
        where_sql = ""
        if status_filter and str(status_filter).strip().lower() not in ("all", ""):
            sf = str(status_filter).strip().lower()
            if sf in ("firing", "active", "unresolved"):
                where_sql = "WHERE COALESCE(i.status, a.status) IN ('firing', 'active', 'open', 'investigating', 'triaging', 'escalated')"
            else:
                where_sql = "WHERE LOWER(COALESCE(i.status, a.status)) = %s"
                params.append(sf)
        params.append(safe_limit)
        cur.execute(
            f"""
            SELECT a.id::text, a.incident_id::text, a.severity, COALESCE(i.status, a.status),
                   a.source, a.normalized_payload, a.received_at
            FROM alerts a
            LEFT JOIN incidents i ON i.id = a.incident_id
            {where_sql}
            ORDER BY a.received_at DESC
            LIMIT %s;
            """,
            tuple(params),
        )
        items = []
        for r in cur.fetchall() or []:
            np = r[5] if isinstance(r[5], dict) else {}
            items.append({
                "id": str(r[0]),
                "incident_id": str(r[1] or ""),
                "title": str(np.get("alert_name") or "Alert"),
                "service": str(np.get("service") or "unknown"),
                "severity": str(r[2] or "UNKNOWN").upper(),
                "status": str(r[3] or "UNKNOWN").upper(),
                "source": str(r[4] or ""),
                "received_at": r[6].isoformat() if hasattr(r[6], "isoformat") else str(r[6] or ""),
            })
        return {"data_source": "postgres", "count": len(items), "alerts": items}
    except Exception as exc:
        return {"data_source": "offline", "error": str(exc), "count": 0, "alerts": []}
    finally:
        for obj in (cur, conn):
            try:
                if obj is not None:
                    obj.close()
            except Exception:
                pass


def _tool_list_runbooks() -> Dict[str, Any]:
    from src.triage import ward_routes

    data = ward_routes._fetch_runbooks_data()
    return {
        "data_source": data.get("source", "disk"),
        "count": data.get("count", 0),
        "runbooks": [
            {
                "id": r["id"],
                "sop_code": r["sop_code"],
                "title": r["title"],
                "source_file": r["source_file"],
                "summary": r["summary"],
                "commands": r["commands"],
                "content": r["content"][:3200],
            }
            for r in (data.get("items") or [])
        ],
    }


def _tool_search_runbooks(query: str, limit: int = 3, threshold: float = 0.4) -> Dict[str, Any]:
    from src.triage import ward_routes

    clean_q = str(query or "").strip()
    search_res = ward_routes._search_runbooks_internal(query=clean_q, limit=max(1, min(int(limit or 3), 5)), threshold=float(threshold or 0.4))
    catalog = ward_routes._fetch_runbooks_data().get("items") or []

    enriched: List[Dict[str, Any]] = []
    seen_files = set()
    for match in search_res.get("results") or []:
        src = match.get("source_file", "")
        full = next((r for r in catalog if r["source_file"] == src or r["id"] == match.get("id")), None)
        if src in seen_files and full:
            continue
        seen_files.add(src)
        enriched.append({
            "sop_code": full["sop_code"] if full else "",
            "title": full["title"] if full else match.get("title", ""),
            "source_file": src,
            "similarity_score": match.get("similarity_score"),
            "match_mode": match.get("match_mode"),
            "snippet": match.get("snippet"),
            "commands": full["commands"] if full else [],
            "content": full["content"][:3500] if full else match.get("snippet", ""),
        })

    # If user explicitly named an SOP code (e.g., "SOP-202") and vector search missed it, attach the exact SOP
    sop_hits = re.findall(r"\bSOP-\d{2,4}\b", clean_q, flags=re.IGNORECASE)
    for code in sop_hits:
        code_up = code.upper()
        match_rb = next((r for r in catalog if r["sop_code"].upper() == code_up), None)
        if match_rb and match_rb["source_file"] not in seen_files:
            seen_files.add(match_rb["source_file"])
            enriched.insert(0, {
                "sop_code": match_rb["sop_code"],
                "title": match_rb["title"],
                "source_file": match_rb["source_file"],
                "similarity_score": 1.0,
                "match_mode": "exact_sop_code",
                "snippet": match_rb["summary"],
                "commands": match_rb["commands"],
                "content": match_rb["content"][:3500],
            })

    return {
        "query": clean_q,
        "match_mode": search_res.get("match_mode", "lexical"),
        "count": len(enriched),
        "matches": enriched,
    }


def _tool_evaluate_command_safety(command: str) -> Dict[str, Any]:
    res = SafetyGuard.evaluate(str(command or ""))
    return {
        "command": res.command,
        "command_type": res.command_type.value,
        "is_safe": res.is_safe,
        "requires_approval": res.requires_approval,
        "risk_level": res.risk_level,
        "matched_rule": res.matched_rule,
        "reason": res.reason,
        "sub_commands_evaluated": res.sub_commands_evaluated,
    }


def _tool_list_chaos_scenarios() -> Dict[str, Any]:
    scenarios = []
    for exp_id, sc in ChaosLabController.SCENARIOS.items():
        scenarios.append({
            "id": exp_id,
            "title": sc["name"],
            "sop": CHAOS_SOP_MAP.get(exp_id, "SOP-101"),
            "service": sc["default_target"],
            "severity": str(sc["severity"]).upper(),
            "description": sc["description"],
        })
    return {"count": len(scenarios), "scenarios": scenarios}


# =============================================================================
# GEMINI TOOL DECLARATIONS (google-genai 3.7.0 parameters_json_schema)
# =============================================================================

def _build_gemini_tools():
    from google.genai import types

    decls = [
        types.FunctionDeclaration(
            name="get_system_overview",
            description="Get live Ward cluster health, exact incident counts by severity/status, pending approvals count, runbook chunks, and Gemini inference latency.",
            parameters_json_schema={"type": "object", "properties": {}},
        ),
        types.FunctionDeclaration(
            name="list_incidents",
            description="List real incidents from PostgreSQL with optional status_filter ('all', 'unresolved', 'open', 'escalated', 'resolved', 'mitigating') and severity_filter ('critical', 'high', 'medium', 'low'). Use for listing, counting, or comparing incidents.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "status_filter": {"type": "string", "description": "Filter by status or 'unresolved' / 'all'."},
                    "severity_filter": {"type": "string", "description": "Optional severity filter."},
                    "limit": {"type": "integer", "description": "Max incidents to return (1-30)."},
                },
            },
        ),
        types.FunctionDeclaration(
            name="get_incident_details",
            description="Fetch full details, actions, and timeline for one specific incident by UUID or 6+ char UUID prefix.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "incident_id": {"type": "string", "description": "Full UUID or unique prefix of the incident."},
                },
                "required": ["incident_id"],
            },
        ),
        types.FunctionDeclaration(
            name="list_alerts",
            description="List recent telemetry alerts from PostgreSQL.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "status_filter": {"type": "string", "description": "'all', 'firing', 'open', 'escalated', or 'resolved'."},
                    "limit": {"type": "integer", "description": "Max alerts (1-25)."},
                },
            },
        ),
        types.FunctionDeclaration(
            name="get_approvals_queue",
            description="Fetch real human-in-the-loop remediation approval items and counts.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "status_filter": {"type": "string", "description": "'all', 'pending', 'approved', 'rejected', or 'auto_approved'."},
                },
            },
        ),
        types.FunctionDeclaration(
            name="get_slo_metrics",
            description="Get real PostgreSQL SLO & MTTR metrics and timeseries for '1h', '24h', or '7d'.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "time_range": {"type": "string", "enum": ["1h", "24h", "7d"]},
                },
            },
        ),
        types.FunctionDeclaration(
            name="get_topology_mesh",
            description="Fetch live workflow service mesh topology nodes, statuses, and edges from PostgreSQL.",
            parameters_json_schema={"type": "object", "properties": {}},
        ),
        types.FunctionDeclaration(
            name="list_runbooks",
            description="List all indexed SOP runbooks with their full markdown content and extracted remediation commands.",
            parameters_json_schema={"type": "object", "properties": {}},
        ),
        types.FunctionDeclaration(
            name="search_runbooks",
            description="Search SOP runbooks by symptom, keyword, or exact SOP code (e.g., 'SOP-202'). Returns full markdown content and extracted commands.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Symptom, topic, or SOP code like 'SOP-202'."},
                    "limit": {"type": "integer"},
                },
                "required": ["query"],
            },
        ),
        types.FunctionDeclaration(
            name="evaluate_command_safety",
            description="Deterministically evaluate any shell/SQL command using Ward's real AST SafetyGuard policy engine. Always call this before answering if a command is safe.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "command": {"type": "string", "description": "Exact shell or SQL command string to evaluate."},
                },
                "required": ["command"],
            },
        ),
        types.FunctionDeclaration(
            name="list_chaos_scenarios",
            description="List the 5 triggerable Chaos Lab synthetic fault injection scenarios.",
            parameters_json_schema={"type": "object", "properties": {}},
        ),
        types.FunctionDeclaration(
            name="search_skills_sh",
            description="Search live https://skills.sh catalog for open agent skills.",
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "Topic such as 'react', 'kubernetes', 'postgres', 'security'."},
                    "limit": {"type": "integer"},
                },
            },
        ),
        types.FunctionDeclaration(
            name="render_ui_block",
            description=(
                "Emit a dynamic Generative UI block tailored to the user's request. "
                "For live platform cards ('incident_summary_card', 'pipeline_status_card', 'approval_action_card', "
                "'metrics_spark_card', 'chaos_trigger_card', 'skills_catalog_grid', 'flow_graph_card'), "
                "the server hydrates the data strictly from tool outputs fetched in this turn (pass incident_id or action_id in data_json if selecting one). "
                "For custom adaptive blocks ('kpi_grid_card', 'data_table_card', 'command_block_card', 'steps_checklist_card', "
                "'callout_card', 'action_chips'), pass structured JSON matching these schemas:\n"
                "- kpi_grid_card: {\"title\": str, \"items\": [{\"label\": str, \"value\": str, \"detail\"?: str, \"tone\"?: \"ok\"|\"warn\"|\"crit\"|\"info\"|\"neutral\"}]}\n"
                "- data_table_card: {\"title\": str, \"caption\"?: str, \"columns\": [str], \"rows\": [[str]]}\n"
                "- command_block_card: {\"title\": str, \"command\": str, \"explanation\"?: str}\n"
                "- steps_checklist_card: {\"title\": str, \"subtitle\"?: str, \"steps\": [{\"step\": str, \"detail\"?: str, \"command\"?: str, \"risk\"?: \"safe\"|\"destructive\"|\"info\"}]}\n"
                "- callout_card: {\"title\"?: str, \"body\": str, \"tone\": \"ok\"|\"warn\"|\"crit\"|\"info\"|\"neutral\"}\n"
                "- action_chips: {\"chips\": [{\"label\": str, \"prompt\": str}]}"
            ),
            parameters_json_schema={
                "type": "object",
                "properties": {
                    "component_type": {
                        "type": "string",
                        "enum": sorted(list(ALLOWLISTED_GENUI_TYPES - {"text"})),
                    },
                    "data_json": {
                        "type": "string",
                        "description": "JSON object string conforming to the selected component schema (optional for server-hydrated cards).",
                    },
                },
                "required": ["component_type"],
            },
        ),
    ]
    return [types.Tool(function_declarations=decls)]


# =============================================================================
# SERVER-SIDE UI BLOCK VALIDATION & HYDRATION (ZERO INVENTED PAYLOADS)
# =============================================================================

def _validate_and_hydrate_ui_block(
    component_type: str,
    raw_args: Dict[str, Any],
    tool_cache: Dict[str, Any],
    context_incident_id: Optional[str] = None,
) -> Tuple[Optional[Dict[str, Any]], Dict[str, Any]]:
    """
    Validate and hydrate a `render_ui_block` request strictly against verified tool results.
    Returns (ui_part_or_none, tool_ack_dict).
    """
    from src.triage import ward_routes

    ctype = str(component_type or "").strip()
    if ctype not in ALLOWLISTED_GENUI_TYPES or ctype == "text":
        return None, {"rendered": False, "error": f"Component '{ctype}' is not allowlisted."}

    payload: Dict[str, Any] = {}
    raw_json = raw_args.get("data_json")
    if isinstance(raw_json, str) and raw_json.strip():
        try:
            parsed = json.loads(raw_json)
            if isinstance(parsed, dict):
                payload = parsed
        except Exception as exc:
            return None, {"rendered": False, "error": f"Invalid data_json: {exc}"}
    elif isinstance(raw_args.get("data"), dict):
        payload = raw_args["data"]

    # --- 1. Server-hydrated Live Platform Cards ---
    if ctype == "incident_summary_card":
        req_id = str(payload.get("incident_id") or context_incident_id or "").strip()
        inc_obj = None
        if req_id and req_id in tool_cache.get("incidents_by_id", {}):
            inc_obj = tool_cache["incidents_by_id"][req_id]
        elif req_id:
            det = _tool_get_incident_details(req_id)
            if det.get("found"):
                inc_obj = det["incident"]
        elif tool_cache.get("incidents_by_id"):
            inc_obj = next(iter(tool_cache["incidents_by_id"].values()))
        else:
            fetched = ward_routes._fetch_active_or_context_incident(req_id or None)
            if fetched.get("has_active"):
                inc_obj = {k: v for k, v in fetched.items() if k not in ("has_active", "db_status", "error")}

        if not inc_obj:
            return None, {"rendered": False, "error": "No matching live incident found to display."}
        return {"type": "incident_summary_card", "data": inc_obj}, {"rendered": True, "type": ctype, "incident_id": inc_obj.get("incident_id")}

    if ctype == "pipeline_status_card":
        req_id = str(payload.get("incident_id") or context_incident_id or "").strip()
        if not req_id and tool_cache.get("incidents_by_id"):
            req_id = next(iter(tool_cache["incidents_by_id"].keys()))
        if not req_id:
            fetched = ward_routes._fetch_active_or_context_incident(None)
            if fetched.get("has_active"):
                req_id = fetched["incident_id"]
        pipe = ward_routes._fetch_pipeline_card_data(req_id) if req_id else None
        if not pipe:
            return None, {"rendered": False, "error": "No active pipeline record found."}
        return {"type": "pipeline_status_card", "data": pipe}, {"rendered": True, "type": ctype, "incident_id": req_id}

    if ctype == "approval_action_card":
        app_data = tool_cache.get("approvals") or ward_routes._fetch_approvals_data()
        items = app_data.get("items") or []
        req_aid = str(payload.get("action_id") or "").strip()
        chosen = None
        if req_aid:
            chosen = next((it for it in items if it["id"] == req_aid or it["id"].startswith(req_aid)), None)
        if not chosen:
            pending = [it for it in items if it["approval_status"] == "pending"]
            chosen = (pending or items)[0] if items else None
        if not chosen:
            return None, {"rendered": False, "error": "No approval actions available in database."}
        risk = str((chosen.get("metadata") or {}).get("risk_level") or ("HIGH" if chosen["command_type"] == "destructive" else "LOW")).upper()
        part = {
            "type": "approval_action_card",
            "data": {
                "action_id": chosen["id"],
                "incident_id": chosen["incident_id"],
                "title": chosen["incident_title"],
                "service": chosen["service"],
                "command": chosen["command"],
                "command_type": chosen["command_type"],
                "risk_level": risk,
                "approval_status": chosen["approval_status"],
                "blast_radius": f"1 Service ({chosen['service']})",
            },
        }
        return part, {"rendered": True, "type": ctype, "action_id": chosen["id"]}

    if ctype == "metrics_spark_card":
        metrics = tool_cache.get("metrics") or MetricsAggregator.get_slo_metrics(range_param=str(payload.get("time_range") or "24h"))
        if metrics.get("data_source") == "offline":
            return None, {"rendered": False, "error": "SLO metrics unavailable (database offline)."}
        part = {
            "type": "metrics_spark_card",
            "data": {
                "time_range": metrics["time_range"],
                "data_source": metrics["data_source"],
                "mttr_avg_seconds": metrics.get("mttr_avg_seconds"),
                "auto_resolve_pct": metrics.get("auto_resolve_pct"),
                "incidents_resolved_count": metrics.get("incidents_resolved_count", 0),
                "triage_precision_pct": metrics.get("triage_precision_pct"),
                "timeseries": metrics.get("timeseries", []),
            },
        }
        return part, {"rendered": True, "type": ctype}

    if ctype == "chaos_trigger_card":
        chaos = tool_cache.get("chaos") or _tool_list_chaos_scenarios()
        return {"type": "chaos_trigger_card", "data": {"scenarios": chaos["scenarios"]}}, {"rendered": True, "type": ctype}

    if ctype == "skills_catalog_grid":
        skills_res = tool_cache.get("skills")
        if not skills_res:
            return None, {"rendered": False, "error": "Call search_skills_sh first before rendering skills_catalog_grid."}
        return {
            "type": "skills_catalog_grid",
            "data": {
                "query": skills_res.get("query", ""),
                "catalog_source": skills_res.get("catalog_source", "unavailable"),
                "error": skills_res.get("error"),
                "skills": skills_res.get("skills", [])[:6],
            },
        }, {"rendered": True, "type": ctype}

    if ctype == "flow_graph_card":
        topo = tool_cache.get("topology") or TopologyManager.get_mesh_topology()
        nodes = topo.get("nodes", [])
        edges = topo.get("edges", [])
        if topo.get("data_source") == "offline":
            topo_summary = f"Live topology unavailable — {str(topo.get('error', 'offline'))[:120]}"
        else:
            degraded = [n["name"] for n in nodes if str(n.get("status", "NOMINAL")).upper() not in ("NOMINAL", "HEALTHY")]
            topo_summary = (
                f"{len(degraded)} degraded node(s): {', '.join(degraded)}"
                if degraded
                else f"All {len(nodes)} workflow nodes nominal across {len(edges)} links"
            )
        return {
            "type": "flow_graph_card",
            "data": {
                "summary": topo_summary,
                "active_paths": len(edges),
                "nodes": nodes,
                "edges": edges,
            },
        }, {"rendered": True, "type": ctype}

    # --- 2. Adaptive Dynamic General-Purpose GenUI Blocks ---
    if ctype == "kpi_grid_card":
        raw_items = payload.get("items")
        if not isinstance(raw_items, list) or not raw_items:
            return None, {"rendered": False, "error": "kpi_grid_card requires a non-empty 'items' array."}
        items = []
        for it in raw_items[:6]:
            if isinstance(it, dict) and it.get("label") is not None and it.get("value") is not None:
                items.append({
                    "label": str(it["label"])[:48],
                    "value": str(it["value"])[:48],
                    "detail": str(it["detail"])[:80] if it.get("detail") else None,
                    "tone": _clean_tone(it.get("tone"), "neutral"),
                })
        if not items:
            return None, {"rendered": False, "error": "No valid KPI items provided."}
        return {
            "type": "kpi_grid_card",
            "data": {
                "title": str(payload.get("title") or "Live Metrics")[:80],
                "items": items,
            },
        }, {"rendered": True, "type": ctype}

    if ctype == "data_table_card":
        cols = payload.get("columns")
        rows = payload.get("rows")
        if not isinstance(cols, list) or not cols or not isinstance(rows, list):
            return None, {"rendered": False, "error": "data_table_card requires 'columns' and 'rows' arrays."}
        clean_cols = [str(c)[:40] for c in cols[:7]]
        clean_rows = []
        for r in rows[:20]:
            if isinstance(r, list):
                padded = [str(cell)[:140] for cell in r[: len(clean_cols)]]
                while len(padded) < len(clean_cols):
                    padded.append("—")
                clean_rows.append(padded)
        return {
            "type": "data_table_card",
            "data": {
                "title": str(payload.get("title") or "Results")[:90],
                "caption": str(payload.get("caption") or "")[:160] or None,
                "columns": clean_cols,
                "rows": clean_rows,
            },
        }, {"rendered": True, "type": ctype, "rows": len(clean_rows)}

    if ctype == "command_block_card":
        cmd = str(payload.get("command") or "").strip()
        if not cmd:
            return None, {"rendered": False, "error": "command_block_card requires a non-empty 'command'."}
        # ALWAYS re-run real deterministic SafetyGuard — never trust LLM safety labels
        ev = _tool_evaluate_command_safety(cmd)
        return {
            "type": "command_block_card",
            "data": {
                "title": str(payload.get("title") or "Command Safety & Snippet")[:90],
                "command": cmd[:1000],
                "explanation": str(payload.get("explanation") or ev["reason"])[:320],
                "evaluation": ev,
            },
        }, {"rendered": True, "type": ctype, "is_safe": ev["is_safe"], "risk_level": ev["risk_level"]}

    if ctype == "steps_checklist_card":
        raw_steps = payload.get("steps")
        if not isinstance(raw_steps, list) or not raw_steps:
            return None, {"rendered": False, "error": "steps_checklist_card requires a non-empty 'steps' array."}
        steps = []
        for st in raw_steps[:12]:
            if isinstance(st, dict) and st.get("step"):
                cmd_val = str(st["command"]).strip()[:600] if st.get("command") else None
                risk_val = None
                if cmd_val:
                    ev = SafetyGuard.evaluate(cmd_val)
                    risk_val = "safe" if ev.is_safe else "destructive"
                elif st.get("risk") in ("safe", "destructive", "info"):
                    risk_val = st["risk"]
                steps.append({
                    "step": str(st["step"])[:120],
                    "detail": str(st["detail"])[:320] if st.get("detail") else None,
                    "command": cmd_val,
                    "risk": risk_val,
                })
        if not steps:
            return None, {"rendered": False, "error": "No valid steps provided."}
        return {
            "type": "steps_checklist_card",
            "data": {
                "title": str(payload.get("title") or "Procedure")[:90],
                "subtitle": str(payload.get("subtitle") or "")[:140] or None,
                "steps": steps,
            },
        }, {"rendered": True, "type": ctype, "steps": len(steps)}

    if ctype == "callout_card":
        body = str(payload.get("body") or "").strip()
        if not body:
            return None, {"rendered": False, "error": "callout_card requires 'body'."}
        return {
            "type": "callout_card",
            "data": {
                "title": str(payload.get("title") or "")[:80] or None,
                "body": body[:600],
                "tone": _clean_tone(payload.get("tone"), "info"),
            },
        }, {"rendered": True, "type": ctype}

    if ctype == "action_chips":
        raw_chips = payload.get("chips")
        if not isinstance(raw_chips, list) or not raw_chips:
            return None, {"rendered": False, "error": "action_chips requires a non-empty 'chips' array."}
        chips = []
        for ch in raw_chips[:4]:
            if isinstance(ch, dict) and ch.get("label") and ch.get("prompt"):
                chips.append({
                    "label": str(ch["label"])[:36],
                    "prompt": str(ch["prompt"])[:220],
                })
        if not chips:
            return None, {"rendered": False, "error": "No valid chips provided."}
        return {"type": "action_chips", "data": {"chips": chips}}, {"rendered": True, "type": ctype}

    return None, {"rendered": False, "error": f"Unsupported component '{ctype}'."}


# =============================================================================
# TOOL DISPATCHER
# =============================================================================

def _execute_tool_call(
    name: str,
    args: Dict[str, Any],
    tool_cache: Dict[str, Any],
    emitted_parts: List[Dict[str, Any]],
    tools_used: List[Dict[str, Any]],
    context_incident_id: Optional[str] = None,
) -> Dict[str, Any]:
    from src.triage import ward_routes

    def _record(summary: str, ok: bool = True):
        if name != "render_ui_block":
            tools_used.append({"name": name, "summary": summary[:120], "ok": ok})

    if name == "get_system_overview":
        res = _tool_get_system_overview()
        tool_cache["overview"] = res
        ok = res.get("data_source") == "postgres"
        _record(
            f"{res['cluster_health']} · {res['active_incidents']['total_unresolved']} unresolved"
            if ok
            else "Database unreachable",
            ok=ok,
        )
        return res

    if name == "list_incidents":
        res = _tool_list_incidents(
            status_filter=args.get("status_filter"),
            severity_filter=args.get("severity_filter"),
            limit=args.get("limit", 15),
        )
        ok = res.get("data_source") == "postgres"
        cache_map = tool_cache.setdefault("incidents_by_id", {})
        for it in res.get("incidents") or []:
            cache_map[it["id"]] = {
                "incident_id": it["id"],
                "title": it["title"],
                "service": it["service"],
                "severity": it["severity"],
                "status": it["status"],
                "confidence": it["similarity"] if it.get("similarity") is not None else 0.0,
                "sop_matched": it["sop_matched"],
                "root_cause": it["description"],
                "duration": it["duration"],
                "blast_radius": f"1 Service ({it['service']})",
            }
        _record(f"{res['count']} incident(s)" if ok else "Database unreachable", ok=ok)
        return res

    if name == "get_incident_details":
        res = _tool_get_incident_details(args.get("incident_id", ""))
        ok = bool(res.get("found"))
        if ok:
            inc = res["incident"]
            tool_cache.setdefault("incidents_by_id", {})[inc["incident_id"]] = inc
        _record(f"{res['incident']['incident_id'][:8]}" if ok else res.get("error", "Not found"), ok=ok)
        return res

    if name == "list_alerts":
        res = _tool_list_alerts(status_filter=args.get("status_filter"), limit=args.get("limit", 12))
        ok = res.get("data_source") == "postgres"
        _record(f"{res['count']} alert(s)" if ok else "Database unreachable", ok=ok)
        return res

    if name == "get_approvals_queue":
        res = ward_routes._fetch_approvals_data(status_filter=args.get("status_filter"))
        tool_cache["approvals"] = res
        ok = res.get("source") == "postgres"
        _record(
            f"{res['counts']['pending']} pending · {len(res['items'])} listed" if ok else "Database unreachable",
            ok=ok,
        )
        return res

    if name == "get_slo_metrics":
        tr = str(args.get("time_range") or "24h")
        if tr not in ("1h", "24h", "7d"):
            tr = "24h"
        res = MetricsAggregator.get_slo_metrics(range_param=tr)
        tool_cache["metrics"] = res
        ok = res.get("data_source") == "postgres"
        _record(f"{tr} window · {res.get('incidents_resolved_count', 0)} resolved" if ok else "Database unreachable", ok=ok)
        return res

    if name == "get_topology_mesh":
        res = TopologyManager.get_mesh_topology()
        tool_cache["topology"] = res
        ok = res.get("data_source") == "postgres"
        _record(f"{len(res.get('nodes', []))} nodes" if ok else "Database unreachable", ok=ok)
        return res

    if name == "list_runbooks":
        res = _tool_list_runbooks()
        tool_cache["runbooks"] = res
        _record(f"{res['count']} SOPs ({res['data_source']})", ok=True)
        return res

    if name == "search_runbooks":
        res = _tool_search_runbooks(query=args.get("query", ""), limit=args.get("limit", 3))
        tool_cache["runbook_search"] = res
        _record(f"{res['count']} match(es) ({res['match_mode']})", ok=True)
        return res

    if name == "evaluate_command_safety":
        res = _tool_evaluate_command_safety(args.get("command", ""))
        tool_cache.setdefault("safety_evals", []).append(res)
        _record(f"{res['command_type'].upper()} · {res['risk_level']} risk", ok=True)
        return res

    if name == "list_chaos_scenarios":
        res = _tool_list_chaos_scenarios()
        tool_cache["chaos"] = res
        _record(f"{res['count']} scenarios", ok=True)
        return res

    if name == "search_skills_sh":
        res = ward_routes.search_skills_catalog(q=args.get("query", ""), limit=max(1, min(int(args.get("limit") or 6), 12)))
        tool_cache["skills"] = res
        ok = res.get("catalog_source") == "live"
        _record(f"{res.get('count', 0)} live skills" if ok else "skills.sh unavailable", ok=ok)
        return res

    if name == "render_ui_block":
        part, ack = _validate_and_hydrate_ui_block(
            component_type=args.get("component_type", ""),
            raw_args=args,
            tool_cache=tool_cache,
            context_incident_id=context_incident_id,
        )
        if part:
            emitted_parts.append(part)
        return ack

    return {"error": f"Unknown tool '{name}'"}


# =============================================================================
# GEMINI MULTI-TURN TOOL-CALLING LOOP
# =============================================================================

def _run_gemini_agent_loop(
    messages: List[Dict[str, str]],
    attached_skills: List[str],
    context_incident_id: Optional[str],
) -> Tuple[Optional[str], List[Dict[str, Any]], List[Dict[str, Any]]]:
    """
    Execute a true multi-turn Gemini 2.5 Flash function-calling loop.
    Returns (final_markdown_text, emitted_ui_parts, tools_used).
    Raises on missing API key or API failure so caller can fall back cleanly.
    """
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key or api_key.lower().startswith("your_"):
        raise RuntimeError("GEMINI_API_KEY not configured")

    from google import genai
    from google.genai import types

    client = genai.Client(api_key=api_key)
    model_name = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")

    context_hints = []
    if context_incident_id:
        context_hints.append(f"Current active spotlight incident ID in UI context (only reference if relevant): {context_incident_id}")
    if attached_skills:
        context_hints.append(f"Operator attached skills for guidance: {', '.join(attached_skills[:8])}")
    sys_prompt = SYSTEM_INSTRUCTION + ("\n\nSESSION CONTEXT:\n" + "\n".join(context_hints) if context_hints else "")

    contents: List[types.Content] = []
    for msg in messages[-12:]:
        role = "model" if msg.get("role") == "assistant" else "user"
        text = str(msg.get("content") or "").strip()
        if not text:
            continue
        contents.append(types.Content(role=role, parts=[types.Part.from_text(text=text)]))
    if not contents:
        contents.append(types.Content(role="user", parts=[types.Part.from_text(text="hi")]))

    tools = _build_gemini_tools()
    config = types.GenerateContentConfig(
        system_instruction=sys_prompt,
        temperature=0.05,
        max_output_tokens=1600,
        tools=tools,
        tool_config=types.ToolConfig(
            function_calling_config=types.FunctionCallingConfig(mode=types.FunctionCallingConfigMode.AUTO)
        ),
        thinking_config=types.ThinkingConfig(thinking_budget=0),
    )

    tool_cache: Dict[str, Any] = {}
    emitted_parts: List[Dict[str, Any]] = []
    tools_used: List[Dict[str, Any]] = []
    final_text: Optional[str] = None

    for _round in range(5):
        resp = None
        for _attempt in range(2):
            try:
                resp = client.models.generate_content(
                    model=model_name,
                    contents=contents,
                    config=config,
                )
                break
            except Exception as api_exc:
                msg_low = str(api_exc).lower()
                is_transient = any(tok in msg_low for tok in ("429", "503", "unavailable", "resource_exhausted", "overloaded", "deadline", "timeout"))
                if _attempt == 0 and is_transient:
                    logger.warning("Transient Gemini error on round %s (%s); retrying once...", _round, api_exc)
                    time.sleep(0.8)
                    continue
                raise
        if resp is None:
            break
        candidates = getattr(resp, "candidates", None) or []
        if not candidates or not getattr(candidates[0], "content", None):
            break

        model_content = candidates[0].content
        fn_calls = [p.function_call for p in (model_content.parts or []) if getattr(p, "function_call", None)]

        if not fn_calls:
            text_chunks = [p.text for p in (model_content.parts or []) if getattr(p, "text", None)]
            final_text = "\n".join(text_chunks).strip() or (resp.text or "").strip() or None
            break

        contents.append(model_content)
        fn_response_parts: List[types.Part] = []
        for fc in fn_calls:
            fn_name = str(fc.name or "")
            fn_args = dict(fc.args) if fc.args else {}
            result = _execute_tool_call(
                name=fn_name,
                args=fn_args,
                tool_cache=tool_cache,
                emitted_parts=emitted_parts,
                tools_used=tools_used,
                context_incident_id=context_incident_id,
            )
            fn_response_parts.append(
                types.Part.from_function_response(name=fn_name, response={"result": result})
            )
        contents.append(types.Content(role="user", parts=fn_response_parts))

    # If Gemini exhausted tool rounds without a final text message, summarize deterministically once
    if not final_text and emitted_parts:
        final_text = "Completed live platform checks. See details below."
    return final_text, emitted_parts, tools_used


# =============================================================================
# SMART DETERMINISTIC FALLBACK (FOR OFFLINE / NO-GEMINI / UNIT TESTS)
# =============================================================================

def _extract_quoted_or_shell_command(text: str) -> Optional[str]:
    bt = re.search(r"`([^`]{2,240})`", text)
    if bt:
        return bt.group(1).strip()
    m = re.search(
        r"\b((?:sudo\s+)?(?:rm|docker|kubectl|systemctl|pg_terminate_backend|drop|truncate|kill|reboot|shutdown|iptables|journalctl|curl|df|free|ps|ss|netstat|find|chmod|chown|eval|bash|sh)\b[^?\n]*)",
        text,
        flags=re.IGNORECASE,
    )
    if m:
        return re.sub(r"\s+is\s+safe.*$", "", m.group(1), flags=re.IGNORECASE).strip(" .,'\"")
    return None


def _run_deterministic_router(
    latest_prompt: str,
    context_incident_id: Optional[str],
) -> Tuple[str, List[Dict[str, Any]], List[Dict[str, Any]], List[str]]:
    from src.triage import ward_routes

    lower = latest_prompt.lower().strip()
    parts: List[Dict[str, Any]] = []
    tools_used: List[Dict[str, Any]] = []
    context_notes: List[str] = []
    tool_cache: Dict[str, Any] = {}

    # 1. Pure greeting / capability query (do NOT spam unrelated incident/pipeline cards)
    is_greeting = bool(
        re.match(r"^(hi|hello|hey|yo|good\s+(morning|afternoon|evening)|thanks|thank\s+you|help|what\s+can\s+you\s+do)[!.?,\s]*$", lower)
        or (len(lower.split()) <= 6 and any(p in lower for p in ("what can you do", "who are you", "how do i use")))
    )
    if is_greeting:
        msg = (
            "I am **Ward**, your grounded SRE incident agent. I can query live incidents, alerts, approvals, "
            "SLO metrics, service topology, SOP runbooks, SafetyGuard command checks, Chaos Lab scenarios, and live `skills.sh` packages."
        )
        parts.append({
            "type": "action_chips",
            "data": {
                "chips": [
                    {"label": "Open incidents", "prompt": "List all open and escalated incidents and compare them"},
                    {"label": "24h SLO metrics", "prompt": "Show 24h SLO metrics and MTTR trend"},
                    {"label": "Search runbooks", "prompt": "List available SOP runbooks and commands"},
                    {"label": "Discover skills", "prompt": "Search skills.sh for kubernetes skills"},
                ]
            },
        })
        return msg, parts, tools_used, [msg]

    # 2. Explicit command safety check (SafetyGuard)
    wants_cmd_safety = bool(
        re.search(r"\b(is|check|evaluate|validate|safe|unsafe|dangerous|destructive|allowed|blocked)\b", lower)
        and (_extract_quoted_or_shell_command(latest_prompt) is not None)
    )
    if wants_cmd_safety:
        cmd = _extract_quoted_or_shell_command(latest_prompt) or ""
        ev = _execute_tool_call("evaluate_command_safety", {"command": cmd}, tool_cache, parts, tools_used, context_incident_id)
        parts.append({
            "type": "command_block_card",
            "data": {
                "title": "SafetyGuard Command Evaluation",
                "command": ev["command"],
                "explanation": ev["reason"],
                "evaluation": ev,
            },
        })
        verdict = "SAFE for auto-execution" if ev["is_safe"] else f"NOT SAFE ({ev['risk_level']} risk — requires approval)"
        msg = f"`{ev['command']}` is **{verdict}**. {ev['reason']}"
        return msg, parts, tools_used, [msg]

    # 3. Intent flags (tightened so "step by step" on SOP-202 NEVER triggers pipeline_status_card!)
    wants_skills = bool(re.search(r"\b(skills\.sh|skills?|npx\s+skills|mcp)\b", lower))
    wants_chaos = bool(re.search(r"\b(chaos|fault|simulate|simulation|inject|stress|experiment|game\s*day)\b", lower))
    wants_approvals = bool(re.search(r"\b(approvals?|approve|reject|pending|gated|guardrail|authorization|2fa)\b", lower))
    wants_metrics = bool(re.search(r"\b(metrics?|slo|mttr|uptime|auto-?resolve|precision|reliability|kpi|timeseries)\b", lower))
    wants_topology = bool(re.search(r"\b(topology|flow\s*graph|graph|mesh|nodes?|edges?|dependencies|service\s*map|blast\s*radius)\b", lower))
    wants_runbooks = bool(re.search(r"\b(runbooks?|sops?|sop-\d+|playbooks?|procedure|how\s+to\s+fix|mitigat)\b", lower))
    wants_pipeline = bool(re.search(r"\b(pipeline|remediation\s+progress|execution\s+status|pipeline\s+stages?|pipeline\s+steps?)\b", lower))
    wants_alerts = bool(re.search(r"\b(alerts?|firing|webhook\s+stream|alert\s+stream)\b", lower))
    wants_incident_list = bool(re.search(r"\b(list|compare|all|show|open|escalated|resolved)\b", lower) and re.search(r"\bincidents?\b", lower))

    summaries: List[str] = []

    if wants_skills:
        skill_q = ward_routes._extract_skill_query_from_prompt(latest_prompt)
        skills_res = ward_routes.search_skills_catalog(q=skill_q, limit=6)
        tool_cache["skills"] = skills_res
        src = skills_res.get("catalog_source", "unavailable")
        tools_used.append({"name": "search_skills_sh", "summary": f"{skills_res.get('count', 0)} ({src})", "ok": src == "live"})
        if src == "unavailable":
            err = skills_res.get("error") or "skills.sh API could not be reached."
            summaries.append(f"Unable to query live skills.sh catalog right now ({err}).")
        else:
            q_label = f" matching '{skill_q}'" if skill_q else ""
            summaries.append(f"Found {len(skills_res['skills'])} live skill(s){q_label} from skills.sh.")
        parts.append({
            "type": "skills_catalog_grid",
            "data": {
                "query": skills_res.get("query", ""),
                "catalog_source": src,
                "error": skills_res.get("error"),
                "skills": skills_res.get("skills", []),
            },
        })

    if wants_chaos:
        chaos = _execute_tool_call("list_chaos_scenarios", {}, tool_cache, parts, tools_used, context_incident_id)
        summaries.append(f"{chaos['count']} synthetic chaos scenarios are ready in dry-run safety mode.")
        parts.append({"type": "chaos_trigger_card", "data": {"scenarios": chaos["scenarios"]}})

    if wants_approvals:
        app_data = _execute_tool_call("get_approvals_queue", {}, tool_cache, parts, tools_used, context_incident_id)
        pending = [it for it in app_data["items"] if it["approval_status"] == "pending"]
        display = (pending or app_data["items"])[:3]
        if display:
            for item in display:
                risk = str((item.get("metadata") or {}).get("risk_level") or ("HIGH" if item["command_type"] == "destructive" else "LOW")).upper()
                parts.append({
                    "type": "approval_action_card",
                    "data": {
                        "action_id": item["id"],
                        "incident_id": item["incident_id"],
                        "title": item["incident_title"],
                        "service": item["service"],
                        "command": item["command"],
                        "command_type": item["command_type"],
                        "risk_level": risk,
                        "approval_status": item["approval_status"],
                        "blast_radius": f"1 Service ({item['service']})",
                    },
                })
            summaries.append(
                f"{app_data['counts']['pending']} pending approval(s) require operator review."
                if pending
                else f"No pending approvals; showing {len(display)} recent decision(s)."
            )
        elif app_data.get("source") == "postgres":
            summaries.append("Approval queue is clear (0 pending actions).")
        else:
            summaries.append(f"Database unreachable; unable to fetch approval queue ({str(app_data.get('error', 'offline'))[:120]}).")

    if wants_metrics:
        tr = "7d" if ("7d" in lower or "week" in lower) else ("1h" if ("1h" in lower or "hour" in lower) else "24h")
        metrics = _execute_tool_call("get_slo_metrics", {"time_range": tr}, tool_cache, parts, tools_used, context_incident_id)
        if metrics.get("data_source") == "offline":
            summaries.append(f"SLO metrics are unavailable because PostgreSQL could not be reached ({str(metrics.get('error', 'offline'))[:120]}).")
        else:
            summaries.append(
                f"Over the last {tr}, {metrics.get('incidents_resolved_count', 0)} incident(s) were resolved"
                + (f", average MTTR is {metrics['mttr_avg_seconds']}s" if metrics.get("mttr_avg_seconds") is not None else "")
                + (f", auto-resolve rate is {metrics['auto_resolve_pct']}%" if metrics.get("auto_resolve_pct") is not None else "")
                + "."
            )
            parts.append({
                "type": "metrics_spark_card",
                "data": {
                    "time_range": metrics["time_range"],
                    "data_source": metrics["data_source"],
                    "mttr_avg_seconds": metrics.get("mttr_avg_seconds"),
                    "auto_resolve_pct": metrics.get("auto_resolve_pct"),
                    "incidents_resolved_count": metrics.get("incidents_resolved_count", 0),
                    "triage_precision_pct": metrics.get("triage_precision_pct"),
                    "timeseries": metrics.get("timeseries", []),
                },
            })

    if wants_topology:
        topo = _execute_tool_call("get_topology_mesh", {}, tool_cache, parts, tools_used, context_incident_id)
        nodes = topo.get("nodes", [])
        edges = topo.get("edges", [])
        if topo.get("data_source") == "offline":
            topo_summary = f"Live topology unavailable — PostgreSQL unreachable ({str(topo.get('error', 'offline'))[:120]})"
        else:
            degraded = [n["name"] for n in nodes if str(n.get("status", "NOMINAL")).upper() not in ("NOMINAL", "HEALTHY")]
            topo_summary = (
                f"{len(degraded)} degraded node(s): {', '.join(degraded)}"
                if degraded
                else f"All {len(nodes)} workflow nodes nominal across {len(edges)} links"
            )
        summaries.append(f"Service flow graph inspected: {topo_summary}.")
        parts.append({
            "type": "flow_graph_card",
            "data": {"summary": topo_summary, "active_paths": len(edges), "nodes": nodes, "edges": edges},
        })

    if wants_runbooks:
        rb = _execute_tool_call("search_runbooks", {"query": latest_prompt, "limit": 3}, tool_cache, parts, tools_used, context_incident_id)
        if rb["matches"]:
            top = rb["matches"][0]
            summaries.append(f"Matched **{top['title']}** (`{top['source_file']}`, {top['match_mode']}). {top['snippet']}")
            if top.get("commands"):
                parts.append({
                    "type": "steps_checklist_card",
                    "data": {
                        "title": top["title"],
                        "subtitle": top["source_file"],
                        "steps": [
                            {
                                "step": f"Command {i + 1}",
                                "command": c,
                                "risk": "safe" if SafetyGuard.evaluate(c).is_safe else "destructive",
                            }
                            for i, c in enumerate(top["commands"][:6])
                        ],
                    },
                })
        else:
            all_rbs = _execute_tool_call("list_runbooks", {}, tool_cache, parts, tools_used, context_incident_id)
            titles = ", ".join(f"{r['sop_code']} ({r['source_file']})" for r in all_rbs["runbooks"]) or "none"
            summaries.append(f"Indexed SOP runbooks ({all_rbs['data_source']}): {titles}.")

    if wants_pipeline:
        inc_state = ward_routes._fetch_active_or_context_incident(context_incident_id)
        if inc_state.get("db_status") == "offline":
            summaries.append(f"Remediation pipeline state unavailable — PostgreSQL unreachable ({str(inc_state.get('error', 'offline'))[:120]}).")
        elif inc_state.get("has_active"):
            pipe = ward_routes._fetch_pipeline_card_data(inc_state["incident_id"])
            if pipe:
                summaries.append(f"Pipeline at step {pipe['current_step_index']}/6 ({pipe['category']} | {pipe['approval_status']}).")
                parts.append({"type": "pipeline_status_card", "data": pipe})
        else:
            summaries.append("No active incident is currently running through the remediation pipeline.")

    if wants_incident_list:
        sf = "unresolved" if ("open" in lower or "escalated" in lower) and "resolved" not in lower else "all"
        inc_res = _execute_tool_call("list_incidents", {"status_filter": sf, "limit": 12}, tool_cache, parts, tools_used, context_incident_id)
        if inc_res.get("data_source") == "offline":
            summaries.append(f"Unable to query incidents because PostgreSQL is unreachable ({str(inc_res.get('error', 'offline'))[:120]}).")
        elif inc_res["incidents"]:
            summaries.append(f"Found {inc_res['count']} incident(s) matching `{sf}` in PostgreSQL.")
            parts.append({
                "type": "data_table_card",
                "data": {
                    "title": f"Incidents ({sf})",
                    "columns": ["ID", "Severity", "Status", "Service", "Title"],
                    "rows": [
                        [it["short_id"], it["severity"], it["status"], it["service"], it["title"]]
                        for it in inc_res["incidents"]
                    ],
                },
            })
        else:
            summaries.append("PostgreSQL reports 0 matching incidents.")

    if wants_alerts or (not parts and not summaries):
        if wants_alerts:
            alerts_note = ward_routes._fetch_recent_alerts_summary(limit=5)
            summaries.append(alerts_note)
        inc_state = ward_routes._fetch_active_or_context_incident(context_incident_id)
        if inc_state.get("has_active"):
            card_payload = {k: v for k, v in inc_state.items() if k not in ("has_active", "db_status", "error")}
            parts.append({"type": "incident_summary_card", "data": card_payload})
            pipe = ward_routes._fetch_pipeline_card_data(inc_state["incident_id"])
            if pipe:
                parts.append({"type": "pipeline_status_card", "data": pipe})
            summaries.append(f"Active {inc_state['severity']} incident on {inc_state['service']}: {inc_state['title']}.")
        elif inc_state.get("db_status") == "offline":
            summaries.append(f"Unable to query live incidents because PostgreSQL is unreachable ({str(inc_state.get('error', 'connection failed'))[:120]}).")
        else:
            summaries.append("PostgreSQL reports 0 active unresolved incidents.")

    final_msg = " ".join(summaries).strip() or "Ward check complete."
    context_notes.extend(summaries)
    return final_msg, parts, tools_used, context_notes


# =============================================================================
# PUBLIC ENTRYPOINT
# =============================================================================

def run_ward_agent(
    messages: List[Dict[str, str]],
    session_id: Optional[str] = None,
    context_incident_id: Optional[str] = None,
    attached_skills: Optional[List[str]] = None,
    custom_gemini_fn: Optional[Callable[[str, str], Optional[str]]] = None,
) -> Dict[str, Any]:
    """
    Main entrypoint for `/api/v1/agent/chat`.
    Uses the true multi-turn Gemini function-calling orchestrator when configured,
    respects unit-test monkeypatches of `_generate_gemini_text`, and falls back safely.
    """
    clean_session = (session_id or "").strip() or f"ward-{uuid.uuid4().hex[:12]}"
    reply_id = f"msg-{uuid.uuid4().hex[:12]}"
    created_at = datetime.now(timezone.utc).isoformat()

    user_msgs = [str(m.get("content") or "").strip() for m in messages if m.get("role") == "user" and str(m.get("content") or "").strip()]
    latest_prompt = user_msgs[-1] if user_msgs else (str(messages[-1].get("content") or "").strip() if messages else "hi")

    mode: Literal["gemini", "tool-router"] = "tool-router"
    summary_text = ""
    ui_parts: List[Dict[str, Any]] = []
    tools_used: List[Dict[str, Any]] = []

    # Honor explicit monkeypatched summary hook in offline unit tests
    if custom_gemini_fn is not None:
        summary_text, ui_parts, tools_used, notes = _run_deterministic_router(latest_prompt, context_incident_id)
        try:
            override = custom_gemini_fn(latest_prompt, " | ".join(notes))
            if override:
                summary_text = override
                mode = "gemini"
        except Exception:
            mode = "tool-router"
    else:
        try:
            llm_text, llm_parts, llm_tools = _run_gemini_agent_loop(
                messages=messages,
                attached_skills=attached_skills or [],
                context_incident_id=context_incident_id,
            )
            if llm_text or llm_parts:
                summary_text = llm_text or "Completed live platform checks."
                ui_parts = llm_parts
                tools_used = llm_tools
                mode = "gemini"
            else:
                summary_text, ui_parts, tools_used, _ = _run_deterministic_router(latest_prompt, context_incident_id)
        except Exception as exc:
            logger.warning("Gemini agent loop failed; falling back to tool-router: %s", exc, exc_info=True)
            summary_text, ui_parts, tools_used, _ = _run_deterministic_router(latest_prompt, context_incident_id)

    final_parts = [{"type": "text", "text": summary_text}] + [
        p for p in ui_parts if isinstance(p, dict) and p.get("type") in ALLOWLISTED_GENUI_TYPES
    ]

    return {
        "session_id": clean_session,
        "reply_id": reply_id,
        "created_at": created_at,
        "mode": mode,
        "tools_used": tools_used,
        "parts": final_parts,
    }
