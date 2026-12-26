"""
Ward Telegram Approval Gate & State Machine
Dispatches clean, mobile-first interactive Telegram cards with inline buttons
for destructive remediation commands, and keeps operator decisions synced with Ward.
"""

import html
import json
import os
import time
from pathlib import Path
from typing import Any, Dict, Optional, Tuple
import psycopg2
from psycopg2.extras import Json
import requests
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent.parent
load_dotenv(BASE_DIR / ".env")

DATABASE_URL = os.getenv("DATABASE_URL")
POSTGRES_HOST = os.getenv("POSTGRES_HOST", "localhost")
POSTGRES_PORT = int(os.getenv("POSTGRES_PORT", 5432))
POSTGRES_USER = os.getenv("POSTGRES_USER", "postgres")
POSTGRES_PASSWORD = os.getenv("POSTGRES_PASSWORD", "")
POSTGRES_DB = os.getenv("POSTGRES_DB", "postgres")


def _esc(value: Any, fallback: str = "—") -> str:
    """Safely HTML-escape values for Telegram parse_mode='HTML'."""
    text = str(value).strip() if value is not None else ""
    return html.escape(text if text else fallback)


def _short_id(raw_id: Any, length: int = 8) -> str:
    text = str(raw_id or "").strip()
    return text[:length] if len(text) > length else (text or "—")


def _utc_now() -> str:
    return time.strftime("%Y-%m-%d %H:%M:%S UTC", time.gmtime())


def _risk_badge(risk_level: str) -> str:
    lvl = (risk_level or "HIGH").upper()
    if lvl in ("CRITICAL", "HIGH"):
        return f"🔴 {lvl}"
    if lvl in ("MEDIUM", "WARN", "WARNING"):
        return f"🟡 {lvl}"
    return f"🟢 {lvl}"


class TelegramApprovalGate:
    def __init__(
        self,
        bot_token: Optional[str] = None,
        chat_id: Optional[str] = None,
    ):
        self.bot_token = bot_token or os.getenv("TELEGRAM_BOT_TOKEN")
        self.chat_id = chat_id or os.getenv("TELEGRAM_CHAT_ID")
        self.api_url = f"https://api.telegram.org/bot{self.bot_token}" if self.bot_token else None
        self.dashboard_url = (os.getenv("WARD_DASHBOARD_URL") or "http://127.0.0.1:3000").rstrip("/")
        self._recent_dispatches: Dict[str, float] = {}

    def get_connection(self):
        """Establish connection to PostgreSQL."""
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

    def _build_approval_keyboard(self, incident_id: str, action_id: str) -> Dict[str, Any]:
        rows = [
            [
                {"text": "✅ Approve & Execute", "callback_data": f"approve:{action_id}"},
                {"text": "✕ Reject & Escalate", "callback_data": f"reject:{action_id}"},
            ]
        ]
        # Telegram only accepts public https URLs in inline URL buttons
        if self.dashboard_url.startswith("https://"):
            rows.append([
                {"text": "↗ Open in Ward", "url": f"{self.dashboard_url}/incidents/{incident_id}"}
            ])
        return {"inline_keyboard": rows}

    def send_approval_request(
        self,
        incident_id: str,
        action_id: str,
        title: str,
        command: str,
        risk_level: str = "High",
        reason: str = "",
        target_chat_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Send a clean Ward approval card with inline [Approve & Execute] / [Reject & Escalate] buttons.
        Includes a 30s deduplication cooldown per incident+command to prevent flooding.
        """
        recipient_chat = target_chat_id or self.chat_id
        if not self.bot_token or not recipient_chat:
            print("[!] Telegram credentials missing; operating in simulation mode.")
            return {"simulated": True, "action_id": action_id, "status": "pending"}

        dispatch_key = f"{incident_id}:{command}"
        now = time.time()
        last_sent = self._recent_dispatches.get(dispatch_key, 0)
        if (now - last_sent) < 30:
            print(
                f"[!] Suppressing duplicate Telegram approval request for '{title}' "
                f"(Cooldown active: {int(30 - (now - last_sent))}s remaining)."
            )
            return {"sent": False, "suppressed": True, "reason": "cooldown_active"}

        self._recent_dispatches[dispatch_key] = now

        reason_line = f"\n<b>Reason:</b> {_esc(reason)}" if reason else ""
        message_text = (
            f"<b>WARD · APPROVAL REQUIRED</b>\n"
            f"━━━━━━━━━━━━━━━━━━\n"
            f"<b>{_esc(title, 'Incident Remediation')}</b>\n"
            f"ID <code>{_esc(_short_id(incident_id, 12))}</code>  ·  {_risk_badge(risk_level)}"
            f"{reason_line}\n\n"
            f"<b>Proposed Command</b>\n"
            f"<pre>{_esc(command)}</pre>\n"
            f"<i>Review the command before confirming. Execution is audited under your Telegram ID.</i>"
        )

        inline_keyboard = self._build_approval_keyboard(incident_id, action_id)
        endpoint = f"{self.api_url}/sendMessage"
        payload = {
            "chat_id": recipient_chat,
            "text": message_text,
            "parse_mode": "HTML",
            "reply_markup": json.dumps(inline_keyboard),
        }

        try:
            resp = requests.post(endpoint, json=payload, timeout=15)
            resp_json = resp.json()
            if resp.status_code == 200:
                msg_id = resp_json.get("result", {}).get("message_id")
                if msg_id:
                    try:
                        conn = self.get_connection()
                        cur = conn.cursor()
                        cur.execute(
                            """
                            UPDATE actions
                            SET metadata = COALESCE(metadata, '{}'::jsonb) || %s::jsonb
                            WHERE id = %s;
                            """,
                            (
                                json.dumps({"telegram_message_id": msg_id, "telegram_chat_id": str(recipient_chat)}),
                                action_id,
                            ),
                        )
                        conn.commit()
                        cur.close()
                        conn.close()
                    except Exception:
                        pass
                print(f"[OK] Telegram approval request sent to chat {recipient_chat} (Action ID: {action_id}).")
                return {"sent": True, "message_id": msg_id}
            else:
                print(f"[!] Telegram API error: {resp_json}")
                return {"sent": False, "error": resp_json}
        except Exception as e:
            print(f"[ERROR] Failed to send Telegram message: {e}")
            return {"sent": False, "error": str(e)}

    def sync_telegram_message_after_external_decision(
        self,
        action_id: str,
        is_approved: bool,
        operator_label: str = "Ward Console",
    ):
        """Update the original Telegram inline card and strip buttons after a Web/Email decision."""
        if not self.api_url:
            return
        try:
            conn = self.get_connection()
            cur = conn.cursor()
            cur.execute(
                """
                SELECT a.command, a.metadata, i.title, a.incident_id::text
                FROM actions a
                JOIN incidents i ON a.incident_id = i.id
                WHERE a.id = %s;
                """,
                (action_id,),
            )
            row = cur.fetchone()
            cur.close()
            conn.close()
            if not row or not isinstance(row[1], dict):
                return
            msg_id = row[1].get("telegram_message_id")
            chat_id = row[1].get("telegram_chat_id") or self.chat_id
            if not msg_id or not chat_id:
                return

            icon = "✅" if is_approved else "✕"
            decision_word = "APPROVED" if is_approved else "REJECTED"
            outcome = (
                "Execution dispatched."
                if is_approved
                else "Execution aborted · escalated to manual SRE review."
            )
            update_text = (
                f"{icon} <b>WARD · {decision_word}</b>\n"
                f"━━━━━━━━━━━━━━━━━━\n"
                f"<b>{_esc(row[2])}</b>\n"
                f"ID <code>{_esc(_short_id(row[3], 12))}</code>\n\n"
                f"<pre>{_esc(row[0])}</pre>\n"
                f"<b>By:</b> {_esc(operator_label)}\n"
                f"<b>Outcome:</b> {outcome}\n"
                f"<i>{_utc_now()}</i>"
            )
            requests.post(
                f"{self.api_url}/editMessageText",
                json={
                    "chat_id": chat_id,
                    "message_id": msg_id,
                    "text": update_text,
                    "parse_mode": "HTML",
                    "reply_markup": json.dumps({"inline_keyboard": []}),
                },
                timeout=5,
            )
        except Exception as e:
            print(f"[!] Could not sync Telegram message after external decision: {e}")

    def handle_callback(
        self,
        callback_data: str,
        user_id: str,
        user_name: str,
        message_id: Optional[int] = None,
        chat_id: Optional[str] = None,
    ) -> Tuple[bool, str, Optional[str]]:
        """
        Handle inline button callback from Telegram.
        callback_data format: "approve:<action_id>" or "reject:<action_id>"
        Returns: (success, status_msg, action_id)
        """
        if ":" not in callback_data:
            return False, "Invalid callback format", None

        decision, action_id = callback_data.split(":", 1)
        is_approved = decision.lower() == "approve"
        new_status = "approved" if is_approved else "rejected"
        operator = f"telegram:{user_name} (ID: {user_id})"

        conn = self.get_connection()
        cur = conn.cursor()

        cur.execute(
            """
            SELECT a.id::text, a.incident_id::text, a.command, a.approval_status, i.title
            FROM actions a
            JOIN incidents i ON a.incident_id = i.id
            WHERE a.id = %s;
            """,
            (action_id,),
        )
        action_row = cur.fetchone()

        if not action_row:
            cur.close()
            conn.close()
            return False, "Action not found in database", None

        current_status = action_row[3]
        if current_status in ["approved", "rejected", "auto_approved"]:
            cur.close()
            conn.close()
            return False, f"Action is already {current_status}", action_id

        incident_id = action_row[1]
        command = action_row[2]
        incident_title = action_row[4]

        cur.execute(
            """
            UPDATE actions
            SET approval_status = %s, approved_by = %s
            WHERE id = %s;
            """,
            (new_status, operator, action_id),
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
                f"Remediation command '{command}' was {new_status.upper()} by {operator}.",
                operator,
                Json({"action_id": action_id, "decision": new_status, "command": command}),
            ),
        )

        conn.commit()
        cur.close()
        conn.close()

        # Update original Telegram card in-place and remove inline keyboard
        if self.api_url and message_id and (chat_id or self.chat_id):
            icon = "✅" if is_approved else "✕"
            outcome = (
                "Executing command now… receipt follows."
                if is_approved
                else "Execution aborted · escalated to manual SRE review."
            )
            update_text = (
                f"{icon} <b>WARD · {new_status.upper()}</b>\n"
                f"━━━━━━━━━━━━━━━━━━\n"
                f"<b>{_esc(incident_title)}</b>\n"
                f"ID <code>{_esc(_short_id(incident_id, 12))}</code>\n\n"
                f"<pre>{_esc(command)}</pre>\n"
                f"<b>By:</b> @{_esc(user_name)}\n"
                f"<b>Outcome:</b> {outcome}\n"
                f"<i>{_utc_now()}</i>"
            )
            try:
                requests.post(
                    f"{self.api_url}/editMessageText",
                    json={
                        "chat_id": chat_id or self.chat_id,
                        "message_id": message_id,
                        "text": update_text,
                        "parse_mode": "HTML",
                        "reply_markup": json.dumps({"inline_keyboard": []}),
                    },
                    timeout=5,
                )
            except Exception as e:
                print(f"[!] Could not update Telegram message: {e}")

        return True, f"Action {action_id} successfully marked as {new_status}", action_id

    def get_action_context(self, action_id: str) -> Optional[Dict[str, Any]]:
        """Fetch action + parent incident context for WS broadcasts and notifications."""
        conn = self.get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT a.id::text, a.incident_id::text, a.command, a.command_type,
                   a.approval_status, a.approved_by, i.title, i.severity
            FROM actions a
            JOIN incidents i ON a.incident_id = i.id
            WHERE a.id = %s;
            """,
            (action_id,),
        )
        row = cur.fetchone()
        cur.close()
        conn.close()
        if not row:
            return None
        return {
            "action_id": row[0],
            "incident_id": row[1],
            "command": row[2],
            "command_type": row[3],
            "approval_status": row[4],
            "approved_by": row[5],
            "title": row[6],
            "severity": row[7],
        }

    def expire_approval_request(
        self,
        action_id: str,
        reason: str = "Approval window expired (5 min timeout)",
        message_id: Optional[int] = None,
        chat_id: Optional[str] = None,
    ) -> Tuple[bool, str]:
        """Mark a pending approval request as EXPIRED after timeout and route to escalation."""
        conn = self.get_connection()
        cur = conn.cursor()

        cur.execute(
            """
            SELECT a.id::text, a.incident_id::text, a.command, a.approval_status, i.title
            FROM actions a
            JOIN incidents i ON a.incident_id = i.id
            WHERE a.id = %s;
            """,
            (action_id,),
        )
        row = cur.fetchone()
        if not row:
            cur.close()
            conn.close()
            return False, "Action not found"

        current_status = row[3]
        if current_status != "pending":
            cur.close()
            conn.close()
            return False, f"Action is already {current_status}"

        incident_id = row[1]
        command = row[2]
        title = row[4]

        cur.execute("UPDATE actions SET approval_status = 'expired' WHERE id = %s;", (action_id,))
        cur.execute(
            "UPDATE incidents SET status = 'escalated', updated_at = CURRENT_TIMESTAMP WHERE id = %s;",
            (incident_id,),
        )
        cur.execute(
            """
            INSERT INTO timeline (incident_id, event_type, description, actor, metadata)
            VALUES (%s, 'approval_timeout_expired', %s, 'telegram-gate-timer', %s);
            """,
            (
                incident_id,
                f"Remediation approval for '{command}' EXPIRED without operator response. Escalated to secondary on-call.",
                Json({"action_id": action_id, "reason": reason, "command": command}),
            ),
        )

        conn.commit()
        cur.close()
        conn.close()

        if self.api_url and message_id and (chat_id or self.chat_id):
            expired_text = (
                f"⏰ <b>WARD · APPROVAL EXPIRED</b>\n"
                f"━━━━━━━━━━━━━━━━━━\n"
                f"<b>{_esc(title)}</b>\n"
                f"ID <code>{_esc(_short_id(incident_id, 12))}</code>\n\n"
                f"<pre>{_esc(command)}</pre>\n"
                f"<b>Reason:</b> {_esc(reason)}\n"
                f"<i>Execution aborted · routed to secondary escalation.</i>"
            )
            try:
                requests.post(
                    f"{self.api_url}/editMessageText",
                    json={
                        "chat_id": chat_id or self.chat_id,
                        "message_id": message_id,
                        "text": expired_text,
                        "parse_mode": "HTML",
                        "reply_markup": json.dumps({"inline_keyboard": []}),
                    },
                    timeout=5,
                )
            except Exception:
                pass

        return True, f"Action {action_id} successfully marked as EXPIRED"

    def send_execution_receipt(
        self,
        incident_id: str,
        command: str,
        exit_code: int,
        stdout: str,
        stderr: str,
        duration_ms: int,
        target_chat_id: Optional[str] = None,
    ):
        """Send a clean execution receipt card with escaped terminal output back to Telegram."""
        recipient_chat = target_chat_id or self.chat_id
        if not self.bot_token or not recipient_chat:
            return

        status_label = "✅ SUCCEEDED" if exit_code == 0 else "✕ FAILED"
        output_snippet = (stdout or stderr or "No output returned").strip()[:1200]

        receipt_text = (
            f"<b>WARD · EXECUTION RECEIPT</b>\n"
            f"━━━━━━━━━━━━━━━━━━\n"
            f"<b>Status:</b> {status_label}\n"
            f"ID <code>{_esc(_short_id(incident_id, 12))}</code>  ·  Exit <code>{exit_code}</code>  ·  <code>{duration_ms}ms</code>\n\n"
            f"<b>Command</b>\n"
            f"<code>{_esc(command)}</code>\n\n"
            f"<b>Output</b>\n"
            f"<pre>{_esc(output_snippet)}</pre>"
        )

        try:
            requests.post(
                f"{self.api_url}/sendMessage",
                json={
                    "chat_id": recipient_chat,
                    "text": receipt_text,
                    "parse_mode": "HTML",
                },
                timeout=10,
            )
        except Exception as e:
            print(f"[!] Could not send execution receipt to Telegram: {e}")
