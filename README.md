# DeadDrop — Offline Incident Reporting & Tracking

DeadDrop is a browser-based, offline-first prototype based on the **DeadDrop / PHANTOM PROTOCOLS HELIOS** project brief. It is designed for a two-phone demonstration where a signed incident report is transferred by QR code, verified against a trusted public-key roster, acknowledged with a signed return QR, and tracked locally.

## Included in this project

- Responsive dark dashboard, incident creation form, QR handover, trusted-device roster and audit trail.
- IndexedDB storage for incidents, the local device identity, trusted public keys and audit events.
- ECDSA P-256 signing and verification using the browser Web Crypto API.
- Non-exportable private signing key persisted as a `CryptoKey` in IndexedDB. Public identity cards can be exchanged as QR codes.
- QR report generation and camera scanning with `qrcode` and `html5-qrcode`.
- Signed acknowledgment receipts and signed lifecycle updates.
- Local SHA-256 hash-chained audit events with an integrity-check action.
- Duplicate incident-ID protection and a conservative possible-duplicate warning based on matching category, location and a 30-minute window.
- PWA manifest and a basic same-origin Service Worker cache for offline reloads.

## Requirements

- Node.js 22+.
- A modern browser with IndexedDB and Web Crypto support.
- HTTPS for camera access and PWA deployment. `localhost` is treated as a secure context for local development.
- Two phones for the complete QR handover demo.

## Run locally

```bash
npm install
```

Copy `.env.example` to `.env` and set your Supabase project URL, publishable key and JWKS URL. Keep any Supabase secret key only in the server environment; it is not needed by the current API routes.

Run the frontend and API in separate terminals:

```bash
npm run dev
npm run api:dev
```

Open the local URL printed by Vite (normally `http://localhost:5173`). The API listens on `http://127.0.0.1:3001`; `GET /api/health` is public and `GET /api/me` requires a Supabase user access token in the `Authorization: Bearer ...` header. The offline app does not yet sign users in or call these endpoints. The camera scanner works on `localhost`; a phone accessing your development computer over the local network generally needs an HTTPS tunnel or an HTTPS deployment for camera access.

## Build for deployment

```bash
npm run build
npm run preview
```

Deploy the contents of `dist/` to a static hosting provider with HTTPS enabled. The optional Node API must be deployed separately with the Supabase environment variables configured server-side. Set `API_HOST=0.0.0.0` where the hosting platform requires the API to bind to all interfaces.

### Offline install / cache setup

1. Open the deployed HTTPS site while the phone is online.
2. Allow the page to finish loading.
3. Refresh once while still online so the active Service Worker can cache the built JavaScript and CSS assets requested by the page.
4. Install the PWA from the browser menu if available.
5. Test by enabling airplane mode and reopening the app.

The Service Worker caches same-origin GET requests dynamically. Browser storage policies can evict local data, so this prototype should not be treated as the only record of a real emergency.

## Two-device onboarding and demo

Do these steps while both phones have the app open. After the apps and assets are cached, switch both phones to airplane mode. QR handover itself does not require a network connection.

### 1. Create local identities

- On Phone A, complete first-time setup with a name and role.
- On Phone B, complete first-time setup with a different name and role.
- Each device generates its own ECDSA P-256 key pair. The private signing key remains on that device.

### 2. Exchange public identity cards

- On Phone A, open **Trust & devices** and tap **Display my identity QR**.
- On Phone B, open **QR handover**, start the camera and scan Phone A's identity QR.
- Repeat in the opposite direction so Phone A trusts Phone B.
- This is a trust-on-first-use process: exchange identity cards in person or through another trusted channel during onboarding. Do not trust an identity QR from an unknown source.

### 3. Send and acknowledge an incident

- On Phone A, create an incident and tap **Sign & generate QR**.
- Phone B scans the displayed report QR. It checks the report signature against Phone A's trusted public key and stores the incident locally.
- Phone B taps **Sign & generate return receipt** in the scan result. It displays a signed receipt QR.
- Phone A scans that receipt. Phone A verifies Phone B's signature and checks that the receipt references the exact report hash before marking it **Acknowledged**.

### 4. Track status

- On either device, use **Start work** or **Resolve** on an incident card.
- Tap **Share status** to generate a signed status-update QR.
- Scan that QR on the other device to verify and apply the update.

### 5. Test tamper detection

For a manual test, use browser DevTools on a disposable test device to change a field in the signed incident payload before scanning it. The signature should fail. Do not alter production or real incident data.

## Project structure

```text
DeadDrop/
├── index.html
├── package.json
├── README.md
├── vite.config.js
├── server/
│   └── index.js
├── public/
│   ├── manifest.webmanifest
│   ├── sw.js
│   └── icons/deaddrop.svg
└── src/
    ├── app.js
    ├── audit.js
    ├── crypto.js
    ├── db.js
    ├── qr.js
    └── style.css
```

## Data and security notes

- **Local records:** application records in this prototype are stored in the current browser's IndexedDB. The separate API scaffold verifies Supabase user tokens but is not yet connected to app data or sign-in.
- **Supabase credentials:** only the publishable key belongs in client-side code. Keep `SUPABASE_SECRET_KEY` out of the browser and source control; the current API does not require it.
- **Private keys:** generated as ECDSA P-256 keys; the private key is re-imported as non-extractable before it is persisted. Public JWKs are shared for verification.
- **Trust model:** importing an identity QR adds its public key to the local trusted roster. This is trust-on-first-use, not a centralized identity authority. Verify a teammate's identity out of band before trusting it.
- **Report signature:** the sender signs a canonical JSON representation of the incident envelope. The receiver verifies that exact content.
- **Receipt:** the receiver signs the incident ID and report hash. The sender checks both before changing its local status to Acknowledged.
- **Audit chain:** each local event stores a SHA-256 hash of its event data, the previous event hash and a device signature. The audit verifier checks the local chain and signatures.
- **Escalation:** overdue pending reports are flagged when the dashboard is rendered. A closed browser cannot guarantee that a timer fires in the background.
- **QR limits:** QR codes have practical capacity limits. The app rejects oversized payloads; multi-frame QR/photo transfer is not implemented in this version.

## Prototype limitations — read before presenting as production-ready

This is a hackathon MVP, not a certified emergency-management product. It has no central backup, cloud merge, administrator access control, hardware-backed key storage, remote revocation, reliable background execution or protection against a fully compromised phone/browser. Hash-chained audit logs stored in the same browser can detect accidental or partial tampering, but a sufficiently privileged attacker who can rewrite the whole database may also rewrite the chain. A real deployment needs a reviewed threat model, independent backups, key recovery/revocation procedures, secure device enrollment and security testing.

The Service Worker is a lightweight starter cache. Confirm offline behaviour on the exact hosting platform and target phones before the hackathon demo. Camera permission and QR decoding vary by browser/device; test both phones in advance.
