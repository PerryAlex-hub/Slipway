# Architecture

## Principle

The server is a switchboard, not a warehouse. It introduces two browsers to each
other and then gets out of the way. File bytes travel directly between devices
over an encrypted WebRTC data channel and are never written to any server.

Everything else in this document follows from that.

## Components

| Piece | Technology | Hosting |
|---|---|---|
| Web app (static) | Next.js 16, React 19, TypeScript | Any static host (Vercel, Cloudflare Pages) |
| Signaling server | Node 24, Fastify, `ws` | Render free tier |
| NAT discovery | Public STUN servers | — |
| Relay | None | — |
| Keep-alive | GitHub Actions cron | — |

The web app is fully static, so it goes on a CDN with unlimited free bandwidth
and no cold start. Only the signaling server needs to be long-lived, and it is
the only thing on Render.

## Signaling server

All state lives in memory with TTLs. There is no database.

```
peers:  peerId  -> { socket, name, deviceType, roomKeys }
rooms:  roomKey -> Set<peerId>
codes:  code    -> roomKey        (expires after 10 minutes)
```

Message types: `join`, `leave`, `create-code`, `redeem-code`, `signal`,
`resume`. A `signal` payload is opaque — the server forwards it to one peer
without parsing it.

A process restart drops every room. That is expected and safe: clients detect
the disconnect and re-register, including their in-flight transfer session IDs.
Design every handler so a restart is invisible rather than fatal.

### Nearby discovery

The server sees the source IP of each WebSocket connection. Peers sharing a
public IP sit behind the same NAT, so bucketing by `hash(ip)` yields
"devices on this network" with no extra infrastructure.

Caveat: on campus Wi-Fi and behind carrier-grade NAT, many unrelated people
share one public IP. Cap the visible peer list and offer private named rooms as
the escape hatch.

## Pairing

Three entry points, one mechanism — both peers end up in the same room key.

1. **Click a nearby avatar.** Room key is the IP hash.
2. **Six-digit code.** Server mints a code pointing at a fresh room, TTL 10 min.
3. **Link or QR.** Room token lives in the URL fragment
   (`https://slipway.pages.dev/#r=K7F2QX`) so it is never sent to the server in
   an HTTP request.

## Connection

ICE gathers:

- **Host candidates** — local IP addresses. These give LAN-speed transfers
  automatically when both devices are on the same Wi-Fi.
- **Server-reflexive candidates** via public STUN.
- **IPv6 candidates.** Many mobile carriers assign real IPv6 addresses, and
  with IPv6 there is no NAT to traverse. Do not filter these out — they rescue
  a meaningful share of mobile-to-mobile connections.

Once the data channel opens, the signaling server is no longer involved.

## Verification

WebRTC data channels are already end-to-end encrypted by DTLS. The only
realistic attacker is the signaling server itself, swapping fingerprints during
the handshake.

v1 defends against that with a four-word phrase derived from both DTLS
fingerprints, shown on both screens for the users to compare. SPAKE2 key
agreement bootstrapped from the six-digit code is the more elegant answer and
comes later; it is not what blocks shipping.

## Transfer

### Manifest

Before anything moves, the sender hashes the file into chunks with BLAKE3 and
builds a manifest: name, size, chunk size, per-chunk hash, and a root hash that
becomes the transfer's session ID.

**Chunk size must be adaptive.** At 256 KB chunks a 100 GB file needs 400,000
chunks and a ~13 MB manifest, which would have to transfer before a single byte
of payload. Instead:

```
chunkSize = clamp(fileSize / 20000, 256 KB, 8 MB)
```

A 100 GB file then uses 5 MB chunks: 20,000 of them, a ~640 KB manifest, and a
2.5 KB progress bitmap.

### Streaming

The sender reads with `file.slice(offset, offset + chunkSize)` and never holds
the whole file in memory. The receiver verifies each chunk against the manifest
and writes it with a positional write:

```js
writable.write({ type: "write", position: offset, data });
```

Positional writes make out-of-order and parallel chunk arrival free.

Where those bytes land depends on what the browser offers, best first:

| Backend  | Needs                      | Behaviour                                        |
| -------- | -------------------------- | ------------------------------------------------ |
| `disk`   | File System Access API     | The user picks a real path at the accept step and bytes go straight there. Chromium today. |
| `opfs`   | Origin-private file system | Real storage rather than RAM, handed over as a download when the transfer finishes. Safari 16.4+, Firefox 111+. |
| `memory` | Nothing                    | Chunks held in an array. Only when neither of the above exists; size is capped by the tab. |

The save picker has to be opened inside the click that accepted the transfer,
or the browser blocks it as unprompted — so the accept step opens the sink
before it sends `accept`, and the sender stays idle until it does.

An `opfs` file outlives the transfer, because the download link is backed by
it. That link dies with the page, so anything still in origin-private storage
at startup is dead weight — unless an unfinished transfer still points at it,
which is how resume survives a closed tab. The two stores are swept together:
expired partials go first, and what remains names the files to keep.

### Resume

A transfer is identified by `sha256(name, size, lastModified)`, truncated to
16 bytes. The sender has all three without reading a byte; hashing the
contents would be exact, but it would mean reading the whole file before
offering it — minutes of disk on a large one, before anything appears to
happen.

The receiver persists the chunk bitmap to IndexedDB as it writes, at most
once every 1.5 seconds, alongside the sink descriptor. IndexedDB rather than
localStorage because a `FileSystemFileHandle` is structured-cloneable but not
serialisable to a string: storing the handle is what lets a later visit keep
writing to the file the user chose.

Offered a file whose id it recognises, the receiver reopens that file and
replies `accept` carrying the bitmap, base64-encoded. The sender skips every
chunk that is set. Nothing else is needed — the bitmap is the whole of the
state, which is why resume cost almost nothing to add once chunks were
verified and positionally written.

Two deliberate choices:

- **Cancel discards, interruption keeps.** Someone who presses Cancel does
  not want the bytes, so the partial file is deleted. A dropped connection
  keeps it.
- **A failed reopen starts over rather than failing.** If the user revoked
  permission or deleted the file, the transfer restarts from zero. A slow
  transfer beats no transfer.

Resume needs real storage, so it does not apply to the `memory` backend:
there is nothing to come back to.

### Backpressure

Data channels have a send buffer. Pushing faster than the network drains it
will kill the tab. Pause when `bufferedAmount` exceeds ~4 MB and resume on the
`bufferedamountlow` event. Fragment to 16 KB on the wire — the size every SCTP
implementation handles reliably.

This is the bug that makes a transfer work perfectly on a 10 MB test file and
crash on a 2 GB one.

### Resume

Resume state is tiny — a manifest plus a bitmap of received chunks, roughly
2.5 KB for a 100 GB file. It lives in IndexedDB on both ends, never on a server.

Persist the `FileSystemFileHandle` objects, not `File` objects: a `File` from
`<input type="file">` does not survive a page reload, but a handle from
`showOpenFilePicker()` / `showSaveFilePicker()` stored in IndexedDB does.
`requestPermission()` restores access with a single tap.

On reconnect, both peers re-register the session ID, exchange bitmaps, and the
sender transmits only the complement.

Encryption keys are never persisted — the verification handshake simply runs
again on each reconnect.

## Deliberate constraints

**Both devices must be online simultaneously.** Not storing the file means no
store-and-forward. A transfer is a live session that can be paused and resumed
indefinitely, but bytes only move while both ends are connected.

**Data usage is symmetric.** A receiver taking delivery of 100 GB spends 100 GB
of its connection. Compression helps only for redundant content; deduplication
helps only for content the receiver already has. Neither helps for video and
photos, which is most of what people send.

**Mobile transfers pause when the screen locks.** The Screen Wake Lock API is
released automatically when a tab becomes hidden, and mobile browsers suspend
background tabs. Resume turns this into a pause rather than a failure, but the
behaviour cannot be eliminated from a web app.

## No TURN, on purpose

Relaying a 100 GB transfer through a hosted TURN server would cost real money
and blow through any free bandwidth allowance immediately. Slipway offers direct
connections only and reports an honest failure when ICE cannot establish one.

The consequence: when both devices sit behind symmetric NAT or carrier-grade
NAT — common on mobile networks — the transfer cannot proceed. **This is the
single largest product risk.**

Instrument it from day one. `/metrics` tracks connection attempts and outcomes
split by network type; the direct-connection success rate is the number that
determines whether this product works.

If that rate proves too low, options in order of cost: free TURN tiers
(Cloudflare, Metered's Open Relay) restricted to small files, then a low-cost
unmetered VPS running `coturn`. Do not pre-build for this. Measure first.
