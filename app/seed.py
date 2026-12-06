from .config import validate_production_settings
from .database import engine
from .main import ensure_schema_compatibility, seed_demo_data


if __name__ == "__main__":
    validate_production_settings()
    ensure_schema_compatibility(engine)
    seed_demo_data()
