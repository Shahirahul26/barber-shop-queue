"""add customer social auth columns and staff_push_subscriptions table

Revision ID: 20261221_34
Revises: 20261221_33
"""
from alembic import op
import sqlalchemy as sa

revision = "20261221_34"
down_revision = "20261221_33"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    insp = sa.inspect(conn)
    tables = set(insp.get_table_names())

    if "customer_users" in tables:
        cols = {c["name"] for c in insp.get_columns("customer_users")}
        if "google_sub" not in cols:
            op.add_column("customer_users", sa.Column("google_sub", sa.String(length=128), nullable=True))
            op.create_index("ix_customer_users_google_sub", "customer_users", ["google_sub"], unique=True)
        if "facebook_id" not in cols:
            op.add_column("customer_users", sa.Column("facebook_id", sa.String(length=128), nullable=True))
            op.create_index("ix_customer_users_facebook_id", "customer_users", ["facebook_id"], unique=True)
        if "whatsapp_phone" not in cols:
            op.add_column("customer_users", sa.Column("whatsapp_phone", sa.String(length=20), nullable=True))
        if "auth_provider" not in cols:
            op.add_column("customer_users", sa.Column("auth_provider", sa.String(length=20), server_default="otp", nullable=False))

    if "staff_push_subscriptions" not in tables:
        op.create_table(
            "staff_push_subscriptions",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("staff_user_id", sa.Integer(), sa.ForeignKey("staff_users.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("shop_id", sa.Integer(), sa.ForeignKey("shops.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("endpoint", sa.String(length=1000), nullable=False, unique=True),
            sa.Column("p256dh", sa.String(length=255), nullable=False),
            sa.Column("auth", sa.String(length=255), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )


def downgrade() -> None:
    op.drop_table("staff_push_subscriptions")
