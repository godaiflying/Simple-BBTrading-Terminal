from datetime import UTC, datetime, time
from zoneinfo import ZoneInfo

SYDNEY = ZoneInfo("Australia/Sydney")


def now() -> datetime:
    return datetime.now(UTC)


def sydney_midnight(at: datetime) -> datetime:
    """Start of the Sydney calendar day containing `at`, in UTC."""
    local = at.astimezone(SYDNEY)
    return datetime.combine(local.date(), time.min, tzinfo=SYDNEY).astimezone(UTC)
