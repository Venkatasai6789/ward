"""
Dynamic Service Mesh Topology Manager for Ward Incident Response Workflow.
Tracks node health and active incidents strictly from PostgreSQL state.
Reports UNKNOWN / offline honestly when the database cannot be reached.
"""

from typing import Any, Dict, List, Optional
import os
import psycopg2

DATABASE_URL = os.getenv("DATABASE_URL")
POSTGRES_HOST = os.getenv("POSTGRES_HOST", "localhost")
POSTGRES_PORT = int(os.getenv("POSTGRES_PORT", 5432))
POSTGRES_USER = os.getenv("POSTGRES_USER", "postgres")
POSTGRES_PASSWORD = os.getenv("POSTGRES_PASSWORD", "")
POSTGRES_DB = os.getenv("POSTGRES_DB", "postgres")


def get_db_connection():
    if DATABASE_URL:
        if "localhost" not in DATABASE_URL and "127.0.0.1" not in DATABASE_URL and "sslmode=" not in DATABASE_URL:
            separator = "&" if "?" in DATABASE_URL else "?"
            conn_url = f"{DATABASE_URL}{separator}sslmode=require"
        else:
            conn_url = DATABASE_URL
        return psycopg2.connect(conn_url, connect_timeout=5)
    else:
        sslmode = "require" if POSTGRES_HOST not in ("localhost", "127.0.0.1") else "prefer"
        return psycopg2.connect(
            host=POSTGRES_HOST,
            port=POSTGRES_PORT,
            user=POSTGRES_USER,
            password=POSTGRES_PASSWORD,
            dbname=POSTGRES_DB,
            sslmode=sslmode,
            connect_timeout=5,
        )


class TopologyManager:
    """Calculates workflow topology node and edge state strictly from PostgreSQL."""

    WORKFLOW_NODES = [
        {"id": "alert-webhook", "name": "Alert Webhook Receiver", "role": "Prometheus / Grafana / Datadog Intake"},
        {"id": "normalizer", "name": "Alert Normalizer & Fingerprinter", "role": "Schema Normalizer & SHA-256 Dedup"},
        {"id": "rag-ai-agent", "name": "Ward RAG Incident Agent", "role": "Autonomous RCA & Plan Synthesis"},
        {"id": "fastapi-dispatcher", "name": "FastAPI Triage & Safety Controller", "role": "Deterministic Policy Gate & Runner"},
        {"id": "telegram-notifier", "name": "Telegram Approval & Notification Gate", "role": "Human-in-the-Loop Callback"},
        {"id": "supabase-db", "name": "PostgreSQL + pgvector State Store", "role": "Vector Embeddings & Audit Log"},
    ]

    BASE_EDGES = [
        {"from": "alert-webhook", "to": "normalizer"},
        {"from": "normalizer", "to": "rag-ai-agent"},
        {"from": "rag-ai-agent", "to": "fastapi-dispatcher"},
        {"from": "fastapi-dispatcher", "to": "telegram-notifier"},
        {"from": "rag-ai-agent", "to": "supabase-db"},
        {"from": "fastapi-dispatcher", "to": "supabase-db"},
    ]

    @classmethod
    def get_mesh_topology(cls) -> Dict[str, Any]:
        """Fetch live incident state and return honest node & edge health."""
        active_incidents: List[Dict[str, Any]] = []
        avg_ai_latency_ms: Optional[int] = None
        db_online = False
        db_error: Optional[str] = None

        conn = None
        cur = None
        try:
            conn = get_db_connection()
            cur = conn.cursor()
            cur.execute(
                """
                SELECT id::text, title, severity, status, source
                FROM incidents
                WHERE status IN ('open', 'investigating', 'mitigating', 'escalated')
                ORDER BY created_at DESC;
                """
            )
            for r in cur.fetchall() or []:
                active_incidents.append({
                    "id": r[0],
                    "title": r[1],
                    "severity": r[2],
                    "status": r[3],
                    "source": r[4],
                })

            cur.execute(
                "SELECT AVG(latency_ms) FROM ai_logs WHERE created_at > NOW() - INTERVAL '1 hour';"
            )
            lat_row = cur.fetchone()
            if lat_row and lat_row[0] is not None:
                avg_ai_latency_ms = int(round(float(lat_row[0])))

            db_online = True
        except Exception as e:
            db_error = str(e)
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

        if not db_online:
            return {
                "data_source": "offline",
                "error": db_error or "PostgreSQL unreachable",
                "active_incidents_count": 0,
                "nodes": [
                    {
                        "id": n["id"],
                        "name": n["name"],
                        "role": n["role"],
                        "status": "UNKNOWN",
                        "latency_ms": None,
                        "active_incident_id": None,
                    }
                    for n in cls.WORKFLOW_NODES
                ],
                "edges": [
                    {
                        "from": e["from"],
                        "to": e["to"],
                        "status": "UNKNOWN",
                        "p99_ms": None,
                    }
                    for e in cls.BASE_EDGES
                ],
            }

        has_critical = any((i["severity"] or "").lower() == "critical" for i in active_incidents)
        has_high = any((i["severity"] or "").lower() == "high" for i in active_incidents)
        has_active = len(active_incidents) > 0
        primary_incident_id = active_incidents[0]["id"] if has_active else None

        nodes = []
        for n in cls.WORKFLOW_NODES:
            node_id = n["id"]
            if node_id == "rag-ai-agent" and has_active:
                status = "CRITICAL" if has_critical else ("WARNING" if has_high else "DEGRADED")
                inc_id = primary_incident_id
            elif node_id == "fastapi-dispatcher" and has_critical:
                status = "DEGRADED"
                inc_id = primary_incident_id
            else:
                status = "NOMINAL"
                inc_id = None

            nodes.append({
                "id": node_id,
                "name": n["name"],
                "role": n["role"],
                "status": status,
                "latency_ms": avg_ai_latency_ms if node_id == "rag-ai-agent" else None,
                "active_incident_id": inc_id,
            })

        edges = []
        for e in cls.BASE_EDGES:
            is_degraded = (
                (e["from"] == "normalizer" and e["to"] == "rag-ai-agent" and has_active)
                or (e["from"] == "rag-ai-agent" and e["to"] == "fastapi-dispatcher" and has_critical)
            )
            edges.append({
                "from": e["from"],
                "to": e["to"],
                "status": "DEGRADED" if is_degraded else "HEALTHY",
                "p99_ms": None,
            })

        return {
            "data_source": "postgres",
            "active_incidents_count": len(active_incidents),
            "nodes": nodes,
            "edges": edges,
        }
