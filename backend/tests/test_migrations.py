from alembic import command
from alembic.config import Config


def test_models_match_the_migrations(database):
    """Fails when a model changed without a migration. Column defaults are not compared."""
    command.check(Config("alembic.ini"))
