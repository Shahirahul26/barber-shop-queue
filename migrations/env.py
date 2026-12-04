from logging.config import fileConfig
from alembic import context
from alembic.script import ScriptDirectory
from sqlalchemy import engine_from_config, inspect, pool, text
from app.database import DATABASE_URL
from app.models import Base

config = context.config
config.set_main_option("sqlalchemy.url", DATABASE_URL)
if config.config_file_name:
    fileConfig(config.config_file_name)
target_metadata = Base.metadata


def _bootstrap_unstamped_db(connection) -> bool:
    """If tables already exist without alembic_version, sync schema and stamp head."""
    insp = inspect(connection)
    tables = set(insp.get_table_names())
    if "shops" not in tables:
        return False
    has_version = False
    if "alembic_version" in tables:
        row = connection.execute(text("SELECT version_num FROM alembic_version LIMIT 1")).fetchone()
        has_version = row is not None
    if has_version:
        return False

    Base.metadata.create_all(bind=connection)
    insp = inspect(connection)
    tables = set(insp.get_table_names())
    shop_cols = {c["name"] for c in insp.get_columns("shops")}
    if "gender_type" not in shop_cols:
        connection.execute(text("ALTER TABLE shops ADD COLUMN gender_type VARCHAR(20) DEFAULT 'unisex'"))
    if "appointments_enabled" not in shop_cols:
        connection.execute(text("ALTER TABLE shops ADD COLUMN appointments_enabled BOOLEAN DEFAULT TRUE"))
    for tbl in ("queue_entries", "appointments"):
        if tbl in tables:
            tcols = {c["name"] for c in insp.get_columns(tbl)}
            if "promo_code" not in tcols:
                connection.execute(text(f"ALTER TABLE {tbl} ADD COLUMN promo_code VARCHAR(30)"))
            if "discount_rupees" not in tcols:
                connection.execute(text(f"ALTER TABLE {tbl} ADD COLUMN discount_rupees INTEGER DEFAULT 0 NOT NULL"))
    for tbl in ("offers", "offer_templates"):
        if tbl in tables:
            tcols = {c["name"] for c in insp.get_columns(tbl)}
            if "target_gender" not in tcols:
                connection.execute(text(f"ALTER TABLE {tbl} ADD COLUMN target_gender VARCHAR(20) DEFAULT 'unisex' NOT NULL"))
            if "image_url" not in tcols:
                connection.execute(text(f"ALTER TABLE {tbl} ADD COLUMN image_url VARCHAR(300)"))
    if "offer_campaigns" in tables:
        ccols = {c["name"] for c in insp.get_columns("offer_campaigns")}
        if "image_url" not in ccols:
            connection.execute(text("ALTER TABLE offer_campaigns ADD COLUMN image_url VARCHAR(300)"))
    if connection.dialect.name == "postgresql" and "staff_users" in tables:
        connection.execute(text("ALTER TABLE staff_users ALTER COLUMN shop_id DROP NOT NULL"))

    head_rev = ScriptDirectory.from_config(config).get_current_head()
    if head_rev:
        connection.execute(text("CREATE TABLE IF NOT EXISTS alembic_version (version_num VARCHAR(32) NOT NULL PRIMARY KEY)"))
        connection.execute(text("DELETE FROM alembic_version"))
        connection.execute(text("INSERT INTO alembic_version (version_num) VALUES (:rev)"), {"rev": head_rev})
    connection.commit()
    return True


def run_migrations_offline():
    context.configure(url=DATABASE_URL, target_metadata=target_metadata, literal_binds=True, compare_type=True)
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online():
    connectable = engine_from_config(config.get_section(config.config_ini_section), prefix="sqlalchemy.", poolclass=pool.NullPool)
    with connectable.connect() as connection:
        if _bootstrap_unstamped_db(connection):
            return
        context.configure(connection=connection, target_metadata=target_metadata, compare_type=True)
        with context.begin_transaction():
            context.run_migrations()


run_migrations_offline() if context.is_offline_mode() else run_migrations_online()
