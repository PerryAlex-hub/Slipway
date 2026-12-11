import type {
  CandidateType,
  IpVersion,
  NetworkType,
} from "@slipway/protocol";
import type { SignalingClient } from "./signaling.js";

/**
 * Public STUN only. Slipway runs without a TURN relay on purpose — relaying a
 * large transfer would push every byte through our own bandwidth. When ICE
 * cannot find a direct path, the connection fails and we say so.
 */
const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
];

const CONNECT_TIMEOUT_MS = 30_000;

/** What travels inside a signaling `signal` payload. The server never reads it. */
type SignalPayload =
  | { kind: "offer"; sdp: string }
  | { kind: "answer"; sdp: string }
  | { kind: "candidate"; candidate: RTCIceCandidateInit };

/** What actually happened when ICE ran. This is what /metrics aggregates. */
export interface ConnectionFacts {
  candidateType: CandidateType;
  ipVersion: IpVersion;
  networkType: NetworkType;
  elapsedMs: number;
}

export interface PeerLinkOptions {
  signaling: SignalingClient;
  remotePeerId: string;
  /** The side that opens the data channel and sends the offer. */
  initiator: boolean;
  onStateChange?: (state: RTCPeerConnectionState) => void;
}

/**
 * One direct connection to another browser.
 *
 * Roles are fixed rather than negotiated: whoever started the transfer offers,
 * the other answers. Full perfect-negotiation handling only earns its keep once
 * either side can renegotiate mid-session, which Slipway does not do.
 */
export class PeerLink {
  readonly pc: RTCPeerConnection;
  private readonly options: PeerLinkOptions;
  private readonly unsubscribe: () => void;
  private readonly startedAt = performance.now();
  private remoteDescriptionSet = false;
  private readonly queuedCandidates: RTCIceCandidateInit[] = [];
  private backlog: MessageEvent[] = [];
  private buffering = true;

  constructor(options: PeerLinkOptions) {
    this.options = options;
    this.pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });

    this.pc.addEventListener("icecandidate", (event) => {
      if (!event.candidate) return;
      this.signal({ kind: "candidate", candidate: event.candidate.toJSON() });
    });

    this.pc.addEventListener("connectionstatechange", () => {
      options.onStateChange?.(this.pc.connectionState);
    });

    this.unsubscribe = options.signaling.on("signal", (message) => {
      if (message.from !== options.remotePeerId) return;
      void this.handleSignal(message.payload);
    });
  }

  /** Establishes the connection and resolves with an open data channel. */
  async open(): Promise<RTCDataChannel> {
    const channel = this.options.initiator
      ? this.createChannel()
      : await this.awaitChannel();

    if (this.options.initiator) {
      const offer = await this.pc.createOffer();
      await this.pc.setLocalDescription(offer);
      this.signal({ kind: "offer", sdp: this.pc.localDescription?.sdp ?? offer.sdp });
    }

    await this.awaitOpen(channel);
    return channel;
  }

  /**
   * Reads back how the connection was actually made.
   *
   * A `relay` candidate would mean a TURN server was used; with none
   * configured, seeing one means something is misconfigured. `none` means ICE
   * never found a working pair, which is the failure mode that decides whether
   * Slipway needs a relay after all.
   */
  async facts(): Promise<ConnectionFacts> {
    const elapsedMs = Math.round(performance.now() - this.startedAt);
    const stats = await this.pc.getStats();

    let pair: RTCIceCandidatePairStats | undefined;
    for (const report of stats.values()) {
      if (report.type === "candidate-pair" && report.state === "succeeded") {
        pair = report as RTCIceCandidatePairStats;
        break;
      }
    }

    if (!pair?.localCandidateId) {
      return {
        candidateType: "none",
        ipVersion: "unknown",
        networkType: detectNetworkType(),
        elapsedMs,
      };
    }

    const local = stats.get(pair.localCandidateId) as
      | { candidateType?: string; address?: string }
      | undefined;

    return {
      candidateType: normaliseCandidateType(local?.candidateType),
      ipVersion: ipVersionOf(local?.address),
      networkType: detectNetworkType(),
      elapsedMs,
    };
  }

  /**
   * Feeds in a signal that arrived before this link existed.
   *
   * The answering side only learns it has a peer when the offer shows up, by
   * which point the subscription inside the constructor is too late to catch
   * it. Whoever routes that first message hands it back here.
   */
  async ingest(payload: unknown): Promise<void> {
    await this.handleSignal(payload);
  }

  /**
   * Messages that landed before anything was listening.
   *
   * The channel opens on both sides at once, so the initiator can send its
   * first frame before the answering side has built a TransferSession around
   * the channel. Without this those frames are delivered to no one and simply
   * vanish — which is survivable for a file, whose offer is retried by the
   * user, but loses a text message outright.
   */
  takeBacklog(): MessageEvent[] {
    this.buffering = false;
    const events = this.backlog;
    this.backlog = [];
    return events;
  }

  close(): void {
    this.unsubscribe();
    this.pc.close();
  }

  // -------------------------------------------------------------------------

  private createChannel(): RTCDataChannel {
    // Ordered and reliable: chunks must not arrive corrupted or be silently
    // dropped. Out-of-order delivery is handled above this layer by writing
    // chunks at their offset, but the channel itself stays reliable.
    const channel = this.pc.createDataChannel("slipway", { ordered: true });
    return this.watch(channel);
  }

  /** Holds onto anything the channel delivers until a consumer takes over. */
  private watch(channel: RTCDataChannel): RTCDataChannel {
    channel.binaryType = "arraybuffer";
    channel.addEventListener("message", (event) => {
      if (this.buffering) this.backlog.push(event);
    });
    return channel;
  }

  private awaitChannel(): Promise<RTCDataChannel> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("The other device never opened a channel")),
        CONNECT_TIMEOUT_MS,
      );
      this.pc.addEventListener(
        "datachannel",
        (event) => {
          clearTimeout(timer);
          resolve(this.watch(event.channel));
        },
        { once: true },
      );
    });
  }

  private awaitOpen(channel: RTCDataChannel): Promise<void> {
    if (channel.readyState === "open") return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(
          new Error(
            "Could not establish a direct connection. Both devices may be " +
              "behind restrictive NAT — try one of them on Wi-Fi.",
          ),
        );
      }, CONNECT_TIMEOUT_MS);

      channel.addEventListener("open", () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });

      channel.addEventListener("error", () => {
        clearTimeout(timer);
        reject(new Error("The data channel failed to open"));
      }, { once: true });
    });
  }

  private signal(payload: unknown): void {
    this.options.signaling.send({
      type: "signal",
      to: this.options.remotePeerId,
      payload,
    });
  }

  private async handleSignal(payload: unknown): Promise<void> {
    const message = payload as SignalPayload;

    if (message.kind === "offer") {
      await this.pc.setRemoteDescription({ type: "offer", sdp: message.sdp });
      await this.drainCandidates();
      const answer = await this.pc.createAnswer();
      await this.pc.setLocalDescription(answer);
      this.signal({ kind: "answer", sdp: this.pc.localDescription?.sdp ?? answer.sdp });
      return;
    }

    if (message.kind === "answer") {
      await this.pc.setRemoteDescription({ type: "answer", sdp: message.sdp });
      await this.drainCandidates();
      return;
    }

    // Candidates can arrive before the description they belong to.
    if (!this.remoteDescriptionSet) {
      this.queuedCandidates.push(message.candidate);
      return;
    }
    await this.pc.addIceCandidate(message.candidate);
  }

  private async drainCandidates(): Promise<void> {
    this.remoteDescriptionSet = true;
    for (const candidate of this.queuedCandidates.splice(0)) {
      try {
        await this.pc.addIceCandidate(candidate);
      } catch (error) {
        console.warn("Discarding unusable ICE candidate", error);
      }
    }
  }
}

function normaliseCandidateType(value: string | undefined): CandidateType {
  switch (value) {
    case "host":
    case "srflx":
    case "prflx":
    case "relay":
      return value;
    default:
      return "none";
  }
}

function ipVersionOf(address: string | undefined): IpVersion {
  if (!address) return "unknown";
  // Browsers replace host candidates with an mDNS name like "<uuid>.local"
  // so a page cannot read the device's private address. Expect "unknown" for
  // same-network connections; srflx candidates carry a real address.
  if (address.endsWith(".local")) return "unknown";
  if (address.includes(":")) return "ipv6";
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(address)) return "ipv4";
  return "unknown";
}

/**
 * Reads the connection kind where the browser exposes it.
 *
 * Only Chromium-based browsers implement this, so expect "unknown" on Safari
 * and Firefox. It is the field that tells cellular results apart from Wi-Fi
 * ones in the metrics, which is the comparison that matters most.
 */
export function detectNetworkType(): NetworkType {
  const connection = (
    navigator as Navigator & { connection?: { type?: string; effectiveType?: string } }
  ).connection;
  switch (connection?.type) {
    case "wifi":
      return "wifi";
    case "cellular":
      return "cellular";
    case "ethernet":
      return "ethernet";
    default:
      return "unknown";
  }
}
