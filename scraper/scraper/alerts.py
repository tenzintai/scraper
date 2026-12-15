"""Discord + email alerts. Each channel is only used if its env vars are set."""
import logging
import os
import smtplib
from email.message import EmailMessage

import requests

log = logging.getLogger(__name__)

DISCORD_LIMIT = 1900  # Discord's hard cap is 2000 chars per message


def send_discord(text: str) -> None:
    url = os.getenv("DISCORD_WEBHOOK_URL")
    if not url:
        return
    # Split long messages into chunks Discord accepts
    chunks, buf = [], ""
    for line in text.splitlines(keepends=True):
        if len(buf) + len(line) > DISCORD_LIMIT:
            chunks.append(buf)
            buf = ""
        buf += line
    if buf:
        chunks.append(buf)
    for chunk in chunks:
        try:
            r = requests.post(url, json={"content": chunk}, timeout=15)
            r.raise_for_status()
        except Exception as e:  # never let alerting crash the crawl
            log.error("Discord alert failed: %s", e)


def send_email(subject: str, text: str) -> None:
    host = os.getenv("SMTP_HOST")
    to = os.getenv("ALERT_EMAIL_TO")
    if not (host and to):
        return
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = os.getenv("SMTP_FROM") or os.getenv("SMTP_USER")
    msg["To"] = to
    msg.set_content(text)
    try:
        port = int(os.getenv("SMTP_PORT", "587"))
        with smtplib.SMTP(host, port, timeout=30) as s:
            s.starttls()
            if os.getenv("SMTP_USER"):
                s.login(os.getenv("SMTP_USER"), os.getenv("SMTP_PASS", ""))
            s.send_message(msg)
    except Exception as e:
        log.error("Email alert failed: %s", e)


def notify(subject: str, text: str) -> None:
    send_discord(f"**{subject}**\n{text}")
    send_email(subject, text)
