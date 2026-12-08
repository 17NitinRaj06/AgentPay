from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from google.cloud import firestore as fs

from app.services.payments import list_agent_payments


class _Doc:
    def __init__(self, doc_id: str, data: dict[str, Any]) -> None:
        self.id = doc_id
        self._data = data

    def to_dict(self) -> dict[str, Any]:
        return self._data


class _Query:
    def __init__(self, docs: list[_Doc]) -> None:
        self.docs = docs
        self.where_args: tuple[str, str, str] | None = None
        self.order_by_args: tuple[str, str | None] | None = None
        self.limit_value: int | None = None

    def where(self, field: str, op: str, value: str) -> _Query:
        self.where_args = (field, op, value)
        return self

    def order_by(self, field: str, direction: str | None = None) -> _Query:
        self.order_by_args = (field, direction)
        return self

    def limit(self, value: int) -> _Query:
        self.limit_value = value
        return self

    def stream(self) -> Any:
        assert self.limit_value is not None
        return iter(self.docs[: self.limit_value])


class _Db:
    def __init__(self, query: _Query) -> None:
        self.query = query

    def collection(self, name: str) -> _Query:
        assert name == "payments"
        return self.query


def test_list_agent_payments_pushes_order_and_limit_to_query() -> None:
    docs = [
        _Doc(
            "pay_new",
            {
                "agent_id": "agt_a",
                "status": "SETTLED",
                "amount_paise": 200,
                "created_at": datetime(2026, 12, 7, 10, 1, tzinfo=timezone.utc),
            },
        ),
        _Doc(
            "pay_old",
            {
                "agent_id": "agt_a",
                "status": "SETTLED",
                "amount_paise": 100,
                "created_at": datetime(2026, 12, 7, 10, 0, tzinfo=timezone.utc),
            },
        ),
    ]
    query = _Query(docs)

    items = list_agent_payments(_Db(query), agent_id="agt_a", limit=2)

    assert query.where_args == ("agent_id", "==", "agt_a")
    assert query.order_by_args == ("created_at", fs.Query.DESCENDING)
    assert query.limit_value == 2
    assert [item["payment_id"] for item in items] == ["pay_new", "pay_old"]
    assert [item["amount_paise"] for item in items] == [200, 100]


def test_list_agent_payments_caps_limit_at_100() -> None:
    query = _Query([])

    list_agent_payments(_Db(query), agent_id="agt_a", limit=1000)

    assert query.limit_value == 100
