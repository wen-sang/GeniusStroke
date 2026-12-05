"""
资金流水数据访问层 (CashFlow DAO)

管理 account_cash_flow 表的新增、修改、逻辑作废与查询。
"""
from typing import Dict, List, Optional, Tuple

from dao.base_dao import BaseDAO
from core.trade.models import CashFlow


class CashFlowDAO(BaseDAO):
    """资金流水数据访问对象"""

    @property
    def table_name(self) -> str:
        return "account_cash_flow"

    @staticmethod
    def _table_columns(conn, table_name: str = "account_cash_flow") -> set[str]:
        cursor = conn.cursor()
        cursor.execute(f"PRAGMA table_info({table_name})")
        return {row[1] for row in cursor.fetchall()}

    @staticmethod
    def _has_table(conn, table_name: str) -> bool:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
            (table_name,),
        )
        return cursor.fetchone() is not None

    def insert_cash_flow(self, cash_flow: CashFlow, conn=None) -> int:
        """插入一笔资金流水并返回 flow_id。"""
        if conn is not None:
            return self._insert_cash_flow_with_connection(cash_flow, conn)

        with self.db_engine.get_connection() as write_conn:
            return self._insert_cash_flow_with_connection(cash_flow, write_conn)

    def _insert_cash_flow_with_connection(self, cash_flow: CashFlow, conn) -> int:
        columns = self._table_columns(conn)
        has_asset_code = "asset_code" in columns
        if has_asset_code:
            sql = """
            INSERT INTO account_cash_flow (
                account_id, biz_date, flow_type, direction, amount, asset_code, status, remark,
                source_type, source_ref_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'), datetime('now', 'localtime'))
            """
            params = (
                cash_flow.account_id,
                cash_flow.biz_date,
                cash_flow.flow_type,
                cash_flow.direction,
                cash_flow.amount,
                cash_flow.asset_code,
                cash_flow.status,
                cash_flow.remark,
                cash_flow.source_type,
                cash_flow.source_ref_id,
            )
        else:
            sql = """
            INSERT INTO account_cash_flow (
                account_id, biz_date, flow_type, direction, amount, status, remark, source_type, source_ref_id,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'), datetime('now', 'localtime'))
            """
            params = (
                cash_flow.account_id,
                cash_flow.biz_date,
                cash_flow.flow_type,
                cash_flow.direction,
                cash_flow.amount,
                cash_flow.status,
                cash_flow.remark,
                cash_flow.source_type,
                cash_flow.source_ref_id,
            )
        cursor = conn.cursor()
        cursor.execute(sql, params)
        return cursor.lastrowid

    def get_cash_flow(self, flow_id: int, conn=None) -> Optional[Dict]:
        """按主键查询单条资金流水（含可选标的名称）。"""
        if conn is not None:
            return self._get_cash_flow_with_connection(flow_id, conn)

        with self.db_engine.get_connection(readonly=True) as ro_conn:
            return self._get_cash_flow_with_connection(flow_id, ro_conn)

    def _get_cash_flow_with_connection(self, flow_id: int, conn) -> Optional[Dict]:
        select_clause, join_clause = self._build_projection_and_join(conn)
        sql = f"""
        SELECT {select_clause}
        FROM {self.table_name} cf
        {join_clause}
        WHERE cf.flow_id = ?
        LIMIT 1
        """
        cursor = conn.cursor()
        cursor.execute(sql, (flow_id,))
        row = cursor.fetchone()
        if not row:
            return None
        return self._row_to_dict(cursor, row)

    def update_cash_flow(
        self,
        flow_id: int,
        *,
        biz_date: str,
        amount: float,
        asset_code: Optional[str],
        source_type: str,
        source_ref_id: Optional[str],
        remark: str,
        conn=None,
    ) -> None:
        """更新指定资金流水核心字段。"""
        if conn is not None:
            self._update_cash_flow_with_connection(
                flow_id=flow_id,
                biz_date=biz_date,
                amount=amount,
                asset_code=asset_code,
                source_type=source_type,
                source_ref_id=source_ref_id,
                remark=remark,
                conn=conn,
            )
            return

        with self.db_engine.get_connection() as write_conn:
            self._update_cash_flow_with_connection(
                flow_id=flow_id,
                biz_date=biz_date,
                amount=amount,
                asset_code=asset_code,
                source_type=source_type,
                source_ref_id=source_ref_id,
                remark=remark,
                conn=write_conn,
            )

    def _update_cash_flow_with_connection(
        self,
        *,
        flow_id: int,
        biz_date: str,
        amount: float,
        asset_code: Optional[str],
        source_type: str,
        source_ref_id: Optional[str],
        remark: str,
        conn,
    ) -> None:
        columns = self._table_columns(conn)
        if "asset_code" in columns:
            sql = """
            UPDATE account_cash_flow
            SET biz_date = ?,
                amount = ?,
                asset_code = ?,
                source_type = ?,
                source_ref_id = ?,
                remark = ?,
                updated_at = datetime('now', 'localtime')
            WHERE flow_id = ?
            """
            params = (biz_date, amount, asset_code, source_type, source_ref_id, remark, flow_id)
        else:
            sql = """
            UPDATE account_cash_flow
            SET biz_date = ?,
                amount = ?,
                source_type = ?,
                source_ref_id = ?,
                remark = ?,
                updated_at = datetime('now', 'localtime')
            WHERE flow_id = ?
            """
            params = (biz_date, amount, source_type, source_ref_id, remark, flow_id)
        conn.execute(sql, params)

    def cancel_cash_flow(self, flow_id: int, conn=None) -> None:
        """将指定资金流水逻辑作废（status='CANCELLED'）。"""
        sql = """
        UPDATE account_cash_flow
        SET status = 'CANCELLED',
            updated_at = datetime('now', 'localtime')
        WHERE flow_id = ?
        """
        if conn is not None:
            conn.execute(sql, (flow_id,))
            return

        with self.db_engine.get_connection() as write_conn:
            write_conn.execute(sql, (flow_id,))

    def _build_projection_and_join(self, conn) -> Tuple[str, str]:
        columns = self._table_columns(conn)
        has_asset_code = "asset_code" in columns
        has_status = "status" in columns
        has_asset_meta = has_asset_code and self._has_table(conn, "sys_asset_meta")

        asset_code_expr = "cf.asset_code" if has_asset_code else "NULL AS asset_code"
        asset_name_expr = "m.asset_name" if has_asset_meta else "NULL AS asset_name"
        status_expr = "COALESCE(cf.status, 'ACTIVE') AS status" if has_status else "'ACTIVE' AS status"
        join_clause = "LEFT JOIN sys_asset_meta m ON cf.asset_code = m.asset_code" if has_asset_meta else ""

        select_clause = f"""
            cf.flow_id, cf.account_id, cf.biz_date, cf.flow_type, cf.direction, cf.amount,
            {asset_code_expr}, {asset_name_expr}, {status_expr}, cf.remark,
            cf.source_type, cf.source_ref_id, cf.created_at, cf.updated_at
        """
        return select_clause, join_clause

    def list_cash_flows(
        self,
        account_id: int,
        start_date: Optional[str] = None,
        end_date: Optional[str] = None,
        flow_type: Optional[str] = None,
        limit: int = 100,
    ) -> List[Dict]:
        """按账户查询有效资金流水。"""
        with self.db_engine.get_connection(readonly=True) as conn:
            columns = self._table_columns(conn)
            has_status = "status" in columns
            select_clause, join_clause = self._build_projection_and_join(conn)
            status_filter = "AND COALESCE(cf.status, 'ACTIVE') = 'ACTIVE'" if has_status else ""
            sql = f"""
            SELECT {select_clause}
            FROM {self.table_name} cf
            {join_clause}
            WHERE cf.account_id = ?
              {status_filter}
            """
            params: List[object] = [account_id]

            if start_date:
                sql += " AND cf.biz_date >= ?"
                params.append(start_date)
            if end_date:
                sql += " AND cf.biz_date <= ?"
                params.append(end_date)
            if flow_type:
                sql += " AND cf.flow_type = ?"
                params.append(flow_type)

            sql += " ORDER BY cf.biz_date DESC, cf.flow_id DESC LIMIT ?"
            params.append(limit)

            cursor = conn.cursor()
            cursor.execute(sql, tuple(params))
            rows = cursor.fetchall()
            return self._rows_to_dicts(cursor, rows)

    def list_cash_flows_paginated(
        self,
        account_id: int,
        page: int = 1,
        page_size: int = 60,
        flow_type: Optional[str] = None,
    ) -> Tuple[List[Dict], int]:
        """分页查询账户资金流水（包含有效与已作废记录，用于前端流水管理列表）。"""
        offset = (page - 1) * page_size
        with self.db_engine.get_connection(readonly=True) as conn:
            select_clause, join_clause = self._build_projection_and_join(conn)
            where_clause = "WHERE cf.account_id = ?"
            params: List[object] = [account_id]
            if flow_type:
                where_clause += " AND cf.flow_type = ?"
                params.append(flow_type)

            count_sql = f"SELECT COUNT(*) FROM {self.table_name} cf {where_clause}"
            cursor = conn.cursor()
            cursor.execute(count_sql, tuple(params))
            total_count = int(cursor.fetchone()[0] or 0)

            list_sql = f"""
            SELECT {select_clause}
            FROM {self.table_name} cf
            {join_clause}
            {where_clause}
            ORDER BY cf.biz_date DESC, cf.flow_id DESC
            LIMIT ? OFFSET ?
            """
            cursor.execute(list_sql, tuple([*params, page_size, offset]))
            items = self._rows_to_dicts(cursor, cursor.fetchall())
            return items, total_count

    def sum_external_cash_delta(
        self,
        account_id: int,
        start_date: str,
        end_date: str,
        conn=None,
    ) -> float:
        """汇总指定区间内外部现金流净额。"""
        if conn is not None:
            return self._sum_external_cash_delta_with_connection(
                account_id=account_id,
                start_date=start_date,
                end_date=end_date,
                conn=conn,
            )

        with self.db_engine.get_connection(readonly=True) as ro_conn:
            return self._sum_external_cash_delta_with_connection(
                account_id=account_id,
                start_date=start_date,
                end_date=end_date,
                conn=ro_conn,
            )

    def _sum_external_cash_delta_with_connection(
        self,
        account_id: int,
        start_date: str,
        end_date: str,
        conn,
    ) -> float:
        has_status_column = "status" in self._table_columns(conn)
        status_filter = "AND COALESCE(status, 'ACTIVE') = 'ACTIVE'" if has_status_column else ""
        cursor = conn.cursor()
        cursor.execute(
            f"""
            SELECT direction, amount
            FROM {self.table_name}
            WHERE account_id = ?
              AND biz_date > ?
              AND biz_date <= ?
              {status_filter}
              AND flow_type IN ('DEPOSIT', 'WITHDRAW', 'ADJUST')
            """,
            (account_id, start_date, end_date),
        )
        total = 0.0
        for direction, amount in cursor.fetchall():
            signed = float(amount or 0.0)
            total += signed if direction == "IN" else -signed
        return total


cash_flow_dao = CashFlowDAO()
