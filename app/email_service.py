from datetime import datetime, timezone
from email.message import EmailMessage
import html
import logging
import os
import smtplib
import ssl
from typing import Any

import httpx

from .config import settings

logger = logging.getLogger(__name__)

# In-memory record of the most recent email dispatch attempt for live diagnostics
_last_smtp_status: dict[str, Any] = {
    "timestamp": None,
    "success": None,
    "recipient": None,
    "strategy": None,
    "error": None,
}


def get_last_smtp_status() -> dict[str, Any]:
    return dict(_last_smtp_status)


def smtp_is_configured() -> bool:
    if settings.brevo_api_key or settings.resend_api_key:
        return True
    host = (settings.smtp_host or "").strip()
    user = (settings.smtp_username or "").strip()
    pwd = (settings.smtp_password or "").strip()
    return bool(host and user and pwd)


def _clean_credentials() -> tuple[str, int, str, str, str]:
    host = settings.smtp_host.strip().strip('"').strip("'")
    port = settings.smtp_port or 465
    user = settings.smtp_username.strip().strip('"').strip("'")
    pwd = settings.smtp_password.strip().strip('"').strip("'")
    from_email = (settings.smtp_from_email or user or "onboarding@resend.dev").strip().strip('"').strip("'")
    return host, port, user, pwd, from_email


def _send_via_https_api(recipient: str, subject: str, plain_text: str, html_text: str, from_email: str) -> tuple[bool, str] | None:
    """
    Send via HTTPS (port 443) using Brevo or Resend when configured.
    Render.com Free Tier blocks outbound SMTP ports (25/465/587), so HTTPS APIs guarantee delivery.
    """
    if settings.brevo_api_key:
        try:
            resp = httpx.post(
                "https://api.brevo.com/v3/smtp/email",
                headers={"api-key": settings.brevo_api_key, "Content-Type": "application/json"},
                json={
                    "sender": {"name": "GroomNize", "email": from_email},
                    "to": [{"email": recipient}],
                    "subject": subject,
                    "textContent": plain_text,
                    "htmlContent": html_text,
                },
                timeout=10,
            )
            if 200 <= resp.status_code < 300:
                return True, "Delivered via Brevo HTTPS API (Port 443)"
            return False, f"Brevo API {resp.status_code}: {resp.text[:200]}"
        except Exception as exc:
            return False, f"Brevo API error: {exc}"

    if settings.resend_api_key:
        try:
            resp = httpx.post(
                "https://api.resend.com/emails",
                headers={"Authorization": f"Bearer {settings.resend_api_key}", "Content-Type": "application/json"},
                json={
                    "from": f"GroomNize <{from_email}>",
                    "to": [recipient],
                    "subject": subject,
                    "text": plain_text,
                    "html": html_text,
                },
                timeout=10,
            )
            if 200 <= resp.status_code < 300:
                return True, "Delivered via Resend HTTPS API (Port 443)"
            return False, f"Resend API {resp.status_code}: {resp.text[:200]}"
        except Exception as exc:
            return False, f"Resend API error: {exc}"

    return None


def _dispatch_smtp(
    message: EmailMessage,
    recipient: str,
    context_desc: str = "Email",
    plain_text: str = "",
    html_text: str = "",
) -> tuple[bool, str]:
    """
    Multi-strategy email dispatcher:
    1. HTTPS Email API (Brevo / Resend on port 443) if configured (never blocked by Render Free Tier).
    2. Direct SSL on port 465 with fallback to port 587 STARTTLS.
    """
    global _last_smtp_status

    recipient_domain = recipient.rsplit("@", 1)[-1].strip().lower() if "@" in recipient else ""
    if os.getenv("PYTEST_CURRENT_TEST") or recipient_domain in {"example.com", "example.org", "example.net", "test.local", "royalcrown.in"}:
        logger.info("Skipping live email dispatch for test/reserved recipient %s (%s)", recipient, context_desc)
        return True, "Skipped live email for test/reserved recipient"

    if not smtp_is_configured():
        msg = f"Email service is not configured on this server. Cannot dispatch {context_desc} to {recipient}."
        logger.warning(msg)
        _last_smtp_status = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "success": False,
            "recipient": recipient,
            "strategy": "None",
            "error": "Missing BREVO_API_KEY / RESEND_API_KEY or SMTP credentials",
        }
        return False, msg

    host, primary_port, user, pwd, from_email = _clean_credentials()
    errors: list[str] = []

    # 1. Try HTTPS API first if configured
    api_res = _send_via_https_api(recipient, str(message["Subject"] or context_desc), plain_text, html_text, from_email)
    if api_res is not None:
        ok, detail = api_res
        if ok:
            _last_smtp_status = {
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "success": True,
                "recipient": recipient,
                "strategy": detail,
                "error": None,
            }
            logger.info("SUCCESS: %s delivered to %s via %s", context_desc, recipient, detail)
            return True, detail
        errors.append(detail)

    # 2. Try SMTP (465 SSL and 587 STARTTLS) if SMTP credentials are present
    if host and user and pwd:
        strategies: list[dict[str, Any]] = (
            [{"port": 465, "ssl": True, "name": "Port 465 (Direct SSL)"}, {"port": 587, "ssl": False, "name": "Port 587 (STARTTLS fallback)"}]
            if primary_port == 465
            else [{"port": primary_port, "ssl": False, "name": f"Port {primary_port} (STARTTLS)"}, {"port": 465, "ssl": True, "name": "Port 465 (Direct SSL fallback)"}]
        )
        passwords = [pwd]
        if " " in pwd:
            passwords.append(pwd.replace(" ", ""))
        elif len(pwd) == 16:
            passwords.append(f"{pwd[0:4]} {pwd[4:8]} {pwd[8:12]} {pwd[12:16]}")

        for strat in strategies:
            port = strat["port"]
            use_ssl = strat["ssl"]
            strat_name = strat["name"]
            try:
                logger.info("Attempting %s to %s via %s:%s...", context_desc, recipient, host, port)
                ctx = ssl.create_default_context()
                if use_ssl:
                    server = smtplib.SMTP_SSL(host, port, timeout=7, context=ctx)
                else:
                    server = smtplib.SMTP(host, port, timeout=7)
                    server.ehlo()
                    if settings.smtp_use_tls:
                        server.starttls(context=ctx)
                        server.ehlo()

                with server:
                    logged_in = False
                    last_auth_err = None
                    for pass_attempt in passwords:
                        try:
                            server.login(user, pass_attempt)
                            logged_in = True
                            break
                        except smtplib.SMTPAuthenticationError as auth_err:
                            last_auth_err = auth_err
                    if not logged_in:
                        raise last_auth_err or smtplib.SMTPAuthenticationError(535, b"Authentication failed")
                    server.send_message(message)
                    logger.info("SUCCESS: %s delivered to %s via %s", context_desc, recipient, strat_name)
                    _last_smtp_status = {
                        "timestamp": datetime.now(timezone.utc).isoformat(),
                        "success": True,
                        "recipient": recipient,
                        "strategy": strat_name,
                        "error": None,
                    }
                    return True, f"Delivered via {strat_name}"
            except Exception as exc:
                err_msg = f"{strat_name} failed: {type(exc).__name__} ({exc})"
                logger.warning(err_msg)
                errors.append(err_msg)

    final_error = " | ".join(errors) or "Email delivery failed"
    logger.error("All email strategies exhausted for %s to %s: %s", context_desc, recipient, final_error)
    _last_smtp_status = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "success": False,
        "recipient": recipient,
        "strategy": "Exhausted all",
        "error": final_error,
    }
    return False, final_error


def send_password_reset_email(recipient: str, reset_url: str) -> bool:
    if not smtp_is_configured():
        logger.warning("Email service not configured. Cannot send password reset to %s", recipient)
        return False

    try:
        _, _, _, _, from_email = _clean_credentials()
        message = EmailMessage()
        message["Subject"] = "Reset your GroomNize password"
        message["From"] = f"GroomNize <{from_email}>"
        message["Sender"] = from_email
        message["Reply-To"] = from_email
        message["To"] = recipient

        plain_text = f"""Hello,

Use this secure link to reset your GroomNize password. The link expires in 30 minutes:

{reset_url}

If you did not request this, please ignore this email.

Best regards,
GroomNize Team
"""
        html_text = f"""<!doctype html>
<html>
<head><meta charset="utf-8" /></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,sans-serif;background:#0b0c15;color:#f8fafc;padding:30px;margin:0;">
  <div style="max-width:480px;margin:0 auto;background:#14172a;border-radius:16px;border:1px solid #d4a234;padding:32px;text-align:center;">
    <div style="font-size:24px;font-weight:900;color:#ffffff;letter-spacing:-0.5px;margin-bottom:20px;">GROOM<span style="color:#f5c451;">NIZE</span></div>
    <h2 style="font-size:20px;color:#ffffff;margin:0 0 12px;">Reset Your Password</h2>
    <p style="font-size:14px;color:#cbd5e1;line-height:1.6;margin:0 0 24px;">Click the button below to choose a new password for your GroomNize account. This link expires in 30 minutes.</p>
    <a href="{reset_url}" style="display:inline-block;padding:12px 28px;background:#f5c451;color:#0b0c15;text-decoration:none;font-weight:800;border-radius:10px;font-size:15px;">Reset Password</a>
    <p style="font-size:12px;color:#94a3b8;margin:28px 0 0;">If you did not request this reset, you can safely ignore this email.</p>
  </div>
</body>
</html>"""
        message.set_content(plain_text)
        message.add_alternative(html_text, subtype="html")

        ok, _ = _dispatch_smtp(message, recipient, "Password Reset", plain_text, html_text)
        return ok
    except Exception as exc:
        logger.error("Failed to build password reset email for %s: %s", recipient, exc)
        return False


def send_customer_otp_email(recipient: str, otp: str) -> bool:
    if not smtp_is_configured():
        logger.warning("Email service not configured on this server. Cannot send OTP to %s", recipient)
        return False

    try:
        current_year = datetime.now().year
        _, _, _, _, from_email = _clean_credentials()

        message = EmailMessage()
        message["Subject"] = f"Your GroomNize Verification Code is {otp}"
        message["From"] = f"GroomNize <{from_email}>"
        message["Sender"] = from_email
        message["Reply-To"] = from_email
        message["To"] = recipient

        plain_text = f"""Hello,

Your GroomNize verification code is: {otp}

This code is valid for 10 minutes. Please enter it in the app to continue.

If you did not request this code, please ignore this email.

Best regards,
GroomNize Team
"""
        html_text = f"""<!doctype html>
<html>
<head><meta charset="utf-8" /></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,sans-serif;background-color:#0b0c15;margin:0;padding:32px 16px;color:#f8fafc;">
  <div style="max-width:480px;margin:0 auto;background:#14172a;border-radius:16px;border:1px solid #d4a234;overflow:hidden;box-shadow:0 12px 30px rgba(0,0,0,0.45);">
    <div style="background:#080911;padding:24px;text-align:center;border-bottom:1px solid rgba(245,196,81,0.25);">
      <span style="font-size:26px;font-weight:900;letter-spacing:-0.5px;color:#ffffff;">GROOM<span style="color:#f5c451;">NIZE</span></span>
    </div>
    <div style="padding:32px 24px;text-align:center;">
      <h1 style="font-size:20px;font-weight:700;margin:0 0 10px;color:#ffffff;">Verify Your Email</h1>
      <p style="font-size:14px;color:#cbd5e1;line-height:1.6;margin:0 0 24px;">Use the 6-digit verification code below to sign in or complete your registration. Do not share this code with anyone.</p>
      <div style="background:#080911;border:2px dashed #f5c451;border-radius:12px;padding:16px 24px;display:inline-block;margin-bottom:20px;">
        <span style="font-size:36px;font-weight:800;letter-spacing:8px;color:#f5c451;font-family:ui-monospace,Menlo,Monaco,Consolas,monospace;">{otp}</span>
      </div>
      <p style="font-size:12px;color:#e2e8f0;margin:0 0 8px;">⏱️ This code expires in <strong>10 minutes</strong>.</p>
      <p style="font-size:12px;color:#94a3b8;margin:16px 0 0;">If you didn't request this code, you can safely ignore this email.</p>
    </div>
    <div style="background:#080911;padding:16px 24px;text-align:center;border-top:1px solid rgba(245,196,81,0.2);font-size:11px;color:#94a3b8;">
      © {current_year} GroomNize · Salon &amp; Barber Management
    </div>
  </div>
</body>
</html>"""
        message.set_content(plain_text)
        message.add_alternative(html_text, subtype="html")

        ok, _ = _dispatch_smtp(message, recipient, "Customer OTP", plain_text, html_text)
        return ok
    except Exception as exc:
        logger.error("Failed to build customer OTP email for %s: %s", recipient, exc)
        return False


def test_smtp_connection(test_recipient: str | None = None) -> dict[str, Any]:
    configured = smtp_is_configured()
    if not configured:
        return {
            "configured": False,
            "brevo_configured": bool(settings.brevo_api_key),
            "resend_configured": bool(settings.resend_api_key),
            "host": settings.smtp_host,
            "port": settings.smtp_port,
            "username": settings.smtp_username,
            "from_email": settings.smtp_from_email,
            "error": "Missing BREVO_API_KEY / RESEND_API_KEY or SMTP credentials.",
            "instructions": "On Render Free Tier, outbound SMTP ports 465/587 are blocked. Set BREVO_API_KEY or RESEND_API_KEY for Port 443 HTTPS delivery."
        }

    host, primary_port, user, pwd, from_email = _clean_credentials()
    results: dict[str, Any] = {
        "configured": True,
        "brevo_configured": bool(settings.brevo_api_key),
        "resend_configured": bool(settings.resend_api_key),
        "host": host,
        "primary_port": primary_port,
        "username": user,
        "from_email": from_email,
        "port_465_ssl": None,
        "port_587_starttls": None,
        "test_email_sent": False,
        "last_status": get_last_smtp_status(),
    }

    if host and user and pwd:
        ctx = ssl.create_default_context()
        try:
            with smtplib.SMTP_SSL(host, 465, timeout=6, context=ctx) as s:
                s.login(user, pwd if " " not in pwd else pwd.replace(" ", ""))
                results["port_465_ssl"] = "SUCCESS (Connected & Authenticated)"
        except Exception as exc:
            results["port_465_ssl"] = f"FAILED: {type(exc).__name__} ({exc})"

        try:
            with smtplib.SMTP(host, 587, timeout=6) as s:
                s.ehlo()
                s.starttls(context=ctx)
                s.ehlo()
                s.login(user, pwd if " " not in pwd else pwd.replace(" ", ""))
                results["port_587_starttls"] = "SUCCESS (Connected & Authenticated)"
        except Exception as exc:
            results["port_587_starttls"] = f"FAILED: {type(exc).__name__} ({exc})"

    if test_recipient:
        msg = EmailMessage()
        msg["Subject"] = "GroomNize Email Verification Test"
        msg["From"] = f"GroomNize <{from_email}>"
        msg["Sender"] = from_email
        msg["Reply-To"] = from_email
        msg["To"] = test_recipient
        plain = "Congratulations! Your GroomNize email system is operating successfully and ready to deliver OTPs."
        msg.set_content(plain)
        ok, detail = _dispatch_smtp(msg, test_recipient, "Test Verification Email", plain, f"<p>{plain}</p>")
        results["test_email_sent"] = ok
        results["test_email_detail"] = detail

    return results


def send_offer_campaign_email(
    recipient: str,
    shop_name: str,
    subject: str,
    body_text: str,
    booking_url: str,
    promo_code: str | None = None,
) -> bool:
    """Send a festival/occasion offer campaign email to a past customer."""
    if not smtp_is_configured():
        logger.warning("Email service not configured. Cannot send campaign email to %s", recipient)
        return False

    try:
        current_year = datetime.now().year
        _, _, _, _, from_email = _clean_credentials()

        message = EmailMessage()
        message["Subject"] = subject
        message["From"] = f"{shop_name} via GroomNize <{from_email}>"
        message["Sender"] = from_email
        message["Reply-To"] = from_email
        message["To"] = recipient

        plain_text = f"{body_text}\n\nBook or join queue: {booking_url}\n"
        escaped_shop = html.escape(shop_name)
        escaped_subject = html.escape(subject)
        escaped_body = "<br/>".join(html.escape(line) for line in body_text.splitlines())
        escaped_url = html.escape(booking_url)
        promo_block = (
            f'<div style="background:#080911;border:2px dashed #f5c451;border-radius:12px;padding:12px 20px;display:inline-block;margin:16px 0;">'
            f'<span style="font-size:11px;color:#94a3b8;display:block;margin-bottom:4px;text-transform:uppercase;letter-spacing:1px;">Use Promo Code</span>'
            f'<span style="font-size:24px;font-weight:800;letter-spacing:4px;color:#f5c451;font-family:ui-monospace,Menlo,Consolas,monospace;">{html.escape(promo_code)}</span>'
            f"</div>"
            if promo_code
            else ""
        )

        html_text = f"""<!doctype html>
<html>
<head><meta charset="utf-8" /></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,sans-serif;background-color:#0b0c15;margin:0;padding:32px 16px;color:#f8fafc;">
  <div style="max-width:520px;margin:0 auto;background:#14172a;border-radius:16px;border:1px solid #d4a234;overflow:hidden;box-shadow:0 12px 30px rgba(0,0,0,0.45);">
    <div style="background:#080911;padding:20px 24px;text-align:center;border-bottom:1px solid rgba(245,196,81,0.25);">
      <span style="font-size:22px;font-weight:900;letter-spacing:-0.5px;color:#ffffff;">GROOM<span style="color:#f5c451;">NIZE</span></span>
      <div style="font-size:12px;color:#f5c451;margin-top:4px;font-weight:600;">{escaped_shop}</div>
    </div>
    <div style="padding:28px 24px;">
      <h1 style="font-size:20px;font-weight:700;margin:0 0 14px;color:#ffffff;">{escaped_subject}</h1>
      <p style="font-size:14px;color:#e2e8f0;line-height:1.65;margin:0 0 18px;">{escaped_body}</p>
      <div style="text-align:center;">
        {promo_block}
        <div style="margin-top:14px;">
          <a href="{escaped_url}" style="display:inline-block;background:#f5c451;color:#080911;font-weight:700;text-decoration:none;padding:12px 24px;border-radius:10px;font-size:14px;">Claim Offer &amp; Book Now</a>
        </div>
      </div>
    </div>
    <div style="background:#080911;padding:14px 24px;text-align:center;border-top:1px solid rgba(245,196,81,0.2);font-size:11px;color:#94a3b8;">
      &copy; {current_year} {escaped_shop} &middot; Powered by GroomNize
    </div>
  </div>
</body>
</html>"""

        message.set_content(plain_text)
        message.add_alternative(html_text, subtype="html")
        ok, _ = _dispatch_smtp(message, recipient, "Offer Campaign", plain_text, html_text)
        return ok
    except Exception as exc:
        logger.error("Failed to send offer campaign email to %s: %s", recipient, exc)
        return False
