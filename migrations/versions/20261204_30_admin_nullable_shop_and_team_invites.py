"""make staff_users.shop_id nullable for platform admin and add team_invitations

Revision ID: 20261204_30
Revises: 20261204_29
"""
from alembic import op
import sqlalchemy as sa

revision = "20261204_30"
down_revision = "20261204_29"
branch_labels = None
depends_on = None


def upgrade() -> None:
    conn = op.get_bind()
    insp = sa.inspect(conn)
    if conn.dialect.name == "postgresql":
        op.alter_column("staff_users", "shop_id", existing_type=sa.Integer(), nullable=True)

    if "team_invitations" not in set(insp.get_table_names()):
        op.create_table(
            "team_invitations",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("shop_id", sa.Integer(), sa.ForeignKey("shops.id"), nullable=False, index=True),
            sa.Column("invite_type", sa.String(length=20), nullable=False, server_default="staff"),
            sa.Column("name", sa.String(length=100), nullable=False),
            sa.Column("email", sa.String(length=255), nullable=False, index=True),
            sa.Column("phone", sa.String(length=20), nullable=True),
            sa.Column("role", sa.String(length=20), nullable=False, server_default="barber"),
            sa.Column("barber_id", sa.Integer(), sa.ForeignKey("barbers.id"), nullable=True),
            sa.Column("career_started_on", sa.Date(), nullable=True),
            sa.Column("specialities", sa.JSON(), nullable=True),
            sa.Column("token_hash", sa.String(length=64), nullable=False, unique=True, index=True),
            sa.Column("status", sa.String(length=20), nullable=False, server_default="pending", index=True),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )


def downgrade() -> None:
    op.drop_table("team_invitations")
