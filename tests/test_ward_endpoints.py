"""
Unit & Integration Contract Tests for Ward FastAPI Endpoints (/api/v1/*).
Uses FastAPI TestClient with monkeypatched DB and network calls so tests execute
deterministically, quickly, and completely offline.
"""

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import pytest
from fastapi.testclient import TestClient

from src.triage import ward_routes, agent_engine
from src.triage.webhook_service import app

ALLOWLISTED_PART_TYPES = {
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
}


class FakeCursor:
    """Lightweight programmable fake psycopg2 cursor for deterministic endpoint tests."""

    def __init__(self, state: Dict[str, Any]):
        self.state = state
        self._rows: List[Any] = []
        self._one: Optional[Any] = None

    def execute(self, query: str, params: tuple = ()):
        q = " ".join(query.split()).lower()
        self.state.setdefault("queries", []).append((q, params))
        self._rows = []
        self._one = None

        # 1. Approvals count query
        if "select approval_status, count(*) from actions" in q:
            counts: Dict[str, int] = {}
            for act in self.state.get("actions", {}).values():
                st = act["approval_status"]
                counts[st] = counts.get(st, 0) + 1
            self._rows = list(counts.items())
            return

        # 2. Approvals joined listing query
        if "from actions a join incidents i on i.id = a.incident_id" in q and "select a.id::text, a.incident_id::text, i.title, i.description" in q:
            status_filter = params[0] if params else None
            rows = []
            for act in self.state.get("actions", {}).values():
                if status_filter and act["approval_status"] != status_filter:
                    continue
                inc = self.state["incidents"][act["incident_id"]]
                rows.append((
                    act["id"],
                    act["incident_id"],
                    inc["title"],
                    inc["description"],
                    inc["severity"],
                    act["command"],
                    act["command_type"],
                    act["approval_status"],
                    act["approved_by"],
                    act["dry_run"],
                    act["exit_code"],
                    act["stdout"],
                    act["stderr"],
                    act["created_at"],
                    act["executed_at"],
                    act["metadata"],
                    {"service": inc.get("service", "supabase-db")},
                ))
            self._rows = rows
            return

        # 3. Single action lookup for decision or RemediationController.execute_approved_action
        if "from actions a join incidents i" in q and "where a.id =" in q:
            action_id = params[0]
            act = self.state.get("actions", {}).get(action_id)
            if not act:
                self._one = None
                return
            inc = self.state["incidents"][act["incident_id"]]
            if "a.dry_run" in q:
                self._one = (
                    act["id"],
                    act["incident_id"],
                    act["command"],
                    act["command_type"],
                    act["approval_status"],
                    act["approved_by"],
                    act["dry_run"],
                    inc["title"],
                    inc["severity"],
                )
            else:
                # RemediationController.execute_approved_action query shape
                self._one = (
                    act["incident_id"],
                    act["command"],
                    act["command_type"],
                    act["approval_status"],
                    act["approved_by"],
                    inc["title"],
                    inc["severity"],
                )
            return

        # 4. Update action approval decision
        if q.startswith("update actions set approval_status ="):
            new_status, operator_id, dry_run_val, action_id = params
            act = self.state["actions"][action_id]
            act["approval_status"] = new_status
            act["approved_by"] = operator_id
            act["dry_run"] = dry_run_val
            return

        # 5. Update action receipt from RemediationRunner._persist_receipt
        if q.startswith("update actions set executed_at ="):
            exit_code, stdout, stderr, dry_run_val, _dur_json, action_id = params
            act = self.state["actions"][action_id]
            act["exit_code"] = exit_code
            act["stdout"] = stdout
            act["stderr"] = stderr
            act["dry_run"] = dry_run_val
            act["executed_at"] = datetime(2026, 12, 26, 13, 5, 0, tzinfo=timezone.utc)
            return

        # 6. Update incident status
        if q.startswith("update incidents set status = 'escalated'"):
            inc_id = params[0]
            if inc_id in self.state.get("incidents", {}):
                self.state["incidents"][inc_id]["status"] = "escalated"
            return

        if q.startswith("update incidents set status = 'resolved'"):
            inc_id = params[0]
            if inc_id in self.state.get("incidents", {}):
                self.state["incidents"][inc_id]["status"] = "resolved"
            return

        # 7. Active incident query for agent chat
        if "from incidents i where i.status in" in q:
            for inc in self.state.get("incidents", {}).values():
                if inc["status"] in ("open", "investigating", "mitigating", "escalated"):
                    self._one = (
                        inc["id"],
                        inc["title"],
                        inc["description"],
                        inc["severity"],
                        inc["status"],
                        {"service": inc.get("service", "supabase-db")},
                        {"matched_sop": "SOP-202: Database Connection Pool Starvation", "similarity": 0.94, "latency_ms": 1200},
                    )
                    break
            return

        # 8. Pipeline queries
        if q.startswith("select status from incidents where id ="):
            inc = self.state.get("incidents", {}).get(params[0])
            self._one = (inc["status"],) if inc else None
            return

        if "select command, command_type, approval_status, executed_at from actions" in q:
            inc_id = params[0]
            for act in self.state.get("actions", {}).values():
                if act["incident_id"] == inc_id:
                    self._one = (act["command"], act["command_type"], act["approval_status"], act["executed_at"])
                    break
            return

    def fetchall(self):
        return self._rows

    def fetchone(self):
        return self._one

    def close(self):
        pass


class FakeConnection:
    def __init__(self, state: Dict[str, Any]):
        self.state = state

    def cursor(self):
        return FakeCursor(self.state)

    def commit(self):
        self.state["commits"] = self.state.get("commits", 0) + 1

    def close(self):
        pass


@pytest.fixture
def client():
    return TestClient(app)


@pytest.fixture
def offline_env(monkeypatch):
    """Force deterministic offline DB, no Gemini network calls, and no skills.sh network calls."""
    def _raise_db_offline():
        raise ConnectionError("Simulated PostgreSQL offline")

    def _raise_network_offline(*_args, **_kwargs):
        raise TimeoutError("Simulated skills.sh timeout")

    class _DisabledVectorEngine:
        def __init__(self, *args, **kwargs):
            raise RuntimeError("Vector search unavailable in offline unit test")

    monkeypatch.setattr(ward_routes, "get_db_connection", _raise_db_offline)
    monkeypatch.setattr(ward_routes, "_fetch_live_skills_sh", _raise_network_offline)
    monkeypatch.setattr(ward_routes, "RunbookSearchEngine", _DisabledVectorEngine)
    monkeypatch.setattr(
        agent_engine.MetricsAggregator,
        "get_slo_metrics",
        classmethod(lambda cls, range_param="24h": {
            "time_range": range_param,
            "data_source": "offline",
            "error": "Simulated PostgreSQL offline",
            "mttr_avg_seconds": None,
            "auto_resolve_pct": None,
            "incidents_resolved_count": 0,
            "triage_precision_pct": None,
            "timeseries": [],
        }),
    )
    monkeypatch.setattr(
        agent_engine.TopologyManager,
        "get_mesh_topology",
        classmethod(lambda cls: {
            "data_source": "offline",
            "error": "Simulated PostgreSQL offline",
            "nodes": [],
            "edges": [],
        }),
    )
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("DRY_RUN_DEFAULT", "true")


@pytest.fixture
def mock_db_state(monkeypatch):
    """Seed an in-memory fake DB with one active incident and two actions (pending + auto_approved)."""
    inc_id = "11111111-2222-3333-4444-555555555555"
    pending_action_id = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
    auto_action_id = "99999999-8888-7777-6666-555555555555"

    state: Dict[str, Any] = {
        "incidents": {
            inc_id: {
                "id": inc_id,
                "title": "PostgreSQL Active Connection Pool Exhausted",
                "description": "PostgreSQL connection pool reached 100/100 active backends.",
                "severity": "Critical",
                "status": "open",
                "service": "supabase-db",
            }
        },
        "actions": {
            pending_action_id: {
                "id": pending_action_id,
                "incident_id": inc_id,
                "command": "systemctl restart postgresql",
                "command_type": "destructive",
                "approval_status": "pending",
                "approved_by": None,
                "dry_run": True,
                "exit_code": None,
                "stdout": None,
                "stderr": None,
                "created_at": datetime(2026, 12, 26, 12, 30, 0, tzinfo=timezone.utc),
                "executed_at": None,
                "metadata": {"risk_level": "High", "matched_rule": "db_restart"},
            },
            auto_action_id: {
                "id": auto_action_id,
                "incident_id": inc_id,
                "command": "docker restart pgbouncer",
                "command_type": "safe",
                "approval_status": "auto_approved",
                "approved_by": "system:safety-filter",
                "dry_run": True,
                "exit_code": 0,
                "stdout": "[DRY-RUN RECEIPT] Command would have been executed: docker restart pgbouncer",
                "stderr": "",
                "created_at": datetime(2026, 12, 26, 12, 28, 0, tzinfo=timezone.utc),
                "executed_at": datetime(2026, 12, 26, 12, 28, 1, tzinfo=timezone.utc),
                "metadata": {"risk_level": "Low"},
            },
        },
    }

    monkeypatch.setattr(ward_routes, "get_db_connection", lambda: FakeConnection(state))
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("DRY_RUN_DEFAULT", "true")
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "")
    return state


# =============================================================================
# APP TITLE & RUNBOOKS TESTS
# =============================================================================

def test_fastapi_app_title_is_ward():
    assert app.title == "Ward"
    assert app.version == "1.0.0"


def test_runbooks_disk_fallback(client, offline_env):
    """GET /api/v1/runbooks falls back cleanly to runbooks/*.md when PostgreSQL is unreachable."""
    resp = client.get("/api/v1/runbooks")
    assert resp.status_code == 200
    body = resp.json()

    assert body["data_source"] == "disk"
    assert body["source"] == "disk"
    assert len(body["items"]) >= 3

    sop_codes = {item["sop_code"] for item in body["items"]}
    assert {"SOP-101", "SOP-202", "SOP-303"}.issubset(sop_codes)

    for item in body["items"]:
        for key in ("id", "sop_code", "title", "source_file", "chunk_count", "summary", "content", "commands", "updated_at"):
            assert key in item
        assert item["chunk_count"] >= 1
        assert isinstance(item["commands"], list)
        assert len(item["commands"]) > 0


def test_runbooks_search_lexical_ranking(client, offline_env):
    """POST /api/v1/runbooks/search ranks relevant SOPs lexically when vector search is unavailable."""
    resp = client.post(
        "/api/v1/runbooks/search",
        json={"query": "PostgreSQL connection pool starvation pg_stat_activity", "limit": 5, "threshold": 0.55},
    )
    assert resp.status_code == 200
    body = resp.json()

    assert body["match_mode"] == "lexical"
    assert len(body["results"]) >= 1
    top = body["results"][0]
    assert top["match_mode"] == "lexical"
    assert "SOP-202" in top["title"] or "database_connection" in top["source_file"]
    assert top["similarity_score"] >= 0.55
    assert len(top["snippet"]) > 15

    # Unrelated gibberish query returns empty matches cleanly
    empty_resp = client.post(
        "/api/v1/runbooks/search",
        json={"query": "xyzzy_nonexistent_quantum_flux_999", "limit": 5, "threshold": 0.55},
    )
    assert empty_resp.status_code == 200
    assert empty_resp.json()["results"] == []


# =============================================================================
# APPROVALS LISTING & DECISION TESTS
# =============================================================================

def test_approvals_offline_fallback(client, offline_env):
    """GET /api/v1/approvals returns structured offline payload instead of HTTP 500 when DB is down."""
    resp = client.get("/api/v1/approvals")
    assert resp.status_code == 200
    body = resp.json()
    assert body["source"] == "offline"
    assert body["items"] == []
    assert body["counts"] == {"pending": 0, "approved": 0, "rejected": 0, "auto_approved": 0}


def test_approvals_listing_and_filtering(client, mock_db_state):
    """GET /api/v1/approvals lists joined actions with accurate counts and optional status_filter."""
    resp = client.get("/api/v1/approvals")
    assert resp.status_code == 200
    body = resp.json()

    assert body["source"] == "postgres"
    assert body["counts"]["pending"] == 1
    assert body["counts"]["auto_approved"] == 1
    assert len(body["items"]) == 2

    filtered = client.get("/api/v1/approvals?status_filter=pending")
    assert filtered.status_code == 200
    f_body = filtered.json()
    assert len(f_body["items"]) == 1
    assert f_body["items"][0]["id"] == "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
    assert f_body["items"][0]["service"] == "supabase-db"

    bad_filter = client.get("/api/v1/approvals?status_filter=invalid_filter")
    assert bad_filter.status_code == 400


def test_approvals_decision_validation_approve_and_reject(client, mock_db_state, monkeypatch):
    """POST /api/v1/approvals/{id}/decision validates UUID/body, approves in dry-run, and broadcasts WS events."""
    broadcast_events: List[Dict[str, Any]] = []

    async def _capture_ws_event(event_type: str, incident_id: str, stage: str, step_index: int, payload: dict):
        broadcast_events.append({
            "event_type": event_type,
            "incident_id": incident_id,
            "stage": stage,
            "step_index": step_index,
            "payload": payload,
        })

    monkeypatch.setattr(ward_routes.ws_manager, "broadcast_event", _capture_ws_event)

    # 1. Invalid UUID -> 404
    invalid_uuid_resp = client.post(
        "/api/v1/approvals/not-a-valid-uuid/decision",
        json={"decision": "approve", "operator_id": "sre-lead"},
    )
    assert invalid_uuid_resp.status_code == 404

    # 2. Non-existent UUID -> 404
    missing_resp = client.post(
        "/api/v1/approvals/00000000-0000-0000-0000-000000000000/decision",
        json={"decision": "approve", "operator_id": "sre-lead"},
    )
    assert missing_resp.status_code == 404

    # 3. Invalid decision enum -> 422
    bad_decision = client.post(
        "/api/v1/approvals/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/decision",
        json={"decision": "execute_arbitrary", "operator_id": "sre-lead"},
    )
    assert bad_decision.status_code == 422

    # 4. Approve pending action -> executes dry-run and resolves incident
    approve_resp = client.post(
        "/api/v1/approvals/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/decision",
        json={"decision": "approve", "operator_id": "alice@ward.sre"},
    )
    assert approve_resp.status_code == 200
    app_json = approve_resp.json()
    assert app_json["ok"] is True
    assert app_json["approval_status"] == "approved"
    assert app_json["incident_status"] == "resolved"
    assert app_json["dry_run"] is True
    assert mock_db_state["actions"]["aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"]["approval_status"] == "approved"
    assert mock_db_state["incidents"]["11111111-2222-3333-4444-555555555555"]["status"] == "resolved"
    assert any(ev["event_type"] == "REMEDIATION_EXECUTING" for ev in broadcast_events)
    assert any(ev["event_type"] == "INCIDENT_RESOLVED" for ev in broadcast_events)

    # 5. Add a second pending action and test rejection -> escalates incident & broadcasts INCIDENT_REJECTED
    reject_action_id = "bbbbbbbb-cccc-dddd-eeee-ffffffffffff"
    inc_id = "11111111-2222-3333-4444-555555555555"
    mock_db_state["incidents"][inc_id]["status"] = "open"
    mock_db_state["actions"][reject_action_id] = {
        "id": reject_action_id,
        "incident_id": inc_id,
        "command": "reboot",
        "command_type": "destructive",
        "approval_status": "pending",
        "approved_by": None,
        "dry_run": True,
        "exit_code": None,
        "stdout": None,
        "stderr": None,
        "created_at": datetime(2026, 12, 26, 12, 40, 0, tzinfo=timezone.utc),
        "executed_at": None,
        "metadata": {"risk_level": "Critical"},
    }
    broadcast_events.clear()

    reject_resp = client.post(
        f"/api/v1/approvals/{reject_action_id}/decision",
        json={"decision": "reject", "operator_id": "bob@ward.sre"},
    )
    assert reject_resp.status_code == 200
    rej_json = reject_resp.json()
    assert rej_json["approval_status"] == "rejected"
    assert rej_json["incident_status"] == "escalated"
    assert mock_db_state["actions"][reject_action_id]["approval_status"] == "rejected"
    assert mock_db_state["incidents"][inc_id]["status"] == "escalated"
    assert any(ev["event_type"] == "INCIDENT_REJECTED" for ev in broadcast_events)


# =============================================================================
# SKILLS.SH DISCOVERY PROXY, TRUST LEVELS & SANITIZATION TESTS
# =============================================================================

def test_skills_trust_level_calculation():
    """Verify verified / community / caution (<100 installs) trust-level boundaries."""
    assert ward_routes.compute_skill_trust_level("vercel-labs", 15000) == "verified"
    assert ward_routes.compute_skill_trust_level("anthropics", 1000) == "verified"
    assert ward_routes.compute_skill_trust_level("microsoft", 2500) == "verified"
    assert ward_routes.compute_skill_trust_level("google", 5000) == "verified"

    # Official owner below 1000 installs (>=100) -> community
    assert ward_routes.compute_skill_trust_level("vercel-labs", 450) == "community"
    # Community owner even with >1000 installs -> community
    assert ward_routes.compute_skill_trust_level("independent-dev", 8000) == "community"
    assert ward_routes.compute_skill_trust_level("independent-dev", 100) == "community"

    # Below 100 installs -> always caution
    assert ward_routes.compute_skill_trust_level("sandbox-labs", 99) == "caution"
    assert ward_routes.compute_skill_trust_level("vercel-labs", 42) == "caution"
    assert ward_routes.compute_skill_trust_level("anyone", 0) == "caution"


def test_skills_search_unavailable_when_network_fails(client, offline_env):
    """GET /api/v1/skills/search returns catalog_source='unavailable' with 0 fake skills on network error."""
    resp = client.get("/api/v1/skills/search?limit=12")
    assert resp.status_code == 200
    body = resp.json()
    assert body["catalog_source"] == "unavailable"
    assert body["count"] == 0
    assert body["skills"] == []
    assert "error" in body and len(body["error"]) > 5

    # Query sanitization still strips unsafe characters and external URLs
    malicious_q = "kubernetes; rm -rf / && $(whoami) https://evil.example/payload <script>alert(1)</script>"
    san_resp = client.get("/api/v1/skills/search", params={"q": malicious_q, "limit": 5})
    assert san_resp.status_code == 200
    san_data = san_resp.json()
    assert ";" not in san_data["query"]
    assert "<script>" not in san_data["query"]
    assert "evil.example" not in san_data["query"]
    assert "kubernetes" in san_data["query"].lower()
    assert san_data["catalog_source"] == "unavailable"
    assert san_data["skills"] == []


# =============================================================================
# AGENT CHAT GENUI CONTRACT TESTS (STRICT NO-MOCK / HONEST OFFLINE BEHAVIOR)
# =============================================================================

@pytest.mark.parametrize(
    "prompt_text,expected_part_type,expected_text_substring",
    [
        ("What is the current cluster status and active incident overview?", "text", "unreachable"),
        ("Show me 24h SLO metrics and MTTR sparkline", "text", "unavailable"),
        ("List chaos fault injection experiments", "chaos_trigger_card", "chaos"),
        ("Show service mesh flow graph and node topology", "flow_graph_card", "unavailable"),
        ("Search skills.sh for react skills", "skills_catalog_grid", "Unable to query"),
        ("Find SOP runbooks for high memory OOM leak", "text", "SOP-101"),
        ("Show current remediation pipeline stages", "text", "unreachable"),
        ("Check active firing alerts in the stream", "text", "unreachable"),
    ],
)
def test_agent_chat_offline_honest_responses(client, offline_env, prompt_text, expected_part_type, expected_text_substring):
    """POST /api/v1/agent/chat reports honest unavailability and never fabricates demo data when offline."""
    resp = client.post(
        "/api/v1/agent/chat",
        json={
            "session_id": "sess-test-01",
            "messages": [{"role": "user", "content": prompt_text}],
        },
    )
    assert resp.status_code == 200
    body = resp.json()

    assert body["session_id"] == "sess-test-01"
    assert body["reply_id"].startswith("msg-")
    assert body["mode"] == "tool-router"
    assert isinstance(body["parts"], list) and len(body["parts"]) >= 1

    part_types = [p["type"] for p in body["parts"]]
    assert all(pt in ALLOWLISTED_PART_TYPES for pt in part_types)
    assert part_types[0] == "text"
    assert expected_text_substring.lower() in body["parts"][0]["text"].lower()
    assert expected_part_type in part_types

    # Verify no fake metrics_spark_card or fake pipeline_status_card is fabricated offline
    assert "metrics_spark_card" not in part_types
    assert "pipeline_status_card" not in part_types
    assert "incident_summary_card" not in part_types


def test_agent_v2_greeting_command_safety_and_sop_steps(client, offline_env):
    """Verify Ward v2 stops spamming cards on greetings, evaluates SafetyGuard deterministically, and never conflates SOPs with pipelines."""
    # 1. Greeting -> concise capability response + action_chips, NO incident/pipeline spam
    greet = client.post(
        "/api/v1/agent/chat",
        json={"messages": [{"role": "user", "content": "hi, what can you do?"}]},
    ).json()
    g_types = [p["type"] for p in greet["parts"]]
    assert "action_chips" in g_types
    assert "incident_summary_card" not in g_types
    assert "pipeline_status_card" not in g_types

    # 2. Command safety check -> real deterministic SafetyGuard evaluation
    safe_check = client.post(
        "/api/v1/agent/chat",
        json={"messages": [{"role": "user", "content": "check if the command rm -rf /var/log && docker restart app is safe"}]},
    ).json()
    cmd_card = next((p for p in safe_check["parts"] if p["type"] == "command_block_card"), None)
    assert cmd_card is not None
    assert cmd_card["data"]["evaluation"]["is_safe"] is False
    assert cmd_card["data"]["evaluation"]["command_type"] == "destructive"
    assert cmd_card["data"]["evaluation"]["risk_level"] == "Critical"
    assert any(t["name"] == "evaluate_command_safety" for t in safe_check["tools_used"])

    # 3. SOP-202 step by step -> returns steps_checklist_card, NOT unrelated pipeline_status_card
    sop = client.post(
        "/api/v1/agent/chat",
        json={"messages": [{"role": "user", "content": "explain SOP-202 step by step with commands"}]},
    ).json()
    s_types = [p["type"] for p in sop["parts"]]
    assert "steps_checklist_card" in s_types
    assert "pipeline_status_card" not in s_types
    assert "SOP-202" in sop["parts"][0]["text"]


def test_agent_chat_approvals_card_with_active_db(client, mock_db_state):
    """POST /api/v1/agent/chat emits approval_action_card when pending actions exist."""
    resp = client.post(
        "/api/v1/agent/chat",
        json={"messages": [{"role": "user", "content": "Show pending approvals in the queue"}]},
    )
    assert resp.status_code == 200
    body = resp.json()

    part_types = [p["type"] for p in body["parts"]]
    assert all(pt in ALLOWLISTED_PART_TYPES for pt in part_types)
    assert "approval_action_card" in part_types

    approval_card = next(p for p in body["parts"] if p["type"] == "approval_action_card")
    assert approval_card["data"]["action_id"] == "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
    assert approval_card["data"]["approval_status"] == "pending"
    assert approval_card["data"]["service"] == "supabase-db"


def test_skills_live_payload_normalization_and_bad_schema_fallback(client, monkeypatch):
    """GET /api/v1/skills/search parses valid live skills.sh schemas and rejects malformed items safely."""
    monkeypatch.setattr(
        ward_routes,
        "_fetch_live_skills_sh",
        lambda q, limit: [
            ward_routes._normalize_live_skill_item({
                "source": "vercel-labs/agent-skills",
                "skillId": "react-best-practices",
                "installs": 51200,
                "description": "Live skill entry from skills.sh API",
            }),
            ward_routes._normalize_live_skill_item({
                "source": "indie-author/experimental",
                "skillId": "tiny-probe",
                "installs": 19,
            }),
        ],
    )
    live_resp = client.get("/api/v1/skills/search?q=react")
    assert live_resp.status_code == 200
    live_body = live_resp.json()
    assert live_body["catalog_source"] == "live"
    assert live_body["skills"][0]["trust_level"] == "verified"
    assert live_body["skills"][1]["trust_level"] == "caution"

    # Malformed / unsafe slug in live payload must be rejected by _normalize_live_skill_item
    unsafe_item = ward_routes._normalize_live_skill_item({
        "owner": "evil;rm -rf /",
        "repo": "bad",
        "slug": "inject",
        "installs": 9999,
    })
    assert unsafe_item is None


def test_agent_chat_gemini_mode_and_graceful_degradation(client, offline_env, monkeypatch):
    """POST /api/v1/agent/chat reports mode='gemini' when Gemini succeeds and falls back to 'tool-router' on error."""
    monkeypatch.setattr(
        ward_routes,
        "_generate_gemini_text",
        lambda user_msg, ctx: "PostgreSQL is currently unreachable, so SLO metrics are unavailable.",
    )
    ok_resp = client.post(
        "/api/v1/agent/chat",
        json={"messages": [{"role": "user", "content": "Show SLO metrics"}]},
    )
    assert ok_resp.status_code == 200
    assert ok_resp.json()["mode"] == "gemini"
    assert "unavailable" in ok_resp.json()["parts"][0]["text"].lower()

    def _boom(*_args, **_kwargs):
        raise RuntimeError("Simulated Gemini API quota error")

    monkeypatch.setattr(ward_routes, "_generate_gemini_text", _boom)
    deg_resp = client.post(
        "/api/v1/agent/chat",
        json={"messages": [{"role": "user", "content": "Show SLO metrics"}]},
    )
    assert deg_resp.status_code == 200
    assert deg_resp.json()["mode"] == "tool-router"
    assert "unavailable" in deg_resp.json()["parts"][0]["text"].lower()

