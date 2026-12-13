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

This code is valid for 5 minutes. Please enter it in the app to continue.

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
      <p style="font-size:12px;color:#e2e8f0;margin:0 0 8px;">⏱️ This code expires in <strong>5 minutes</strong>.</p>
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
        "brevo_api_status": None,
        "host": host,
        "primary_port": primary_port,
        "username": user,
        "from_email": from_email,
        "port_465_ssl": None,
        "port_587_starttls": None,
        "test_email_sent": False,
        "last_status": get_last_smtp_status(),
    }

    if settings.brevo_api_key:
        try:
            r = httpx.get(
                "https://api.brevo.com/v3/account",
                headers={"api-key": settings.brevo_api_key},
                timeout=8,
            )
            if 200 <= r.status_code < 300:
                acct_email = (r.json() or {}).get("email", "")
                results["brevo_api_status"] = f"SUCCESS (Port 443 HTTPS Connected · {acct_email})"
            else:
                results["brevo_api_status"] = f"FAILED ({r.status_code}): {r.text[:120]}"
        except Exception as exc:
            results["brevo_api_status"] = f"FAILED: {exc}"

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
    offer_title: str | None = None,
    occasion: str | None = None,
    discount_label: str | None = None,
    valid_until_str: str | None = None,
    service_lines: list[str] | None = None,
    image_url: str | None = None,
) -> bool:
    """Send a visual festival/occasion offer flyer email to a past customer."""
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
        occ_upper = html.escape((occasion or "FESTIVAL").upper())
        headline = html.escape(
            f"{offer_title or subject} Valid Till {valid_until_str} ✨"
            if valid_until_str
            else (offer_title or subject)
        )
        services_html = (
            "".join(
                f'<div style="font-size:14px;font-weight:700;color:#ffffff;line-height:1.55;">{html.escape(s)}</div>'
                for s in service_lines[:7]
            )
            if service_lines
            else f'<div style="font-size:13px;color:#e2e8f0;line-height:1.55;">{escaped_body}</div>'
        )
        disc_html = (
            f'<div style="font-size:12px;color:#f5c451;margin-top:8px;">Special Offer</div>'
            f'<div style="font-size:22px;font-weight:900;color:#ffffff;margin:2px 0;">{html.escape(discount_label)}</div>'
            if discount_label
            else ""
        )
        promo_block = (
            f'<div style="background:#11131f;border:2px dashed #f5c451;border-radius:10px;padding:8px 14px;display:inline-block;margin-top:8px;">'
            f'<span style="font-size:10px;color:#94a3b8;display:block;text-transform:uppercase;letter-spacing:1px;">Promo Code</span>'
            f'<span style="font-size:18px;font-weight:800;letter-spacing:3px;color:#f5c451;font-family:ui-monospace,Menlo,Consolas,monospace;">{html.escape(promo_code)}</span>'
            f"</div>"
            if promo_code
            else ""
        )
        img_cell = (
            f'<td width="46%" valign="top" style="padding:0;background:#080911;">'
            f'<img src="{html.escape(image_url)}" alt="{occ_upper} Offer" style="width:100%;height:100%;min-height:260px;object-fit:cover;display:block;" />'
            f"</td>"
            if image_url
            else ""
        )

        html_text = f"""<!doctype html>
<html>
<head><meta charset="utf-8" /></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,sans-serif;background-color:#05060a;margin:0;padding:24px 12px;color:#f8fafc;">
  <div style="max-width:560px;margin:0 auto;background:#090a0f;border-radius:16px;border:1px solid #d4a234;overflow:hidden;box-shadow:0 16px 40px rgba(0,0,0,0.6);">
    <div style="background:#000000;padding:18px 20px;text-align:center;border-bottom:1px solid rgba(245,196,81,0.2);">
      <div style="font-size:11px;letter-spacing:1.4px;color:#f5c451;font-weight:700;text-transform:uppercase;margin-bottom:6px;">{escaped_shop} &middot; GROOMNIZE</div>
      <h1 style="font-size:20px;font-weight:900;font-style:italic;margin:0;color:#ffffff;line-height:1.3;">{headline}</h1>
    </div>
    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;background:#08090d;">
      <tr>
        {img_cell}
        <td valign="middle" style="padding:20px 16px;text-align:center;">
          <div style="font-size:24px;font-weight:900;letter-spacing:1px;margin-bottom:6px;">
            <span style="color:#a855f7;">{occ_upper}</span> <span style="color:#f5c451;">SPECIAL</span>
          </div>
          <div style="font-size:18px;margin-bottom:10px;">&#129395;&#128536;&#129321;&#129395;</div>
          {services_html}
          <div style="border-top:2px dotted rgba(245,196,81,0.55);margin:12px auto 6px;width:85%;"></div>
          {disc_html}
          {promo_block}
        </td>
      </tr>
    </table>
    <div style="padding:16px 20px;background:#0d101c;font-size:13px;color:#cbd5e1;line-height:1.55;border-top:1px solid rgba(255,255,255,0.08);">
      <strong style="color:#ffffff;">{escaped_subject}</strong><br/>{escaped_body}
    </div>
    <div style="background:#000000;padding:18px 20px;text-align:center;">
      <a href="{escaped_url}" style="display:inline-block;background:#f5c451;color:#080911;font-weight:900;font-style:italic;text-decoration:none;padding:12px 28px;border-radius:10px;font-size:16px;">Book your appointment &rarr;</a>
      <div style="font-size:14px;color:#ffffff;font-weight:600;margin-top:10px;">Hurry Up &#9786;&#65039;&#128149; Don't miss this opportunity &#128525;</div>
    </div>
    <div style="background:#05060a;padding:10px 20px;text-align:center;font-size:11px;color:#64748b;">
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


def send_team_invite_email(
    recipient: str,
    invitee_name: str,
    shop_name: str,
    role_label: str,
    invite_url: str,
) -> bool:
    """Send a barber/staff invitation approval email with a registration link."""
    if not smtp_is_configured():
        logger.warning("Email service not configured. Cannot send team invite to %s", recipient)
        return False

    try:
        current_year = datetime.now().year
        _, _, _, _, from_email = _clean_credentials()
        message = EmailMessage()
        message["Subject"] = f"You're invited to join {shop_name} on GroomNize"
        message["From"] = f"{shop_name} via GroomNize <{from_email}>"
        message["Sender"] = from_email
        message["Reply-To"] = from_email
        message["To"] = recipient

        plain_text = (
            f"Hi {invitee_name},\n\n"
            f"{shop_name} has invited you to join their team on GroomNize as {role_label}.\n\n"
            f"Click the link below to approve and complete your registration:\n{invite_url}\n\n"
            f"This invitation expires in 7 days.\n"
        )
        esc_name = html.escape(invitee_name)
        esc_shop = html.escape(shop_name)
        esc_role = html.escape(role_label)
        esc_url = html.escape(invite_url)

        html_text = f"""<!doctype html>
<html>
<head><meta charset="utf-8" /></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,sans-serif;background-color:#0b0c15;margin:0;padding:32px 16px;color:#f8fafc;">
  <div style="max-width:500px;margin:0 auto;background:#14172a;border-radius:16px;border:1px solid #d4a234;overflow:hidden;">
    <div style="background:#080911;padding:20px 24px;text-align:center;border-bottom:1px solid rgba(245,196,81,0.25);">
      <span style="font-size:24px;font-weight:900;color:#ffffff;">GROOM<span style="color:#f5c451;">NIZE</span></span>
    </div>
    <div style="padding:28px 24px;">
      <h1 style="font-size:20px;font-weight:700;margin:0 0 12px;color:#ffffff;">Team Invitation from {esc_shop}</h1>
      <p style="font-size:14px;color:#e2e8f0;line-height:1.6;margin:0 0 18px;">
        Hi <strong>{esc_name}</strong>,<br/>
        You have been invited to join <strong>{esc_shop}</strong> as <strong>{esc_role}</strong>.
        Click the button below to review, set your password, and approve joining the shop.
      </p>
      <div style="text-align:center;margin:22px 0;">
        <a href="{esc_url}" style="display:inline-block;background:#f5c451;color:#080911;font-weight:800;text-decoration:none;padding:12px 26px;border-radius:10px;font-size:14px;">Approve &amp; Complete Registration &rarr;</a>
      </div>
      <p style="font-size:12px;color:#94a3b8;margin:0;">This link expires in 7 days. If you didn't expect this invitation, you can decline it or ignore this email.</p>
    </div>
    <div style="background:#080911;padding:14px 24px;text-align:center;font-size:11px;color:#94a3b8;">
      &copy; {current_year} {esc_shop} &middot; Powered by GroomNize
    </div>
  </div>
</body>
</html>"""
        message.set_content(plain_text)
        message.add_alternative(html_text, subtype="html")
        ok, _ = _dispatch_smtp(message, recipient, "Team Invitation", plain_text, html_text)
        return ok
    except Exception as exc:
        logger.error("Failed to send team invite email to %s: %s", recipient, exc)
        return False


def send_shop_approval_email(recipient: str, owner_name: str, shop_name: str) -> bool:
    if not smtp_is_configured():
        logger.warning("Email service not configured on this server. Cannot send shop approval email to %s", recipient)
        return False
    try:
        current_year = datetime.now().year
        _, _, _, _, from_email = _clean_credentials()
        esc_owner = html.escape(owner_name or "Partner")
        esc_shop = html.escape(shop_name)

        message = EmailMessage()
        message["Subject"] = f"Congratulations! {shop_name} is now registered on GroomNize"
        message["From"] = f"GroomNize <{from_email}>"
        message["Sender"] = from_email
        message["Reply-To"] = from_email
        message["To"] = recipient

        plain_text = f"""Hello {owner_name or "Partner"},

Congratulations! Your shop "{shop_name}" has been approved and is now registered on GroomNize.

Welcome to the GroomNize partner family! You can now sign in to your staff dashboard to:
- Add your services, packages, and barbers
- Start accepting live queue walk-ins and online appointments
- Share your shop QR code and festive offers with customers

We are excited to help grow your business!

Best regards,
GroomNize Team
"""
        html_text = f"""<!doctype html>
<html>
<head><meta charset="utf-8" /></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,sans-serif;background-color:#0b0c15;margin:0;padding:32px 16px;color:#f8fafc;">
  <div style="max-width:520px;margin:0 auto;background:#14172a;border-radius:16px;border:1px solid #d4a234;overflow:hidden;box-shadow:0 12px 30px rgba(0,0,0,0.45);">
    <div style="background:#080911;padding:22px 24px;text-align:center;border-bottom:1px solid rgba(245,196,81,0.25);">
      <span style="font-size:24px;font-weight:900;color:#ffffff;">GROOM<span style="color:#f5c451;">NIZE</span></span>
    </div>
    <div style="padding:28px 24px;">
      <p style="font-size:12px;letter-spacing:1.2px;text-transform:uppercase;color:#f5c451;font-weight:700;margin:0 0 8px;">Shop Approved</p>
      <h1 style="font-size:22px;font-weight:800;margin:0 0 14px;color:#ffffff;">Congratulations, {esc_owner}!</h1>
      <p style="font-size:15px;color:#e2e8f0;line-height:1.65;margin:0 0 16px;">
        Your shop <strong>{esc_shop}</strong> is now officially registered and live on <strong>GroomNize</strong>. Welcome aboard!
      </p>
      <div style="background:#080911;border:1px solid rgba(245,196,81,0.25);border-radius:12px;padding:16px 18px;margin:0 0 20px;">
        <p style="font-size:13px;color:#cbd5e1;margin:0 0 8px;font-weight:700;">What you can do right away:</p>
        <ul style="font-size:13px;color:#cbd5e1;line-height:1.7;margin:0;padding-left:18px;">
          <li>Set up your services, combo packages, and barber team</li>
          <li>Manage live walk-in &amp; online queues effortlessly</li>
          <li>Accept scheduled appointments and publish festive offers</li>
        </ul>
      </div>
      <p style="font-size:14px;color:#cbd5e1;line-height:1.6;margin:0;">You can now sign in with your registered email and password. Wishing you great success!</p>
    </div>
    <div style="background:#080911;padding:14px 24px;text-align:center;font-size:11px;color:#94a3b8;border-top:1px solid rgba(245,196,81,0.2);">
      &copy; {current_year} GroomNize &middot; Partner Success Team
    </div>
  </div>
</body>
</html>"""
        message.set_content(plain_text)
        message.add_alternative(html_text, subtype="html")
        ok, _ = _dispatch_smtp(message, recipient, "Shop Approval", plain_text, html_text)
        return ok
    except Exception as exc:
        logger.error("Failed to send shop approval email to %s: %s", recipient, exc)
        return False
