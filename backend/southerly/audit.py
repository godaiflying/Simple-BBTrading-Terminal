from typing import Any

from sqlalchemy.orm import Session

from .models import AuditEvent


def record(
    session: Session,
    actor: str,
    kind: str,
    *,
    order_id: str | None = None,
    draft_id: str | None = None,
    **detail: Any,
) -> None:
    session.add(AuditEvent(actor=actor, kind=kind, order_id=order_id, draft_id=draft_id, detail=detail))
