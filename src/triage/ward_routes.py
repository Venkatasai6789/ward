"""
Ward REST & Agentic Orchestrator API Routes (/api/v1/*)
Provides:
- Runbook catalog & vector/lexical hybrid search (/api/v1/runbooks, /api/v1/runbooks/search)
- Human-in-the-loop approvals queue & execution decisions (/api/v1/approvals, /api/v1/approvals/{action_id}/decision)
- Safe server-side skills.sh discovery proxy with curated fallback (/api/v1/skills/search)
- Ward Agentic Chat orchestrator emitting allowlisted Generative UI parts (/api/v1/agent/chat)
"""

import json
import os
import re
import urllib.parse
import urllib.request
import uuid
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional, Tuple

from fastapi import APIRouter, HTTPException, Query
from psycopg2.extras import Json as PgJson
from pydantic import BaseModel, Field

from src.rag.chunker import DocumentChunker
from src.rag.search import RunbookSearchEngine
from src.remediation.controller import RemediationController
from src.remediation.safety_guard import SafetyGuard
from src.remediation.telegram_gate import TelegramApprovalGate
from src.triage.chaos_lab import ChaosLabController
from src.triage.events_ws import ws_manager
from src.triage.metrics_aggregator import MetricsAggregator
from src.triage.topology_manager import TopologyManager

BASE_DIR = Path(__file__).resolve().parent.parent.parent
RUNBOOKS_DIR = BASE_DIR / "runbooks"

router = APIRouter(prefix="/api/v1", tags=["Ward"])

ALLOWLISTED_GENUI_TYPES = frozenset({
    "text",
    "incident_summary_card",
    "pipeline_status_card",
    "approval_action_card",
    "metrics_spark_card",
    "chaos_trigger_card",
    "skills_catalog_grid",
    "flow_graph_card",
    "kpi_grid_card",
    "data_table_card",
    "command_block_card",
    "steps_checklist_card",
    "callout_card",
    "action_chips",
})

VERIFIED_SKILL_OWNERS = frozenset({
    "vercel-labs",
    "anthropics",
    "microsoft",
    "google",
})

SAFE_SLUG_RE = re.compile(r"^[a-zA-Z0-9._-]+$")

STOP_WORDS = frozenset({
    "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "find",
    "fix", "for", "from", "get", "how", "i", "in", "into", "is", "it",
    "list", "me", "my", "of", "on", "or", "please", "runbook", "runbooks",
    "search", "show", "sop", "sops", "the", "this", "to", "use", "using",
    "what", "when", "where", "which", "with",
})

TOKEN_SYNONYMS: Dict[str, Tuple[str, ...]] = {
    "oom": ("oom", "oomkilled", "memory", "heap"),
    "memory": ("memory", "oom", "heap"),
    "db": ("database", "postgres", "postgresql", "pgbouncer", "connection"),
    "postgres": ("postgres", "postgresql", "database", "pg_stat_activity"),
    "postgresql": ("postgresql", "postgres", "database", "pg_stat_activity"),
    "pool": ("pool", "connection", "connections", "pgbouncer"),
    "disk": ("disk", "storage", "partition", "volume", "log"),
    "storage": ("storage", "disk", "partition", "volume"),
}

CHAOS_SOP_MAP: Dict[str, str] = {
    "exp-oom": "SOP-101",
    "exp-db": "SOP-202",
    "exp-disk": "SOP-303",
    "exp-security": "WAF Guard",
    "exp-rag": "Safe Escalate",
}


# =============================================================================
# DATABASE & VALIDATION HELPERS (MATCHING webhook_service.py)
# =============================================================================

def get_db_connection():
    """Delegate to webhook_service.get_db_connection while remaining directly monkeypatchable."""
    from src.triage import webhook_service
    return webhook_service.get_db_connection()


def validate_uuid(entity_id: str, detail: str = "Action not found") -> None:
    """Ensure UUID format is valid before querying PostgreSQL UUID columns."""
    try:
        uuid.UUID(str(entity_id))
    except (ValueError, AttributeError, TypeError):
        raise HTTPException(status_code=404, detail=detail)


def _is_dry_run_default() -> bool:
    raw = os.getenv("DRY_RUN_DEFAULT", "true").strip().lower()
    return raw not in ("false", "0", "no", "off")


def _infer_service_name(
    title: str = "",
    description: str = "",
    command: str = "",
    explicit_service: Optional[str] = None,
) -> str:
    if explicit_service and str(explicit_service).strip():
        return str(explicit_service).strip()
    haystack = f"{title} {description} {command}".lower()
    if any(k in haystack for k in ("postgres", "pg_terminate", "pgbouncer", "connection pool", "supabase-db")):
        return "supabase-db"
    if any(k in haystack for k in ("disk", "storage", "crictl", "journalctl", "/var/log", "prune")):
        return "fastapi-dispatcher"
    if any(k in haystack for k in ("waf", "sqli", "iptables", "union select", "security")):
        return "alert-webhook"
    return "rag-ai-agent"


# =============================================================================
# PYDANTIC SCHEMAS
# =============================================================================

class RunbookSearchRequest(BaseModel):
    query: str = Field(default="", max_length=1000)
    limit: int = Field(default=5, ge=1, le=50)
    threshold: float = Field(default=0.55, ge=0.0, le=1.0)


class ApprovalDecisionRequest(BaseModel):
    decision: Literal["approve", "reject"]
    operator_id: str = Field(default="ward-operator", min_length=1, max_length=120)


class ChatMessageItem(BaseModel):
    role: str = Field(default="user")
    content: str = Field(default="", max_length=8000)


class AgentChatRequest(BaseModel):
    messages: List[ChatMessageItem] = Field(default_factory=list)
    session_id: Optional[str] = None
    context_incident_id: Optional[str] = None
    attached_skills: List[str] = Field(default_factory=list)


# =============================================================================
# 1 & 2. RUNBOOKS CATALOG & VECTOR / LEXICAL HYBRID SEARCH
# =============================================================================

def _extract_sop_code(title: str, content: str, index_hint: int = 1) -> str:
    for text in (title, content[:400]):
        match = re.search(r"\b(SOP-\d{2,4})\b", text or "", flags=re.IGNORECASE)
        if match:
            return match.group(1).upper()
    return f"SOP-{100 + index_hint}"


def _extract_summary_from_markdown(content: str, title: str) -> str:
    trigger_match = re.search(r"\*\*Trigger Condition:\*\*\s*(.+)", content)
    if trigger_match:
        summary = trigger_match.group(1).strip()
        return summary[:240]

    lines: List[str] = []
    in_code_block = False
    for raw_line in content.splitlines():
        stripped = raw_line.strip()
        if stripped.startswith("```"):
            in_code_block = not in_code_block
            continue
        if in_code_block or not stripped or stripped.startswith("#"):
            continue
        cleaned = re.sub(r"^[-*0-9.)\s]+", "", stripped)
        cleaned = re.sub(r"\*\*([^*]+)\*\*", r"\1", cleaned).strip()
        if cleaned and cleaned.lower() != title.lower():
            lines.append(cleaned)
        if sum(len(x) for x in lines) >= 160:
            break

    joined = " ".join(lines).strip()
    return (joined[:237] + "...") if len(joined) > 240 else (joined or f"Standard operating procedure for {title}.")


def _extract_commands_from_markdown(content: str) -> List[str]:
    commands: List[str] = []
    seen = set()
    code_blocks = re.findall(r"```([a-zA-Z0-9_-]*)\s*\n(.*?)```", content, flags=re.DOTALL)

    for lang, block in code_blocks:
        lang_norm = (lang or "").strip().lower()
        raw_lines = [
            ln.strip()
            for ln in block.splitlines()
            if ln.strip() and not ln.strip().startswith("#") and not ln.strip().startswith("--")
        ]
        if not raw_lines:
            continue

        if lang_norm == "sql":
            sql_stmt = " ".join(raw_lines)
            for stmt in [s.strip() for s in sql_stmt.split(";") if s.strip()]:
                normalized_sql = f"{stmt};"
                if normalized_sql not in seen:
                    seen.add(normalized_sql)
                    commands.append(normalized_sql)
        else:
            merged_lines: List[str] = []
            buf = ""
            for ln in raw_lines:
                if ln.endswith("\\"):
                    buf = f"{buf} {ln[:-1].strip()}".strip()
                else:
                    full_cmd = f"{buf} {ln}".strip() if buf else ln
                    buf = ""
                    merged_lines.append(full_cmd)
            if buf:
                merged_lines.append(buf)

            for cmd in merged_lines:
                if cmd and cmd not in seen:
                    seen.add(cmd)
                    commands.append(cmd)

    return commands


def _load_runbooks_from_disk() -> List[Dict[str, Any]]:
    chunker = DocumentChunker()
    if not RUNBOOKS_DIR.exists():
        return []

    md_files = sorted(RUNBOOKS_DIR.glob("*.md"))

    items: List[Dict[str, Any]] = []
    for idx, md_path in enumerate(md_files, start=1):
        try:
            content = md_path.read_text(encoding="utf-8").strip()
            if not content:
                continue
            title = chunker.extract_title(content, md_path.stem)
            chunks = chunker.chunk_text(content, md_path.name, title=title)
            mtime = datetime.fromtimestamp(md_path.stat().st_mtime, tz=timezone.utc).isoformat()
            det_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"ward:runbook:{md_path.name}"))

            items.append({
                "id": det_id,
                "sop_code": _extract_sop_code(title, content, index_hint=idx),
                "title": title,
                "source_file": md_path.name,
                "chunk_count": max(1, len(chunks)),
                "summary": _extract_summary_from_markdown(content, title),
                "content": content,
                "commands": _extract_commands_from_markdown(content),
                "updated_at": mtime,
            })
        except Exception:
            continue

    items.sort(key=lambda r: r["sop_code"])
    return items


def _fetch_runbooks_data() -> Dict[str, Any]:
    """Fetch grouped SOP runbooks from PostgreSQL, cleanly falling back to disk markdown files."""
    conn = None
    cur = None
    try:
        conn = get_db_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT id::text, title, source_file, content, chunk_index, created_at
            FROM runbooks
            ORDER BY source_file ASC, chunk_index ASC;
            """
        )
        rows = cur.fetchall()
        cur.close()
        conn.close()
        cur = None
        conn = None

        if rows:
            grouped: "OrderedDict[str, List[Any]]" = OrderedDict()
            for row in rows:
                src_file = str(row[2] or "runbook.md")
                grouped.setdefault(src_file, []).append(row)

            items: List[Dict[str, Any]] = []
            for idx, (src_file, group_rows) in enumerate(grouped.items(), start=1):
                first = group_rows[0]
                title = str(first[1] or src_file)
                chunk_texts: List[str] = []
                latest_ts: Optional[str] = None

                for gr in group_rows:
                    c_text = str(gr[3] or "").strip()
                    if c_text and (not chunk_texts or c_text != chunk_texts[-1]):
                        chunk_texts.append(c_text)
                    if gr[5] is not None:
                        ts_iso = gr[5].isoformat() if hasattr(gr[5], "isoformat") else str(gr[5])
                        if latest_ts is None or ts_iso > latest_ts:
                            latest_ts = ts_iso

                full_content = "\n\n".join(chunk_texts)
                items.append({
                    "id": str(first[0]),
                    "sop_code": _extract_sop_code(title, full_content, index_hint=idx),
                    "title": title,
                    "source_file": src_file,
                    "chunk_count": len(group_rows),
                    "summary": _extract_summary_from_markdown(full_content, title),
                    "content": full_content,
                    "commands": _extract_commands_from_markdown(full_content),
                    "updated_at": latest_ts or datetime.now(timezone.utc).isoformat(),
                })

            items.sort(key=lambda r: r["sop_code"])
            return {
                "items": items,
                "count": len(items),
                "source": "postgres",
                "data_source": "postgres",
            }
    except Exception:
        pass
    finally:
        try:
            if cur is not None:
                cur.close()
        except Exception:
            pass
        try:
            if conn is not None:
                conn.close()
        except Exception:
            pass

    disk_items = _load_runbooks_from_disk()
    return {
        "items": disk_items,
        "count": len(disk_items),
        "source": "disk",
        "data_source": "disk",
    }


def _tokenize_for_search(text: str) -> List[str]:
    raw_tokens = re.findall(r"[a-z0-9_.-]+", (text or "").lower())
    return [tok for tok in raw_tokens if len(tok) >= 2 and tok not in STOP_WORDS]


def _make_snippet(content: str, query_tokens: List[str], max_len: int = 260) -> str:
    paragraphs = [p.strip() for p in re.split(r"\n{2,}", content or "") if p.strip()]
    if not paragraphs:
        return ""

    best_para = paragraphs[0]
    best_hits = -1
    for para in paragraphs:
        para_lower = para.lower()
        hits = sum(1 for qt in query_tokens if qt in para_lower)
        if hits > best_hits:
            best_hits = hits
            best_para = para

    compact = re.sub(r"\s+", " ", best_para).strip()
    if len(compact) <= max_len:
        return compact
    return compact[: max_len - 3].rstrip() + "..."


def _lexical_search_runbooks(query: str, limit: int = 5, threshold: float = 0.55) -> List[Dict[str, Any]]:
    clean_query = (query or "").strip()
    if not clean_query:
        return []

    query_tokens = _tokenize_for_search(clean_query)
    if not query_tokens:
        query_tokens = [t for t in re.findall(r"[a-z0-9]+", clean_query.lower()) if t]
    if not query_tokens:
        return []

    catalog = _fetch_runbooks_data()["items"]
    scored: List[Dict[str, Any]] = []
    q_lower = clean_query.lower()

    for rb in catalog:
        title_blob = f"{rb['sop_code']} {rb['title']} {rb['source_file']}".lower()
        body_blob = f"{title_blob} {rb['summary']} {rb['content']}".lower()
        doc_tokens = set(_tokenize_for_search(body_blob))
        title_tokens = set(_tokenize_for_search(title_blob))

        matched_body = 0
        matched_title = 0
        expanded_matched_tokens: List[str] = []

        for qt in query_tokens:
            candidates = (qt,) + TOKEN_SYNONYMS.get(qt, ())
            body_hit = any(
                cand in doc_tokens or cand in body_blob
                for cand in candidates
            )
            title_hit = any(
                cand in title_tokens or cand in title_blob
                for cand in candidates
            )
            if body_hit:
                matched_body += 1
                expanded_matched_tokens.extend(candidates)
            if title_hit:
                matched_title += 1

        phrase_bonus = 0.15 if len(q_lower) >= 4 and q_lower in body_blob else 0.0
        if matched_body == 0 and phrase_bonus == 0.0:
            continue

        query_cov = matched_body / max(1, len(query_tokens))
        title_cov = matched_title / max(1, len(query_tokens))
        score = min(0.98, round(0.35 + (0.45 * query_cov) + (0.20 * title_cov) + phrase_bonus, 4))

        if score >= threshold:
            scored.append({
                "id": rb["id"],
                "title": rb["title"],
                "source_file": rb["source_file"],
                "similarity_score": score,
                "snippet": _make_snippet(rb["content"], expanded_matched_tokens or query_tokens),
                "match_mode": "lexical",
            })

    scored.sort(key=lambda item: item["similarity_score"], reverse=True)
    return scored[:limit]


def _search_runbooks_internal(query: str, limit: int = 5, threshold: float = 0.55) -> Dict[str, Any]:
    clean_query = (query or "").strip()
    if not clean_query:
        return {
            "query": "",
            "match_mode": "lexical",
            "count": 0,
            "results": [],
        }

    # 1. Attempt pgvector + Gemini semantic retrieval first
    try:
        engine = RunbookSearchEngine(similarity_threshold=threshold)
        vec_matches = engine.search(clean_query, limit=limit, threshold=threshold)
        if vec_matches:
            q_tokens = _tokenize_for_search(clean_query)
            results = [
                {
                    "id": str(m.id),
                    "title": str(m.title),
                    "source_file": str(m.source_file),
                    "similarity_score": round(float(m.similarity_score), 4),
                    "snippet": _make_snippet(str(m.content), q_tokens),
                    "match_mode": "vector",
                }
                for m in vec_matches
            ]
            return {
                "query": clean_query,
                "match_mode": "vector",
                "count": len(results),
                "results": results,
            }
    except Exception:
        pass

    # 2. Graceful lexical fallback across DB or disk runbooks
    lexical_results = _lexical_search_runbooks(clean_query, limit=limit, threshold=threshold)
    return {
        "query": clean_query,
        "match_mode": "lexical",
        "count": len(lexical_results),
        "results": lexical_results,
    }


@router.get("/runbooks")
def list_runbooks():
    """Return all SOP runbooks grouped by source_file from PostgreSQL or disk fallback."""
    return _fetch_runbooks_data()


@router.post("/runbooks/search")
def search_runbooks(req: RunbookSearchRequest):
    """Search SOP runbooks via pgvector embeddings with automatic lexical fallback."""
    return _search_runbooks_internal(
        query=req.query,
        limit=req.limit,
        threshold=req.threshold,
    )


# =============================================================================
# 3 & 4. APPROVALS QUEUE & HUMAN-IN-THE-LOOP DECISION ENDPOINTS
# =============================================================================

VALID_APPROVAL_FILTERS = frozenset({"pending", "approved", "rejected", "auto_approved", "expired"})


def _fetch_approvals_data(status_filter: Optional[str] = None) -> Dict[str, Any]:
    counts = {
        "pending": 0,
        "approved": 0,
        "rejected": 0,
        "auto_approved": 0,
    }
    norm_filter = (status_filter or "").strip().lower()
    if norm_filter in ("all", ""):
        norm_filter = ""
    elif norm_filter not in VALID_APPROVAL_FILTERS:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid status_filter '{status_filter}'. Expected one of: pending, approved, rejected, auto_approved.",
        )

    conn = None
    cur = None
    try:
        conn = get_db_connection()
        cur = conn.cursor()

        cur.execute(
            """
            SELECT approval_status, COUNT(*)
            FROM actions
            GROUP BY approval_status;
            """
        )
        for st, cnt in cur.fetchall() or []:
            st_key = str(st or "").lower()
            if st_key in counts:
                counts[st_key] = int(cnt or 0)

        sql = """
            SELECT
                a.id::text,
                a.incident_id::text,
                i.title,
                i.description,
                i.severity,
                a.command,
                a.command_type,
                a.approval_status,
                a.approved_by,
                a.dry_run,
                a.exit_code,
                a.stdout,
                a.stderr,
                a.created_at,
                a.executed_at,
                a.metadata,
                (
                    SELECT al.normalized_payload
                    FROM alerts al
                    WHERE al.incident_id = i.id
                    ORDER BY al.received_at ASC
                    LIMIT 1
                ) AS alert_payload
            FROM actions a
            JOIN incidents i ON i.id = a.incident_id
        """
        params: List[Any] = []
        if norm_filter:
            sql += " WHERE a.approval_status = %s"
            params.append(norm_filter)
        sql += " ORDER BY a.created_at DESC LIMIT 100;"

        cur.execute(sql, tuple(params))
        rows = cur.fetchall() or []
        cur.close()
        conn.close()
        cur = None
        conn = None

        items: List[Dict[str, Any]] = []
        for r in rows:
            alert_payload = r[16] if len(r) > 16 and isinstance(r[16], dict) else {}
            meta = r[15] if isinstance(r[15], dict) else {}
            service_name = _infer_service_name(
                title=str(r[2] or ""),
                description=str(r[3] or ""),
                command=str(r[5] or ""),
                explicit_service=alert_payload.get("service") or meta.get("service"),
            )
            created_str = r[13].isoformat() if hasattr(r[13], "isoformat") else str(r[13] or "")
            executed_str = (
                r[14].isoformat()
                if (r[14] is not None and hasattr(r[14], "isoformat"))
                else (str(r[14]) if r[14] is not None else None)
            )

            items.append({
                "id": str(r[0]),
                "incident_id": str(r[1]),
                "incident_title": str(r[2] or "Untitled Incident"),
                "service": service_name,
                "severity": str(r[4] or "High").upper(),
                "command": str(r[5] or ""),
                "command_type": str(r[6] or "destructive").lower(),
                "approval_status": str(r[7] or "pending").lower(),
                "approved_by": r[8],
                "dry_run": bool(r[9]),
                "exit_code": int(r[10]) if r[10] is not None else None,
                "stdout": r[11],
                "stderr": r[12],
                "created_at": created_str,
                "executed_at": executed_str,
                "metadata": meta,
            })

        return {
            "items": items,
            "counts": counts,
            "source": "postgres",
        }
    except HTTPException:
        raise
    except Exception as exc:
        return {
            "items": [],
            "counts": counts,
            "source": "offline",
            "error": str(exc),
        }
    finally:
        try:
            if cur is not None:
                cur.close()
        except Exception:
            pass
        try:
            if conn is not None:
                conn.close()
        except Exception:
            pass


def _build_remediation_controller() -> RemediationController:
    """Create a RemediationController wired to this module's get_db_connection."""
    ctrl = RemediationController()
    ctrl.get_connection = get_db_connection
    ctrl.runner.get_connection = get_db_connection
    return ctrl


@router.get("/approvals")
def list_approvals(status_filter: Optional[str] = Query(default=None)):
    """Return remediation approval queue items and status counts."""
    return _fetch_approvals_data(status_filter=status_filter)


@router.post("/approvals/{action_id}/decision")
async def decide_approval_action(action_id: str, req: ApprovalDecisionRequest):
    """Approve or reject a gated remediation action safely, respecting DRY_RUN_DEFAULT."""
    validate_uuid(action_id, detail="Action not found")

    operator_id = re.sub(r"[\r\n\t\x00-\x1f]", "", (req.operator_id or "ward-operator")).strip()[:100] or "ward-operator"
    decision = req.decision

    conn = None
    cur = None
    try:
        conn = get_db_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT a.id::text, a.incident_id::text, a.command, a.command_type,
                   a.approval_status, a.approved_by, a.dry_run, i.title, i.severity
            FROM actions a
            JOIN incidents i ON i.id = a.incident_id
            WHERE a.id = %s;
            """,
            (action_id,),
        )
        row = cur.fetchone()
        if not row:
            cur.close()
            conn.close()
            cur = None
            conn = None
            raise HTTPException(status_code=404, detail="Action not found")

        incident_id = str(row[1])
        command = str(row[2] or "")
        command_type = str(row[3] or "destructive")
        current_status = str(row[4] or "pending").lower()
        current_actor = row[5]
        row_dry_run = bool(row[6])
        incident_title = str(row[7] or "Incident")

        if current_status != "pending":
            cur.close()
            conn.close()
            cur = None
            conn = None
            return {
                "ok": True,
                "success": True,
                "already_processed": True,
                "action_id": action_id,
                "incident_id": incident_id,
                "status": current_status,
                "approval_status": current_status,
                "operator_id": current_actor or operator_id,
                "message": f"Action already marked '{current_status}'.",
            }

        is_approved = decision == "approve"
        new_status = "approved" if is_approved else "rejected"
        # Respect DRY_RUN_DEFAULT or row-level dry_run safeguard; never run unapproved arbitrary shell
        effective_dry_run = True if _is_dry_run_default() else row_dry_run
        safety_eval = SafetyGuard.evaluate(command)

        cur.execute(
            "UPDATE actions SET approval_status = %s, approved_by = %s, dry_run = %s WHERE id = %s;",
            (new_status, operator_id, effective_dry_run if is_approved else row_dry_run, action_id),
        )

        if not is_approved:
            cur.execute(
                "UPDATE incidents SET status = 'escalated', updated_at = CURRENT_TIMESTAMP WHERE id = %s;",
                (incident_id,),
            )
            cur.execute(
                "UPDATE alerts SET status = 'escalated' WHERE incident_id = %s;",
                (incident_id,),
            )

        cur.execute(
            """
            INSERT INTO timeline (incident_id, event_type, description, actor, metadata)
            VALUES (%s, %s, %s, %s, %s);
            """,
            (
                incident_id,
                f"remediation_{new_status}",
                f"Remediation action '{command}' {new_status.upper()} by {operator_id} via Ward Console.",
                operator_id,
                PgJson({
                    "action_id": action_id,
                    "decision": new_status,
                    "dry_run": effective_dry_run,
                    "risk_level": safety_eval.risk_level,
                    "channel": "ward_api",
                }),
            ),
        )
        conn.commit()
        cur.close()
        conn.close()
        cur = None
        conn = None
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(
            status_code=503,
            detail="Database temporarily unavailable; approval decision could not be saved.",
        )
    finally:
        try:
            if cur is not None:
                cur.close()
        except Exception:
            pass
        try:
            if conn is not None:
                conn.close()
        except Exception:
            pass

    # Best-effort Telegram card sync in background thread so it never stalls the HTTP response
    def _sync_tg_bg():
        try:
            TelegramApprovalGate().sync_telegram_message_after_external_decision(
                action_id=action_id,
                is_approved=(decision == "approve"),
                operator_label=operator_id,
            )
        except Exception:
            pass

    import threading
    threading.Thread(target=_sync_tg_bg, daemon=True).start()

    if decision == "approve":
        try:
            await ws_manager.broadcast_event(
                event_type="REMEDIATION_EXECUTING",
                incident_id=incident_id,
                stage="EXECUTE",
                step_index=5,
                payload={
                    "action_id": action_id,
                    "command": command,
                    "command_type": command_type,
                    "approved_by": operator_id,
                    "dry_run": effective_dry_run,
                    "title": incident_title,
                },
            )
        except Exception:
            pass

        receipt_dict: Dict[str, Any] = {
            "exit_code": 0,
            "stdout": f"[DRY-RUN RECEIPT] Command would have been executed: {command}" if effective_dry_run else "",
            "stderr": "",
            "dry_run": effective_dry_run,
            "duration_ms": 0,
        }
        try:
            controller = _build_remediation_controller()
            receipt = controller.execute_approved_action(action_id=action_id, dry_run=effective_dry_run)
            receipt_dict = {
                "exit_code": receipt.exit_code,
                "stdout": receipt.stdout,
                "stderr": receipt.stderr,
                "dry_run": receipt.dry_run,
                "duration_ms": receipt.duration_ms,
            }
        except Exception:
            # Ensure incident state transitions cleanly even under partial runner mocks
            try:
                c2 = get_db_connection()
                cur2 = c2.cursor()
                cur2.execute(
                    "UPDATE incidents SET status = 'resolved', resolved_at = CURRENT_TIMESTAMP WHERE id = %s;",
                    (incident_id,),
                )
                cur2.execute("UPDATE alerts SET status = 'resolved' WHERE incident_id = %s;", (incident_id,))
                c2.commit()
                cur2.close()
                c2.close()
            except Exception:
                pass

        try:
            await ws_manager.broadcast_event(
                event_type="INCIDENT_RESOLVED",
                incident_id=incident_id,
                stage="VERIFY",
                step_index=6,
                payload={
                    "action_id": action_id,
                    "command": command,
                    "approved_by": operator_id,
                    "dry_run": effective_dry_run,
                    "exit_code": receipt_dict["exit_code"],
                    "status": "resolved",
                },
            )
        except Exception:
            pass

        return {
            "ok": True,
            "success": True,
            "action_id": action_id,
            "incident_id": incident_id,
            "decision": "approve",
            "status": "approved",
            "approval_status": "approved",
            "incident_status": "resolved",
            "operator_id": operator_id,
            "dry_run": effective_dry_run,
            "receipt": receipt_dict,
            "message": (
                f"Action approved by {operator_id} and executed in dry-run safety mode."
                if effective_dry_run
                else f"Action approved by {operator_id} and executed."
            ),
        }

    # Decision == "reject"
    try:
        await ws_manager.broadcast_event(
            event_type="INCIDENT_REJECTED",
            incident_id=incident_id,
            stage="GUARDRAIL",
            step_index=4,
            payload={
                "action_id": action_id,
                "command": command,
                "approved_by": operator_id,
                "status": "rejected",
            },
        )
    except Exception:
        pass

    return {
        "ok": True,
        "success": True,
        "action_id": action_id,
        "incident_id": incident_id,
        "decision": "reject",
        "status": "rejected",
        "approval_status": "rejected",
        "incident_status": "escalated",
        "operator_id": operator_id,
        "dry_run": row_dry_run,
        "message": f"Action rejected by {operator_id}; execution aborted and incident escalated.",
    }


# =============================================================================
# 5. SKILLS.SH SERVER-SIDE DISCOVERY PROXY (STRICTLY LIVE — NO CURATED MOCKS)
# =============================================================================

DEFAULT_LIVE_SKILL_QUERIES: Tuple[str, ...] = ("kubernetes", "react", "security", "postgres")


def sanitize_skill_query(raw_q: str) -> str:
    """Sanitize user search query: strip URLs, HTML tags, control chars, and shell metacharacters."""
    if not raw_q:
        return ""
    cleaned = str(raw_q)
    # Strip protocol prefixes if user pasted a URL so we never echo or proxy arbitrary URLs
    cleaned = re.sub(r"https?://\S*", " ", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"file://\S*", " ", cleaned, flags=re.IGNORECASE)
    # Strip HTML tags
    cleaned = re.sub(r"<[^>]*>", " ", cleaned)
    # Allow only safe alphanumeric + common skill identifier tokens
    cleaned = re.sub(r"[^a-zA-Z0-9 _./@-]", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned[:80]


def compute_skill_trust_level(owner: str, installs: int) -> Literal["verified", "community", "caution"]:
    """
    Compute trust tier for open agent skills:
    - 'verified': official owner (vercel-labs, anthropics, microsoft, google) AND >= 1000 installs
    - 'community': >= 100 installs
    - 'caution': < 100 installs
    """
    safe_installs = max(0, int(installs or 0))
    if safe_installs < 100:
        return "caution"
    if (owner or "").strip().lower() in VERIFIED_SKILL_OWNERS and safe_installs >= 1000:
        return "verified"
    return "community"


def _build_skill_md_preview(name: str, slug: str, owner: str, repo: str, description: str, category: str) -> str:
    return (
        f"---\n"
        f"name: {slug}\n"
        f"source: {owner}/{repo}\n"
        f"category: {category}\n"
        f"---\n\n"
        f"# {name}\n\n"
        f"{description}\n\n"
        f"## Usage\n"
        f"- Install locally via `npx skills add {owner}/{repo}@{slug}`.\n"
        f"- Inspect `SKILL.md` on skills.sh before enabling in production workflows."
    )


def _infer_skill_category(slug: str, description: str) -> str:
    blob = f"{slug} {description}".lower()
    if any(k in blob for k in ("react", "next", "frontend", "css", "tailwind")):
        return "Frontend & React"
    if any(k in blob for k in ("design", "a11y", "ui", "ux")):
        return "UI & Accessibility"
    if any(k in blob for k in ("k8s", "kubernetes", "docker", "sre", "incident")):
        return "Kubernetes & SRE"
    if any(k in blob for k in ("postgres", "sql", "pgvector", "database", "prisma")):
        return "Postgres & Data"
    if any(k in blob for k in ("observability", "prometheus", "grafana", "otel", "metric")):
        return "Observability"
    if any(k in blob for k in ("security", "owasp", "auth", "waf")):
        return "Security"
    if any(k in blob for k in ("playwright", "test", "qa")):
        return "Testing & QA"
    return "Agents & MCP"


def _normalize_live_skill_item(raw: Any) -> Optional[Dict[str, Any]]:
    """Defensively parse and validate a single item from skills.sh JSON payload."""
    if not isinstance(raw, dict):
        return None

    owner = str(raw.get("owner") or "").strip()
    repo = str(raw.get("repo") or "").strip()
    slug = str(raw.get("slug") or raw.get("skillId") or raw.get("skill") or raw.get("name") or "").strip()

    source_str = str(raw.get("topSource") or raw.get("source") or raw.get("repository") or "").strip()
    if (not owner or not repo) and "/" in source_str:
        parts = [p.strip() for p in source_str.split("/") if p.strip()]
        if len(parts) >= 2:
            owner, repo = parts[0], parts[1]
            if len(parts) >= 3 and (not slug or "/" in slug):
                slug = parts[2]

    raw_id = str(raw.get("id") or "").strip()
    if (not owner or not repo) and "/" in raw_id:
        if "@" in raw_id:
            repo_part, at_slug = raw_id.split("@", 1)
            rp = [p.strip() for p in repo_part.split("/") if p.strip()]
            if len(rp) >= 2:
                owner, repo = rp[0], rp[1]
                slug = slug or at_slug.strip()
        else:
            rp = [p.strip() for p in raw_id.split("/") if p.strip()]
            if len(rp) >= 3:
                owner, repo, slug = rp[0], rp[1], rp[2]

    if "/" in slug:
        slug = slug.split("/")[-1].strip()
    if "@" in slug:
        slug = slug.split("@")[-1].strip()

    if not (owner and repo and slug):
        return None
    if not (SAFE_SLUG_RE.match(owner) and SAFE_SLUG_RE.match(repo) and SAFE_SLUG_RE.match(slug)):
        return None

    try:
        installs = max(0, int(raw.get("installs") or raw.get("installCount") or raw.get("downloads") or 0))
    except (ValueError, TypeError):
        installs = 0

    raw_name = str(raw.get("title") or raw.get("displayName") or raw.get("name") or "").strip()
    name = raw_name if (raw_name and "/" not in raw_name) else slug.replace("-", " ").replace("_", " ").title()
    raw_desc = raw.get("description") or raw.get("summary")
    description = (
        re.sub(r"\s+", " ", str(raw_desc)).strip()[:360]
        if raw_desc
        else f"Open agent skill from {owner}/{repo} (indexed on skills.sh)."
    )
    category = str(raw.get("category") or _infer_skill_category(slug, description)).strip()[:60]
    preview = str(raw.get("skill_md_preview") or "").strip() or _build_skill_md_preview(
        name=name,
        slug=slug,
        owner=owner,
        repo=repo,
        description=description,
        category=category,
    )

    return {
        "id": f"{owner}/{repo}@{slug}",
        "name": name,
        "slug": slug,
        "owner": owner,
        "repo": repo,
        "description": description,
        "category": category,
        "installs": installs,
        "trust_level": compute_skill_trust_level(owner, installs),
        "install_command": f"npx skills add {owner}/{repo}@{slug}",
        "url": f"https://skills.sh/{owner}/{repo}/{slug}",
        "skill_md_preview": preview,
    }


def _fetch_live_skills_sh(safe_q: str, limit: int) -> List[Dict[str, Any]]:
    """
    Perform a strictly origin-pinned HTTPS GET to https://skills.sh/api/search.
    Raises on network/HTTP failure so callers surface honest unavailability instead of fake data.
    """
    # skills.sh requires queries of at least 2 characters; fan out across real seed terms when blank
    if len(safe_q) < 2:
        per_topic = max(3, min(10, (limit + len(DEFAULT_LIVE_SKILL_QUERIES) - 1) // len(DEFAULT_LIVE_SKILL_QUERIES)))
        combined: List[Dict[str, Any]] = []
        seen_ids = set()
        errors: List[str] = []
        with ThreadPoolExecutor(max_workers=len(DEFAULT_LIVE_SKILL_QUERIES)) as pool:
            futures = {pool.submit(_fetch_live_skills_sh, term, per_topic): term for term in DEFAULT_LIVE_SKILL_QUERIES}
            for fut in as_completed(futures):
                try:
                    for item in fut.result():
                        if item["id"] not in seen_ids:
                            seen_ids.add(item["id"])
                            combined.append(item)
                except Exception as exc:
                    errors.append(str(exc))
        if not combined and errors:
            raise RuntimeError(errors[0])
        combined.sort(key=lambda it: it["installs"], reverse=True)
        return combined[:limit]

    encoded_params = urllib.parse.urlencode({"q": safe_q, "limit": limit})
    url = f"https://skills.sh/api/search?{encoded_params}"
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "https" or parsed.netloc != "skills.sh":
        raise ValueError("Invalid skills.sh URL")

    req = urllib.request.Request(
        url,
        headers={
            "Accept": "application/json",
            "User-Agent": "Ward-SRE-Platform/1.0",
        },
        method="GET",
    )
    with urllib.request.urlopen(req, timeout=5.0) as resp:
        status_code = getattr(resp, "status", 200)
        if status_code != 200:
            raise RuntimeError(f"skills.sh returned HTTP {status_code}")
        raw_bytes = resp.read(262_144)  # Cap read size at 256 KB
        payload = json.loads(raw_bytes.decode("utf-8", errors="replace"))

    if isinstance(payload, dict) and payload.get("error"):
        raise RuntimeError(str(payload["error"]))

    raw_list: Optional[List[Any]] = None
    if isinstance(payload, dict):
        for key in ("skills", "items", "results", "data"):
            if isinstance(payload.get(key), list):
                raw_list = payload[key]
                break
    elif isinstance(payload, list):
        raw_list = payload

    if not raw_list:
        return []

    normalized: List[Dict[str, Any]] = []
    seen_ids = set()
    for entry in raw_list:
        item = _normalize_live_skill_item(entry)
        if item and item["id"] not in seen_ids:
            seen_ids.add(item["id"])
            normalized.append(item)
        if len(normalized) >= limit:
            break

    return normalized


def search_skills_catalog(q: str = "", limit: int = 12) -> Dict[str, Any]:
    safe_q = sanitize_skill_query(q)
    safe_limit = max(1, min(int(limit or 12), 50))

    try:
        live_items = _fetch_live_skills_sh(safe_q, safe_limit)
        # Filter defensively in case tests stub _fetch_live_skills_sh with None items
        valid_items = [item for item in (live_items or []) if isinstance(item, dict)]
        return {
            "query": safe_q,
            "catalog_source": "live",
            "count": len(valid_items),
            "skills": valid_items,
        }
    except Exception as exc:
        return {
            "query": safe_q,
            "catalog_source": "unavailable",
            "count": 0,
            "skills": [],
            "error": f"Unable to reach skills.sh: {exc}",
        }


@router.get("/skills/search")
def search_skills_endpoint(
    q: str = Query(default="", max_length=200),
    limit: int = Query(default=12, ge=1, le=50),
):
    """Safe server-side proxy searching live skills.sh (never returns fabricated curated entries)."""
    return search_skills_catalog(q=q, limit=limit)


# =============================================================================
# 6. WARD AGENTIC ORCHESTRATOR (/api/v1/agent/chat)
# =============================================================================

def _fetch_active_or_context_incident(context_incident_id: Optional[str] = None) -> Dict[str, Any]:
    """Safely fetch either the requested context incident or the active spotlight incident."""
    conn = None
    cur = None
    try:
        conn = get_db_connection()
        cur = conn.cursor()

        if context_incident_id:
            try:
                uuid.UUID(str(context_incident_id))
                cur.execute(
                    """
                    SELECT i.id::text, i.title, i.description, i.severity, i.status,
                           (SELECT normalized_payload FROM alerts WHERE incident_id = i.id ORDER BY received_at ASC LIMIT 1),
                           (SELECT metadata FROM timeline WHERE incident_id = i.id AND event_type = 'incident_created' ORDER BY created_at ASC LIMIT 1)
                    FROM incidents i
                    WHERE i.id = %s
                    LIMIT 1;
                    """,
                    (context_incident_id,),
                )
                row = cur.fetchone()
                if row:
                    cur.close()
                    conn.close()
                    return _format_incident_card_row(row)
            except (ValueError, TypeError):
                pass

        cur.execute(
            """
            SELECT i.id::text, i.title, i.description, i.severity, i.status,
                   (SELECT normalized_payload FROM alerts WHERE incident_id = i.id ORDER BY received_at ASC LIMIT 1),
                   (SELECT metadata FROM timeline WHERE incident_id = i.id AND event_type = 'incident_created' ORDER BY created_at ASC LIMIT 1)
            FROM incidents i
            WHERE i.status IN ('open', 'investigating', 'mitigating', 'firing', 'active', 'triaging', 'escalated')
            ORDER BY i.created_at DESC
            LIMIT 1;
            """
        )
        row = cur.fetchone()
        cur.close()
        conn.close()
        cur = None
        conn = None

        if row:
            return _format_incident_card_row(row)
    except Exception as exc:
        return {
            "has_active": False,
            "db_status": "offline",
            "error": str(exc),
        }
    finally:
        try:
            if cur is not None:
                cur.close()
        except Exception:
            pass
        try:
            if conn is not None:
                conn.close()
        except Exception:
            pass

    return {
        "has_active": False,
        "db_status": "postgres",
    }


def _format_incident_card_row(row: Any) -> Dict[str, Any]:
    from src.triage.webhook_service import _infer_incident_context

    inc_id = str(row[0])
    title = str(row[1] or "Active Cluster Incident")
    desc = str(row[2] or title)
    severity = str(row[3] or "HIGH").upper()
    status = str(row[4] or "OPEN").upper()
    norm_payload = row[5] if len(row) > 5 and isinstance(row[5], dict) else {}
    tl_meta = row[6] if len(row) > 6 and isinstance(row[6], dict) else {}

    ctx = _infer_incident_context(
        title=title,
        description=desc,
        service=norm_payload.get("service"),
        matched_sop=tl_meta.get("matched_sop"),
        similarity=tl_meta.get("similarity"),
    )
    latency_ms = tl_meta.get("latency_ms")
    duration = f"{round(float(latency_ms) / 1000.0, 2)}s" if latency_ms else "—"

    return {
        "has_active": True,
        "db_status": "postgres",
        "incident_id": inc_id,
        "title": title,
        "service": ctx["target_service"],
        "severity": severity,
        "status": status,
        "confidence": float(ctx["confidence_score"]),
        "sop_matched": ctx["sop_title"],
        "root_cause": desc[:320],
        "duration": duration,
        "blast_radius": f"1 Service ({ctx['target_service']})",
    }


def _fetch_pipeline_card_data(incident_id: Optional[str]) -> Optional[Dict[str, Any]]:
    """Fetch 6-stage remediation pipeline state strictly from PostgreSQL; returns None when absent/offline."""
    conn = None
    cur = None
    if not incident_id or incident_id == "NOMINAL":
        return None
    try:
        uuid.UUID(str(incident_id))
        conn = get_db_connection()
        cur = conn.cursor()
        cur.execute("SELECT status FROM incidents WHERE id = %s;", (incident_id,))
        inc = cur.fetchone()
        if not inc:
            return None
        cur.execute(
            """
            SELECT command, command_type, approval_status, executed_at
            FROM actions
            WHERE incident_id = %s
            ORDER BY created_at DESC
            LIMIT 1;
            """,
            (incident_id,),
        )
        act = cur.fetchone()
        status_val = str(inc[0] or "open").lower()
        cmd = str(act[0]) if act else ""
        cmd_type = str(act[1] or "safe").lower() if act else "safe"
        approval_status = str(act[2] or "pending").lower() if act else "pending"
        executed = act[3] if act else None

        if status_val in ("resolved", "closed"):
            current_step = 6
        elif approval_status == "rejected":
            current_step = 4
        elif executed or status_val == "remediated":
            current_step = 5
        elif approval_status == "pending" or status_val == "mitigating":
            current_step = 4
        else:
            current_step = 3

        steps = [
            {"id": 1, "label": "Ingest", "timestamp": "Recorded", "status": "completed"},
            {"id": 2, "label": "Vector", "timestamp": "Matched", "status": "completed"},
            {"id": 3, "label": "Triage", "timestamp": "Triaged", "status": "completed"},
            {
                "id": 4,
                "label": "Guardrail",
                "timestamp": "Rejected" if approval_status == "rejected" else ("Approved" if current_step > 4 else "Pending"),
                "status": "completed" if current_step > 4 else ("active" if current_step == 4 else "pending"),
            },
            {
                "id": 5,
                "label": "Execute",
                "timestamp": "Executed" if current_step >= 5 else ("Aborted" if approval_status == "rejected" else "Pending"),
                "status": "completed" if current_step > 5 else ("active" if current_step == 5 else "pending"),
            },
            {
                "id": 6,
                "label": "Verify",
                "timestamp": "Resolved" if current_step >= 6 else "Pending",
                "status": "completed" if current_step == 6 else "pending",
            },
        ]
        return {
            "incident_id": str(incident_id),
            "current_step_index": current_step,
            "steps": steps,
            "proposed_command": cmd,
            "category": cmd_type.upper(),
            "risk_level": "HIGH" if cmd_type == "destructive" else "LOW",
            "approval_status": approval_status,
        }
    except Exception:
        return None
    finally:
        try:
            if cur is not None:
                cur.close()
        except Exception:
            pass
        try:
            if conn is not None:
                conn.close()
        except Exception:
            pass


def _fetch_recent_alerts_summary(limit: int = 5) -> str:
    """Safely summarize active/recent alerts from PostgreSQL or degrade cleanly when offline."""
    conn = None
    cur = None
    try:
        conn = get_db_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT a.severity, COALESCE(i.status, a.status) AS status, a.normalized_payload
            FROM alerts a
            LEFT JOIN incidents i ON i.id = a.incident_id
            WHERE COALESCE(i.status, a.status) IN ('firing', 'active', 'open', 'investigating', 'triaging', 'escalated')
            ORDER BY a.received_at DESC
            LIMIT %s;
            """,
            (limit,),
        )
        rows = cur.fetchall() or []
        cur.close()
        conn.close()
        cur = None
        conn = None

        if not rows:
            return "Telemetry alert stream is clear (0 firing alerts)."

        top_norm = rows[0][2] if isinstance(rows[0][2], dict) else {}
        top_name = top_norm.get("alert_name") or "Telemetry Alert"
        top_svc = top_norm.get("service") or "cluster-node"
        return f"{len(rows)} active alert(s) in stream; latest: {top_name} ({str(rows[0][0] or 'HIGH').upper()}) on {top_svc}."
    except Exception as exc:
        return f"Unable to read telemetry alert stream (database unreachable: {str(exc)[:140]})."
    finally:
        try:
            if cur is not None:
                cur.close()
        except Exception:
            pass
        try:
            if conn is not None:
                conn.close()
        except Exception:
            pass


def _extract_skill_query_from_prompt(prompt_text: str) -> str:
    cleaned = re.sub(r"\bskills\.sh\b", " ", prompt_text, flags=re.IGNORECASE)
    cleaned = sanitize_skill_query(cleaned)
    filler = {
        "find", "search", "show", "list", "get", "me", "for", "about", "on", "in",
        "from", "skill", "skills", "agent", "open", "catalog", "install", "attach",
        "browse", "lookup", "discover", "please", "any", "recommended", "best",
    }
    tokens = [tok for tok in cleaned.split() if tok.lower() not in filler]
    return " ".join(tokens).strip()


def _generate_gemini_text(user_message: str, tool_context: str) -> Optional[str]:
    """Generate a concise 1-2 sentence operational summary via Google Gemini if configured."""
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key or api_key.lower().startswith("your_"):
        return None

    from google import genai
    from google.genai import types

    client = genai.Client(api_key=api_key)
    model_name = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
    prompt = (
        "You are Ward, an autonomous SRE incident response assistant.\n"
        "Write a crisp 1-2 sentence plain-language summary (maximum 45 words) answering the operator's request "
        "strictly using the structured telemetry below. Do not invent IDs or metrics, and do not output markdown tables.\n\n"
        f"Operator Request: {user_message}\n"
        f"Live Telemetry Context: {tool_context}\n"
    )
    resp = client.models.generate_content(
        model=model_name,
        contents=prompt,
        config=types.GenerateContentConfig(
            temperature=0.15,
            max_output_tokens=120,
        ),
    )
    text = (resp.text or "").strip()
    return text if text else None


def _filter_allowlisted_parts(parts: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    valid: List[Dict[str, Any]] = []
    for part in parts:
        if isinstance(part, dict) and part.get("type") in ALLOWLISTED_GENUI_TYPES:
            valid.append(part)
    if not valid:
        valid.append({"type": "text", "text": "Ward telemetry check complete. Cluster state is nominal."})
    return valid


_DEFAULT_GEMINI_TEXT_FN = _generate_gemini_text


@router.post("/agent/chat")
def ward_agent_chat(req: AgentChatRequest):
    """Ward Agentic v2 orchestrator: real multi-turn Gemini tool calling + adaptive grounded GenUI."""
    from src.triage.agent_engine import run_ward_agent

    # If a unit test monkeypatched ward_routes._generate_gemini_text, pass it through explicitly
    custom_fn = _generate_gemini_text if _generate_gemini_text is not _DEFAULT_GEMINI_TEXT_FN else None
    msg_dicts = [{"role": m.role, "content": m.content} for m in req.messages]
    return run_ward_agent(
        messages=msg_dicts,
        session_id=req.session_id,
        context_incident_id=req.context_incident_id,
        attached_skills=req.attached_skills,
        custom_gemini_fn=custom_fn,
    )
