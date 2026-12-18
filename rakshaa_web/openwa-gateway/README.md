# Rakshaa WhatsApp gateway (OpenWA)

Rakshaa sends SOS alerts and signup codes from **one WhatsApp number that the admin links**.
The sending is done by [OpenWA](https://github.com/rmyndharis/OpenWA), a self-hosted WhatsApp
API gateway, running on your own server.

```
Mobile app ──(Firebase ID token)──▶ rakshaa.app/api/sos ──(X-API-Key)──▶ OpenWA ──▶ WhatsApp
Admin panel ─(admin ID token)────▶ rakshaa.app/api/admin/whatsapp/* ──▶ OpenWA (QR, status, logout)
```

The OpenWA API key exists only on the server (website env vars). The app and the browser never see it.

> ⚠️ OpenWA uses unofficial WhatsApp Web clients, so WhatsApp can restrict the number.
> Use a **dedicated number** for Rakshaa (not your personal one), warm it up for a few days
> (normal chats, profile photo) before going live, and keep 112 / phone calls as the fallback.
> SOS contacts who have never chatted with the Rakshaa number may occasionally not receive the
> first message; asking contacts to save the number and send "Hi" once improves delivery.

## 1. Run OpenWA on the server

On the VPS (Docker and Docker Compose installed, 1 GB+ free RAM):

```bash
git clone --depth 1 --branch v0.40.0 https://github.com/rmyndharis/OpenWA.git openwa
cd openwa
cp /path/to/rakshha_app/rakshaa_web/openwa-gateway/docker-compose.override.yml .
cp /path/to/rakshha_app/rakshaa_web/openwa-gateway/.env.example .env
nano .env            # set API_MASTER_KEY (openssl rand -hex 32) and BASE_URL
docker compose pull openwa-api
docker compose up -d --no-build
curl http://127.0.0.1:2785/api/health   # should answer OK
```

The API listens on `127.0.0.1:2785` only. Put HTTPS in front of it, for example with Caddy:

```
wa.rakshaa.app {
    reverse_proxy 127.0.0.1:2785
}
```

Point a DNS `A` record for `wa.rakshaa.app` at the server first. OpenWA's own dashboard is at
`https://wa.rakshaa.app` (log in with the API key) if you ever need to inspect it directly.

## 2. Configure the website (Vercel)

Set these environment variables on the `rakshaa_web/website` project and redeploy
(see `rakshaa_web/website/.env.example` for all of them):

| Variable | Value |
| --- | --- |
| `OPENWA_URL` | `https://wa.rakshaa.app` |
| `OPENWA_API_KEY` | the `API_MASTER_KEY` from step 1 (or a newer operator key you mint in OpenWA) |
| `OPENWA_SESSION_NAME` | `rakshaa-main` |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Firebase console → Project settings → Service accounts → Generate new private key |
| `OTP_SECRET` | any long random string |

## 3. Link the admin WhatsApp

1. Log in to `https://rakshaa.app/login` as an admin.
2. Open **WhatsApp Center**. The *Server credentials* card shows a green tick for each
   setting that is present and whether the gateway is reachable.
3. Click **Connect WhatsApp**, then on the Rakshaa phone open WhatsApp →
   **Settings → Linked devices → Link a device** and scan the QR code.
4. When it shows **Connected** with the number, send yourself a **test message** from the same page.

From then on, every SOS press sends each of the user's WhatsApp-enabled trusted contacts a message
with the user's name, address, coordinates and a Google Maps link. Every message (sent or failed)
appears in the WhatsApp Center log.

## 4. Deploy the Firestore rules

The rules in `firestore.rules` were tightened (users only see their own emergencies; OTPs and
message logs are server-only). Deploy them with `firebase deploy --only firestore:rules`.

## Limits built into the backend

- SOS: at most 10 contacts per alert and 10 new emergencies per user per hour. Pressing SOS again
  for the same emergency never re-messages contacts who already got it; it retries only the failed ones.
- Signup codes: 1 per number per minute, 5 per number per hour, 15 per IP per hour; codes expire in
  5 minutes and lock after 5 wrong tries.
