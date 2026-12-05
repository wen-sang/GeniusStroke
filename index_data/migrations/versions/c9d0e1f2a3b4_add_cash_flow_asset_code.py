"""add_cash_flow_asset_code

Revision ID: c9d0e1f2a3b4
Revises: e8f9a0b1c2d3
Create Date: 2026-12-03 21:42:00.000000

"""
from typing import Sequence, Union

from alembic import op


revision: str = "c9d0e1f2a3b4"
down_revision: Union[str, Sequence[str], None] = "e8f9a0b1c2d3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    connection = op.get_bind()
    existing_columns = {
        row[1]
        for row in connection.exec_driver_sql(
            "PRAGMA table_info(account_cash_flow)"
        ).fetchall()
    }
    if "asset_code" not in existing_columns:
        connection.exec_driver_sql(
            "ALTER TABLE account_cash_flow ADD COLUMN asset_code TEXT"
        )

    connection.exec_driver_sql(
        "CREATE INDEX IF NOT EXISTS idx_cash_flow_account_asset "
        "ON account_cash_flow(account_id, asset_code)"
    )

    has_corp_action_table = (
        connection.exec_driver_sql(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'account_corporate_action'"
        ).fetchone()
        is not None
    )
    if has_corp_action_table:
        connection.exec_driver_sql(
            """
            UPDATE account_cash_flow
            SET asset_code = (
                SELECT ca.asset_code
                FROM account_corporate_action ca
                WHERE CAST(ca.action_id AS TEXT) = account_cash_flow.source_ref_id
                  AND ca.account_id = account_cash_flow.account_id
                LIMIT 1
            )
            WHERE asset_code IS NULL
              AND source_ref_id IS NOT NULL
              AND flow_type IN ('DIVIDEND', 'DIVIDEND_TAX')
            """
        )

    connection.exec_driver_sql(
        """
        UPDATE account_cash_flow
        SET source_type = 'MANUAL'
        WHERE flow_type = 'DIVIDEND_TAX'
          AND source_type = 'CORPORATE_ACTION'
        """
    )


def downgrade() -> None:
    connection = op.get_bind()
    connection.exec_driver_sql("DROP INDEX IF EXISTS idx_cash_flow_account_asset")
    existing_columns = {
        row[1]
        for row in connection.exec_driver_sql(
            "PRAGMA table_info(account_cash_flow)"
        ).fetchall()
    }
    if "asset_code" in existing_columns:
        connection.exec_driver_sql(
            "ALTER TABLE account_cash_flow DROP COLUMN asset_code"
        )
