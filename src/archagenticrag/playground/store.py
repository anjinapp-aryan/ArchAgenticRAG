"""Durable SQLite persistence for Phase 11.1 approvals, revocations, and security audit logs.

Uses Python stdlib ``sqlite3`` in WAL mode with ``BEGIN IMMEDIATE`` transactions so
approval verification/consumption and audit persistence are atomic and survive
process restarts without introducing external database dependencies.

Note: In ephemeral container deployments (e.g., Render Free without a mounted disk),
data stored in ``/tmp`` does not survive container replacement; attach a persistent
volume or hosted SQL database when cross-deploy durability is required.
"""

from __future__ import annotations

from enum import StrEnum
import hashlib
import hmac
import json
import logging
import os
from pathlib import Path
import sqlite3
import tempfile
import threading
import time
from typing import Any
import uuid

from archagenticrag.playground.providers import redact_secrets

_LOGGER = logging.getLogger("archagenticrag.playground.store")
_REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_STATE_DB_PATH = _REPO_ROOT / ".cache" / "rag_playground" / "playground_state.db"


class ExecutionStatus(StrEnum):
    """Atomic Phase 11.2 execution lifecycle states."""

    CREATED = "CREATED"
    AUTHORIZATION_PENDING = "AUTHORIZATION_PENDING"
    APPROVAL_PENDING = "APPROVAL_PENDING"
    RUNNING = "RUNNING"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"
    TIMED_OUT = "TIMED_OUT"


TERMINAL_EXECUTION_STATUSES: frozenset[ExecutionStatus] = frozenset(
    {
        ExecutionStatus.COMPLETED,
        ExecutionStatus.FAILED,
        ExecutionStatus.CANCELLED,
        ExecutionStatus.TIMED_OUT,
    }
)

LEGAL_LIFECYCLE_TRANSITIONS: dict[ExecutionStatus, frozenset[ExecutionStatus]] = {
    ExecutionStatus.CREATED: frozenset(
        {
            ExecutionStatus.AUTHORIZATION_PENDING,
            ExecutionStatus.APPROVAL_PENDING,
            ExecutionStatus.RUNNING,
            ExecutionStatus.CANCELLED,
            ExecutionStatus.FAILED,
        }
    ),
    ExecutionStatus.AUTHORIZATION_PENDING: frozenset(
        {
            ExecutionStatus.APPROVAL_PENDING,
            ExecutionStatus.RUNNING,
            ExecutionStatus.FAILED,
            ExecutionStatus.CANCELLED,
            ExecutionStatus.TIMED_OUT,
        }
    ),
    ExecutionStatus.APPROVAL_PENDING: frozenset(
        {
            ExecutionStatus.AUTHORIZATION_PENDING,
            ExecutionStatus.RUNNING,
            ExecutionStatus.FAILED,
            ExecutionStatus.CANCELLED,
            ExecutionStatus.TIMED_OUT,
        }
    ),
    ExecutionStatus.RUNNING: frozenset(
        {
            ExecutionStatus.COMPLETED,
            ExecutionStatus.FAILED,
            ExecutionStatus.CANCELLED,
            ExecutionStatus.TIMED_OUT,
        }
    ),
    ExecutionStatus.COMPLETED: frozenset(),
    ExecutionStatus.FAILED: frozenset(),
    ExecutionStatus.CANCELLED: frozenset(),
    ExecutionStatus.TIMED_OUT: frozenset(),
}


class IllegalLifecycleTransitionError(RuntimeError):
    """Raised when an execution lifecycle transition violates LEGAL_LIFECYCLE_TRANSITIONS."""


class VersionConflictError(RuntimeError):
    """Raised when an optimistic version check fails during SQLite state update."""


_TERMINAL_EXECUTION_STATUS_VALUES = frozenset(
    {
        ExecutionStatus.COMPLETED.value,
        ExecutionStatus.FAILED.value,
        ExecutionStatus.CANCELLED.value,
        ExecutionStatus.TIMED_OUT.value,
    }
)
_TERMINAL_DELEGATION_STATUS_VALUES = frozenset(
    {"COMPLETED", "FAILED", "CANCELLED", "TIMED_OUT"}
)
_TOOL_RESUME_OPS = frozenset({"playground.tool_execute", "playground.tool_stream"})
_AGENT_RESUME_OPS = frozenset({"playground.agents_run", "playground.agents_stream"})


def _can_resume_same_operation_group(existing_op: str, incoming_op: str) -> bool:
    return (
        (existing_op in _TOOL_RESUME_OPS and incoming_op in _TOOL_RESUME_OPS)
        or (existing_op in _AGENT_RESUME_OPS and incoming_op in _AGENT_RESUME_OPS)
    )


def canonical_request_digest(payload: Any) -> str:
    """Return a canonical SHA-256 hex digest for idempotency request matching."""
    canonical = json.dumps(
        payload,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        default=str,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def get_state_db_path() -> Path:
    """Resolve durable state DB location from ``PLAYGROUND_CACHE_DIR`` with safe fallback."""
    env_dir = os.environ.get("PLAYGROUND_CACHE_DIR", "").strip()
    candidate = (Path(env_dir) / "playground_state.db") if env_dir else DEFAULT_STATE_DB_PATH
    try:
        candidate.parent.mkdir(parents=True, exist_ok=True)
        probe = candidate.parent / f".write_probe_{os.getpid()}_{threading.get_ident()}"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink(missing_ok=True)
        return candidate
    except OSError as exc:
        _LOGGER.warning("State DB dir %s unavailable (%s); using temp fallback.", candidate.parent, exc)
        fallback_dir = Path(tempfile.gettempdir()) / "archagenticrag_playground"
        fallback_dir.mkdir(parents=True, exist_ok=True)
        return fallback_dir / "playground_state.db"


class PlaygroundStateStore:
    """Thread-safe SQLite store for bound approvals, revocations, and audit events."""

    def __init__(self, db_path: str | Path | None = None) -> None:
        self._lock = threading.RLock()
        if db_path is None:
            resolved = get_state_db_path()
            self._db_target = str(resolved)
        elif str(db_path) == ":memory:":
            self._db_target = ":memory:"
        else:
            p = Path(db_path)
            p.parent.mkdir(parents=True, exist_ok=True)
            self._db_target = str(p)

        self._conn = sqlite3.connect(
            self._db_target,
            check_same_thread=False,
            isolation_level=None,
            timeout=10.0,
        )
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock:
            if self._db_target != ":memory:":
                self._conn.execute("PRAGMA journal_mode=WAL")
            self._conn.execute("PRAGMA foreign_keys=ON")
            self._conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS approvals (
                    approval_id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    session_id TEXT NOT NULL,
                    execution_id TEXT NOT NULL,
                    tool_id TEXT NOT NULL,
                    args_digest TEXT NOT NULL,
                    policy_version TEXT NOT NULL,
                    status TEXT NOT NULL,
                    expires_at REAL NOT NULL,
                    created_at REAL NOT NULL,
                    decided_at REAL,
                    decided_by TEXT,
                    reason TEXT
                );
                CREATE INDEX IF NOT EXISTS idx_approvals_lookup
                    ON approvals (user_id, session_id, execution_id, tool_id, args_digest, status);

                CREATE TABLE IF NOT EXISTS revocations (
                    revocation_id TEXT PRIMARY KEY,
                    subject_type TEXT NOT NULL,
                    subject_id TEXT NOT NULL,
                    permission TEXT NOT NULL,
                    revoked_at REAL NOT NULL,
                    revoked_by TEXT NOT NULL,
                    reason TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_revocations_subject
                    ON revocations (subject_type, subject_id, permission);

                CREATE TABLE IF NOT EXISTS audit_log (
                    event_id TEXT PRIMARY KEY,
                    timestamp REAL NOT NULL,
                    execution_id TEXT NOT NULL,
                    user_id TEXT NOT NULL,
                    session_id TEXT NOT NULL,
                    agent_id TEXT NOT NULL,
                    tool_id TEXT NOT NULL,
                    action TEXT NOT NULL,
                    decision TEXT NOT NULL,
                    args_digest TEXT,
                    policy_version TEXT,
                    detail TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_audit_execution
                    ON audit_log (execution_id, timestamp);

                CREATE TABLE IF NOT EXISTS execution_records (
                    execution_id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    session_id TEXT NOT NULL,
                    operation TEXT NOT NULL,
                    status TEXT NOT NULL,
                    request_digest TEXT NOT NULL,
                    result_json TEXT,
                    error_code TEXT,
                    error_detail TEXT,
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_execution_user
                    ON execution_records (user_id, created_at);

                CREATE TABLE IF NOT EXISTS idempotency_records (
                    user_id TEXT NOT NULL,
                    operation TEXT NOT NULL,
                    idempotency_key TEXT NOT NULL,
                    request_digest TEXT NOT NULL,
                    execution_id TEXT NOT NULL,
                    status TEXT NOT NULL,
                    retryable INTEGER NOT NULL DEFAULT 0,
                    response_status INTEGER,
                    response_json TEXT,
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL,
                    expires_at REAL NOT NULL,
                    PRIMARY KEY (user_id, operation, idempotency_key)
                );
                CREATE INDEX IF NOT EXISTS idx_idempotency_expires
                    ON idempotency_records (expires_at);

                CREATE TABLE IF NOT EXISTS multi_agent_executions (
                    execution_id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL,
                    session_id TEXT NOT NULL,
                    status TEXT NOT NULL,
                    coordinator_agent_id TEXT NOT NULL,
                    request_digest TEXT NOT NULL,
                    budget_json TEXT NOT NULL,
                    plan_json TEXT NOT NULL,
                    ownership_json TEXT NOT NULL,
                    result_json TEXT,
                    error_code TEXT,
                    error_detail TEXT,
                    version INTEGER NOT NULL DEFAULT 1,
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_multi_agent_user
                    ON multi_agent_executions (user_id, created_at);

                CREATE TABLE IF NOT EXISTS delegation_records (
                    execution_id TEXT NOT NULL,
                    task_id TEXT NOT NULL,
                    parent_task_id TEXT,
                    depth INTEGER NOT NULL,
                    agent_id TEXT NOT NULL,
                    agent_type TEXT NOT NULL,
                    status TEXT NOT NULL,
                    input_digest TEXT NOT NULL,
                    scoped_context_json TEXT NOT NULL,
                    result_json TEXT,
                    approval_id TEXT,
                    error_code TEXT,
                    error_detail TEXT,
                    retry_count INTEGER NOT NULL DEFAULT 0,
                    version INTEGER NOT NULL DEFAULT 1,
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL,
                    PRIMARY KEY (execution_id, task_id)
                );
                CREATE INDEX IF NOT EXISTS idx_delegation_parent
                    ON delegation_records (execution_id, parent_task_id);
                """
            )

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    # ── Approvals ─────────────────────────────────────────────────────────────

    def create_or_get_pending_approval(
        self,
        *,
        user_id: str,
        session_id: str,
        execution_id: str,
        tool_id: str,
        args_digest: str,
        policy_version: str,
        ttl_seconds: float = 300.0,
        now: float | None = None,
    ) -> dict[str, Any]:
        ts = time.time() if now is None else now
        expires_at = ts + max(5.0, ttl_seconds)
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE")
            try:
                existing = self._conn.execute(
                    """
                    SELECT * FROM approvals
                    WHERE user_id = ? AND session_id = ? AND execution_id = ?
                      AND tool_id = ? AND args_digest = ? AND policy_version = ?
                      AND status = 'PENDING' AND expires_at > ?
                    ORDER BY created_at DESC LIMIT 1
                    """,
                    (user_id, session_id, execution_id, tool_id, args_digest, policy_version, ts),
                ).fetchone()
                if existing is not None:
                    self._conn.execute("COMMIT")
                    return dict(existing)

                approval_id = f"apr_{uuid.uuid4().hex[:16]}"
                self._conn.execute(
                    """
                    INSERT INTO approvals (
                        approval_id, user_id, session_id, execution_id,
                        tool_id, args_digest, policy_version, status,
                        expires_at, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)
                    """,
                    (
                        approval_id,
                        user_id,
                        session_id,
                        execution_id,
                        tool_id,
                        args_digest,
                        policy_version,
                        expires_at,
                        ts,
                    ),
                )
                row = self._conn.execute(
                    "SELECT * FROM approvals WHERE approval_id = ?",
                    (approval_id,),
                ).fetchone()
                self._conn.execute("COMMIT")
                return dict(row)
            except Exception:
                self._conn.execute("ROLLBACK")
                raise

    def get_approval(self, approval_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM approvals WHERE approval_id = ?",
                (approval_id,),
            ).fetchone()
            return dict(row) if row is not None else None

    def list_approvals(
        self,
        *,
        user_id: str,
        session_id: str | None = None,
        include_all: bool = False,
        limit: int = 50,
    ) -> list[dict[str, Any]]:
        with self._lock:
            if include_all:
                rows = self._conn.execute(
                    """
                    SELECT * FROM approvals
                    ORDER BY created_at DESC LIMIT ?
                    """,
                    (limit,),
                ).fetchall()
            elif session_id:
                rows = self._conn.execute(
                    """
                    SELECT * FROM approvals
                    WHERE user_id = ? AND session_id = ?
                    ORDER BY created_at DESC LIMIT ?
                    """,
                    (user_id, session_id, limit),
                ).fetchall()
            else:
                rows = self._conn.execute(
                    """
                    SELECT * FROM approvals
                    WHERE user_id = ?
                    ORDER BY created_at DESC LIMIT ?
                    """,
                    (user_id, limit),
                ).fetchall()
            return [dict(r) for r in rows]

    def decide_approval(
        self,
        *,
        approval_id: str,
        decision: str,
        decided_by: str,
        reason: str = "",
        now: float | None = None,
    ) -> tuple[bool, str, dict[str, Any] | None]:
        ts = time.time() if now is None else now
        new_status = "APPROVED" if decision == "approve" else "REJECTED"
        clean_reason = redact_secrets(reason, max_len=240)
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE")
            try:
                row = self._conn.execute(
                    "SELECT * FROM approvals WHERE approval_id = ?",
                    (approval_id,),
                ).fetchone()
                if row is None:
                    self._conn.execute("COMMIT")
                    return False, "Approval request not found.", None

                record = dict(row)
                if record["status"] != "PENDING":
                    self._conn.execute("COMMIT")
                    return False, f"Approval already in terminal/decided state '{record['status']}'.", record

                if ts >= float(record["expires_at"]):
                    self._conn.execute(
                        "UPDATE approvals SET status = 'EXPIRED', decided_at = ?, reason = ? WHERE approval_id = ? AND status = 'PENDING'",
                        (ts, "Expired before decision.", approval_id),
                    )
                    updated = self._conn.execute(
                        "SELECT * FROM approvals WHERE approval_id = ?", (approval_id,)
                    ).fetchone()
                    self._conn.execute("COMMIT")
                    return False, "Approval request has expired.", dict(updated)

                self._conn.execute(
                    """
                    UPDATE approvals
                    SET status = ?, decided_at = ?, decided_by = ?, reason = ?
                    WHERE approval_id = ? AND status = 'PENDING'
                    """,
                    (new_status, ts, decided_by, clean_reason, approval_id),
                )
                updated = self._conn.execute(
                    "SELECT * FROM approvals WHERE approval_id = ?",
                    (approval_id,),
                ).fetchone()
                self._conn.execute("COMMIT")
                return True, f"Approval {new_status.lower()}.", dict(updated)
            except Exception:
                self._conn.execute("ROLLBACK")
                raise

    def verify_and_consume_approval(
        self,
        *,
        approval_id: str,
        user_id: str,
        session_id: str,
        execution_id: str,
        tool_id: str,
        args_digest: str,
        policy_version: str,
        now: float | None = None,
    ) -> tuple[bool, str, dict[str, Any] | None]:
        """Atomically verify every binding on an approval record and consume it once."""
        ts = time.time() if now is None else now
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE")
            try:
                row = self._conn.execute(
                    "SELECT * FROM approvals WHERE approval_id = ?",
                    (approval_id,),
                ).fetchone()
                if row is None:
                    self._conn.execute("COMMIT")
                    return False, "Approval record not found.", None

                rec = dict(row)
                if rec["user_id"] != user_id or rec["session_id"] != session_id:
                    self._conn.execute("COMMIT")
                    return False, "Approval is not bound to the active user/session.", rec
                if rec["execution_id"] != execution_id:
                    self._conn.execute("COMMIT")
                    return False, "Approval is not bound to this execution ID.", rec
                if rec["tool_id"] != tool_id:
                    self._conn.execute("COMMIT")
                    return False, "Approval is not bound to the requested tool.", rec
                if rec["policy_version"] != policy_version:
                    self._conn.execute("COMMIT")
                    return False, "Approval policy version does not match current policy.", rec
                if not hmac.compare_digest(str(rec["args_digest"]), args_digest):
                    self._conn.execute("COMMIT")
                    return False, "Tool arguments do not match approved digest.", rec

                status = rec["status"]
                if status == "REJECTED":
                    self._conn.execute("COMMIT")
                    return False, "Approval request was explicitly rejected.", rec
                if status == "CONSUMED":
                    self._conn.execute("COMMIT")
                    return False, "Approval has already been consumed and cannot be reused.", rec
                if status == "PENDING":
                    self._conn.execute("COMMIT")
                    return False, "Approval request is still pending human decision.", rec
                if status == "EXPIRED" or ts >= float(rec["expires_at"]):
                    if status != "EXPIRED":
                        self._conn.execute(
                            "UPDATE approvals SET status = 'EXPIRED' WHERE approval_id = ?",
                            (approval_id,),
                        )
                        rec = dict(
                            self._conn.execute(
                                "SELECT * FROM approvals WHERE approval_id = ?",
                                (approval_id,),
                            ).fetchone()
                        )
                    self._conn.execute("COMMIT")
                    return False, "Approval has expired.", rec
                if status != "APPROVED":
                    self._conn.execute("COMMIT")
                    return False, f"Approval state '{status}' does not permit execution.", rec

                cur = self._conn.execute(
                    """
                    UPDATE approvals
                    SET status = 'CONSUMED'
                    WHERE approval_id = ? AND status = 'APPROVED'
                    """,
                    (approval_id,),
                )
                if cur.rowcount != 1:
                    self._conn.execute("COMMIT")
                    return False, "Approval could not be atomically consumed.", rec

                consumed = dict(
                    self._conn.execute(
                        "SELECT * FROM approvals WHERE approval_id = ?",
                        (approval_id,),
                    ).fetchone()
                )
                self._conn.execute("COMMIT")
                return True, "Approval verified and consumed.", consumed
            except Exception:
                self._conn.execute("ROLLBACK")
                raise

    # ── Revocations ───────────────────────────────────────────────────────────

    def revoke_permission(
        self,
        *,
        subject_type: str,
        subject_id: str,
        permission: str = "*",
        revoked_by: str = "system",
        reason: str = "revoked",
        now: float | None = None,
    ) -> dict[str, Any]:
        ts = time.time() if now is None else now
        rev_id = f"rev_{uuid.uuid4().hex[:16]}"
        clean_reason = redact_secrets(reason, max_len=240)
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE")
            try:
                self._conn.execute(
                    """
                    INSERT INTO revocations (
                        revocation_id, subject_type, subject_id, permission,
                        revoked_at, revoked_by, reason
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (rev_id, subject_type, subject_id, permission, ts, revoked_by, clean_reason),
                )
                row = self._conn.execute(
                    "SELECT * FROM revocations WHERE revocation_id = ?", (rev_id,)
                ).fetchone()
                self._conn.execute("COMMIT")
                return dict(row)
            except Exception:
                self._conn.execute("ROLLBACK")
                raise

    def is_revoked(
        self,
        *,
        user_id: str,
        session_id: str,
        agent_id: str,
        permissions: set[str] | frozenset[str],
    ) -> tuple[bool, str | None]:
        targets = (
            ("user", user_id),
            ("session", session_id),
            ("agent", agent_id),
        )
        perms = set(permissions) | {"*"}
        placeholders = ",".join("?" for _ in perms)
        with self._lock:
            for stype, sid in targets:
                if not sid:
                    continue
                row = self._conn.execute(
                    f"""
                    SELECT permission, reason FROM revocations
                    WHERE subject_type = ? AND subject_id = ?
                      AND permission IN ({placeholders})
                    ORDER BY revoked_at DESC LIMIT 1
                    """,
                    (stype, sid, *sorted(perms)),
                ).fetchone()
                if row is not None:
                    return True, f"{stype} '{sid}' revoked for '{row['permission']}'."
            return False, None

    # ── Audit Trail ───────────────────────────────────────────────────────────

    def append_audit_event(
        self,
        *,
        execution_id: str,
        user_id: str,
        session_id: str,
        agent_id: str,
        tool_id: str,
        action: str,
        decision: str,
        args_digest: str | None = None,
        policy_version: str | None = None,
        detail: str = "",
        now: float | None = None,
    ) -> dict[str, Any]:
        ts = time.time() if now is None else now
        event_id = f"aud_{uuid.uuid4().hex[:16]}"
        clean_detail = redact_secrets(detail, max_len=300)
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE")
            try:
                self._conn.execute(
                    """
                    INSERT INTO audit_log (
                        event_id, timestamp, execution_id, user_id, session_id,
                        agent_id, tool_id, action, decision, args_digest,
                        policy_version, detail
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        event_id,
                        ts,
                        execution_id,
                        user_id,
                        session_id,
                        agent_id,
                        tool_id,
                        action,
                        decision,
                        args_digest,
                        policy_version,
                        clean_detail,
                    ),
                )
                row = self._conn.execute(
                    "SELECT * FROM audit_log WHERE event_id = ?", (event_id,)
                ).fetchone()
                self._conn.execute("COMMIT")
                return dict(row)
            except Exception:
                self._conn.execute("ROLLBACK")
                raise

    def list_audit_events(
        self,
        *,
        execution_id: str | None = None,
        user_id: str | None = None,
        limit: int = 100,
    ) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if execution_id:
            clauses.append("execution_id = ?")
            params.append(execution_id)
        if user_id:
            clauses.append("user_id = ?")
            params.append(user_id)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        params.append(limit)
        with self._lock:
            rows = self._conn.execute(
                f"SELECT * FROM audit_log {where} ORDER BY timestamp DESC LIMIT ?",
                tuple(params),
            ).fetchall()
            return [dict(r) for r in rows]

    # ── Atomic Execution Lifecycle ────────────────────────────────────────────

    def create_execution(
        self,
        *,
        execution_id: str,
        user_id: str,
        session_id: str,
        operation: str,
        request_digest: str,
        initial_status: ExecutionStatus = ExecutionStatus.CREATED,
        now: float | None = None,
    ) -> dict[str, Any]:
        ts = time.time() if now is None else now
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE")
            try:
                self._conn.execute(
                    """
                    INSERT INTO execution_records (
                        execution_id, user_id, session_id, operation, status,
                        request_digest, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        execution_id,
                        user_id,
                        session_id,
                        operation,
                        initial_status.value,
                        request_digest,
                        ts,
                        ts,
                    ),
                )
                row = self._conn.execute(
                    "SELECT * FROM execution_records WHERE execution_id = ?",
                    (execution_id,),
                ).fetchone()
                self._conn.execute("COMMIT")
                return dict(row)
            except Exception:
                self._conn.execute("ROLLBACK")
                raise

    def claim_or_create_execution(
        self,
        *,
        execution_id: str,
        user_id: str,
        session_id: str,
        operation: str,
        request_digest: str,
        allow_approval_resume: bool = False,
        now: float | None = None,
    ) -> dict[str, Any]:
        """Atomically create a new execution or claim an APPROVAL_PENDING execution for resumption."""
        ts = time.time() if now is None else now
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE")
            try:
                existing = self._conn.execute(
                    "SELECT * FROM execution_records WHERE execution_id = ?",
                    (execution_id,),
                ).fetchone()
                if existing is None:
                    self._conn.execute(
                        """
                        INSERT INTO execution_records (
                            execution_id, user_id, session_id, operation, status,
                            request_digest, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            execution_id,
                            user_id,
                            session_id,
                            operation,
                            ExecutionStatus.CREATED.value,
                            request_digest,
                            ts,
                            ts,
                        ),
                    )
                    row = self._conn.execute(
                        "SELECT * FROM execution_records WHERE execution_id = ?",
                        (execution_id,),
                    ).fetchone()
                    self._conn.execute("COMMIT")
                    return dict(row)

                if (
                    allow_approval_resume
                    and existing["user_id"] == user_id
                    and existing["status"] == ExecutionStatus.APPROVAL_PENDING.value
                    and _can_resume_same_operation_group(str(existing["operation"]), operation)
                ):
                    cur = self._conn.execute(
                        """
                        UPDATE execution_records
                        SET status = ?, updated_at = ?
                        WHERE execution_id = ? AND status = ?
                        """,
                        (
                            ExecutionStatus.AUTHORIZATION_PENDING.value,
                            ts,
                            execution_id,
                            ExecutionStatus.APPROVAL_PENDING.value,
                        ),
                    )
                    if cur.rowcount != 1:
                        raise IllegalLifecycleTransitionError(
                            f"Execution '{execution_id}' resume is already in progress."
                        )
                    updated = self._conn.execute(
                        "SELECT * FROM execution_records WHERE execution_id = ?",
                        (execution_id,),
                    ).fetchone()
                    self._conn.execute("COMMIT")
                    return dict(updated)

                raise IllegalLifecycleTransitionError(
                    f"Execution '{execution_id}' already exists in status '{existing['status']}'."
                )
            except Exception:
                self._conn.execute("ROLLBACK")
                raise

    def get_execution(self, execution_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM execution_records WHERE execution_id = ?",
                (execution_id,),
            ).fetchone()
            return dict(row) if row is not None else None

    def transition_execution(
        self,
        *,
        execution_id: str,
        to_status: ExecutionStatus,
        result_payload: Any | None = None,
        error_code: str | None = None,
        error_detail: str | None = None,
        now: float | None = None,
    ) -> dict[str, Any]:
        ts = time.time() if now is None else now
        res_json = (
            json.dumps(result_payload, ensure_ascii=False, default=str)
            if result_payload is not None
            else None
        )
        clean_err = redact_secrets(error_detail, max_len=320) if error_detail else None
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE")
            try:
                row = self._conn.execute(
                    "SELECT * FROM execution_records WHERE execution_id = ?",
                    (execution_id,),
                ).fetchone()
                if row is None:
                    raise KeyError(f"Execution '{execution_id}' not found.")
                current = ExecutionStatus(str(row["status"]))
                op = str(row["operation"])
                allow_ma_pause = (
                    current == ExecutionStatus.RUNNING
                    and to_status == ExecutionStatus.APPROVAL_PENDING
                    and op in _AGENT_RESUME_OPS
                )
                if not allow_ma_pause and to_status not in LEGAL_LIFECYCLE_TRANSITIONS[current]:
                    raise IllegalLifecycleTransitionError(
                        f"Illegal execution transition {current.value} -> {to_status.value}."
                    )
                self._conn.execute(
                    """
                    UPDATE execution_records
                    SET status = ?, result_json = COALESCE(?, result_json),
                        error_code = COALESCE(?, error_code),
                        error_detail = COALESCE(?, error_detail),
                        updated_at = ?
                    WHERE execution_id = ? AND status = ?
                    """,
                    (
                        to_status.value,
                        res_json,
                        error_code,
                        clean_err,
                        ts,
                        execution_id,
                        current.value,
                    ),
                )
                updated = self._conn.execute(
                    "SELECT * FROM execution_records WHERE execution_id = ?",
                    (execution_id,),
                ).fetchone()
                self._conn.execute("COMMIT")
                return dict(updated)
            except Exception:
                self._conn.execute("ROLLBACK")
                raise

    # ── Durable Idempotency ───────────────────────────────────────────────────

    def acquire_idempotency(
        self,
        *,
        user_id: str,
        session_id: str,
        operation: str,
        idempotency_key: str,
        request_digest: str,
        execution_id: str,
        ttl_seconds: float = 3600.0,
        retry_failed: bool = False,
        now: float | None = None,
    ) -> dict[str, Any]:
        """Atomically acquire or look up a scoped durable idempotency slot."""
        ts = time.time() if now is None else now
        expires_at = ts + max(5.0, ttl_seconds)
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE")
            try:
                row = self._conn.execute(
                    """
                    SELECT * FROM idempotency_records
                    WHERE user_id = ? AND operation = ? AND idempotency_key = ?
                    """,
                    (user_id, operation, idempotency_key),
                ).fetchone()

                if row is not None:
                    rec = dict(row)
                    is_expired = ts >= float(rec["expires_at"])
                    if is_expired:
                        if rec["status"] == "IN_PROGRESS" and execution_id == str(rec["execution_id"]):
                            execution_id = f"exec_{uuid.uuid4().hex[:14]}"
                        self._conn.execute(
                            """
                            DELETE FROM idempotency_records
                            WHERE user_id = ? AND operation = ? AND idempotency_key = ?
                            """,
                            (user_id, operation, idempotency_key),
                        )
                    else:
                        if not hmac.compare_digest(str(rec["request_digest"]), request_digest):
                            self._conn.execute("COMMIT")
                            return {"action": "CONFLICT", "record": rec}
                        status = str(rec["status"])
                        if status == "IN_PROGRESS":
                            self._conn.execute("COMMIT")
                            return {"action": "IN_PROGRESS", "record": rec}
                        if status == ExecutionStatus.COMPLETED.value:
                            self._conn.execute("COMMIT")
                            return {"action": "REPLAY_COMPLETED", "record": rec}
                        if status == ExecutionStatus.APPROVAL_PENDING.value:
                            self._conn.execute("COMMIT")
                            return {"action": "REPLAY_PENDING", "record": rec}
                        if retry_failed and bool(rec["retryable"]) and status in {
                            ExecutionStatus.FAILED.value,
                            ExecutionStatus.TIMED_OUT.value,
                        }:
                            if execution_id == str(rec["execution_id"]):
                                execution_id = f"exec_{uuid.uuid4().hex[:14]}"
                            existing_retry_exec = self._conn.execute(
                                "SELECT status FROM execution_records WHERE execution_id = ?",
                                (execution_id,),
                            ).fetchone()
                            if existing_retry_exec is not None:
                                raise IllegalLifecycleTransitionError(
                                    f"Execution '{execution_id}' already exists in status '{existing_retry_exec['status']}'."
                                )
                            self._conn.execute(
                                """
                                UPDATE idempotency_records
                                SET execution_id = ?, status = 'IN_PROGRESS',
                                    response_status = NULL, response_json = NULL,
                                    updated_at = ?, expires_at = ?
                                WHERE user_id = ? AND operation = ? AND idempotency_key = ?
                                """,
                                (
                                    execution_id,
                                    ts,
                                    expires_at,
                                    user_id,
                                    operation,
                                    idempotency_key,
                                ),
                            )
                            self._conn.execute(
                                """
                                INSERT INTO execution_records (
                                    execution_id, user_id, session_id, operation, status,
                                    request_digest, created_at, updated_at
                                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                                """,
                                (
                                    execution_id,
                                    user_id,
                                    session_id,
                                    operation,
                                    ExecutionStatus.CREATED.value,
                                    request_digest,
                                    ts,
                                    ts,
                                ),
                            )
                            updated = self._conn.execute(
                                """
                                SELECT * FROM idempotency_records
                                WHERE user_id = ? AND operation = ? AND idempotency_key = ?
                                """,
                                (user_id, operation, idempotency_key),
                            ).fetchone()
                            self._conn.execute("COMMIT")
                            return {"action": "EXECUTE", "record": dict(updated)}

                        self._conn.execute("COMMIT")
                        return {"action": "REPLAY_TERMINAL", "record": rec}

                self._conn.execute(
                    """
                    INSERT INTO idempotency_records (
                        user_id, operation, idempotency_key, request_digest,
                        execution_id, status, retryable, created_at, updated_at, expires_at
                    ) VALUES (?, ?, ?, ?, ?, 'IN_PROGRESS', 0, ?, ?, ?)
                    """,
                    (
                        user_id,
                        operation,
                        idempotency_key,
                        request_digest,
                        execution_id,
                        ts,
                        ts,
                        expires_at,
                    ),
                )
                existing_exec = self._conn.execute(
                    "SELECT user_id, status, operation FROM execution_records WHERE execution_id = ?",
                    (execution_id,),
                ).fetchone()
                if existing_exec is None:
                    self._conn.execute(
                        """
                        INSERT INTO execution_records (
                            execution_id, user_id, session_id, operation, status,
                            request_digest, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            execution_id,
                            user_id,
                            session_id,
                            operation,
                            ExecutionStatus.CREATED.value,
                            request_digest,
                            ts,
                            ts,
                        ),
                    )
                elif (
                    existing_exec["user_id"] == user_id
                    and existing_exec["status"] == ExecutionStatus.APPROVAL_PENDING.value
                    and _can_resume_same_operation_group(str(existing_exec["operation"]), operation)
                ):
                    cur = self._conn.execute(
                        """
                        UPDATE execution_records
                        SET status = ?, updated_at = ?
                        WHERE execution_id = ? AND status = ?
                        """,
                        (
                            ExecutionStatus.AUTHORIZATION_PENDING.value,
                            ts,
                            execution_id,
                            ExecutionStatus.APPROVAL_PENDING.value,
                        ),
                    )
                    if cur.rowcount != 1:
                        raise IllegalLifecycleTransitionError(
                            f"Execution '{execution_id}' resume is already in progress."
                        )
                else:
                    raise IllegalLifecycleTransitionError(
                        f"Execution '{execution_id}' already exists in status '{existing_exec['status']}'."
                    )
                created = self._conn.execute(
                    """
                    SELECT * FROM idempotency_records
                    WHERE user_id = ? AND operation = ? AND idempotency_key = ?
                    """,
                    (user_id, operation, idempotency_key),
                ).fetchone()
                self._conn.execute("COMMIT")
                return {"action": "EXECUTE", "record": dict(created)}
            except Exception:
                self._conn.execute("ROLLBACK")
                raise

    def finalize_idempotency(
        self,
        *,
        user_id: str,
        operation: str,
        idempotency_key: str,
        execution_id: str,
        status: ExecutionStatus,
        response_status: int,
        response_payload: Any,
        retryable: bool = False,
        now: float | None = None,
    ) -> dict[str, Any]:
        ts = time.time() if now is None else now
        res_json = json.dumps(response_payload, ensure_ascii=False, default=str)
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE")
            try:
                self._conn.execute(
                    """
                    UPDATE idempotency_records
                    SET status = ?, retryable = ?, response_status = ?, response_json = ?, updated_at = ?
                    WHERE user_id = ? AND operation = ? AND idempotency_key = ? AND execution_id = ?
                    """,
                    (
                        status.value,
                        1 if retryable else 0,
                        response_status,
                        res_json,
                        ts,
                        user_id,
                        operation,
                        idempotency_key,
                        execution_id,
                    ),
                )
                row = self._conn.execute(
                    """
                    SELECT * FROM idempotency_records
                    WHERE user_id = ? AND operation = ? AND idempotency_key = ?
                    """,
                    (user_id, operation, idempotency_key),
                ).fetchone()
                self._conn.execute("COMMIT")
                return dict(row) if row is not None else {}
            except Exception:
                self._conn.execute("ROLLBACK")
                raise

    # ── Phase 12 Multi-Agent State & Delegation Records ───────────────────────

    def save_multi_agent_execution(
        self,
        *,
        execution_id: str,
        user_id: str,
        session_id: str,
        status: str,
        coordinator_agent_id: str,
        request_digest: str,
        budget: dict[str, Any],
        plan: list[dict[str, Any]],
        ownership: dict[str, Any],
        result_payload: Any | None = None,
        error_code: str | None = None,
        error_detail: str | None = None,
        now: float | None = None,
    ) -> dict[str, Any]:
        ts = time.time() if now is None else now
        res_json = (
            json.dumps(result_payload, ensure_ascii=False, default=str)
            if result_payload is not None
            else None
        )
        clean_err = redact_secrets(error_detail, max_len=320) if error_detail else None
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE")
            try:
                existing = self._conn.execute(
                    "SELECT user_id, status, version FROM multi_agent_executions WHERE execution_id = ?",
                    (execution_id,),
                ).fetchone()
                if existing is None:
                    self._conn.execute(
                        """
                        INSERT INTO multi_agent_executions (
                            execution_id, user_id, session_id, status, coordinator_agent_id,
                            request_digest, budget_json, plan_json, ownership_json, result_json,
                            error_code, error_detail, version, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
                        """,
                        (
                            execution_id,
                            user_id,
                            session_id,
                            status,
                            coordinator_agent_id,
                            request_digest,
                            json.dumps(budget, ensure_ascii=False, default=str),
                            json.dumps(plan, ensure_ascii=False, default=str),
                            json.dumps(ownership, ensure_ascii=False, default=str),
                            res_json,
                            error_code,
                            clean_err,
                            ts,
                            ts,
                        ),
                    )
                else:
                    if str(existing["user_id"]) != user_id:
                        raise PermissionError(
                            f"Multi-agent execution '{execution_id}' belongs to another user."
                        )
                    if str(existing["status"]) in _TERMINAL_EXECUTION_STATUS_VALUES:
                        raise IllegalLifecycleTransitionError(
                            f"Multi-agent execution '{execution_id}' is already terminal ({existing['status']})."
                        )
                    ver = int(existing["version"])
                    cur = self._conn.execute(
                        """
                        UPDATE multi_agent_executions
                        SET status = ?, plan_json = ?, ownership_json = ?,
                            result_json = COALESCE(?, result_json),
                            error_code = COALESCE(?, error_code),
                            error_detail = COALESCE(?, error_detail),
                            version = ?, updated_at = ?
                        WHERE execution_id = ? AND version = ?
                        """,
                        (
                            status,
                            json.dumps(plan, ensure_ascii=False, default=str),
                            json.dumps(ownership, ensure_ascii=False, default=str),
                            res_json,
                            error_code,
                            clean_err,
                            ver + 1,
                            ts,
                            execution_id,
                            ver,
                        ),
                    )
                    if cur.rowcount != 1:
                        raise VersionConflictError(
                            f"Multi-agent execution '{execution_id}' version conflict."
                        )
                row = self._conn.execute(
                    "SELECT * FROM multi_agent_executions WHERE execution_id = ?",
                    (execution_id,),
                ).fetchone()
                self._conn.execute("COMMIT")
                return dict(row)
            except Exception:
                self._conn.execute("ROLLBACK")
                raise

    def update_multi_agent_execution_versioned(
        self,
        *,
        execution_id: str,
        expected_version: int,
        status: str,
        ownership: dict[str, Any],
        result_payload: Any | None = None,
        error_code: str | None = None,
        error_detail: str | None = None,
        now: float | None = None,
    ) -> dict[str, Any]:
        ts = time.time() if now is None else now
        res_json = (
            json.dumps(result_payload, ensure_ascii=False, default=str)
            if result_payload is not None
            else None
        )
        clean_err = redact_secrets(error_detail, max_len=320) if error_detail else None
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE")
            try:
                existing = self._conn.execute(
                    "SELECT status, version FROM multi_agent_executions WHERE execution_id = ?",
                    (execution_id,),
                ).fetchone()
                if existing is None:
                    raise VersionConflictError(
                        f"Multi-agent execution '{execution_id}' not found."
                    )
                if int(existing["version"]) != expected_version:
                    raise VersionConflictError(
                        f"Multi-agent execution '{execution_id}' expected version {expected_version}."
                    )
                if str(existing["status"]) in _TERMINAL_EXECUTION_STATUS_VALUES:
                    raise IllegalLifecycleTransitionError(
                        f"Multi-agent execution '{execution_id}' is already terminal ({existing['status']})."
                    )
                cur = self._conn.execute(
                    """
                    UPDATE multi_agent_executions
                    SET status = ?, ownership_json = ?,
                        result_json = COALESCE(?, result_json),
                        error_code = COALESCE(?, error_code),
                        error_detail = COALESCE(?, error_detail),
                        version = ?, updated_at = ?
                    WHERE execution_id = ? AND version = ?
                    """,
                    (
                        status,
                        json.dumps(ownership, ensure_ascii=False, default=str),
                        res_json,
                        error_code,
                        clean_err,
                        expected_version + 1,
                        ts,
                        execution_id,
                        expected_version,
                    ),
                )
                if cur.rowcount != 1:
                    raise VersionConflictError(
                        f"Multi-agent execution '{execution_id}' expected version {expected_version}."
                    )
                row = self._conn.execute(
                    "SELECT * FROM multi_agent_executions WHERE execution_id = ?",
                    (execution_id,),
                ).fetchone()
                self._conn.execute("COMMIT")
                return dict(row)
            except Exception:
                self._conn.execute("ROLLBACK")
                raise

    def get_multi_agent_execution(self, execution_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM multi_agent_executions WHERE execution_id = ?",
                (execution_id,),
            ).fetchone()
            return dict(row) if row is not None else None

    def upsert_delegation_record(
        self,
        *,
        execution_id: str,
        task_id: str,
        parent_task_id: str | None,
        depth: int,
        agent_id: str,
        agent_type: str,
        status: str,
        input_digest: str,
        scoped_context: dict[str, Any],
        result_payload: Any | None = None,
        approval_id: str | None = None,
        error_code: str | None = None,
        error_detail: str | None = None,
        retry_count: int = 0,
        now: float | None = None,
    ) -> dict[str, Any]:
        ts = time.time() if now is None else now
        res_json = (
            json.dumps(result_payload, ensure_ascii=False, default=str)
            if result_payload is not None
            else None
        )
        clean_err = redact_secrets(error_detail, max_len=320) if error_detail else None
        with self._lock:
            self._conn.execute("BEGIN IMMEDIATE")
            try:
                existing = self._conn.execute(
                    "SELECT status, version FROM delegation_records WHERE execution_id = ? AND task_id = ?",
                    (execution_id, task_id),
                ).fetchone()
                if existing is None:
                    self._conn.execute(
                        """
                        INSERT INTO delegation_records (
                            execution_id, task_id, parent_task_id, depth, agent_id, agent_type,
                            status, input_digest, scoped_context_json, result_json, approval_id,
                            error_code, error_detail, retry_count, version, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
                        """,
                        (
                            execution_id,
                            task_id,
                            parent_task_id,
                            depth,
                            agent_id,
                            agent_type,
                            status,
                            input_digest,
                            json.dumps(scoped_context, ensure_ascii=False, default=str),
                            res_json,
                            approval_id,
                            error_code,
                            clean_err,
                            retry_count,
                            ts,
                            ts,
                        ),
                    )
                else:
                    cur_status = str(existing["status"])
                    if cur_status in _TERMINAL_DELEGATION_STATUS_VALUES:
                        raise IllegalLifecycleTransitionError(
                            f"Delegation task '{task_id}' is already terminal ({cur_status}) and cannot transition to '{status}'."
                        )
                    ver = int(existing["version"])
                    cur = self._conn.execute(
                        """
                        UPDATE delegation_records
                        SET status = ?, result_json = COALESCE(?, result_json),
                            approval_id = COALESCE(?, approval_id),
                            error_code = ?, error_detail = ?,
                            retry_count = ?, version = ?, updated_at = ?
                        WHERE execution_id = ? AND task_id = ? AND version = ?
                        """,
                        (
                            status,
                            res_json,
                            approval_id,
                            error_code,
                            clean_err,
                            retry_count,
                            ver + 1,
                            ts,
                            execution_id,
                            task_id,
                            ver,
                        ),
                    )
                    if cur.rowcount != 1:
                        raise VersionConflictError(
                            f"Delegation task '{task_id}' version conflict."
                        )
                row = self._conn.execute(
                    "SELECT * FROM delegation_records WHERE execution_id = ? AND task_id = ?",
                    (execution_id, task_id),
                ).fetchone()
                self._conn.execute("COMMIT")
                return dict(row)
            except Exception:
                self._conn.execute("ROLLBACK")
                raise

    def get_delegation_record(self, execution_id: str, task_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM delegation_records WHERE execution_id = ? AND task_id = ?",
                (execution_id, task_id),
            ).fetchone()
            return dict(row) if row is not None else None

    def list_delegation_records(self, execution_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM delegation_records WHERE execution_id = ? ORDER BY depth ASC, created_at ASC",
                (execution_id,),
            ).fetchall()
            return [dict(r) for r in rows]
