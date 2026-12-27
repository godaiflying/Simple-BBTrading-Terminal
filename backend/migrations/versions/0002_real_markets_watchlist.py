"""Add a watchlist of the view-only real markets."""

import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"

ID = "00000000-0000-4000-8000-000000000003"
MARKETS = '["REF:BTCUSD", "REF:NDX", "REF:COMP", "REF:DJIA"]'


def upgrade() -> None:
    op.execute(
        sa.text(
            "insert into watchlists (id, name, rank, instruments) "
            "select :id, 'Real markets', coalesce(max(rank), 0) + 1, cast(:markets as jsonb) from watchlists"
        ).bindparams(id=ID, markets=MARKETS)
    )


def downgrade() -> None:
    op.execute(sa.text("delete from watchlists where id = :id").bindparams(id=ID))
