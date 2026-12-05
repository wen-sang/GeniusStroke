"""
资金流水服务

负责账户资金流水事实写入、股息红利税修改/作废、重算编排与分页查询。
"""
from __future__ import annotations

from datetime import datetime
from typing import Dict, List, Optional, Tuple

from core.db_engine import db_engine
from dao.cash_flow_dao import cash_flow_dao
from dao.trade_dao import trade_dao
from utils.logger import logger
from utils.validators import ValidationError

from .history_rebuild_service import account_history_rebuild_service
from .models import CashFlow
from .mutation_rebuild_orchestrator import TradeMutationRebuildOrchestrator
from .rebuild_service import account_rebuild_service


class CashFlowService:
    """资金流水业务服务。"""

    VALID_FLOW_TYPES = {"DEPOSIT", "WITHDRAW", "ADJUST", "DIVIDEND_TAX"}
    QUERYABLE_FLOW_TYPES = {"DEPOSIT", "WITHDRAW", "ADJUST", "DIVIDEND", "DIVIDEND_TAX"}
    FLOW_DISPLAY_TYPE_MAP = {
        "DEPOSIT": "入金",
        "WITHDRAW": "出金",
        "ADJUST": "调账",
        "DIVIDEND": "分红入账",
        "DIVIDEND_TAX": "股息红利税",
    }

    def __init__(self) -> None:
        self.cash_flow_dao = cash_flow_dao
        self.trade_dao = trade_dao
        self.corporate_action_dao = None
        self.mutation_rebuild_orchestrator = TradeMutationRebuildOrchestrator(
            current_rebuild_service=account_rebuild_service,
            history_rebuild_service=account_history_rebuild_service,
        )

    @staticmethod
    def _normalize_biz_date(biz_date: Optional[str], *, required: bool = False) -> str:
        if biz_date is None or not str(biz_date).strip():
            if required:
                raise ValidationError("业务日期不能为空")
            return datetime.now().strftime("%Y-%m-%d")
        normalized = str(biz_date).strip()
        try:
            return datetime.strptime(normalized, "%Y-%m-%d").strftime("%Y-%m-%d")
        except ValueError as exc:
            raise ValidationError("业务日期格式必须为 YYYY-MM-DD") from exc

    def _resolve_dividend_tax_association(
        self,
        *,
        account_id: int,
        asset_code: Optional[str],
        related_action_id: Optional[int],
        conn,
    ) -> Tuple[Optional[str], Optional[str]]:
        normalized_code = str(asset_code).strip() if asset_code is not None else None
        if normalized_code == "":
            normalized_code = None

        if related_action_id is not None:
            ca_dao = self.corporate_action_dao
            if ca_dao is None:
                from dao.corporate_action_dao import corporate_action_dao as default_ca_dao

                ca_dao = default_ca_dao
            action = ca_dao.get_action(int(related_action_id), conn=conn)
            if not action or int(action.account_id) != int(account_id):
                raise ValidationError("关联的企业事件不存在或不属于当前账户")
            if (action.action_type or "").upper() != "CASH_DIVIDEND":
                raise ValidationError("股息红利税仅允许关联现金分红事件")
            if (action.status or "").upper() != "CONFIRMED":
                raise ValidationError("仅允许关联已确认的现金分红事件")
            if normalized_code and normalized_code != action.asset_code:
                raise ValidationError("股票代码与关联分红事件标的不一致")
            return action.asset_code, str(int(related_action_id))

        if normalized_code is not None:
            asset_type = self.trade_dao.get_asset_type(normalized_code, conn=conn)
            if not asset_type:
                raise ValidationError(f"资产档案不存在: {normalized_code}")
            if asset_type.upper() != "STOCK":
                raise ValidationError("股息红利税仅适用于股票资产")
            return normalized_code, None

        return None, None

    def create_cash_flow(
        self,
        account_id: int,
        flow_type: str,
        amount: float,
        remark: str = "",
        biz_date: Optional[str] = None,
        source_type: str = "MANUAL",
        source_ref_id: Optional[str] = None,
        adjust_direction: Optional[str] = None,
        asset_code: Optional[str] = None,
        related_action_id: Optional[int] = None,
    ) -> CashFlow:
        """
        创建一笔资金流水，并同步兼容当前账户缓存。

        `adjust_direction` 仅在 `ADJUST` 时使用，支持 `IN` / `OUT`。
        """
        normalized_type = (flow_type or "").upper()
        if normalized_type not in self.VALID_FLOW_TYPES:
            raise ValidationError(f"不支持的资金流水类型: {flow_type}")

        if amount <= 0:
            raise ValidationError("资金流水金额必须大于 0")

        has_tax_assoc = (asset_code is not None and str(asset_code).strip() != "") or (
            related_action_id is not None
        )
        if normalized_type != "DIVIDEND_TAX" and has_tax_assoc:
            raise ValidationError("仅股息红利税支持关联股票或分红事件")

        normalized_date = self._normalize_biz_date(biz_date, required=False)
        cash_delta = self._resolve_cash_delta(
            flow_type=normalized_type,
            amount=amount,
            adjust_direction=adjust_direction,
        )

        with db_engine.get_connection() as conn:
            account = self.trade_dao.get_account(account_id, conn=conn)
            if not account:
                raise ValidationError("账户不存在")

            resolved_asset_code: Optional[str] = None
            effective_source_type = source_type
            effective_source_ref_id = source_ref_id
            if normalized_type == "DIVIDEND_TAX" and has_tax_assoc:
                resolved_asset_code, resolved_ref_id = self._resolve_dividend_tax_association(
                    account_id=account_id,
                    asset_code=asset_code,
                    related_action_id=related_action_id,
                    conn=conn,
                )
                effective_source_type = "MANUAL"
                effective_source_ref_id = resolved_ref_id

            before_cash = float(account.get("cash_balance", 0.0) or 0.0)
            after_cash = before_cash + cash_delta
            if after_cash < 0 and normalized_type != "DIVIDEND_TAX":
                raise ValidationError(
                    f"资金变动后现金不能为负数: 当前 {before_cash:.2f}, 变动 {cash_delta:.2f}"
                )

            cash_flow = CashFlow(
                account_id=account_id,
                biz_date=normalized_date,
                flow_type=normalized_type,
                direction="IN" if cash_delta >= 0 else "OUT",
                amount=amount,
                asset_code=resolved_asset_code,
                remark=remark or normalized_type,
                source_type=effective_source_type,
                source_ref_id=effective_source_ref_id,
            )
            cash_flow.flow_id = self.cash_flow_dao.insert_cash_flow(cash_flow, conn=conn)
            self.trade_dao.insert_audit_log(
                account_id=account_id,
                order_id=None,
                action_type="DIVIDEND_TAX_CREATE" if normalized_type == "DIVIDEND_TAX" else normalized_type,
                before_cash=before_cash,
                after_cash=after_cash,
                amount_change=cash_delta,
                remark=remark or normalized_type,
                conn=conn,
            )
            rebuild_result = self.mutation_rebuild_orchestrator.refresh_after_mutation(
                account_id=account_id,
                from_date=normalized_date,
                live_snapshot_date=normalized_date,
                conn=conn,
            )
            history_result = rebuild_result["history_result"]
            live_snapshot_result = rebuild_result["live_snapshot_result"]

        logger.info(
            "[CASH_FLOW] Account:%s | Type:%s | Asset:%s | Amount:%s | Cash: %s -> %s | history=%s | live=%s",
            account_id,
            normalized_type,
            cash_flow.asset_code,
            amount,
            before_cash,
            after_cash,
            history_result.get("message"),
            live_snapshot_result.get("message"),
        )
        return cash_flow

    def update_dividend_tax(
        self,
        account_id: int,
        flow_id: int,
        *,
        biz_date: str,
        amount: float,
        asset_code: Optional[str] = None,
        related_action_id: Optional[int] = None,
        remark: str = "",
    ) -> Dict:
        """修改有效状态的手工股息红利税流水，并按最早受影响日期触发重算。"""
        if amount <= 0:
            raise ValidationError("资金流水金额必须大于 0")
        normalized_date = self._normalize_biz_date(biz_date, required=True)

        with db_engine.get_connection() as conn:
            account = self.trade_dao.get_account(account_id, conn=conn)
            if not account:
                raise ValidationError("账户不存在")

            existing = self.cash_flow_dao.get_cash_flow(flow_id, conn=conn)
            if not existing:
                raise ValidationError("资金流水不存在")
            if int(existing["account_id"]) != int(account_id):
                raise ValidationError("无权操作其他账户的资金流水")
            if (existing.get("flow_type") or "").upper() != "DIVIDEND_TAX":
                raise ValidationError("仅支持修改股息红利税流水")
            if (existing.get("status") or "ACTIVE").upper() != "ACTIVE":
                raise ValidationError("已作废的股息红利税流水不允许修改")

            resolved_asset_code, resolved_ref_id = self._resolve_dividend_tax_association(
                account_id=account_id,
                asset_code=asset_code,
                related_action_id=related_action_id,
                conn=conn,
            )

            old_amount = float(existing.get("amount") or 0.0)
            old_date = str(existing.get("biz_date") or normalized_date)
            cash_delta = old_amount - float(amount)
            before_cash = float(account.get("cash_balance", 0.0) or 0.0)
            after_cash = before_cash + cash_delta
            normalized_remark = (remark or "").strip() or "股息红利税"

            self.cash_flow_dao.update_cash_flow(
                flow_id=flow_id,
                biz_date=normalized_date,
                amount=amount,
                asset_code=resolved_asset_code,
                source_type="MANUAL",
                source_ref_id=resolved_ref_id,
                remark=normalized_remark,
                conn=conn,
            )
            self.trade_dao.insert_audit_log(
                account_id=account_id,
                order_id=None,
                action_type="DIVIDEND_TAX_UPDATE",
                before_cash=before_cash,
                after_cash=after_cash,
                amount_change=cash_delta,
                remark=(
                    f"UPDATE DIVIDEND_TAX #{flow_id} | "
                    f"Old [{old_date}, {old_amount:.2f}] -> New [{normalized_date}, {amount:.2f}] | "
                    f"Asset:{resolved_asset_code or '-'} | Remark:{normalized_remark}"
                ),
                conn=conn,
            )
            from_date = min(old_date, normalized_date)
            self.mutation_rebuild_orchestrator.refresh_after_mutation(
                account_id=account_id,
                from_date=from_date,
                live_snapshot_date=datetime.now().strftime("%Y-%m-%d"),
                conn=conn,
            )
            updated = self.cash_flow_dao.get_cash_flow(flow_id, conn=conn)

        logger.info(
            "[CASH_FLOW_UPDATE] Account:%s | Flow:%s | Old:(%s, %.2f) -> New:(%s, %.2f)",
            account_id,
            flow_id,
            old_date,
            old_amount,
            normalized_date,
            amount,
        )
        return updated or {}

    def cancel_dividend_tax(self, account_id: int, flow_id: int) -> Dict:
        """逻辑作废有效状态的手工股息红利税流水，并从原业务日期触发重算。"""
        with db_engine.get_connection() as conn:
            account = self.trade_dao.get_account(account_id, conn=conn)
            if not account:
                raise ValidationError("账户不存在")

            existing = self.cash_flow_dao.get_cash_flow(flow_id, conn=conn)
            if not existing:
                raise ValidationError("资金流水不存在")
            if int(existing["account_id"]) != int(account_id):
                raise ValidationError("无权操作其他账户的资金流水")
            if (existing.get("flow_type") or "").upper() != "DIVIDEND_TAX":
                raise ValidationError("仅支持作废股息红利税流水")
            if (existing.get("status") or "ACTIVE").upper() != "ACTIVE":
                raise ValidationError("该股息红利税流水已作废")

            old_amount = float(existing.get("amount") or 0.0)
            old_date = str(existing.get("biz_date") or datetime.now().strftime("%Y-%m-%d"))
            before_cash = float(account.get("cash_balance", 0.0) or 0.0)
            after_cash = before_cash + old_amount

            self.cash_flow_dao.cancel_cash_flow(flow_id, conn=conn)
            self.trade_dao.insert_audit_log(
                account_id=account_id,
                order_id=None,
                action_type="DIVIDEND_TAX_CANCEL",
                before_cash=before_cash,
                after_cash=after_cash,
                amount_change=old_amount,
                remark=(
                    f"CANCEL DIVIDEND_TAX #{flow_id} | "
                    f"Date:{old_date} | Amount:{old_amount:.2f} | Asset:{existing.get('asset_code') or '-'}"
                ),
                conn=conn,
            )
            self.mutation_rebuild_orchestrator.refresh_after_mutation(
                account_id=account_id,
                from_date=old_date,
                live_snapshot_date=datetime.now().strftime("%Y-%m-%d"),
                conn=conn,
            )

        logger.info(
            "[CASH_FLOW_CANCEL] Account:%s | Flow:%s | Date:%s | Amount:%.2f",
            account_id,
            flow_id,
            old_date,
            old_amount,
        )
        return {"flow_id": flow_id, "status": "CANCELLED"}

    def list_cash_flows(
        self,
        account_id: int,
        start_date: Optional[str] = None,
        end_date: Optional[str] = None,
        flow_type: Optional[str] = None,
        limit: int = 100,
    ) -> List[Dict]:
        """查询有效资金流水列表（保持原有数组返回契约）。"""
        normalized_type = flow_type.upper() if flow_type else None
        if normalized_type and normalized_type not in self.QUERYABLE_FLOW_TYPES:
            raise ValidationError(f"不支持的资金流水类型: {flow_type}")

        return self.cash_flow_dao.list_cash_flows(
            account_id=account_id,
            start_date=start_date,
            end_date=end_date,
            flow_type=normalized_type,
            limit=limit,
        )

    def get_cash_flows_page(
        self,
        account_id: int,
        page: int = 1,
        page_size: int = 60,
        flow_type: Optional[str] = None,
    ) -> Dict:
        """分页查询账户资金流水（含有效与已作废记录，供交易管理列表展示）。"""
        normalized_type = flow_type.strip().upper() if flow_type and flow_type.strip() else None
        if normalized_type and normalized_type not in self.QUERYABLE_FLOW_TYPES:
            raise ValidationError(f"不支持的资金流水类型: {flow_type}")

        raw_items, total_count = self.cash_flow_dao.list_cash_flows_paginated(
            account_id=account_id,
            page=page,
            page_size=page_size,
            flow_type=normalized_type,
        )
        items: List[Dict] = []
        for row in raw_items:
            row_type = (row.get("flow_type") or "").upper()
            row_status = (row.get("status") or "ACTIVE").upper()
            related_action_id: Optional[int] = None
            if row_type == "DIVIDEND_TAX" and row.get("source_ref_id"):
                try:
                    related_action_id = int(row["source_ref_id"])
                except (TypeError, ValueError):
                    related_action_id = None

            items.append(
                {
                    "row_kind": "cash_flow",
                    "row_id": int(row["flow_id"]),
                    "flow_id": int(row["flow_id"]),
                    "account_id": int(row["account_id"]),
                    "biz_date": row.get("biz_date") or "",
                    "flow_type": row_type,
                    "display_type": self.FLOW_DISPLAY_TYPE_MAP.get(row_type, row_type),
                    "direction": (row.get("direction") or "IN").upper(),
                    "amount": float(row.get("amount") or 0.0),
                    "asset_code": row.get("asset_code"),
                    "asset_name": row.get("asset_name"),
                    "status": row_status,
                    "remark": row.get("remark") or "",
                    "source_type": row.get("source_type"),
                    "source_ref_id": row.get("source_ref_id"),
                    "related_action_id": related_action_id,
                    "editable_via": (
                        "dividend_tax"
                        if row_type == "DIVIDEND_TAX" and row_status == "ACTIVE"
                        else None
                    ),
                    "created_at": row.get("created_at"),
                    "updated_at": row.get("updated_at"),
                }
            )

        total_pages = (total_count + page_size - 1) // page_size if total_count else 0
        return {
            "items": items,
            "total": total_count,
            "page": page,
            "page_size": page_size,
            "total_pages": total_pages,
        }

    def deposit(
        self,
        account_id: int,
        amount: float,
        remark: str = "",
        biz_date: Optional[str] = None,
    ) -> CashFlow:
        """手工入金。"""
        return self.create_cash_flow(
            account_id=account_id,
            flow_type="DEPOSIT",
            amount=amount,
            remark=remark or "入金",
            biz_date=biz_date,
        )

    def withdraw(
        self,
        account_id: int,
        amount: float,
        remark: str = "",
        biz_date: Optional[str] = None,
    ) -> CashFlow:
        """手工出金。"""
        return self.create_cash_flow(
            account_id=account_id,
            flow_type="WITHDRAW",
            amount=amount,
            remark=remark or "出金",
            biz_date=biz_date,
        )

    def adjust(
        self,
        account_id: int,
        amount: float,
        direction: str,
        remark: str = "",
        biz_date: Optional[str] = None,
    ) -> CashFlow:
        """手工调账。"""
        return self.create_cash_flow(
            account_id=account_id,
            flow_type="ADJUST",
            amount=amount,
            remark=remark or "调账",
            biz_date=biz_date,
            adjust_direction=direction,
        )

    def _resolve_cash_delta(
        self,
        flow_type: str,
        amount: float,
        adjust_direction: Optional[str],
    ) -> float:
        """将资金流水映射为账户现金增减值。"""
        if flow_type == "DEPOSIT":
            return amount
        if flow_type == "WITHDRAW":
            return -amount
        if flow_type == "DIVIDEND_TAX":
            return -amount
        if flow_type == "ADJUST":
            normalized_direction = (adjust_direction or "").upper()
            if normalized_direction not in {"IN", "OUT"}:
                raise ValidationError("调账必须指定方向: IN 或 OUT")
            return amount if normalized_direction == "IN" else -amount
        raise ValidationError(f"未知的资金流水类型: {flow_type}")


cash_flow_service = CashFlowService()
