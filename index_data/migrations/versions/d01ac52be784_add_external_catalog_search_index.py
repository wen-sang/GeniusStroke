"""目录搜索分页覆盖索引。"""
from alembic import op

revision = "d01ac52be784"
down_revision = "c9d0e1f2a3b4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index(
        "idx_external_catalog_active_search",
        "dat_external_asset_catalog",
        ["source_id", "is_active", "asset_code", "external_symbol",
         "asset_name", "asset_type", "exchange"],
    )


def downgrade() -> None:
    op.drop_index("idx_external_catalog_active_search", table_name="dat_external_asset_catalog")
