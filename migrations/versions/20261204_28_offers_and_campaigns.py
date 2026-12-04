"""add offers, offer_templates, offer_campaigns and promo fields

Revision ID: 20261204_28
Revises: 20261122_27
"""
from alembic import op
import sqlalchemy as sa

revision = "20261204_28"
down_revision = "20261122_27"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    insp = sa.inspect(conn)
    existing_tables = set(insp.get_table_names())

    for tbl in ("queue_entries", "appointments"):
        cols = {c["name"] for c in insp.get_columns(tbl)}
        if "promo_code" not in cols:
            op.add_column(tbl, sa.Column("promo_code", sa.String(length=30), nullable=True))
        if "discount_rupees" not in cols:
            op.add_column(tbl, sa.Column("discount_rupees", sa.Integer(), nullable=False, server_default="0"))

    if "offers" not in existing_tables:
        op.create_table(
            "offers",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("shop_id", sa.Integer(), sa.ForeignKey("shops.id"), nullable=False, index=True),
            sa.Column("title", sa.String(length=120), nullable=False),
            sa.Column("occasion", sa.String(length=40), nullable=False, server_default="custom"),
            sa.Column("description", sa.Text(), nullable=True),
            sa.Column("discount_type", sa.String(length=20), nullable=False, server_default="percent"),
            sa.Column("discount_value", sa.Integer(), nullable=False),
            sa.Column("promo_code", sa.String(length=30), nullable=False, index=True),
            sa.Column("service_ids", sa.JSON(), nullable=True),
            sa.Column("valid_from", sa.DateTime(timezone=True), nullable=False),
            sa.Column("valid_until", sa.DateTime(timezone=True), nullable=False),
            sa.Column("max_redemptions", sa.Integer(), nullable=True),
            sa.Column("redemption_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("shop_id", "promo_code", name="uq_shop_offer_promo"),
        )

    if "offer_templates" not in existing_tables:
        op.create_table(
            "offer_templates",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("shop_id", sa.Integer(), sa.ForeignKey("shops.id"), nullable=False, index=True),
            sa.Column("name", sa.String(length=100), nullable=False),
            sa.Column("occasion", sa.String(length=40), nullable=False, server_default="custom"),
            sa.Column("subject", sa.String(length=160), nullable=False),
            sa.Column("body_template", sa.Text(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )

    if "offer_campaigns" not in existing_tables:
        op.create_table(
            "offer_campaigns",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("shop_id", sa.Integer(), sa.ForeignKey("shops.id"), nullable=False, index=True),
            sa.Column("offer_id", sa.Integer(), sa.ForeignKey("offers.id"), nullable=True, index=True),
            sa.Column("template_id", sa.Integer(), sa.ForeignKey("offer_templates.id"), nullable=True),
            sa.Column("subject", sa.String(length=160), nullable=False),
            sa.Column("body_rendered", sa.Text(), nullable=False),
            sa.Column("audience_segment", sa.String(length=30), nullable=False, server_default="all_past"),
            sa.Column("channel", sa.String(length=20), nullable=False, server_default="email"),
            sa.Column("recipient_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("sent_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("failed_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("created_by_id", sa.Integer(), sa.ForeignKey("staff_users.id"), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )


def downgrade() -> None:
    op.drop_table("offer_campaigns")
    op.drop_table("offer_templates")
    op.drop_table("offers")
    for tbl in ("appointments", "queue_entries"):
        op.drop_column(tbl, "discount_rupees")
        op.drop_column(tbl, "promo_code")
