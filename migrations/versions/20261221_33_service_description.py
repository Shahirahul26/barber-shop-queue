"""add optional description column to services

Revision ID: 20261221_33
Revises: 20261216_32
"""
from alembic import op
import sqlalchemy as sa

revision = "20261221_33"
down_revision = "20261216_32"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    insp = sa.inspect(conn)
    if "services" in set(insp.get_table_names()):
        cols = {c["name"] for c in insp.get_columns("services")}
        if "description" not in cols:
            op.add_column("services", sa.Column("description", sa.String(length=300), nullable=True))


def downgrade() -> None:
    op.drop_column("services", "description")
