from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import and_, case, select
from sqlalchemy.orm import Session, joinedload

from .models import Appointment, Barber, QueueEntry, QueueStatus, Shop


ACTIVE_STATUSES = (QueueStatus.WAITING, QueueStatus.SERVING)


def active_queue(db: Session, shop_id: int) -> list[QueueEntry]:
    priority_order = case(
        (and_(QueueEntry.source == "appointment", QueueEntry.priority_active.is_(True)), 0), else_=1
    )
    statement = (
        select(QueueEntry)
        .options(joinedload(QueueEntry.shop), joinedload(QueueEntry.service), joinedload(QueueEntry.barber), joinedload(QueueEntry.appointment))
        .where(QueueEntry.shop_id == shop_id, QueueEntry.status.in_(ACTIVE_STATUSES))
        .order_by(priority_order, QueueEntry.joined_at, QueueEntry.id)
    )
    return list(db.scalars(statement).all())


def entry_duration(entry: QueueEntry) -> int:
    if entry.total_duration_minutes:
        return entry.total_duration_minutes
    if entry.appointment and entry.appointment.total_duration_minutes:
        return entry.appointment.total_duration_minutes
    return entry.service.duration_minutes if entry.service else 20


def queue_metrics(db: Session, shop_id: int, entries: list[QueueEntry] | None = None) -> tuple[dict[int, dict], int]:
    """Simulate the continuously moving queue over the active barber lanes."""
    if entries is None:
        entries = active_queue(db, shop_id)
    barber_ids = list(db.scalars(select(Barber.id).where(
        Barber.shop_id == shop_id, Barber.is_active.is_(True)
    ).order_by(Barber.id)).all())
    solo_owner_lane = not barber_ids
    if solo_owner_lane:
        barber_ids = [0]

    workloads = {barber_id: 0 for barber_id in barber_ids}
    customers_before = {barber_id: 0 for barber_id in barber_ids}
    now = datetime.now(timezone.utc)
    reservations: dict[int, list[Appointment]] = {barber_id: [] for barber_id in barber_ids}
    appt_query = select(Appointment).where(
        Appointment.shop_id == shop_id,
        Appointment.status.in_(("booked", "confirmed", "queued")),
        Appointment.scheduled_at >= now,
    )
    if not solo_owner_lane:
        appt_query = appt_query.where(Appointment.barber_id.in_(barber_ids))
    for appt in db.scalars(appt_query.order_by(Appointment.scheduled_at)).all():
        lane_id = 0 if solo_owner_lane else appt.barber_id
        if lane_id in reservations:
            reservations[lane_id].append(appt)

    PREPARATION_BUFFER_MINUTES = 5

    def wait_with_reservations(barber_id: int, duration: int) -> int:
        candidate = now + timedelta(minutes=workloads[barber_id])
        buffer = timedelta(minutes=PREPARATION_BUFFER_MINUTES)
        for appointment in reservations[barber_id]:
            start = appointment.scheduled_at if appointment.scheduled_at.tzinfo else appointment.scheduled_at.replace(tzinfo=timezone.utc)
            appt_duration = appointment.total_duration_minutes or (appointment.service.duration_minutes if appointment.service else 30)
            end = start + timedelta(minutes=appt_duration)
            if candidate >= end:
                continue
            if candidate < start:
                # If service + preparation buffer fits before next appointment start, utilize this open gap
                if candidate + timedelta(minutes=duration) <= start - buffer:
                    break
                candidate = end
            else:
                candidate = end
        return max(0, int((candidate - now).total_seconds() // 60))

    # Serving customers contribute remaining time, but not a displayed turn.
    for entry in entries:
        if entry.status != QueueStatus.SERVING:
            continue
        assigned = entry.barber_id if entry.barber_id in workloads else min(
            workloads, key=lambda barber_id: (workloads[barber_id], barber_id)
        )
        remaining = entry_duration(entry)
        if entry.started_at:
            started_at = entry.started_at if entry.started_at.tzinfo else entry.started_at.replace(tzinfo=timezone.utc)
            elapsed = max(0, int((now - started_at).total_seconds() // 60))
            if elapsed >= remaining:
                remaining = max(2, 5 - ((elapsed - remaining) % 5))
            else:
                remaining = max(1, remaining - elapsed)
        else:
            remaining = max(5, remaining // 2)
        workloads[assigned] += remaining

    metrics: dict[int, dict] = {}
    waiting_index = 0
    shop = db.get(Shop, shop_id)
    try:
        shop_tz = ZoneInfo(shop.timezone) if shop and shop.timezone else ZoneInfo("Asia/Kolkata")
    except Exception:
        shop_tz = timezone.utc

    for entry in (item for item in entries if item.status == QueueStatus.WAITING):
        if entry.barber_id is not None and entry.barber_id not in workloads:
            metrics[entry.id] = {"wait": 0, "ahead": 0,
                                 "message": "Selected barber unavailable - reassignment required"}
            continue
        eligible_ids = [entry.barber_id] if entry.barber_id is not None else barber_ids
        duration = entry_duration(entry)
        assigned = min(eligible_ids, key=lambda barber_id: (wait_with_reservations(barber_id, duration), barber_id))
        # Any-barber customers display stable FIFO service rounds. Barber-specific
        # customers display only the work queued on their selected barber's lane.
        ahead = waiting_index // len(barber_ids) if entry.barber_id is None else customers_before[assigned]
        if entry.source == "appointment":
            entry_time = entry.joined_at if entry.joined_at.tzinfo else entry.joined_at.replace(tzinfo=timezone.utc)
            if entry_time > now:
                mins_to_start = max(0, int((entry_time - now).total_seconds() // 60))
                adjusted_wait = mins_to_start
                time_str = entry_time.astimezone(shop_tz).strftime("%I:%M %p")
                msg = f"Scheduled for {time_str}"
            else:
                adjusted_wait = wait_with_reservations(assigned, duration)
                msg = "Priority appointment active"
                workloads[assigned] = adjusted_wait + duration
        else:
            adjusted_wait = wait_with_reservations(assigned, duration)
            msg = None
            workloads[assigned] = adjusted_wait + duration
        metrics[entry.id] = {"wait": adjusted_wait, "ahead": ahead, "message": msg}
        customers_before[assigned] += 1
        waiting_index += 1
    return metrics, len(barber_ids)


def estimated_waits(db: Session, shop_id: int) -> dict[int, int]:
    metrics, _ = queue_metrics(db, shop_id)
    return {entry_id: values["wait"] for entry_id, values in metrics.items()}


def estimated_new_join_wait(db: Session, shop_id: int, barber_id: int | None = None) -> int:
    """Return estimated wait in minutes before a newly joining customer can start service."""
    entries = active_queue(db, shop_id)
    barber_ids = list(db.scalars(select(Barber.id).where(
        Barber.shop_id == shop_id, Barber.is_active.is_(True)
    ).order_by(Barber.id)).all())
    if not barber_ids:
        barber_ids = [0]
    workloads = {bid: 0 for bid in barber_ids}
    now = datetime.now(timezone.utc)
    for entry in entries:
        dur = entry_duration(entry)
        if entry.status == QueueStatus.SERVING:
            if entry.started_at:
                started = entry.started_at if entry.started_at.tzinfo else entry.started_at.replace(tzinfo=timezone.utc)
                elapsed = max(0, int((now - started).total_seconds() // 60))
                rem = max(1, dur - elapsed)
            else:
                rem = dur
            target = entry.barber_id if entry.barber_id in workloads else barber_ids[0]
            workloads[target] += rem
        elif entry.status == QueueStatus.WAITING:
            if entry.source == "appointment":
                entry_time = entry.joined_at if entry.joined_at.tzinfo else entry.joined_at.replace(tzinfo=timezone.utc)
                if entry_time > now:
                    continue
            if entry.barber_id in workloads:
                workloads[entry.barber_id] += dur
            else:
                least_busy = min(barber_ids, key=lambda bid: (workloads[bid], bid))
                workloads[least_busy] += dur
    if barber_id is not None and barber_id in workloads:
        return workloads[barber_id]
    return min(workloads.values()) if workloads else 0


def _format_queue_entry(
    entry: QueueEntry,
    waiting_pos_map: dict[int, int],
    metrics: dict[int, dict],
    active_barber_count: int,
    calculated_at: str,
) -> dict:
    ahead_label = "turns ahead" if active_barber_count > 1 else "people ahead"
    availability_message = None
    if entry.status == QueueStatus.WAITING and entry.id in waiting_pos_map:
        position = waiting_pos_map[entry.id]
        entry_metrics = metrics.get(entry.id, {"wait": 0, "ahead": 0, "message": None})
        people_ahead = entry_metrics["ahead"]
        estimated_wait = entry_metrics["wait"]
        availability_message = entry_metrics["message"]
    elif entry.status == QueueStatus.SERVING:
        position, people_ahead, estimated_wait = 0, 0, 0
    else:
        position, people_ahead, estimated_wait = None, None, 0

    token = f"B{(entry.appointment.daily_booking_number or entry.appointment.id):02d}" if entry.appointment_id else f"A{(entry.daily_token_number or entry.id):02d}"
    service_name = entry.service_names or (entry.appointment.service_names if entry.appointment and entry.appointment.service_names else entry.service.name if entry.service else "Service not assigned")
    service_ids = entry.service_ids or (entry.appointment.service_ids if entry.appointment else ([entry.service_id] if entry.service_id else []))
    return {"id": entry.id, "public_token": entry.public_token, "token": token, "shop_id": entry.shop_id,
            "shop_name": entry.shop.name if entry.shop else None,
            "service_id": entry.service_id, "service_ids": service_ids, "customer_name": entry.customer_name,
            "email": entry.email, "service_name": service_name, "barber_id": entry.barber_id,
            "barber_name": entry.barber.name if entry.barber else None, "status": entry.status,
            "position": position, "people_ahead": people_ahead, "ahead_label": ahead_label,
            "estimated_wait_minutes": estimated_wait, "availability_message": availability_message,
            "calculated_at": calculated_at,
            "source": entry.source,
            "promo_code": entry.promo_code,
            "discount_rupees": entry.discount_rupees or 0,
            "total_price_rupees": entry.total_price_rupees,
            "joined_at": entry.joined_at}


def queue_views_batch(
    db: Session,
    shop_id: int,
    entries: list[QueueEntry],
    active_entries: list[QueueEntry] | None = None,
) -> list[dict]:
    if not entries:
        return []
    if active_entries is None:
        active_entries = active_queue(db, shop_id)
    waiting_pos_map = {item.id: idx + 1 for idx, item in enumerate(i for i in active_entries if i.status == QueueStatus.WAITING)}
    metrics, active_barber_count = queue_metrics(db, shop_id, entries=active_entries)
    calculated_at = datetime.now(timezone.utc).isoformat()
    return [_format_queue_entry(entry, waiting_pos_map, metrics, active_barber_count, calculated_at) for entry in entries]


def queue_view(db: Session, entry: QueueEntry) -> dict:
    entries = active_queue(db, entry.shop_id)
    waiting_pos_map = {item.id: idx + 1 for idx, item in enumerate(i for i in entries if i.status == QueueStatus.WAITING)}
    metrics, active_barber_count = queue_metrics(db, entry.shop_id, entries=entries)
    return _format_queue_entry(entry, waiting_pos_map, metrics, active_barber_count, datetime.now(timezone.utc).isoformat())
