"""
Ward Telegram Interactive Bot Worker (@WardGateBot)
High-performance, mobile-first operator console & approval gate linked live to Ward.

Commands:
- /start, /help   — Command menu & quick-action buttons
- /status         — Live API, PostgreSQL, Gemini, & queue health
- /approvals      — Pending remediation approvals with inline Approve / Reject
- /incidents      — Active unresolved incidents
- /runbooks [q]   — List or search SOP runbooks (PostgreSQL or disk)
- /skills <query> — Live skills.sh search with trust badges
- /ask <question> — Ask Ward Agent (Gemini + live tool router)
"""

import html
import json
import os
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Set
import requests
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent.parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

load_dotenv(BASE_DIR / ".env")

from src.remediation.telegram_gate import TelegramApprovalGate, _esc, _short_id
from src.remediation.controller import RemediationController


BOT_COMMANDS = [
    {"command": "status", "description": "Live Ward, DB & queue health"},
    {"command": "approvals", "description": "Review pending remediation approvals"},
    {"command": "incidents", "description": "List active unresolved incidents"},
    {"command": "runbooks", "description": "Browse or search SOP runbooks"},
    {"command": "skills", "description": "Search live skills.sh catalog"},
    {"command": "ask", "description": "Ask Ward AI Agent"},
    {"command": "help", "description": "Show commands & quick actions"},
]


def _trust_icon(trust_level: str) -> str:
    if trust_level == "verified":
        return "✓"
    if trust_level == "caution":
        return "⚠"
    return "○"


class TelegramPollingBot:
    def __init__(self):
        self.bot_token = os.getenv("TELEGRAM_BOT_TOKEN")
        self.chat_id = os.getenv("TELEGRAM_CHAT_ID")
        if not self.bot_token:
            raise ValueError("TELEGRAM_BOT_TOKEN is not configured in .env")

        self.api_url = f"https://api.telegram.org/bot{self.bot_token}"
        self.gate = TelegramApprovalGate(bot_token=self.bot_token, chat_id=self.chat_id)
        self.controller = RemediationController(telegram_gate=self.gate)
        self.offset = 0
        self._processed_callbacks: Set[str] = set()
        self._processed_actions: Dict[str, str] = {}

    def _send_html(
        self,
        session: Any,
        chat_id: Any,
        text: str,
        reply_markup: Optional[Dict[str, Any]] = None,
    ) -> None:
        payload: Dict[str, Any] = {
            "chat_id": chat_id,
            "text": text,
            "parse_mode": "HTML",
            "disable_web_page_preview": True,
        }
        if reply_markup is not None:
            payload["reply_markup"] = json.dumps(reply_markup)
        try:
            session.post(f"{self.api_url}/sendMessage", json=payload, timeout=10)
        except Exception as e:
            print(f"[!] Telegram sendMessage error: {e}", flush=True)

    def _register_bot_commands(self) -> None:
        try:
            resp = requests.post(
                f"{self.api_url}/setMyCommands",
                json={"commands": BOT_COMMANDS},
                timeout=5,
            )
            if resp.status_code == 200 and resp.json().get("ok"):
                print("[OK] Registered @WardGateBot command menu.", flush=True)
        except Exception as e:
            print(f"[!] Could not register Telegram commands: {e}", flush=True)

    def flush_stale_updates(self):
        """Acknowledge all pending historical updates on startup so they don't replay."""
        try:
            allowed = json.dumps(["callback_query", "message"])
            resp = requests.get(
                f"{self.api_url}/getUpdates",
                params={"offset": -1, "allowed_updates": allowed},
                timeout=5,
            ).json()
            if resp.get("ok") and resp.get("result"):
                latest_id = resp["result"][-1]["update_id"]
                self.offset = latest_id + 1
                requests.get(
                    f"{self.api_url}/getUpdates",
                    params={"offset": self.offset, "allowed_updates": allowed},
                    timeout=5,
                )
                print(f"[OK] Flushed stale Telegram updates up to offset {self.offset}.", flush=True)
        except Exception as e:
            print(f"[!] Warning during update flush: {e}", flush=True)

    def start_polling(self, single_pass: bool = False, timeout: int = 2):
        """Continuously poll Telegram for callback queries and commands."""
        print("[*] Starting Ward Telegram Bot (@WardGateBot)...", flush=True)
        print(f"[*] Listening for approval callbacks for Chat ID: {self.chat_id}", flush=True)

        me_resp = requests.get(f"{self.api_url}/getMe", timeout=5).json()
        if not me_resp.get("ok"):
            print(f"[ERROR] Failed to authenticate with Telegram: {me_resp}", flush=True)
            return

        print(f"[OK] Authenticated as @{me_resp['result']['username']} (ID: {me_resp['result']['id']})", flush=True)
        try:
            requests.post(f"{self.api_url}/deleteWebhook", json={"drop_pending_updates": False}, timeout=5)
        except Exception:
            pass
        self._register_bot_commands()
        self.flush_stale_updates()
        print("[*] Ready to process commands & approvals in real-time. (Press CTRL+C to stop)\n", flush=True)

        session = requests.Session()
        allowed_updates_param = json.dumps(["callback_query", "message"])

        while True:
            try:
                resp = session.get(
                    f"{self.api_url}/getUpdates",
                    params={
                        "offset": self.offset,
                        "timeout": timeout,
                        "allowed_updates": allowed_updates_param,
                    },
                    timeout=timeout + 3,
                )
                data = resp.json()

                if data.get("ok"):
                    for update in data.get("result", []):
                        self.offset = update["update_id"] + 1
                        self.process_update(update, session)
                else:
                    err_code = data.get("error_code")
                    err_desc = data.get("description", "Unknown Telegram API error")
                    print(f"[!] Telegram getUpdates error ({err_code}): {err_desc}", flush=True)
                    time.sleep(2)

                if single_pass:
                    break

            except KeyboardInterrupt:
                print("\n[*] Telegram bot polling stopped.", flush=True)
                break
            except Exception as e:
                print(f"[!] Polling network glitch (recovering): {e}", flush=True)
                time.sleep(1)

    # ------------------------------------------------------------------
    # Card Builders (Live Platform Data Only — Zero Mock Fallbacks)
    # ------------------------------------------------------------------

    def _menu_keyboard(self) -> Dict[str, Any]:
        return {
            "inline_keyboard": [
                [
                    {"text": "● Status", "callback_data": "nav:status"},
                    {"text": "✓ Approvals", "callback_data": "nav:approvals"},
                ],
                [
                    {"text": "▲ Incidents", "callback_data": "nav:incidents"},
                    {"text": "▤ Runbooks", "callback_data": "nav:runbooks"},
                ],
            ]
        }

    def _build_welcome_card(self, user_name: str) -> tuple[str, Dict[str, Any]]:
        text = (
            f"<b>WARD · OPS GATE</b>\n"
            f"━━━━━━━━━━━━━━━━━━\n"
            f"Hi {_esc(user_name, 'Operator')}. Connected to <b>Ward</b>.\n\n"
            f"Use this chat to approve high-risk commands, check live status, "
            f"browse SOP runbooks, and query the Ward agent.\n\n"
            f"<b>Commands</b>\n"
            f"<code>/status</code> · Live API, DB &amp; queue health\n"
            f"<code>/approvals</code> · Pending approvals queue\n"
            f"<code>/incidents</code> · Active incidents\n"
            f"<code>/runbooks [q]</code> · Search SOP runbooks\n"
            f"<code>/skills &lt;q&gt;</code> · Live skills.sh search\n"
            f"<code>/ask &lt;q&gt;</code> · Ask Ward AI Agent"
        )
        return text, self._menu_keyboard()

    def _build_status_card(self) -> tuple[str, Dict[str, Any]]:
        from src.triage import ward_routes

        model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
        db_ok = False
        db_err = ""
        open_incidents = 0
        pending_approvals = 0

        try:
            conn = self.gate.get_connection()
            cur = conn.cursor()
            cur.execute(
                "SELECT COUNT(*) FROM incidents WHERE status IN ('open', 'investigating', 'mitigating', 'escalated');"
            )
            open_incidents = int((cur.fetchone() or [0])[0] or 0)
            cur.execute("SELECT COUNT(*) FROM actions WHERE approval_status = 'pending';")
            pending_approvals = int((cur.fetchone() or [0])[0] or 0)
            cur.close()
            conn.close()
            db_ok = True
        except Exception as exc:
            db_err = str(exc).strip().splitlines()[0][:140]

        rb_data = ward_routes._fetch_runbooks_data()
        rb_count = rb_data.get("count", 0)
        rb_src = rb_data.get("source", "disk")

        db_line = "🟢 <b>Connected</b>" if db_ok else f"🟡 <b>Unreachable</b>\n<i>{_esc(db_err)}</i>"
        counts_block = (
            f"\n<b>Active Incidents:</b> <code>{open_incidents}</code>\n"
            f"<b>Pending Approvals:</b> <code>{pending_approvals}</code>"
            if db_ok
            else "\n<b>Active Incidents:</b> <code>—</code>\n<b>Pending Approvals:</b> <code>—</code>"
        )
        text = (
            f"<b>WARD · SYSTEM STATUS</b>\n"
            f"━━━━━━━━━━━━━━━━━━\n"
            f"<b>Bot Gate:</b> 🟢 <b>Online</b> (<code>@WardGateBot</code>)\n"
            f"<b>Database:</b> {db_line}\n"
            f"<b>Model:</b> <code>{_esc(model)}</code>\n"
            f"<b>Runbooks:</b> <code>{rb_count}</code> SOPs (<code>{_esc(rb_src)}</code>)"
            f"{counts_block}"
        )
        return text, self._menu_keyboard()

    def _build_approvals_cards(self) -> List[tuple[str, Optional[Dict[str, Any]]]]:
        from src.triage import ward_routes

        data = ward_routes._fetch_approvals_data(status_filter="pending")
        if data.get("source") == "offline":
            err = str(data.get("error") or "PostgreSQL unreachable").splitlines()[0][:160]
            return [(
                f"<b>WARD · APPROVALS</b>\n"
                f"━━━━━━━━━━━━━━━━━━\n"
                f"🟡 Database unreachable — cannot load queue.\n"
                f"<i>{_esc(err)}</i>",
                self._menu_keyboard(),
            )]

        items = data.get("items") or []
        if not items:
            return [(
                f"<b>WARD · APPROVALS</b>\n"
                f"━━━━━━━━━━━━━━━━━━\n"
                f"🟢 Queue is clear — <b>0</b> pending approvals.",
                self._menu_keyboard(),
            )]

        cards: List[tuple[str, Optional[Dict[str, Any]]]] = []
        for item in items[:5]:
            aid = item["id"]
            iid = item["incident_id"]
            sev = str(item.get("severity") or "HIGH").upper()
            text = (
                f"<b>WARD · PENDING APPROVAL</b>\n"
                f"━━━━━━━━━━━━━━━━━━\n"
                f"<b>{_esc(item.get('incident_title'))}</b>\n"
                f"ID <code>{_esc(_short_id(iid, 12))}</code>  ·  <code>{_esc(item.get('service'))}</code>  ·  {_esc(sev)}\n\n"
                f"<pre>{_esc(item.get('command'))}</pre>"
            )
            kb = self.gate._build_approval_keyboard(iid, aid)
            cards.append((text, kb))
        return cards

    def _build_incidents_card(self) -> tuple[str, Dict[str, Any]]:
        try:
            conn = self.gate.get_connection()
            cur = conn.cursor()
            cur.execute(
                """
                SELECT id::text, title, severity, status
                FROM incidents
                WHERE status IN ('open', 'investigating', 'mitigating', 'escalated')
                ORDER BY created_at DESC
                LIMIT 6;
                """
            )
            rows = cur.fetchall() or []
            cur.close()
            conn.close()
        except Exception as exc:
            err = str(exc).strip().splitlines()[0][:160]
            return (
                f"<b>WARD · INCIDENTS</b>\n"
                f"━━━━━━━━━━━━━━━━━━\n"
                f"🟡 Database unreachable.\n<i>{_esc(err)}</i>",
                self._menu_keyboard(),
            )

        if not rows:
            return (
                f"<b>WARD · INCIDENTS</b>\n"
                f"━━━━━━━━━━━━━━━━━━\n"
                f"🟢 No active unresolved incidents.",
                self._menu_keyboard(),
            )

        lines = []
        for r_id, r_title, r_sev, r_status in rows:
            sev_up = str(r_sev or "HIGH").upper()
            icon = "🔴" if sev_up == "CRITICAL" else ("🟡" if sev_up == "HIGH" else "⚪")
            lines.append(
                f"{icon} <b>{_esc(r_title)}</b>\n"
                f"    <code>{_esc(_short_id(r_id, 10))}</code> · {_esc(sev_up)} · {_esc(str(r_status).upper())}"
            )
        text = (
            f"<b>WARD · ACTIVE INCIDENTS ({len(rows)})</b>\n"
            f"━━━━━━━━━━━━━━━━━━\n"
            + "\n\n".join(lines)
        )
        return text, self._menu_keyboard()

    def _build_runbooks_card(self, query: str) -> tuple[str, Dict[str, Any]]:
        from src.triage import ward_routes

        clean_q = query.strip()
        if clean_q:
            res = ward_routes._search_runbooks_internal(query=clean_q, limit=4, threshold=0.45)
            matches = res.get("results") or []
            if not matches:
                return (
                    f"<b>WARD · RUNBOOKS</b>\n"
                    f"━━━━━━━━━━━━━━━━━━\n"
                    f"No matches for <code>{_esc(clean_q)}</code>.",
                    self._menu_keyboard(),
                )
            lines = [
                f"• <b>{_esc(m['title'])}</b> ({round(float(m['similarity_score']) * 100)}%)\n"
                f"  <code>{_esc(m['source_file'])}</code>"
                for m in matches
            ]
            return (
                f"<b>WARD · RUNBOOK MATCHES ({len(matches)})</b>\n"
                f"━━━━━━━━━━━━━━━━━━\n"
                + "\n\n".join(lines),
                self._menu_keyboard(),
            )

        rb = ward_routes._fetch_runbooks_data()
        items = rb.get("items") or []
        if not items:
            return (
                f"<b>WARD · RUNBOOKS</b>\n"
                f"━━━━━━━━━━━━━━━━━━\n"
                f"No runbooks indexed.",
                self._menu_keyboard(),
            )
        lines = [
            f"• <code>{_esc(it['sop_code'])}</code> <b>{_esc(it['title'])}</b>\n"
            f"  <code>{_esc(it['source_file'])}</code> · {len(it.get('commands') or [])} cmd"
            for it in items[:6]
        ]
        return (
            f"<b>WARD · RUNBOOKS ({len(items)})</b>\n"
            f"━━━━━━━━━━━━━━━━━━\n"
            f"<i>Source: {_esc(rb.get('source', 'disk'))}</i>\n\n"
            + "\n\n".join(lines)
            + "\n\n<i>Search with:</i> <code>/runbooks memory leak</code>",
            self._menu_keyboard(),
        )

    def _build_skills_card(self, query: str) -> tuple[str, Dict[str, Any]]:
        from src.triage import ward_routes

        clean_q = query.strip()
        res = ward_routes.search_skills_catalog(q=clean_q, limit=5)
        if res.get("catalog_source") == "unavailable":
            return (
                f"<b>WARD · SKILLS.SH</b>\n"
                f"━━━━━━━━━━━━━━━━━━\n"
                f"🟡 Live skills.sh catalog unavailable.\n"
                f"<i>{_esc(res.get('error', 'Network error'))}</i>",
                self._menu_keyboard(),
            )

        skills = res.get("skills") or []
        if not skills:
            return (
                f"<b>WARD · SKILLS.SH</b>\n"
                f"━━━━━━━━━━━━━━━━━━\n"
                f"No live skills found for <code>{_esc(clean_q or 'featured')}</code>.",
                self._menu_keyboard(),
            )

        lines = []
        for s in skills:
            installs = f"{int(s.get('installs') or 0):,}"
            url = html.escape(str(s.get("url") or "https://skills.sh"), quote=True)
            lines.append(
                f"{_trust_icon(s.get('trust_level', 'community'))} "
                f"<a href=\"{url}\"><b>{_esc(s.get('name'))}</b></a>\n"
                f"  <code>{_esc(s.get('owner'))}/{_esc(s.get('repo'))}</code> · {installs} installs"
            )
        header = f"WARD · SKILLS.SH ({_esc(clean_q)})" if clean_q else "WARD · SKILLS.SH (LIVE)"
        return (
            f"<b>{header}</b>\n"
            f"━━━━━━━━━━━━━━━━━━\n"
            + "\n\n".join(lines),
            self._menu_keyboard(),
        )

    def _build_agent_reply_card(self, prompt: str) -> tuple[str, Dict[str, Any]]:
        from src.triage import ward_routes

        req = ward_routes.AgentChatRequest(
            messages=[ward_routes.ChatMessageItem(role="user", content=prompt)]
        )
        res = ward_routes.ward_agent_chat(req)
        parts = res.get("parts") or []
        mode = res.get("mode", "tool-router")
        summary_text = ""
        for p in parts:
            if p.get("type") == "text":
                summary_text = p.get("text", "")
                break
        if not summary_text:
            summary_text = "Query completed."

        badge = "Gemini SRE" if mode == "gemini" else "Live tool router"
        return (
            f"<b>WARD · AGENT</b>  <i>({_esc(badge)})</i>\n"
            f"━━━━━━━━━━━━━━━━━━\n"
            f"{_esc(summary_text)}",
            self._menu_keyboard(),
        )

    # ------------------------------------------------------------------
    # Update Dispatcher
    # ------------------------------------------------------------------

    def process_update(self, update: dict, session: Optional[requests.Session] = None):
        """Process a single Telegram update (callbacks & commands)."""
        req_session = session or requests

        # 1. Handle Callback Query (Button Press)
        if "callback_query" in update:
            cb = update["callback_query"]
            cb_id = cb["id"]
            cb_data = cb.get("data", "")
            from_user = cb.get("from", {})
            user_id = str(from_user.get("id", ""))
            user_name = from_user.get("username") or from_user.get("first_name", "Operator")
            msg = cb.get("message", {})
            msg_id = msg.get("message_id")
            chat_id = str(msg.get("chat", {}).get("id", self.chat_id))

            if cb_id in self._processed_callbacks:
                return
            self._processed_callbacks.add(cb_id)

            # Navigation quick-action buttons (non-destructive)
            if cb_data.startswith("nav:"):
                route = cb_data.split(":", 1)[1]
                try:
                    req_session.post(
                        f"{self.api_url}/answerCallbackQuery",
                        json={"callback_query_id": cb_id, "text": f"Loading {route}…"},
                        timeout=3,
                    )
                except Exception:
                    pass
                if route == "status":
                    text, kb = self._build_status_card()
                    self._send_html(req_session, chat_id, text, kb)
                elif route == "approvals":
                    for text, kb in self._build_approvals_cards():
                        self._send_html(req_session, chat_id, text, kb)
                elif route == "incidents":
                    text, kb = self._build_incidents_card()
                    self._send_html(req_session, chat_id, text, kb)
                elif route == "runbooks":
                    text, kb = self._build_runbooks_card("")
                    self._send_html(req_session, chat_id, text, kb)
                return

            # Approval / Rejection decision buttons
            decision = "approve" if cb_data.startswith("approve") else "reject"
            action_id = cb_data.split(":", 1)[1] if ":" in cb_data else None

            decision_text = "✅ APPROVAL CONFIRMED" if decision == "approve" else "✕ REJECTION CONFIRMED"
            try:
                req_session.post(
                    f"{self.api_url}/answerCallbackQuery",
                    json={
                        "callback_query_id": cb_id,
                        "text": decision_text,
                        "show_alert": False,
                        "cache_time": 300,
                    },
                    timeout=3,
                )
            except Exception:
                pass

            if action_id and action_id in self._processed_actions:
                print(
                    f"[INFO] Action {action_id} already marked as {self._processed_actions[action_id]}. Ignoring duplicate click.",
                    flush=True,
                )
                return

            print(f"\n[EVENT] Button Clicked: '{cb_data}' by @{user_name} (Chat: {chat_id})", flush=True)

            success, status_msg, acted_id = self.gate.handle_callback(
                callback_data=cb_data,
                user_id=user_id,
                user_name=user_name,
                message_id=msg_id,
                chat_id=chat_id,
            )
            print(f"[OK] State Transition: {status_msg}", flush=True)

            if acted_id:
                self._processed_actions[acted_id] = "approved" if decision == "approve" else "rejected"

            action_ctx = self.gate.get_action_context(acted_id) if acted_id else None
            incident_id = action_ctx.get("incident_id") if action_ctx else None

            if success and acted_id and decision == "approve":
                try:
                    from src.triage.events_ws import ws_manager
                    ws_manager.broadcast_sync({
                        "event_type": "REMEDIATION_EXECUTING",
                        "type": "REMEDIATION_EXECUTING",
                        "incident_id": incident_id,
                        "action_id": acted_id,
                        "step_index": 4,
                        "stage": "EXECUTE",
                        "user_name": user_name,
                    })
                except Exception as e:
                    print(f"[!] WebSocket broadcast notice: {e}")

                print(f"[*] Executing approved remediation command for Action {acted_id}...", flush=True)
                receipt = self.controller.execute_approved_action(acted_id, dry_run=False)
                safe_stdout = (receipt.stdout or "").encode("ascii", errors="replace").decode("ascii")
                print(f"[OK] Execution Finished: Code={receipt.exit_code}, Duration={receipt.duration_ms}ms", flush=True)
                print(f"     Output: {safe_stdout}", flush=True)

            elif success and acted_id and decision == "reject":
                print(f"[!] Remediation Action {acted_id} was REJECTED by @{user_name}.", flush=True)
                try:
                    from src.triage.events_ws import ws_manager
                    ws_manager.broadcast_sync({
                        "event_type": "INCIDENT_REJECTED",
                        "type": "INCIDENT_REJECTED",
                        "incident_id": incident_id,
                        "action_id": acted_id,
                        "command": action_ctx.get("command") if action_ctx else None,
                        "user_name": user_name,
                        "status": "rejected",
                    })
                except Exception as e:
                    print(f"[!] WebSocket rejection broadcast notice: {e}")

                try:
                    from src.verification.email_notifier import EmailNotifier
                    EmailNotifier().send_escalation_alert(
                        incident_id=incident_id or acted_id,
                        title=(action_ctx or {}).get("title") or "Remediation Rejected",
                        reason=f"Operator @{user_name} rejected proposed remediation in Telegram.",
                        failure_details=(
                            f"Aborted command: {(action_ctx or {}).get('command') or 'N/A'}. "
                            "Incident escalated for manual intervention."
                        ),
                    )
                except Exception as email_err:
                    print(f"[!] Rejection escalation email notice: {email_err}")

        # 2. Handle Slash Commands & Messages
        elif "message" in update:
            msg = update["message"]
            raw_text = (msg.get("text") or "").strip()
            if not raw_text:
                return
            chat_id = msg.get("chat", {}).get("id")
            user_name = msg.get("from", {}).get("first_name", "Operator")

            parts = raw_text.split(maxsplit=1)
            cmd = parts[0].split("@", 1)[0].lower()
            arg = parts[1].strip() if len(parts) > 1 else ""

            if cmd in ("/start", "/help"):
                text, kb = self._build_welcome_card(user_name)
                self._send_html(req_session, chat_id, text, kb)
            elif cmd == "/status":
                text, kb = self._build_status_card()
                self._send_html(req_session, chat_id, text, kb)
            elif cmd == "/approvals":
                for text, kb in self._build_approvals_cards():
                    self._send_html(req_session, chat_id, text, kb)
            elif cmd == "/incidents":
                text, kb = self._build_incidents_card()
                self._send_html(req_session, chat_id, text, kb)
            elif cmd == "/runbooks":
                text, kb = self._build_runbooks_card(arg)
                self._send_html(req_session, chat_id, text, kb)
            elif cmd == "/skills":
                text, kb = self._build_skills_card(arg)
                self._send_html(req_session, chat_id, text, kb)
            elif cmd == "/ask":
                if not arg:
                    self._send_html(
                        req_session,
                        chat_id,
                        "<i>Usage:</i> <code>/ask &lt;question&gt;</code>\nExample: <code>/ask check runbooks for OOM</code>",
                    )
                else:
                    text, kb = self._build_agent_reply_card(arg)
                    self._send_html(req_session, chat_id, text, kb)


def main():
    bot = TelegramPollingBot()
    bot.start_polling()


if __name__ == "__main__":
    main()
