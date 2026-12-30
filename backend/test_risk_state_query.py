"""Risk-state query regressions; execute its portable predicates on scratch rows.

The production schema and migrations are still verified on PostgreSQL by CI.
Here the selection can be tested without a PostgreSQL service, using only the
portable AgentTrade table and the real SELECT; result objects keep UTC tzinfo.
"""

import unittest
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import testsupport  # noqa: F401 - set synthetic configuration before imports
import agent_db
from pg_models import AgentTrade
from sqlalchemy import create_engine
from sqlalchemy.orm import Session


class TestRiskStateQuery(unittest.IsolatedAsyncioTestCase):
    async def test_old_real_positions_survive_daily_boundary(self):
        now = datetime.now(UTC)
        prior = now - timedelta(days=2)
        rows = [
            AgentTrade(
                id="old-live",
                user_id="u",
                market_id=4,
                side="long",
                entry_price=100.0,
                size=7.0,
                opened_at=prior,
                status="sent",
            ),
            AgentTrade(
                id="old-paper",
                user_id="u",
                market_id=4,
                side="long",
                entry_price=100.0,
                size=10.0,
                opened_at=prior,
                status="dry_run",
            ),
            AgentTrade(
                id="today-paper",
                user_id="u",
                market_id=4,
                side="long",
                entry_price=100.0,
                size=1.0,
                opened_at=now,
                status="dry_run",
            ),
            AgentTrade(
                id="other-live",
                user_id="different",
                market_id=4,
                side="long",
                entry_price=100.0,
                size=8.0,
                opened_at=prior,
                status="sent",
            ),
            AgentTrade(
                id="closed-today",
                user_id="u",
                market_id=4,
                side="long",
                entry_price=100.0,
                exit_price=200.0,
                size=1.0,
                opened_at=prior,
                closed_at=now,
                status="sent",
            ),
            AgentTrade(
                id="closed-before",
                user_id="u",
                market_id=4,
                side="long",
                entry_price=100.0,
                exit_price=200.0,
                size=1.0,
                opened_at=prior,
                closed_at=prior,
                status="sent",
            ),
        ]
        originals = {row.id: row for row in rows}
        engine = create_engine("sqlite://")
        try:
            AgentTrade.__table__.create(engine)
            with Session(engine, expire_on_commit=False) as session:
                session.add_all(rows)
                session.commit()

                class LocalSession:
                    async def __aenter__(self):
                        return self

                    async def __aexit__(self, *_exc):
                        pass

                    async def scalars(self, statement):
                        class Result:
                            def all(self):
                                return [
                                    originals[r.id]
                                    for r in session.scalars(statement).all()
                                ]

                        return Result()

                with patch.object(agent_db, "async_session_factory", LocalSession):
                    state = await agent_db.risk_state_today("u")
            self.assertEqual(state.volume_today_usd, 300.0)
            self.assertEqual(state.open_position_usd, {4: 700.0})
        finally:
            engine.dispose()
