# Slipway

**Send any file, any size, to anyone, anywhere. No app, no account, no upload.**

A slipway is the ramp where boats slide into the water — things pass over it and leave, nothing stays. That's the architecture: files move directly between two browsers over an encrypted peer-to-peer connection, and the server never sees a single byte of them.

> **Status: live at [slipway-beta.vercel.app](https://slipway-beta.vercel.app).** File and text transfers, pairing by radar, code, link or QR, and resume after a disconnect all work. Folder transfers are next.

---

## Why this exists

Browser-based file sharing already exists — [ShareDrop](https://sharedrop.io), [PairDrop](https://pairdrop.net), Snapdrop. They're good, and their UX is the right model. But they share two problems:

1. **Remote transfers aren't peer-to-peer.** ShareDrop's "Share a Link" option uploads your file to LimeWire's servers under their terms of use. True P2P only works when both devices are on the same network.
2. **There is no resume.** Lose your connection at 80% of a 2GB transfer and you start again from zero. On an unreliable network that makes large transfers effectively impossible.

Slipway fixes both.

## What makes it different

| | Slipway | ShareDrop / PairDrop | WeTransfer |
|---|---|---|---|
| Remote transfers peer-to-peer | Yes | No — uploaded to a server | No |
| File ever stored on a server | Never | Yes, for remote | Yes |
| Resumes after disconnect | Yes | No | N/A |
| Size limit | None | Practical limits | Capped |
| Account required | No | No | For larger files |
| Ads | No | Yes | Yes |

**Resume is the headline feature.** The transfer code stays valid until the transfer completes — close the tab, flatten your battery, come back tomorrow, enter the same code, and it continues from the exact chunk where it stopped.

## How it works

1. Sender picks a file. The browser splits it into chunks and derives an ID from its name, size and last-modified time, so the same file is recognised on a second attempt.
2. The two devices find each other three ways: a radar of devices on the same network, a 6-digit code, or a link/QR.
3. They exchange connection details through a tiny signaling server and establish a direct **WebRTC data channel**. The server's job ends there.
4. Chunks stream directly between devices, each with its SHA-256 hash. The receiver verifies every chunk before writing it to storage at its correct offset.
5. Progress is a bitmap in IndexedDB. On reconnect, the receiver tells the sender which chunks it already has and transfer resumes with the remainder.

The signaling server handles a few kilobytes per transfer regardless of file size. A 100GB transfer costs roughly 3KB of server traffic.

### Deliberate constraints

- **Both devices must be online at the same time.** Not storing the file means no store-and-forward. A transfer is a live session, like a phone call — but one that can be paused and resumed indefinitely.
- **Data usage is symmetric.** Receiving a 100GB file consumes 100GB on the receiver's connection. No architecture changes that.
- **Mobile transfers pause when the screen locks.** Browsers suspend background tabs. Resume makes this a pause rather than a failure.

## Stack

TypeScript throughout, so the wire protocol is defined once and shared by both ends.

- **Signaling** — Node 24, Fastify, `ws`, `zod`. In-memory state only, no database.
- **Web** — Next.js (App Router) built as a static export, with the signaling,
  peer and transfer layers as framework-free TypeScript. Nothing renders on a
  server, so the app is plain files on a CDN.
- **Hashing** — SHA-256 via `crypto.subtle`, per chunk, with no dependency to ship.
- **Testing** — Vitest for units. Transfer and resume are exercised by driving two browser contexts by hand.

### Hosting, at zero cost

| Piece | Where |
|---|---|
| Web app (static) | Vercel (or any static host) |
| Signaling server | Render free tier |
| NAT discovery | Public STUN |
| Relay (TURN) | None — direct connections only |

No TURN relay is a deliberate choice: relaying a 100GB transfer would cost real money, and avoiding it is what keeps hosting free. When a direct connection can't be established, Slipway says so plainly instead of silently falling back to something expensive.

## Layout

```
packages/protocol    message schemas, shared types, chunk-sizing rules
apps/signaling       the signaling server
apps/web             the browser app, plus the peer, transfer and
                     storage layers as framework-free TypeScript
```

## Development

Requires Node 24+.

```bash
npm install
npm run typecheck   # builds the workspace via project references
npm test
```

To try a transfer, run both halves in separate terminals:

```bash
npm run dev:signaling   # http://localhost:8080
npm run dev:web         # http://localhost:5173
```

Open the page twice — or on a phone, using the Network address Next prints.
Devices on the same network find each other automatically: click one on the
radar, or drop a file onto it. To send anywhere else, choose a file and share
the 6-digit code, the QR or the link.

`GET /metrics` on the signaling server reports the direct-connection success
rate, which is the number worth watching.

To test across networks rather than on one machine, deploy the signaling
server and point `NEXT_PUBLIC_SIGNALING_URL` at it (see `.env.example`).

## Deploying

Two independent deploys. They only need to know each other's URL.

### Signaling, on Render

`render.yaml` is a Blueprint, so New → Blueprint against this repo is the
whole setup. It builds from the repository root (`npm ci && npm run build`)
because the server imports `@slipway/protocol`, and starts
`apps/signaling/dist/index.js`. Render supplies `PORT`.

Then set a repository variable `SIGNALING_URL` to the service origin, which
is what the keep-alive workflow pings. Without it the free instance sleeps
after ~15 minutes and drops every open WebSocket.

### Web app, on Vercel

`apps/web/vercel.json` covers it. On the import screen Vercel detects both
apps and offers to group them as a multi-service project; decline that and
use **Import single project** on `web`, which sets the root directory to
`apps/web` where the config lives. Services is a beta feature, and nothing
here needs it: the backend is on Render.

Then set one environment variable:

```
NEXT_PUBLIC_SIGNALING_URL=wss://your-service.onrender.com/ws
```

Three things that are easy to get wrong:

- **`wss://`, not `ws://`.** An HTTPS page cannot open an insecure socket.
- **The variable is baked in at build time**, as every `NEXT_PUBLIC_` value
  is. Changing it in the dashboard does nothing until the next deploy.
- **The build must run from the repository root**, which is why both
  commands begin `cd ../..`. `@slipway/protocol` resolves to its compiled
  `dist/`, which is not committed, so `next build` on its own fails on a
  clean checkout with an unresolved import. The lockfile is at the root
  too, so the install has to happen there as well. Leave *Include source
  files outside of the Root Directory* on — it is the default, and without
  it `cd ../..` cannot reach anything.

`framework` is `null` on purpose. The export is plain static files, so there
is nothing for a Next.js adapter to do, and bypassing it means the output is
exactly what `npm run build` produces locally.

## Roadmap

**Backend**
- [x] `protocol` package — every message type defined and validated
- [x] Signaling server skeleton with health and graceful shutdown
- [x] Peer registry and presence (the radar)
- [x] Rooms, 6-digit codes, link/QR tokens
- [x] Signal relay for SDP and ICE
- [x] Resume re-registration by session ID
- [x] Metrics endpoint — connection outcomes by network type
- [x] Deploy to Render

**Milestone:** a deliberately ugly test page that opens a data channel between two devices on different networks, one on mobile data, and moves a file. Everything after that is engineering; everything before it is risk.

- [x] Pairing, data channel, chunked transfer with backpressure, per-chunk verification, connection reporting
- [x] Interface — radar of nearby devices, drag-to-send, code/QR/link pairing, accept step, live progress
- [x] Text messages — send a link or a note that shows up as text, with no file to download
- [ ] Confirmed working between two real devices on different networks

**Then**
- [x] Per-chunk SHA-256 verification
- [ ] Manifest with a root hash for the whole file
- [x] Streaming writes to storage, so size is bounded by the disk and not by RAM
- [x] Resume across tab close — the receiver keeps a chunk bitmap and the sender skips what is already there
- [ ] Fingerprint verification phrase
- [ ] Folder transfers

**Later**
- [ ] SPAKE2 key agreement from the short code
- [ ] Local-peer swarm — pull chunks from nearby devices instead of the internet
- [ ] Range-based remote browsing — open a file without downloading all of it

## License

MIT
