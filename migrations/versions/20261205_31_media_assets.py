"""add media_assets table for persistent DB image storage

Revision ID: 20261205_31
Revises: 20261204_30
"""
from alembic import op
import sqlalchemy as sa

revision = "20261205_31"
down_revision = "20261204_30"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    insp = sa.inspect(conn)
    if "media_assets" not in set(insp.get_table_names()):
        op.create_table(
            "media_assets",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("asset_key", sa.String(length=120), nullable=False, unique=True, index=True),
            sa.Column("content_type", sa.String(length=80), nullable=False),
            sa.Column("data", sa.LargeBinary(), nullable=False),
            sa.Column("etag", sa.String(length=64), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )


def downgrade() -> None:
    op.drop_table("media_assets")
