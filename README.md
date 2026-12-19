# TwoTalk

TwoTalk is a private real-time messaging application for registered users. It supports separate one-to-one conversations, real-time messaging, and WebRTC audio/video calls. It uses React/Vite, Express, MongoDB, Socket.IO, JWT cookies, Cloudinary, and a Workbox-powered PWA.

## What is implemented

- Users can register with a username, country-coded phone number, and password. Phone numbers are normalized and private; new registrations do not verify phone ownership.
- Login accepts a username or phone number and password. Legacy email login remains supported.
- Authenticated users can search for other users and hold separate private one-to-one conversations. The two configured legacy accounts and their existing conversation history remain supported.
- Password hashing, HTTP-only JWT cookie, authenticated REST requests and sockets, CORS allowlisting, Helmet, and rate limits for login and upload.
- Persisted text and image messages with swipe/context-menu replies and quoted-message navigation, author-only text editing, chronological history with cursor pagination, idempotency IDs, delivery/read state, typing state, online presence, and per-message reactions.
- Per-user message hiding, per-user conversation-history clearing, Delete for Both, and clear-all-for-me use persistent visibility markers; cleared history stays hidden while later messages can start a fresh visible history. Cloudinary assets are retained rather than deleted during message removal.
- One-to-one audio and video calls using WebRTC for media and the authenticated Socket.IO connection for signaling; call history stores metadata only, never audio or video.
- Incoming/outgoing call states, accept/decline, timeout/busy handling, call duration, mute/camera controls, mobile camera switching where supported, and media cleanup on disconnect.
- Cloudinary uploads with a 5 MB default limit, an allowlist of image MIME types, file-signature checks, and server-side credentials.
- Responsive login/chat/settings UI, four selectable color themes (Midnight, Lavender, Rose, and Daylight) saved per device, emoji picker, image preview/viewer, in-app connection state, and opt-in Web Push notifications when configured.
- Installable PWA shell. The service worker precaches static assets only; it does not cache private API responses or messages. On supported browsers, subscribed devices can receive background message notifications and open the correct conversation.

TwoTalk is **not end-to-end encrypted**. Push delivery depends on browser/device support, notification permission, and the push provider; delivery is best-effort and may be delayed by the platform. Notifications use the operating system's standard sound and vibration settings where permitted; custom MP3 notification sounds are not supported. Unsent chat messages are not placed in a retry queue. Socket presence and active-device visibility are process-local, so deploy a single backend instance unless shared presence/adapter infrastructure is added.

## Local development

Requirements: Node.js 20+ and a MongoDB database (local or Atlas). Cloudinary credentials are needed for image uploads.

1. Copy `server/.env.example` to `server/.env` and set the MongoDB URI, a random JWT secret of at least 32 characters, the two distinct legacy account names/emails/passwords, and Cloudinary credentials. These account values remain required for the legacy seed and messaging setup. Use unique passwords of at least 12 characters. Do not commit either `.env` file.
2. Copy `client/.env.example` to `client/.env`. The empty API/socket URLs use the Vite development proxy. Set `VITE_MAX_IMAGE_SIZE_MB` to match the server's `MAX_IMAGE_SIZE_MB` if you change the default.
3. From the repository root:

   ```sh
   npm install
   npm run seed
   npm run dev
   ```

4. Open the Vite URL printed in the terminal (normally `http://localhost:5173`). Sign in with one of the two seeded accounts. Open a second browser/profile to test the other account.
5. To try calls, keep both authenticated accounts connected in separate browsers/devices and allow microphone/camera access. `localhost` is a secure context for local media APIs. STUN may connect directly, but a TURN service is needed for reliable calls across restrictive networks.

`MONGODB_DNS_SERVERS` is an optional comma-separated list of DNS server IP addresses. When unset, local non-production mode retains the existing public DNS override; production mode uses the operating system resolver. Set this only for a local process that needs an explicit resolver while running with `NODE_ENV=production`. Render does not set this option, so its resolver behavior remains unchanged.

`npm run seed` creates only missing legacy accounts and hashes their passwords with bcrypt. It skips existing usernames and never resets their passwords or rewrites their account records. Do not use it as a password-reset or account-update command.

### Registration indexes

Registration requires unique username, phone number, and partial unique email indexes. Automatic Mongoose index creation is disabled for the `User` model so deploying the updated schema cannot silently change existing user indexes. Before enabling registration against an existing database, run the **read-only** audit:

```sh
npm run audit:auth-indexes --workspace server
```

The report lists index definitions and duplicate counts without printing usernames, emails, or phone numbers. Review and resolve any reported collisions, inspect the existing `users` indexes, and have a database administrator plan the index update. The existing full unique email index must be replaced with a unique partial email index so multiple new users may omit email; a unique partial phone index must also be created. Preserve every user document. Until all required indexes exist, registration returns HTTP 503; existing account login is unaffected. No audit or index change is performed automatically at startup.

The controlled auth index migration is prepared separately and defaults to **dry-run**:

```sh
npm run migrate:auth-indexes --workspace server
```

It preserves the exact `username_1` unique index, replaces the exact legacy `email_1` unique index with `email_present_unique` (`{ email: 1 }`, unique, partial filter `{ email: { $type: "string" } }`), and creates `phone_number_unique` (`{ phoneNumber: 1 }`, unique, partial filter `{ phoneNumber: { $type: "string" } }`). It stops on unexpected index definitions, duplicate/canonicalization conflicts, string-containing email arrays matched by the partial filter, or a changed preflight. It reports only sanitized email field-type counts and does not modify user documents.

Execution requires explicit confirmation, and production additionally requires a production confirmation flag. After reviewing the dry-run output and arranging a maintenance window for any external user/email writers, the later commands are:

```sh
npm run migrate:auth-indexes --workspace server -- --apply --confirm-index-migration
npm run migrate:auth-indexes --workspace server -- --apply --confirm-index-migration --confirm-production
```

Use the first only in a reviewed non-production environment and the second only for an explicitly approved production run with `NODE_ENV=production`. The email replacement requires dropping the old email index before creating the partial one; during that brief interval the application’s registration index gate remains closed. If target index creation fails, the script attempts to restore the prior full unique email index and reports whether restoration succeeded. A phone index created before a later email failure is left in place; rerunning the ordinary dry run is safe.

If interrupted after the old email index was dropped but before the replacement was created, first inspect with:

```sh
npm run migrate:auth-indexes --workspace server -- --resume-interrupted
```

Recovery requires the exact username and phone indexes, and the email index must be missing or already at its exact target definition. It reruns the duplicate/type preflight and only creates the missing partial email index; an already-present target is verified without changes. Unexpected definitions, unsafe email values, or any other index state stop recovery. Apply recovery only after reviewing its output and explicitly approving it:

```sh
npm run migrate:auth-indexes --workspace server -- --resume-interrupted --apply --confirm-index-migration
npm run migrate:auth-indexes --workspace server -- --resume-interrupted --apply --confirm-index-migration --confirm-production
```

Use the first only in a reviewed non-production environment and the second only for an explicitly approved production run with `NODE_ENV=production`. Recovery never modifies user documents, and registration remains unavailable until all required indexes exist. After a successful migration, reverting to the old full email index may be impossible once accounts without email exist, so rollback requires a fresh review and must not be attempted blindly.

## Environment

Backend variables are documented in `server/.env.example`. `CLIENT_URL` is the primary exact frontend origin; optional comma-separated `CLIENT_URLS` adds allowed origins. Set the same origin(s) in your Render service. Cookie authentication uses `HttpOnly` and `SameSite=Lax` for local development; production uses `SameSite=None; Secure` for separate Render origins and rejects requests carrying an Origin outside the exact CORS allowlist.

Push notification endpoints accept HTTPS subscriptions from supported browser push services (FCM, Mozilla, and Apple); subscription endpoints and encryption keys are never returned by the API. New push collections create their own unique subscription and delivery indexes. No existing user, message, or conversation documents are changed.

Frontend values are in `client/.env.example`:

- `VITE_API_URL`: backend origin, no trailing slash; blank uses the local proxy.
- `VITE_SOCKET_URL`: Socket.IO backend origin; blank uses the current host/local proxy.
- `VITE_MAX_IMAGE_SIZE_MB`: client-side precheck; the backend limit remains authoritative.
- `VITE_VAPID_PUBLIC_KEY`: optional public VAPID key used to detect a frontend/backend key mismatch. If set, it must exactly match the backend `VAPID_PUBLIC_KEY`.

Background notifications require the backend-only `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` variables. Configure all three together; leaving all three empty disables push notifications. The corresponding public key may also be set as `VITE_VAPID_PUBLIC_KEY` for mismatch detection. Keep the private key only in the backend environment; never put it in source control or any `VITE_*` variable. The public key is safe to expose to the authenticated client.

Generate a key pair in a secure terminal with `npm exec --workspace server -- web-push generate-vapid-keys`; store the output directly in the backend's secret manager/environment and do not paste it into chat or source control. Use a valid `mailto:` address or HTTPS URL for `VAPID_SUBJECT`.

### Apple Music

TwoTalk loads Apple's official MusicKit on the Web SDK from Apple's CDN. To enable catalog search and local playback, configure `APPLE_MUSIC_TEAM_ID`, `APPLE_MUSIC_KEY_ID`, and `APPLE_MUSIC_PRIVATE_KEY` together in the **backend only**. Generate the key in Apple Developer account settings as documented in [Generating Developer Tokens](https://developer.apple.com/documentation/applemusicapi/generating-developer-tokens). Set the Team ID, the MusicKit private-key ID, and the private `.p8` key; for environment managers that require one line, represent line breaks in the private key as `\n`. Never add the private key to the client, a `VITE_*` variable, source control, or logs. The Render Blueprint declares these as backend-only secrets. Leaving all three variables empty disables the integration; the authenticated backend endpoint issues ES256 developer tokens that expire after 15 minutes and restrict production tokens to `CLIENT_URL`.

#### Obtain and configure Apple credentials

- `APPLE_MUSIC_TEAM_ID`: the 10-character Team ID shown in your Apple Developer account under **Membership details**.
- `APPLE_MUSIC_KEY_ID`: the 10-character Key ID shown when you create a MusicKit private key.
- `APPLE_MUSIC_PRIVATE_KEY`: the matching `.p8` private-key file downloaded from Apple when that key is created. Apple only makes the private key available for download at creation; store it securely.

Create a Media ID and a key enabled for MusicKit in Apple Developer **Certificates, Identifiers & Profiles**. Follow Apple's [Media ID and private key setup](https://developer.apple.com/help/account/configure-app-capabilities/create-a-media-identifier-and-private-key/) and [developer-token guide](https://developer.apple.com/documentation/applemusicapi/generating-developer-tokens). Keep the `.p8` file in a password manager or secret manager; do not add it to the repository or paste it into a chat, issue, build log, or frontend setting.

For local development, set all three variables in the ignored `server/.env` file. Use the private key's PEM content; if the environment editor requires a single line, encode each newline as the two characters `\n`. Keep the corresponding entries in `server/.env.example` blank. The backend rejects partial Apple Music configuration and validates the Team ID and Key ID format.

For Render, configure all three variables on the **`twotalk-api` web service only**: open the Render Dashboard, select `twotalk-api`, then **Environment**, and add or update the variable names above. The Blueprint marks these values `sync: false`, so they are entered through Render rather than stored in `render.yaml`. Do not add them to the `twotalk-web` static site or name them `VITE_*`; restart/redeploy the backend through the normal owner-controlled process after saving them.

#### Real-account smoke-test checklist

1. Confirm all three backend variables are present together, then restart the backend. With credentials absent, the authenticated Apple developer-token endpoint should report that Apple Music is not configured; partial configuration should fail startup.
2. Sign in to TwoTalk and choose **Connect Apple Music**. Approve Apple's authorization prompt; cancel it once and confirm TwoTalk remains signed in and the UI reports the cancellation rather than showing Apple Music as connected.
3. Search for a known catalog song and verify its title, artist, album, artwork, and duration. Results and playback availability can vary by storefront.
4. With an eligible Apple Music subscription, choose **Play here** and verify actual audio, pause/resume, seeking, and local next/previous queue controls. Also test an account without a subscription and a track unavailable in that storefront; the UI must not claim playback started.
5. Disconnect Apple Music and reconnect. Verify that disconnecting Apple Music does not log the user out of TwoTalk. Do not copy developer tokens or Music User Tokens into logs or tickets.
6. Invite the other participant and test invitation, acceptance, and queue metadata changes. **Do not expect or enable synchronized audio**: playback must remain local to each device pending Apple's clarification.
7. On a physical Android device with the installed TWA, separately test foreground playback, app backgrounding, screen lock, media controls, and an incoming call. Record results; do not infer background or lock-screen support from desktop tests.

Each user separately authorizes Apple Music through MusicKit. Music User Tokens remain under MusicKit's browser-side management and are not sent to or stored by TwoTalk. Full-song playback requires an eligible Apple Music subscription and catalog availability. The shared SyncPlay queue contains track metadata only; shared audio playback remains disabled. Section 3.3.6.D of the [Apple Developer Program License Agreement](https://developer.apple.com/support/terms/apple-developer-program-license-agreement/) says MusicKit Content cannot be synchronized with other content unless Apple's Documentation permits it. That language does not clearly establish that TwoTalk may synchronize playback across two users' separate devices. The exact question for Apple is whether coordinating play, pause, and seek timing for the same song across two separately authorized users' devices is permitted when each device receives its own Apple Music stream and TwoTalk does not relay audio.

The web player exposes Media Session controls when the browser supports them, but background audio and lock-screen playback are not guaranteed by this integration. Android Chrome and the installed TWA must be tested on physical devices, including backgrounding, screen lock, and call interruptions, before claiming support.

Push subscriptions are stored per user and device in MongoDB. The backend tracks per-message delivery attempts to avoid duplicates and retries temporary provider failures; expired subscriptions are removed. After sign-in, a device with granted permission is subscribed automatically when needed; default permission gets a dismissible enable prompt, while denied permission gets browser-settings guidance. A user's dismissal and manual opt-out are remembered per account and device. The Settings toggle remains available to re-enable notifications. Logout removes only the current browser profile's subscription without removing subscriptions from other devices. Push payloads include the sender display name, message preview, and conversation ID; image messages use a generic photo preview. Avoid sensitive message text because it may appear on a locked device.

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
2. Backend Web Service: build `npm install`, start `npm start`; set `NODE_ENV=production`, `MONGODB_URI`, a generated `JWT_SECRET`, both legacy users' username/email/display name/password values, `CLIENT_URL` to the exact static-site URL, the Cloudinary credentials, and all three VAPID variables. Render supplies `PORT`.
3. Static Site: build `npm install && npm run build --workspace client`; publish directory `client/dist`. Set `VITE_API_URL` and `VITE_SOCKET_URL` to the backend's HTTPS origin. Optionally set `VITE_VAPID_PUBLIC_KEY` to the same value as backend `VAPID_PUBLIC_KEY`. Rebuild/redeploy the static site after changing frontend values.
4. On a brand-new database only, use the backend's Render Shell to run `npm run seed --workspace server` for the two legacy accounts. The seed skips existing users and does not reset passwords.
5. Confirm `https://<backend-host>/api/health`, then sign in as both seeded accounts from separate browser profiles. Verify a text message, image upload, refresh persistence, and PWA installation on Android Chrome.
6. Configure TURN as described above, then test audio/video calls from two separate authenticated browsers/devices, including accept, decline, mute, camera-off, and network changes. A successful production build does not verify real-world media connectivity.

Use the exact deployed frontend origin in `CLIENT_URL`/`CLIENT_URLS`; credentialed CORS does not accept wildcard origins. Keep both services on HTTPS so cookie authentication and WSS work.

## Checks and boundaries

Run `npm run build` for the production frontend build and `npm test --workspace server` for backend tests. The build does not verify external MongoDB, Cloudinary, TURN connectivity, Render, or two-device behavior: those require credentials and a deployed/configured environment. The PWA caches only its static application shell and provides an offline fallback; it intentionally does not store or expose private conversations offline.
