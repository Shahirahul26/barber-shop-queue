"""Generate updated HD demo videos for GroomNize's new Angular UI.

Produces:
  - app/static/customer_demo.mp4  (Customer walkthrough)
  - app/static/demo.mp4           (Barber & Shop Owner walkthrough)

Uses an isolated temporary SQLite database and local FastAPI server on port 8765
so your working database is never modified.
"""
from __future__ import annotations

import asyncio
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import edge_tts
import imageio_ffmpeg
from playwright.sync_api import Page, sync_playwright

ROOT = Path(__file__).resolve().parent
STATIC_DIR = ROOT / "app" / "static"
FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
VOICE = "en-IN-NeerjaNeural"
PORT = 8765
BASE_URL = f"http://127.0.0.1:{PORT}"
VIEWPORT = {"width": 1280, "height": 720}

CURSOR_JS = """
(() => {
  try {
    if (!localStorage.getItem('groomnizeCustomerDeviceId')) {
      localStorage.setItem('groomnizeCustomerDeviceId', 'demo-customer-device-001');
    }
    if (!localStorage.getItem('groomnizeStaffDeviceId')) {
      localStorage.setItem('groomnizeStaffDeviceId', 'demo-staff-device-001');
    }
  } catch {}
  if (document.getElementById('__demo_cursor')) return;
  const el = document.createElement('div');
  el.id = '__demo_cursor';
  Object.assign(el.style, {
    position: 'fixed',
    left: '-40px',
    top: '-40px',
    width: '22px',
    height: '22px',
    borderRadius: '50%',
    background: 'rgba(212, 238, 84, 0.85)',
    border: '2.5px solid #102f26',
    boxShadow: '0 0 0 4px rgba(212, 238, 84, 0.30)',
    pointerEvents: 'none',
    zIndex: '2147483647',
    transform: 'translate(-50%, -50%)',
    transition: 'transform 0.08s ease-out',
  });
  document.documentElement.appendChild(el);
  window.addEventListener('mousemove', e => {
    el.style.left = e.clientX + 'px';
    el.style.top = e.clientY + 'px';
  }, { passive: true });
  window.addEventListener('mousedown', () => {
    el.style.transform = 'translate(-50%, -50%) scale(0.75)';
  }, { passive: true });
  window.addEventListener('mouseup', () => {
    el.style.transform = 'translate(-50%, -50%) scale(1)';
  }, { passive: true });
})();
"""


async def _tts(text: str, out_mp3: Path) -> None:
    communicate = edge_tts.Communicate(text, VOICE, rate="+4%")
    await communicate.save(str(out_mp3))


def make_tts(text: str, out_mp3: Path) -> float:
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=1) as pool:
        pool.submit(lambda: asyncio.run(_tts(text, out_mp3))).result()
    return probe_duration(out_mp3)


def probe_duration(media_path: Path) -> float:
    cmd = [FFMPEG, "-i", str(media_path)]
    proc = subprocess.run(cmd, capture_output=True, text=True)
    for line in proc.stderr.splitlines():
        if "Duration:" in line:
            raw = line.split("Duration:")[1].split(",")[0].strip()
            h, m, s = raw.split(":")
            return int(h) * 3600 + int(m) * 60 + float(s)
    return 4.0


def seed_isolated_db(db_path: Path) -> dict[str, int]:
    """Create a fresh SQLite DB with rich demo data for both videos."""
    os.environ["DATABASE_URL"] = f"sqlite:///{db_path.as_posix()}"
    os.environ["API_ONLY_DOCS"] = "false"
    os.environ["ENVIRONMENT"] = "development"

    from app.database import Base, SessionLocal, engine
    from app.models import (
        Appointment,
        Barber,
        BarberProfile,
        CustomerUser,
        Offer,
        QueueEntry,
        QueueStatus,
        Rating,
        Service,
        ServicePackage,
        Shop,
        ShopBarberMembership,
        StaffUser,
        TrustedDeviceSession,
    )
    from app.security import hash_password

    Base.metadata.create_all(bind=engine)
    now = datetime.now(timezone.utc)

    with SessionLocal() as db:
        # 1. Primary Demo Shop: Royal Crown Unisex Lounge
        royal = Shop(
            name="Royal Crown Unisex Lounge",
            slug="royal-crown-unisex-lounge",
            address="Shop 14, MG Road, Bandra West, Mumbai",
            phone="9876543210",
            gender_type="unisex",
            approval_status="approved",
            latitude=19.0607,
            longitude=72.8362,
            opens_at="08:00",
            closes_at="23:00",
            timezone="Asia/Kolkata",
            appointments_enabled=True,
            photo_url="/stitch/home/hero_salon_editorial.jpg",
        )
        db.add(royal)
        db.flush()

        s_hair = Service(
            shop_id=royal.id,
            name="Classic Haircut",
            description="Precision cut & wash. Price may vary slightly for long hair.",
            duration_minutes=25,
            price_rupees=250,
            sell_price_rupees=300,
            discount_type="flat",
            discount_value=50,
        )
        s_beard = Service(
            shop_id=royal.id,
            name="Beard Trim & Styling",
            description="Hot towel finish with sharp line-up.",
            duration_minutes=15,
            price_rupees=150,
            sell_price_rupees=180,
            discount_type="flat",
            discount_value=30,
        )
        s_spa = Service(
            shop_id=royal.id,
            name="Keratin Hair Spa",
            description="Deep nourishment & steam therapy. Price varies by hair length.",
            duration_minutes=45,
            price_rupees=950,
            sell_price_rupees=1200,
            discount_type="flat",
            discount_value=250,
        )
        s_facial = Service(
            shop_id=royal.id,
            name="De-Tan Glow Facial",
            description="Organic brightening cleanse & massage.",
            duration_minutes=35,
            price_rupees=650,
            sell_price_rupees=800,
            discount_type="flat",
            discount_value=150,
        )
        db.add_all([s_hair, s_beard, s_spa, s_facial])
        db.flush()

        pkg_groom = ServicePackage(
            shop_id=royal.id,
            name="Executive Grooming Combo",
            items=[
                {"service_id": s_hair.id, "service_name": s_hair.name, "quantity": 1, "duration_minutes": 25, "price_rupees": 250},
                {"service_id": s_beard.id, "service_name": s_beard.name, "quantity": 1, "duration_minutes": 15, "price_rupees": 150},
            ],
            total_duration_minutes=40,
            sell_price_rupees=400,
            discount_type="flat",
            discount_value=51,
            offer_price_rupees=349,
            is_active=True,
        )
        pkg_glow = ServicePackage(
            shop_id=royal.id,
            name="Festive Glow Package",
            items=[
                {"service_id": s_spa.id, "service_name": s_spa.name, "quantity": 1, "duration_minutes": 45, "price_rupees": 950},
                {"service_id": s_facial.id, "service_name": s_facial.name, "quantity": 1, "duration_minutes": 35, "price_rupees": 650},
            ],
            total_duration_minutes=80,
            sell_price_rupees=1600,
            discount_type="flat",
            discount_value=201,
            offer_price_rupees=1399,
            is_active=True,
        )
        db.add_all([pkg_groom, pkg_glow])
        db.flush()

        b1_profile = BarberProfile(barber_number="BRB-RC101", full_name="Arjun Kapoor", specialities=["Fades", "Beard Styling"], career_started_on=date(2019, 4, 1))
        b2_profile = BarberProfile(barber_number="BRB-RC102", full_name="Meera Nair", specialities=["Hair Spa", "Styling"], career_started_on=date(2020, 7, 15))
        b3_profile = BarberProfile(barber_number="BRB-RC103", full_name="Rohan Shah", specialities=["Classic Cuts", "Grooming"], career_started_on=date(2021, 2, 10))
        db.add_all([b1_profile, b2_profile, b3_profile])
        db.flush()

        m1 = ShopBarberMembership(shop_id=royal.id, barber_profile_id=b1_profile.id, status="active")
        m2 = ShopBarberMembership(shop_id=royal.id, barber_profile_id=b2_profile.id, status="active")
        m3 = ShopBarberMembership(shop_id=royal.id, barber_profile_id=b3_profile.id, status="active")
        db.add_all([m1, m2, m3])
        db.flush()

        b1 = Barber(shop_id=royal.id, name="Arjun Kapoor", barber_profile_id=b1_profile.id, membership_id=m1.id, is_active=True)
        b2 = Barber(shop_id=royal.id, name="Meera Nair", barber_profile_id=b2_profile.id, membership_id=m2.id, is_active=True)
        b3 = Barber(shop_id=royal.id, name="Rohan Shah", barber_profile_id=b3_profile.id, membership_id=m3.id, is_active=True)
        db.add_all([b1, b2, b3])
        db.flush()

        # Staff owner + barber login
        owner = StaffUser(
            shop_id=royal.id,
            name="Vikram Verma",
            email="vikram@royalcrown.in",
            phone="9876543210",
            password_hash=hash_password("DemoPassword123!"),
            mpin_hash=hash_password("123456"),
            role="owner",
            is_active=True,
            must_change_password=False,
        )
        barber_staff = StaffUser(
            shop_id=royal.id,
            barber_id=b1.id,
            name="Arjun Kapoor",
            email="arjun@royalcrown.in",
            phone="9876543211",
            password_hash=hash_password("DemoPassword123!"),
            mpin_hash=hash_password("123456"),
            role="barber",
            is_active=True,
            must_change_password=False,
        )
        db.add_all([owner, barber_staff])

        # Active festival offer
        offer = Offer(
            shop_id=royal.id,
            title="Festive Glow Special",
            occasion="diwali",
            target_gender="unisex",
            discount_type="percent",
            discount_value=20,
            promo_code="FESTIVE20",
            valid_until=now + timedelta(days=30),
            description="Enjoy 20% OFF on haircuts, hair spa, and combo packages!",
            is_active=True,
        )
        db.add(offer)

        # 2. Second Shop: Velvet Bloom Ladies' Parlour
        velvet = Shop(
            name="Velvet Bloom Ladies' Parlour",
            slug="velvet-bloom-ladies-parlour",
            address="12th Main, Indiranagar, Mumbai",
            phone="9820112233",
            gender_type="women",
            approval_status="approved",
            latitude=19.0680,
            longitude=72.8420,
            opens_at="09:00",
            closes_at="21:30",
            timezone="Asia/Kolkata",
            appointments_enabled=True,
            photo_url="/stitch/home/parlour_styling.jpg",
        )
        db.add(velvet)
        db.flush()
        db.add_all([
            Service(shop_id=velvet.id, name="Haircut & Blowout", duration_minutes=40, price_rupees=550, sell_price_rupees=550),
            Service(shop_id=velvet.id, name="Bridal Glow Facial", duration_minutes=50, price_rupees=1200, sell_price_rupees=1200),
            Barber(shop_id=velvet.id, name="Priya Sharma", is_active=True),
        ])

        # 3. Third Shop: Classic Cut Men's Barber
        classic = Shop(
            name="Classic Cut Men's Barber",
            slug="classic-cut-mens-barber",
            address="Linking Road, Khar West, Mumbai",
            phone="9820445566",
            gender_type="men",
            approval_status="approved",
            latitude=19.0720,
            longitude=72.8310,
            opens_at="08:30",
            closes_at="22:00",
            timezone="Asia/Kolkata",
            appointments_enabled=True,
            photo_url="/stitch/home/barber_grooming.jpg",
        )
        db.add(classic)
        db.flush()
        db.add_all([
            Service(shop_id=classic.id, name="Skin Fade Haircut", duration_minutes=25, price_rupees=220, sell_price_rupees=220),
            Service(shop_id=classic.id, name="Royal Shave", duration_minutes=20, price_rupees=180, sell_price_rupees=180),
            Barber(shop_id=classic.id, name="Kabir Singh", is_active=True),
        ])

        # Demo Customer (with MPIN 123456 & verified)
        cust = CustomerUser(
            name="Aarav Sharma",
            email="aarav@groomnize.in",
            phone="9876501234",
            age=26,
            date_of_birth=date(2000, 3, 15),
            gender="male",
            mpin_hash=hash_password("123456"),
            is_verified=True,
            terms_accepted_at=now - timedelta(days=20),
        )
        db.add(cust)
        db.flush()

        db.add_all([
            TrustedDeviceSession(
                customer_id=cust.id,
                device_id="demo-customer-device-001",
                device_name="Demo Browser",
                expires_at=now + timedelta(days=90),
            ),
            TrustedDeviceSession(
                staff_user_id=owner.id,
                device_id="demo-staff-device-001",
                device_name="Demo Browser",
                expires_at=now + timedelta(days=90),
            ),
        ])

        # Seed rich historical completed queue entries & appointments for ECharts Analytics!
        barbers = [b1, b2, b3]
        services = [s_hair, s_beard, s_spa, s_facial]
        for day_offset in range(6, -1, -1):
            base_day = now - timedelta(days=day_offset, hours=2)
            q_day = base_day.date()
            for idx in range(3):
                svc = services[(day_offset + idx) % len(services)]
                brb = barbers[(day_offset + idx) % len(barbers)]
                qe = QueueEntry(
                    shop_id=royal.id,
                    service_id=svc.id,
                    service_ids=[svc.id],
                    service_names=svc.name,
                    barber_id=brb.id,
                    barber_profile_id=brb.barber_profile_id,
                    customer_name=f"Guest {day_offset}{idx}",
                    queue_day=q_day,
                    daily_token_number=idx + 1,
                    public_token=f"hist-q-{day_offset}-{idx}",
                    status=QueueStatus.COMPLETED,
                    source="online" if idx % 2 == 0 else "walk_in",
                    total_duration_minutes=svc.duration_minutes,
                    total_price_rupees=svc.price_rupees,
                    joined_at=base_day - timedelta(minutes=30),
                    started_at=base_day - timedelta(minutes=25),
                    completed_at=base_day,
                )
                db.add(qe)
                db.flush()
                if idx == 0:
                    db.add(Rating(
                        shop_id=royal.id,
                        barber_id=brb.id,
                        barber_profile_id=brb.barber_profile_id,
                        queue_entry_id=qe.id,
                        stars=5 if day_offset % 2 == 0 else 4,
                        barber_stars=5,
                        comment="Great service and zero wait time!",
                    ))
            # Also 1 completed appointment per day
            svc_a = services[day_offset % len(services)]
            brb_a = barbers[(day_offset + 1) % len(barbers)]
            db.add(Appointment(
                shop_id=royal.id,
                service_id=svc_a.id,
                service_ids=[svc_a.id],
                service_names=svc_a.name,
                barber_id=brb_a.id,
                barber_profile_id=brb_a.barber_profile_id,
                customer_name=f"Booked Guest {day_offset}",
                booking_day=q_day,
                daily_booking_number=1,
                public_token=f"hist-a-{day_offset}",
                scheduled_at=base_day - timedelta(hours=1),
                status="completed",
                total_duration_minutes=svc_a.duration_minutes,
                total_price_rupees=svc_a.price_rupees,
            ))

        # Add 1 active waiting customer in Royal Crown so live queue looks active!
        db.add(QueueEntry(
            shop_id=royal.id,
            service_id=s_hair.id,
            service_ids=[s_hair.id],
            service_names=s_hair.name,
            barber_id=b1.id,
            barber_profile_id=b1.barber_profile_id,
            customer_name="Suresh Nair",
            phone="9820123456",
            queue_day=now.date(),
            daily_token_number=10,
            public_token="live-suresh-01",
            status=QueueStatus.WAITING,
            source="online",
            total_duration_minutes=s_hair.duration_minutes,
            total_price_rupees=s_hair.price_rupees,
            joined_at=now - timedelta(minutes=8),
        ))

        # Add 1 upcoming appointment at Royal Crown for Barber demo!
        slot_time = (now + timedelta(hours=2)).replace(minute=0, second=0, microsecond=0)
        db.add(Appointment(
            shop_id=royal.id,
            service_id=s_spa.id,
            service_ids=[s_spa.id],
            service_names=s_spa.name,
            barber_id=b2.id,
            barber_profile_id=b2.barber_profile_id,
            customer_name="Sneha Kapoor",
            phone="9820998877",
            booking_day=slot_time.date(),
            daily_booking_number=10,
            public_token="live-sneha-b01",
            scheduled_at=slot_time,
            status="booked",
            total_duration_minutes=s_spa.duration_minutes,
            total_price_rupees=s_spa.price_rupees,
        ))

        # Add a 5-star rating on Velvet & Classic too
        db.add_all([
            Rating(shop_id=velvet.id, stars=5, comment="Loved the blowout!"),
            Rating(shop_id=classic.id, stars=5, comment="Clean fade, super fast."),
        ])

        db.commit()
        return {"royal_id": royal.id, "velvet_id": velvet.id, "classic_id": classic.id}


def start_server(db_path: Path) -> subprocess.Popen:
    env = os.environ.copy()
    env["DATABASE_URL"] = f"sqlite:///{db_path.as_posix()}"
    env["API_ONLY_DOCS"] = "false"
    env["ENVIRONMENT"] = "development"
    env["ALLOWED_HOSTS"] = "127.0.0.1,localhost"
    proc = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(PORT), "--log-level", "warning"],
        cwd=str(ROOT),
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    deadline = time.time() + 25
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f"{BASE_URL}/health", timeout=2) as r:
                if r.status == 200:
                    return proc
        except Exception:
            time.sleep(0.4)
    proc.terminate()
    raise RuntimeError("Isolated FastAPI server failed to start on port " + str(PORT))


def smooth_move_and_click(page: Page, locator, pause_after: float = 0.6) -> None:
    locator.scroll_into_view_if_needed(timeout=6000)
    box = locator.bounding_box()
    if box:
        x = box["x"] + box["width"] / 2
        y = box["y"] + box["height"] / 2
        page.mouse.move(x, y, steps=14)
        time.sleep(0.18)
        page.mouse.click(x, y)
    else:
        locator.click()
    time.sleep(pause_after)


def smooth_type(page: Page, locator, text: str, delay_ms: int = 38) -> None:
    smooth_move_and_click(page, locator, pause_after=0.15)
    locator.fill("")
    locator.type(text, delay=delay_ms)
    time.sleep(0.25)


def smooth_scroll(page: Page, dy: int, steps: int = 12, pause: float = 0.35) -> None:
    step_y = dy / steps
    for _ in range(steps):
        page.mouse.wheel(0, step_y)
        time.sleep(0.04)
    time.sleep(pause)


def merge_scene(video_webm: Path, audio_mp3: Path, out_mp4: Path, target_dur: float) -> None:
    """Mux a single scene's WebM video + MP3 narration into a clean 30fps H.264 MP4."""
    vid_dur = probe_duration(video_webm)
    final_dur = max(target_dur + 0.45, vid_dur)
    pad_sec = max(0.0, final_dur - vid_dur)
    vf = f"scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:color=#f7f8f4,tpad=stop_mode=clone:stop_duration={pad_sec:.2f},fps=30"
    cmd = [
        FFMPEG, "-y",
        "-i", str(video_webm),
        "-i", str(audio_mp3),
        "-vf", vf,
        "-af", "apad",
        "-t", f"{final_dur:.2f}",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-ac", "2",
        str(out_mp4),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"ffmpeg scene mux failed: {res.stderr[-800:]}")


def concat_scenes(scene_mp4s: list[Path], out_mp4: Path, work_dir: Path) -> None:
    list_file = work_dir / "concat.txt"
    list_file.write_text("\n".join(f"file '{p.as_posix()}'" for p in scene_mp4s), encoding="utf-8")
    cmd = [
        FFMPEG, "-y",
        "-f", "concat", "-safe", "0",
        "-i", str(list_file),
        "-c:v", "libx264", "-preset", "medium", "-crf", "23", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-ac", "2",
        "-movflags", "+faststart",
        str(out_mp4),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"ffmpeg concat failed: {res.stderr[-800:]}")


def record_scene(
    browser,
    work_dir: Path,
    name: str,
    narration: str,
    action_fn,
    storage_state: Path | None = None,
    session_store: dict[str, str] | None = None,
    grant_geo: bool = True,
) -> Path:
    import json as _json
    work_dir.mkdir(parents=True, exist_ok=True)
    audio_mp3 = work_dir / f"{name}.mp3"
    audio_dur = make_tts(narration, audio_mp3)

    rec_dir = work_dir / f"rec_{name}"
    rec_dir.mkdir(parents=True, exist_ok=True)
    ctx_kwargs = {
        "viewport": VIEWPORT,
        "record_video_dir": str(rec_dir),
        "record_video_size": VIEWPORT,
    }
    if grant_geo:
        ctx_kwargs["permissions"] = ["geolocation"]
        ctx_kwargs["geolocation"] = {"latitude": 19.0607, "longitude": 72.8362}
    if storage_state and storage_state.exists():
        ctx_kwargs["storage_state"] = str(storage_state)

    context = browser.new_context(**ctx_kwargs)
    page = context.new_page()
    if session_store:
        payload = _json.dumps(session_store)
        page.add_init_script(f"(() => {{ try {{ const s = {payload}; for (const [k, v] of Object.entries(s)) sessionStorage.setItem(k, v); }} catch {{}} }})();")
    page.add_init_script(CURSOR_JS)

    start_t = time.time()
    action_fn(page)
    # Hold on final frame if narration is slightly longer than the UI action
    elapsed = time.time() - start_t
    if elapsed < audio_dur + 0.3:
        time.sleep((audio_dur + 0.3) - elapsed)

    if storage_state is not None:
        context.storage_state(path=str(storage_state))
    if session_store is not None:
        try:
            captured = page.evaluate("() => Object.assign({}, sessionStorage)")
            session_store.clear()
            session_store.update(captured)
        except Exception:
            pass

    video_path = Path(page.video.path())
    page.close()
    context.close()

    out_mp4 = work_dir / f"{name}.mp4"
    merge_scene(video_path, audio_mp3, out_mp4, audio_dur)
    print(f"  [OK] {name}: {probe_duration(out_mp4):.1f}s")
    return out_mp4


def build_customer_video(browser, work_dir: Path, ids: dict[str, int]) -> None:
    print("Recording Customer Demo Video...")
    state_file = work_dir / "customer_state.json"
    sess: dict[str, str] = {}
    royal_id = ids["royal_id"]
    scenes: list[Path] = []

    # Scene 1: New Home Page
    def s1(page: Page):
        page.goto(f"{BASE_URL}/", wait_until="networkidle")
        time.sleep(1.0)
        smooth_scroll(page, 380, pause=1.0)
        smooth_scroll(page, -380, pause=0.6)

    scenes.append(record_scene(
        browser, work_dir, "c1_home",
        "Welcome to GroomNize — 100 percent free live queue and appointment booking for salons, ladies parlours, and barbershops.",
        s1, storage_state=None, session_store=None,
    ))

    # Scene 2: Customer Sign-In (MPIN default + Google 1-Tap) & Login
    def s2(page: Page):
        page.goto(f"{BASE_URL}/customer/auth", wait_until="networkidle")
        time.sleep(1.0)
        smooth_type(page, page.locator("#mpin-email"), "aarav@groomnize.in")
        smooth_type(page, page.locator("#mpin-code"), "123456")
        smooth_move_and_click(page, page.get_by_role("button", name="Sign In with MPIN"), pause_after=1.5)
        page.wait_for_url("**/customer", timeout=10000)
        time.sleep(0.8)

    scenes.append(record_scene(
        browser, work_dir, "c2_login",
        "Sign in effortlessly with Google in one tap, your 6-digit MPIN selected by default, or a quick email OTP.",
        s2, storage_state=state_file, session_store=sess,
    ))

    # Scene 3: Explore Nearby 25 km Shops + Category Filters
    def s3(page: Page):
        page.goto(f"{BASE_URL}/customer", wait_until="networkidle")
        time.sleep(1.2)
        smooth_move_and_click(page, page.get_by_role("button", name="Women", exact=True), pause_after=0.9)
        smooth_move_and_click(page, page.get_by_role("button", name="Men", exact=True), pause_after=0.9)
        smooth_move_and_click(page, page.get_by_role("button", name="All", exact=True), pause_after=0.8)
        smooth_scroll(page, 260, pause=0.8)

    scenes.append(record_scene(
        browser, work_dir, "c3_explore",
        "Allow location once to automatically see nearby salons within 25 kilometers, or filter by Ladies Parlour, Unisex Salon, and Men's Barber with live wait times.",
        s3, storage_state=state_file, session_store=sess,
    ))

    # Scene 4: Shop Details -> Separate Services & Packages -> Join Live Queue
    def s4(page: Page):
        page.goto(f"{BASE_URL}/customer/shops/{royal_id}?mode=queue", wait_until="networkidle")
        time.sleep(1.0)
        smooth_scroll(page, 320, pause=0.7)
        pkg_btn = page.get_by_role("button", name="Packages").first
        if pkg_btn.is_visible():
            smooth_move_and_click(page, pkg_btn, pause_after=1.0)
        svc_btn = page.get_by_role("button", name="Services").first
        if svc_btn.is_visible():
            smooth_move_and_click(page, svc_btn, pause_after=0.6)
        hair_opt = page.locator("label", has_text="Classic Haircut").first
        smooth_move_and_click(page, hair_opt, pause_after=0.6)
        join_btn = page.get_by_role("button", name="Join queue", exact=True)
        smooth_move_and_click(page, join_btn, pause_after=1.6)
        smooth_scroll(page, -200, pause=0.8)

    scenes.append(record_scene(
        browser, work_dir, "c4_queue",
        "Open any shop to view ratings, festival offers, and live wait times. Switch cleanly between Services and Packages, select your service, and join the live queue in one tap.",
        s4, storage_state=state_file, session_store=sess,
    ))

    # Scene 5: Book Appointment (Packages + Slot Selection for Tomorrow)
    def s5(page: Page):
        page.goto(f"{BASE_URL}/customer/shops/{royal_id}?mode=appointment", wait_until="networkidle")
        time.sleep(1.0)
        smooth_scroll(page, 340, pause=0.6)
        pkg_btn = page.get_by_role("button", name="Packages").first
        if pkg_btn.is_visible():
            smooth_move_and_click(page, pkg_btn, pause_after=0.8)
            combo = page.locator("label", has_text="Executive Grooming Combo").first
            if combo.is_visible():
                smooth_move_and_click(page, combo, pause_after=0.8)
        smooth_scroll(page, 280, pause=0.5)
        tomorrow = (date.today() + timedelta(days=1)).isoformat()
        date_in = page.locator("input[type='date']").first
        if date_in.is_visible():
            date_in.fill(tomorrow)
            date_in.dispatch_event("input")
            date_in.dispatch_event("change")
            time.sleep(0.4)
        find_btn = page.get_by_role("button", name="Find available times")
        if find_btn.is_visible():
            smooth_move_and_click(page, find_btn, pause_after=1.2)
        slot = page.locator("button", has_text=":").first
        if slot.count() > 0 and slot.is_visible():
            smooth_move_and_click(page, slot, pause_after=0.7)
            book_btn = page.get_by_role("button", name="Confirm booking", exact=True)
            if book_btn.is_visible() and book_btn.is_enabled():
                smooth_move_and_click(page, book_btn, pause_after=1.5)

    scenes.append(record_scene(
        browser, work_dir, "c5_appointment",
        "Prefer a fixed time? Switch to Book Appointment to book for yourself or someone else, choose services or combo packages with included services visible, and reserve an open time slot.",
        s5, storage_state=state_file, session_store=sess,
    ))

    # Scene 6: My Visits Card Open by Default + Personal Ticket Wait on Shop Card + Profile
    def s6(page: Page):
        page.goto(f"{BASE_URL}/customer", wait_until="networkidle")
        time.sleep(1.5)
        smooth_scroll(page, 380, pause=1.5)
        page.goto(f"{BASE_URL}/customer/profile", wait_until="networkidle")
        time.sleep(1.5)

    scenes.append(record_scene(
        browser, work_dir, "c6_visits_profile",
        "Track your live queue position and upcoming appointments right from My Visits and on the shop card, and manage your profile anytime — completely free on GroomNize.",
        s6, storage_state=state_file, session_store=sess,
    ))

    out_mp4 = STATIC_DIR / "customer_demo.mp4"
    concat_scenes(scenes, out_mp4, work_dir)
    print(f"Customer demo saved to {out_mp4} ({out_mp4.stat().st_size / 1_000_000:.2f} MB)")


def build_barber_video(browser, work_dir: Path, ids: dict[str, int]) -> None:
    print("Recording Barber & Shop Owner Demo Video...")
    state_file = work_dir / "staff_state.json"
    sess: dict[str, str] = {}
    scenes: list[Path] = []

    # Scene 1: Staff Sign-In -> Shop-First Live Dashboard
    def s1(page: Page):
        page.goto(f"{BASE_URL}/staff", wait_until="networkidle")
        time.sleep(0.9)
        smooth_type(page, page.locator("input[formcontrolname='identifier'], input[type='email'], input").nth(0), "vikram@royalcrown.in")
        smooth_type(page, page.locator("input[formcontrolname='password'], input[type='password']").first, "DemoPassword123!")
        smooth_move_and_click(page, page.get_by_role("button", name="Sign in").first, pause_after=1.8)
        page.wait_for_url("**/staff/dashboard**", timeout=10000)
        time.sleep(1.0)

    scenes.append(record_scene(
        browser, work_dir, "b1_login_dash",
        "Welcome to GroomNize for Salons and Barbershops — 100 percent free shop management with real-time queues, bookings, and analytics.",
        s1, storage_state=state_file, session_store=sess,
    ))

    # Scene 2: Generate Walk-In Token (Separate Services & Packages) + Live Queue
    def s2(page: Page):
        page.goto(f"{BASE_URL}/staff/dashboard", wait_until="networkidle")
        time.sleep(0.8)
        walkin_tab = page.get_by_text("Walk-in", exact=False).first
        if walkin_tab.is_visible():
            smooth_move_and_click(page, walkin_tab, pause_after=0.8)
            name_in = page.locator("input[formcontrolname='customer_name']").first
            if name_in.is_visible():
                smooth_type(page, name_in, "Rohan Mehta")
            pkg_t = page.get_by_role("button", name="Packages").first
            if pkg_t.is_visible():
                smooth_move_and_click(page, pkg_t, pause_after=0.7)
            svc_t = page.get_by_role("button", name="Services").first
            if svc_t.is_visible():
                smooth_move_and_click(page, svc_t, pause_after=0.5)
            chk = page.locator("label", has_text="Classic Haircut").first
            if chk.is_visible():
                smooth_move_and_click(page, chk, pause_after=0.5)
            add_btn = page.get_by_role("button", name="Add to live queue").first
            if add_btn.is_visible():
                smooth_move_and_click(page, add_btn, pause_after=1.4)
        q_tab = page.get_by_text("Live queue", exact=False).first
        if q_tab.is_visible():
            smooth_move_and_click(page, q_tab, pause_after=1.2)

    scenes.append(record_scene(
        browser, work_dir, "b2_queue_token",
        "Add walk-in customers in seconds from Walk-in Token with separate Services and Packages tabs, and manage every live queue customer with start, skip, or pause controls.",
        s2, storage_state=state_file, session_store=sess,
    ))

    # Scene 3: Appointments Tab
    def s3(page: Page):
        page.goto(f"{BASE_URL}/staff/dashboard", wait_until="networkidle")
        time.sleep(0.7)
        appt_tab = page.get_by_text("Appointments", exact=False).first
        if appt_tab.is_visible():
            smooth_move_and_click(page, appt_tab, pause_after=1.6)
        smooth_scroll(page, 180, pause=1.0)

    scenes.append(record_scene(
        browser, work_dir, "b3_appointments",
        "Open Appointments to view all pre-booked customer slots with scheduled times, selected services, and assigned barbers.",
        s3, storage_state=state_file, session_store=sess,
    ))

    # Scene 4: Services & Packages Catalog
    def s4(page: Page):
        page.goto(f"{BASE_URL}/staff/services", wait_until="networkidle")
        time.sleep(1.3)
        smooth_scroll(page, 260, pause=1.0)
        page.goto(f"{BASE_URL}/staff/packages", wait_until="networkidle")
        time.sleep(1.3)
        smooth_scroll(page, 220, pause=1.0)

    scenes.append(record_scene(
        browser, work_dir, "b4_catalog",
        "Manage your service menu with custom durations, pricing, and optional customer descriptions, and bundle services into discounted combo packages.",
        s4, storage_state=state_file, session_store=sess,
    ))

    # Scene 5: Team & Offers
    def s5(page: Page):
        page.goto(f"{BASE_URL}/staff/team", wait_until="networkidle")
        time.sleep(1.3)
        smooth_scroll(page, 220, pause=0.9)
        page.goto(f"{BASE_URL}/staff/offers", wait_until="networkidle")
        time.sleep(1.3)
        smooth_scroll(page, 260, pause=1.0)

    scenes.append(record_scene(
        browser, work_dir, "b5_team_offers",
        "Add barbers and stylists with individual schedules and staff logins, and create festive promo codes with ready-to-share offer flyers.",
        s5, storage_state=state_file, session_store=sess,
    ))

    # Scene 6: 5D Interactive Apache ECharts Analytics + Shop QR
    def s6(page: Page):
        page.goto(f"{BASE_URL}/staff/analytics", wait_until="networkidle")
        time.sleep(2.0)
        smooth_scroll(page, 380, pause=1.8)
        page.goto(f"{BASE_URL}/staff/details", wait_until="networkidle")
        time.sleep(1.4)
        smooth_scroll(page, 320, pause=1.2)

    scenes.append(record_scene(
        browser, work_dir, "b6_analytics_qr",
        "Track revenue trends, visit mix, and barber performance with interactive analytics charts, and download your unique wall QR code so customers can scan and join instantly. Get started free on GroomNize today.",
        s6, storage_state=state_file, session_store=sess,
    ))

    out_mp4 = STATIC_DIR / "demo.mp4"
    concat_scenes(scenes, out_mp4, work_dir)
    print(f"Barber demo saved to {out_mp4} ({out_mp4.stat().st_size / 1_000_000:.2f} MB)")


def main() -> None:
    tmp_root = Path(tempfile.mkdtemp(prefix="groomnize_demo_vid_"))
    db_path = tmp_root / "demo_video.db"
    server: subprocess.Popen | None = None
    try:
        print(f"Working temp dir: {tmp_root}")
        ids = seed_isolated_db(db_path)
        server = start_server(db_path)
        print(f"Isolated demo server running at {BASE_URL}")

        with sync_playwright() as p:
            browser = p.chromium.launch(channel="chrome", headless=True)
            try:
                build_customer_video(browser, tmp_root / "customer", ids)
                build_barber_video(browser, tmp_root / "barber", ids)
            finally:
                browser.close()
        print("All demo videos generated successfully!")
    finally:
        if server is not None:
            server.terminate()
            try:
                server.wait(timeout=5)
            except Exception:
                server.kill()
        shutil.rmtree(tmp_root, ignore_errors=True)


if __name__ == "__main__":
    main()
