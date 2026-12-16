"""Multi-connection tests of the delivery locks (scratch database only).

Every worker thread borrows its own pooled connection, so these races run in real,
separate PostgreSQL transactions. Each test states an invariant that must hold under any
interleaving; a barrier lines the threads up to make the overlap likely, and a few rounds
make a lucky ordering unlikely. Without TEST_DATABASE_URL the module is skipped.
"""

# ruff: noqa: F811  (pytest fixtures are imported, then requested by argument name)
import threading
import uuid
from datetime import UTC, datetime
from functools import partial

import pytest

from backend.Services.delivery_ports import DeliveryConflict, NewDelivery
from tests.test_sql_delivery import (  # noqa: F401  (fixtures and helpers shared with that module)
    DATABASE,
    make_user,
    place_order,
    repo,
    scratch_database,
)

pytestmark = pytest.mark.skipif(not DATABASE, reason="TEST_DATABASE_URL is not set")

ROUNDS = 4


def race(*jobs):
    """Run every job in its own thread, released together; return their outcomes in order.

    An outcome is the job's return value, or the exception it raised.
    """
    barrier = threading.Barrier(len(jobs))
    outcomes: list = [None] * len(jobs)

    def run(index, job):
        barrier.wait(timeout=30)
        try:
            outcomes[index] = job()
        except Exception as error:  # noqa: BLE001  (the outcome is the assertion subject)
            outcomes[index] = error

    threads = [threading.Thread(target=run, args=(i, job)) for i, job in enumerate(jobs)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)
        assert not thread.is_alive(), "a worker is stuck: possible deadlock"
    return outcomes


def online_rider(repo):
    rider = repo.ensure_rider(make_user())
    repo.set_online(rider.id, True, datetime.now(UTC))
    return rider


def test_one_rider_cannot_take_two_orders_at_once(repo, place_order):
    for _ in range(ROUNDS):
        rider = online_rider(repo)
        first, second = place_order(), place_order()
        outcomes = race(
            partial(repo.create_delivery, NewDelivery(first, "own", rider_id=rider.id), None),
            partial(repo.create_delivery, NewDelivery(second, "own", rider_id=rider.id), None),
        )
        won = [o for o in outcomes if not isinstance(o, Exception)]
        lost = [o for o in outcomes if isinstance(o, DeliveryConflict)]
        assert len(won) == 1 and len(lost) == 1, outcomes
        assert lost[0].reason == "rider"
        assert repo.active_delivery_for_rider(rider.id).id == won[0].id


def test_one_order_cannot_be_assigned_to_two_riders(repo, place_order):
    for _ in range(ROUNDS):
        one, two = online_rider(repo), online_rider(repo)
        order_id = place_order()
        outcomes = race(
            partial(repo.create_delivery, NewDelivery(order_id, "own", rider_id=one.id), None),
            partial(repo.create_delivery, NewDelivery(order_id, "own", rider_id=two.id), None),
        )
        won = [o for o in outcomes if not isinstance(o, Exception)]
        lost = [o for o in outcomes if isinstance(o, DeliveryConflict)]
        assert len(won) == 1 and len(lost) == 1, outcomes
        assert lost[0].reason == "order"
        assert repo.latest_delivery_for_order(order_id).id == won[0].id


def test_crossed_dispatches_do_not_deadlock(repo, place_order):
    """Two riders and two orders, requested in opposite pairings, finish without a deadlock."""
    for _ in range(ROUNDS):
        one, two = online_rider(repo), online_rider(repo)
        first, second = place_order(), place_order()
        outcomes = race(
            partial(repo.create_delivery, NewDelivery(first, "own", rider_id=one.id), None),
            partial(repo.create_delivery, NewDelivery(second, "own", rider_id=two.id), None),
            partial(repo.create_delivery, NewDelivery(second, "own", rider_id=one.id), None),
            partial(repo.create_delivery, NewDelivery(first, "own", rider_id=two.id), None),
        )
        # No outcome may be a database error (a deadlock would surface as one).
        for outcome in outcomes:
            assert not isinstance(outcome, Exception) or isinstance(outcome, DeliveryConflict), (
                outcomes
            )
        # Each order has at most one live delivery and each rider at most one.
        won = [o for o in outcomes if not isinstance(o, Exception)]
        assert len({o.order_id for o in won}) == len(won)
        assert len({o.rider_id for o in won}) == len(won)
        assert len(won) >= 1


def test_only_one_transition_wins_a_race(repo, place_order):
    for _ in range(ROUNDS):
        rider = online_rider(repo)
        delivery = repo.create_delivery(NewDelivery(place_order(), "own", rider_id=rider.id), None)
        now = datetime.now(UTC)
        outcomes = race(
            partial(repo.transition, delivery.id, ("assigned",), "picked_up", None, now),
            partial(repo.transition, delivery.id, ("assigned",), "picked_up", None, now),
            partial(repo.transition, delivery.id, ("assigned",), "picked_up", None, now),
        )
        assert [o for o in outcomes if isinstance(o, Exception)] == [], outcomes
        assert sum(o is not None for o in outcomes) == 1, outcomes
        assert repo.get_delivery(delivery.id).state == "picked_up"
        with repo._tx() as cur:
            events = cur.execute(
                "SELECT COUNT(*) FROM Delivery_Events WHERE Delivery_Id = ? "
                "AND To_State = 'picked_up'",
                delivery.id,
            ).fetchone()[0]
        assert events == 1


def test_a_replayed_courier_event_is_applied_once(repo, place_order):
    for _ in range(ROUNDS):
        pending = repo.create_delivery(NewDelivery(place_order(), "uber_direct"), 1)
        ref = f"del_{uuid.uuid4().hex[:10]}"
        now = datetime.now(UTC)
        repo.attach_courier(pending.id, ref, "Carlos R", None, 20, now)
        event = f"evt_{uuid.uuid4().hex[:8]}"
        replay = partial(
            repo.apply_courier_event, "uber_direct", ref, "picked_up", now, event_id=event
        )
        outcomes = race(replay, replay, replay, replay)
        assert [o for o in outcomes if isinstance(o, Exception)] == [], outcomes
        assert sorted(outcomes) == ["applied", "duplicate", "duplicate", "duplicate"], outcomes
        with repo._tx() as cur:
            stored = cur.execute(
                "SELECT COUNT(*) FROM Delivery_Events WHERE Provider_Event_Id = ?", event
            ).fetchone()[0]
        assert stored == 1


def test_out_of_order_courier_events_never_move_the_state_backwards(repo, place_order):
    for _ in range(ROUNDS):
        pending = repo.create_delivery(NewDelivery(place_order(), "uber_direct"), 1)
        ref = f"del_{uuid.uuid4().hex[:10]}"
        now = datetime.now(UTC)
        repo.attach_courier(pending.id, ref, None, None, None, now)
        outcomes = race(
            partial(repo.apply_courier_event, "uber_direct", ref, "delivered", now),
            partial(repo.apply_courier_event, "uber_direct", ref, "picked_up", now),
            partial(repo.apply_courier_event, "uber_direct", ref, "assigned", now, eta_minutes=5),
        )
        assert [o for o in outcomes if isinstance(o, Exception)] == [], outcomes
        # Whatever order they ran in, delivered is final and nothing regresses from it.
        assert repo.get_delivery(pending.id).state == "delivered"
