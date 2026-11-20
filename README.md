# TwoTalk

TwoTalk is a private real-time messaging application for exactly two preconfigured accounts. It uses React/Vite, Express, MongoDB, Socket.IO, JWT cookies, Cloudinary, and a static-asset-only PWA service worker.

## What is implemented

- No registration endpoint: login is restricted to the two identities configured on the server and created by the seed command.
- Password hashing, HTTP-only JWT cookie, authenticated REST requests and sockets, CORS allowlisting, Helmet, and rate limits for login and upload.
- Persisted text and image messages, chronological history with cursor pagination, idempotency IDs, delivery/read state, typing state, online presence, and per-message reactions.
- Per-user message hiding, per-user conversation-history clearing, Delete for Both, and clear-all-for-me use persistent visibility markers; cleared history stays hidden while later messages can start a fresh visible history. Cloudinary assets are retained rather than deleted during message removal.
- One-to-one audio and video calls using WebRTC for media and the authenticated Socket.IO connection for signaling; call history stores metadata only, never audio or video.
- Incoming/outgoing call states, accept/decline, timeout/busy handling, call duration, mute/camera controls, mobile camera switching where supported, and media cleanup on disconnect.
- Cloudinary uploads with a 5 MB default limit, an allowlist of image MIME types, file-signature checks, and server-side credentials.
- Responsive login/chat/settings UI, four selectable color themes (Midnight, Lavender, Rose, and Daylight) saved per device, emoji picker, image preview/viewer, in-app connection state, and browser notification permission support.
- Installable PWA shell. The service worker precaches static assets only; it does not cache private API responses or messages.

TwoTalk is **not end-to-end encrypted**. Browser notifications require the application to be running in a supported browser; background push delivery is not included. Unsent messages are not placed in a retry queue. Socket presence is process-local, so deploy a single backend instance unless shared presence/adapter infrastructure is added.

## Local development

Requirements: Node.js 20+ and a MongoDB database (local or Atlas). Cloudinary credentials are needed for image uploads.

1. Copy `server/.env.example` to `server/.env` and set the MongoDB URI, a random JWT secret of at least 32 characters, the two distinct account names/emails/passwords, and Cloudinary credentials. Use unique passwords of at least 12 characters. Do not commit either `.env` file.
2. Copy `client/.env.example` to `client/.env`. The empty API/socket URLs use the Vite development proxy. Set `VITE_MAX_IMAGE_SIZE_MB` to match the server's `MAX_IMAGE_SIZE_MB` if you change the default.
3. From the repository root:

   ```sh
   npm install
   npm run seed
   npm run dev
   ```

4. Open the Vite URL printed in the terminal (normally `http://localhost:5173`). Sign in with one of the two seeded accounts. Open a second browser/profile to test the other account.
5. To try calls, keep both authenticated accounts connected in separate browsers/devices and allow microphone/camera access. `localhost` is a secure context for local media APIs. STUN may connect directly, but a TURN service is needed for reliable calls across restrictive networks.

`npm run seed` creates/updates only the two configured accounts and hashes their passwords with bcrypt. There is intentionally no public signup flow.

## Environment

Backend variables are documented in `server/.env.example`. `CLIENT_URL` is the primary exact frontend origin; optional comma-separated `CLIENT_URLS` adds allowed origins. Set the same origin(s) in your Render service. Cookie authentication uses `HttpOnly` and `SameSite=Lax` for local development; production uses `SameSite=None; Secure` for separate Render origins and rejects requests carrying an Origin outside the exact CORS allowlist.

Frontend values are in `client/.env.example`:

- `VITE_API_URL`: backend origin, no trailing slash; blank uses the local proxy.
- `VITE_SOCKET_URL`: Socket.IO backend origin; blank uses the current host/local proxy.
- `VITE_MAX_IMAGE_SIZE_MB`: client-side precheck; the backend limit remains authoritative.

All secrets stay server-side. Do not add credentials to `VITE_*` variables.

## Render deployment

The included `render.yaml` describes a Node web service and static site. Review it before creating the Blueprint and populate every `sync: false` value in the Render dashboard.

### MongoDB Atlas

1. Create a database user with a strong password and a database dedicated to TwoTalk.
2. Allow the Render backend's outbound access in the Atlas network access settings. For a quick initial setup, Atlas supports allowing `0.0.0.0/0`; restrict network access where your plan and egress addresses allow.
3. Set `MONGODB_URI` on the backend, URL-encoding special characters in the database user's password.

### Cloudinary

Create a Cloudinary account and set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` on the backend only. Image upload returns an explicit service-unavailable error until all three are configured.

### Audio/video calls and TURN

Signaling uses the existing authenticated Socket.IO connection. Audio and video travel directly between browsers using WebRTC; the app does not stream media through Socket.IO or record calls. Calls require HTTPS in production (localhost is allowed for development) and browser permission for the microphone/camera.

The backend returns ICE configuration from the authenticated `/api/calls/ice-servers` endpoint. Set these **backend-only** variables:

- `STUN_URLS`: comma-separated `stun:`/`stuns:` URLs. Defaults to Google's public STUN server; STUN alone cannot connect every network.
- `TURN_URLS`: comma-separated `turn:`/`turns:` URLs, for example `turn:turn.example.com:3478?transport=udp,turn:turn.example.com:3478?transport=tcp,turns:turn.example.com:5349?transport=tcp`.
- `TURN_SHARED_SECRET`: the shared secret configured on your coturn-compatible server with TURN REST authentication (`use-auth-secret` and `static-auth-secret`). Keep it only in the TURN server configuration and backend environment; never put it in frontend source or a `VITE_*` variable.
- `TURN_CREDENTIAL_TTL_SECONDS`: temporary credential lifetime, from 60 to 86400 seconds (default 3600).

For coturn, enable shared-secret authentication, set a private random `static-auth-secret` and a `realm`, and configure a bounded UDP relay port range. Open the TURN listener ports/protocols used by `TURN_URLS` (commonly UDP/TCP 3478 and TLS/TCP 5349) plus that relay port range in the server firewall. Use valid TLS certificates for `turns:`. Configure the exact same shared secret in the backend `TURN_SHARED_SECRET`; the backend generates short-lived per-user credentials. Avoid exposing an unauthenticated/open relay.

Add these values to the Render backend environment, not the static-site environment. Keep the backend on one instance: active-call state and presence are process-local. TURN relays media and can incur bandwidth costs; STUN-only operation is best-effort.

### Render services

1. Create both services from `render.yaml`, or create them manually from the repository root.
2. Backend Web Service: build `npm install`, start `npm start`; set `NODE_ENV=production`, `MONGODB_URI`, a generated `JWT_SECRET`, both users' username/email/display name/password values, `CLIENT_URL` to the exact static-site URL, and the Cloudinary credentials. Render supplies `PORT`.
3. Static Site: build `npm install && npm run build --workspace client`; publish directory `client/dist`. Set `VITE_API_URL` and `VITE_SOCKET_URL` to the backend's HTTPS origin and redeploy after changing them.
4. Use the backend's Render Shell to run `npm run seed --workspace server` once the backend environment and database are configured.
5. Confirm `https://<backend-host>/api/health`, then sign in as both seeded accounts from separate browser profiles. Verify a text message, image upload, refresh persistence, and PWA installation on Android Chrome.
6. Configure TURN as described above, then test audio/video calls from two separate authenticated browsers/devices, including accept, decline, mute, camera-off, and network changes. A successful production build does not verify real-world media connectivity.

Use the exact deployed frontend origin in `CLIENT_URL`/`CLIENT_URLS`; credentialed CORS does not accept wildcard origins. Keep both services on HTTPS so cookie authentication and WSS work.

## Checks and boundaries

Run `npm run build` for the production frontend build and `npm test --workspace server` for backend tests. The build does not verify external MongoDB, Cloudinary, TURN connectivity, Render, or two-device behavior: those require credentials and a deployed/configured environment. The PWA caches only its static application shell and provides an offline fallback; it intentionally does not store or expose private conversations offline.
