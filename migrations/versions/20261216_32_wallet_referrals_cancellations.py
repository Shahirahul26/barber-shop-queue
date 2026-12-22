"""add customer wallet, referrals, appointment cancellation tracking, and platform alerts

Revision ID: 20261216_32
Revises: 20261205_31
"""
from alembic import op
import sqlalchemy as sa

revision = "20261216_32"
down_revision = "20261205_31"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    insp = sa.inspect(conn)
    tables = set(insp.get_table_names())

    if "customer_users" in tables:
        cols = {c["name"] for c in insp.get_columns("customer_users")}
        if "referral_code" not in cols:
            op.add_column("customer_users", sa.Column("referral_code", sa.String(length=24), nullable=True))
            op.create_index("ix_customer_users_referral_code", "customer_users", ["referral_code"], unique=True)
        if "referred_by_customer_id" not in cols:
            op.add_column("customer_users", sa.Column("referred_by_customer_id", sa.Integer(), nullable=True))
        if "referral_rewarded" not in cols:
            op.add_column("customer_users", sa.Column("referral_rewarded", sa.Boolean(), server_default=sa.false(), nullable=False))
        if "wallet_balance_rupees" not in cols:
            op.add_column("customer_users", sa.Column("wallet_balance_rupees", sa.Integer(), server_default="0", nullable=False))
        if "free_booking_until" not in cols:
            op.add_column("customer_users", sa.Column("free_booking_until", sa.DateTime(timezone=True), nullable=True))

    if "appointments" in tables:
        cols = {c["name"] for c in insp.get_columns("appointments")}
        if "advance_fee_rupees" not in cols:
            op.add_column("appointments", sa.Column("advance_fee_rupees", sa.Integer(), server_default="0", nullable=False))
        if "wallet_used_rupees" not in cols:
            op.add_column("appointments", sa.Column("wallet_used_rupees", sa.Integer(), server_default="0", nullable=False))
        if "gateway_paid_rupees" not in cols:
            op.add_column("appointments", sa.Column("gateway_paid_rupees", sa.Integer(), server_default="0", nullable=False))
        if "payment_status" not in cols:
            op.add_column("appointments", sa.Column("payment_status", sa.String(length=30), server_default="not_required", nullable=False))
        if "cancelled_by_role" not in cols:
            op.add_column("appointments", sa.Column("cancelled_by_role", sa.String(length=20), nullable=True))
        if "cancelled_at" not in cols:
            op.add_column("appointments", sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True))

    if "wallet_transactions" not in tables:
        op.create_table(
            "wallet_transactions",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("customer_id", sa.Integer(), sa.ForeignKey("customer_users.id"), nullable=False, index=True),
            sa.Column("tx_type", sa.String(length=40), nullable=False, index=True),
            sa.Column("amount_rupees", sa.Integer(), nullable=False),
            sa.Column("balance_after", sa.Integer(), nullable=False),
            sa.Column("appointment_id", sa.Integer(), sa.ForeignKey("appointments.id"), nullable=True, index=True),
            sa.Column("referred_customer_id", sa.Integer(), sa.ForeignKey("customer_users.id"), nullable=True, index=True),
            sa.Column("note", sa.String(length=240), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )

    if "platform_alerts" not in tables:
        op.create_table(
            "platform_alerts",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("shop_id", sa.Integer(), sa.ForeignKey("shops.id"), nullable=True, index=True),
            sa.Column("alert_type", sa.String(length=50), nullable=False, index=True),
            sa.Column("severity", sa.String(length=20), server_default="warning", nullable=False),
            sa.Column("title", sa.String(length=160), nullable=False),
            sa.Column("message", sa.Text(), nullable=False),
            sa.Column("is_resolved", sa.Boolean(), server_default=sa.false(), nullable=False, index=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        )


def downgrade() -> None:
    op.drop_table("platform_alerts")
    op.drop_table("wallet_transactions")
