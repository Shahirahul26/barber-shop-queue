"""add target_gender and image_url to offers, templates, and campaigns

Revision ID: 20261204_29
Revises: 20261204_28
"""
from alembic import op
import sqlalchemy as sa

revision = "20261204_29"
down_revision = "20261204_28"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    insp = sa.inspect(conn)
    for tbl in ("offers", "offer_templates"):
        cols = {c["name"] for c in insp.get_columns(tbl)}
        if "target_gender" not in cols:
            op.add_column(tbl, sa.Column("target_gender", sa.String(length=20), nullable=False, server_default="unisex"))
        if "image_url" not in cols:
            op.add_column(tbl, sa.Column("image_url", sa.String(length=300), nullable=True))
    camp_cols = {c["name"] for c in insp.get_columns("offer_campaigns")}
    if "image_url" not in camp_cols:
        op.add_column("offer_campaigns", sa.Column("image_url", sa.String(length=300), nullable=True))


def downgrade() -> None:
    op.drop_column("offer_campaigns", "image_url")
    for tbl in ("offer_templates", "offers"):
        op.drop_column(tbl, "image_url")
        op.drop_column(tbl, "target_gender")
