import json
import threading
from datetime import datetime, timezone

from pywebpush import WebPushException, webpush
from sqlalchemy.orm import Session

from .config import settings
from .models import PushSubscription, QueueStatus
from .queue_service import active_queue, queue_view


def notify_queue_milestones(db: Session, shop_id: int) -> None:
    if not settings.vapid_private_key:
        return
    changed = False
    pending_pushes: list[tuple[dict, str]] = []
    for entry in active_queue(db, shop_id):
        if not entry.push_subscriptions:
            continue
        view = queue_view(db, entry)
        if view["availability_message"]:
            continue
        title = body = None
        if entry.status == QueueStatus.SERVING and entry.next_notified_at is None:
            title, body = "Your barber is ready", "Please proceed to the chair."
            entry.next_notified_at = datetime.now(timezone.utc)
        elif view["people_ahead"] == 0 and entry.next_notified_at is None:
            title, body = "You are next", "Please reach the shop now."
            entry.next_notified_at = datetime.now(timezone.utc)
        elif view["people_ahead"] is not None and view["people_ahead"] <= 2 and entry.two_ahead_notified_at is None:
            unit = "turns" if view["ahead_label"] == "turns ahead" else "customers"
            title, body = f"Only two {unit} left", "Get ready to leave for the shop."
            entry.two_ahead_notified_at = datetime.now(timezone.utc)
        if not body:
            continue
        changed = True
        payload_json = json.dumps({"title": title, "body": body, "url": "/"})
        for subscription in list(entry.push_subscriptions):
            pending_pushes.append((
                {"endpoint": subscription.endpoint, "keys": {"p256dh": subscription.p256dh, "auth": subscription.auth}},
                payload_json,
            ))
    if changed:
        db.commit()
    if pending_pushes:
        def _send_batch(items: list[tuple[dict, str]]) -> None:
            for sub_info, payload in items:
                try:
                    webpush(
                        subscription_info=sub_info,
                        data=payload,
                        vapid_private_key=settings.vapid_private_key,
                        vapid_claims={"sub": settings.vapid_subject},
                        timeout=5,
                    )
                except WebPushException:
                    pass
        threading.Thread(target=_send_batch, args=(pending_pushes,), daemon=True).start()


def send_offer_push_notifications(
    db: Session,
    subscriptions: list[PushSubscription],
    title: str,
    body: str,
    url: str,
) -> tuple[int, int]:
    """Send a promotional web push notification to a list of PushSubscription rows.

    Returns (sent_count, failed_count) and removes expired 404/410 subscriptions.
    """
    if not settings.vapid_private_key or not subscriptions:
        return 0, len(subscriptions) if subscriptions else 0

    sent = 0
    failed = 0
    seen_endpoints: set[str] = set()
    removed = False
    for sub in list(subscriptions):
        if sub.endpoint in seen_endpoints:
            continue
        seen_endpoints.add(sub.endpoint)
        try:
            webpush(
                subscription_info={"endpoint": sub.endpoint, "keys": {"p256dh": sub.p256dh, "auth": sub.auth}},
                data=json.dumps({"title": title, "body": body, "url": url}),
                vapid_private_key=settings.vapid_private_key,
                vapid_claims={"sub": settings.vapid_subject},
                timeout=5,
            )
            sent += 1
        except WebPushException as exc:
            failed += 1
            if getattr(exc.response, "status_code", None) in (404, 410):
                db.delete(sub)
                removed = True
        except Exception:
            failed += 1
    if removed:
        db.commit()
    return sent, failed
