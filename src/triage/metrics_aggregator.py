"""
Metrics Aggregator for Platform SLO & MTTR Telemetry.
Calculates reliability KPIs and resolution timeseries strictly from PostgreSQL.
No fabricated numbers or synthetic waveforms are emitted when data is absent or DB is offline.
"""

from typing import Any, Dict, List, Optional
import os
from datetime import datetime, timedelta, timezone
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


class MetricsAggregator:
    """Computes real platform reliability telemetry strictly from PostgreSQL."""

    @classmethod
    def get_slo_metrics(cls, range_param: str = "24h") -> Dict[str, Any]:
        """Aggregate real MTTR, auto-resolve percentage, and bucketed timeseries from DB."""
        norm_range = range_param if range_param in ("1h", "24h", "7d") else "24h"
        hours = 1 if norm_range == "1h" else (24 if norm_range == "24h" else 168)
        time_limit = datetime.now(timezone.utc) - timedelta(hours=hours)
        bucket_unit = "minute" if norm_range == "1h" else ("hour" if norm_range == "24h" else "day")
        time_fmt = "%H:%M" if norm_range in ("1h", "24h") else "%b %d"

        mttr_avg_seconds: Optional[float] = None
        auto_resolve_pct: Optional[float] = None
        incidents_resolved_count = 0
        triage_precision_pct: Optional[float] = None
        timeseries: List[Dict[str, Any]] = []

        conn = None
        cur = None
        try:
            conn = get_db_connection()
            cur = conn.cursor()

            # Real aggregate KPIs
            cur.execute(
                """
                SELECT
                    COUNT(*) FILTER (WHERE status IN ('resolved', 'closed')),
                    AVG(EXTRACT(EPOCH FROM (resolved_at - created_at)))
                        FILTER (WHERE resolved_at IS NOT NULL AND resolved_at >= created_at),
                    COUNT(*)
                FROM incidents
                WHERE created_at >= %s;
                """,
                (time_limit,),
            )
            row = cur.fetchone()
            if row:
                resolved_cnt = int(row[0] or 0)
                avg_mttr = row[1]
                total_cnt = int(row[2] or 0)

                incidents_resolved_count = resolved_cnt
                if avg_mttr is not None:
                    mttr_avg_seconds = round(float(avg_mttr), 2)
                if total_cnt > 0:
                    auto_resolve_pct = round((resolved_cnt / total_cnt) * 100.0, 1)

            # Real AI triage completion / SLA responsiveness rate from ai_logs
            cur.execute(
                """
                SELECT
                    COUNT(*) FILTER (WHERE latency_ms IS NOT NULL AND latency_ms < 15000),
                    COUNT(*)
                FROM ai_logs
                WHERE created_at >= %s;
                """,
                (time_limit,),
            )
            ai_row = cur.fetchone()
            if ai_row and (ai_row[1] or 0) > 0:
                triage_precision_pct = round((ai_row[0] / ai_row[1]) * 100.0, 1)

            # Real bucketed timeseries from recorded incidents (no synthetic wave offsets)
            cur.execute(
                f"""
                SELECT
                    date_trunc('{bucket_unit}', created_at) AS bucket,
                    COUNT(*) AS volume,
                    AVG(EXTRACT(EPOCH FROM (resolved_at - created_at)))
                        FILTER (WHERE resolved_at IS NOT NULL AND resolved_at >= created_at) AS avg_mttr,
                    COUNT(*) FILTER (WHERE status IN ('resolved', 'closed')) AS resolved_cnt
                FROM incidents
                WHERE created_at >= %s
                GROUP BY bucket
                ORDER BY bucket ASC;
                """,
                (time_limit,),
            )
            for bucket_dt, vol, b_mttr, b_resolved in cur.fetchall() or []:
                vol_int = int(vol or 0)
                resolved_int = int(b_resolved or 0)
                acc_pct = round((resolved_int / vol_int) * 100.0, 1) if vol_int > 0 else 0.0
                timeseries.append({
                    "time": bucket_dt.strftime(time_fmt) if hasattr(bucket_dt, "strftime") else str(bucket_dt),
                    "mttr": round(float(b_mttr), 2) if b_mttr is not None else 0.0,
                    "accuracy": acc_pct,
                    "volume": vol_int,
                })

            return {
                "time_range": norm_range,
                "data_source": "postgres",
                "mttr_avg_seconds": mttr_avg_seconds,
                "mttr_delta_pct": None,
                "auto_resolve_pct": auto_resolve_pct,
                "auto_resolve_delta_pct": None,
                "incidents_resolved_count": incidents_resolved_count,
                "triage_precision_pct": triage_precision_pct,
                "timeseries": timeseries,
            }
        except Exception as e:
            return {
                "time_range": norm_range,
                "data_source": "offline",
                "error": str(e),
                "mttr_avg_seconds": None,
                "mttr_delta_pct": None,
                "auto_resolve_pct": None,
                "auto_resolve_delta_pct": None,
                "incidents_resolved_count": 0,
                "triage_precision_pct": None,
                "timeseries": [],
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
