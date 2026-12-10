import {
  PROTOCOL_VERSION,
  encode,
  parseServerMessage,
  type ClientMessage,
  type DeviceType,
  type ServerMessage,
} from "@slipway/protocol";

type Handler<T extends ServerMessage["type"]> = (
  message: Extract<ServerMessage, { type: T }>,
) => void;

/** `Omit` over a union, applied to each member rather than the whole. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

/** Client messages that carry a request id, with that id left to us to set. */
export type SignalingRequest = DistributiveOmit<
  Extract<ClientMessage, { rid?: string | undefined }>,
  "rid"
>;

/**
 * Thin client for the signaling server.
 *
 * Deliberately unopinionated: it carries typed messages, correlates replies by
 * request id, and nothing more. Reconnect and resume logic belong a layer up,
 * where the transfer state lives.
 */
export class SignalingClient {
  private socket?: WebSocket;
  private readonly handlers = new Map<string, Set<(m: ServerMessage) => void>>();
  private readonly pending = new Map<
    string,
    { resolve: (m: ServerMessage) => void; reject: (e: Error) => void }
  >();
  private nextRid = 0;

  constructor(private readonly url: string) {}

  /** Opens the socket and completes the handshake. */
  async connect(deviceType: DeviceType): Promise<Extract<ServerMessage, { type: "welcome" }>> {
    const socket = new WebSocket(this.url);
    this.socket = socket;

    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener(
        "error",
        () => reject(new Error(`Could not reach the signaling server at ${this.url}`)),
        { once: true },
      );
    });

    socket.addEventListener("message", (event) => this.receive(event));

    const welcome = await this.request({
      type: "hello",
      protocolVersion: PROTOCOL_VERSION,
      deviceType,
    });
    if (welcome.type !== "welcome") {
      throw new Error(`Expected welcome, got ${welcome.type}`);
    }
    return welcome;
  }

  on<T extends ServerMessage["type"]>(type: T, handler: Handler<T>): () => void {
    const erased = handler as (m: ServerMessage) => void;
    const set = this.handlers.get(type) ?? new Set();
    set.add(erased);
    this.handlers.set(type, set);
    return () => set.delete(erased);
  }

  send(message: ClientMessage): void {
    if (this.socket?.readyState !== WebSocket.OPEN) {
      throw new Error("Signaling socket is not open");
    }
    this.socket.send(encode(message));
  }

  /** Sends a message and resolves with the reply carrying the same request id. */
  async request(
    message: SignalingRequest,
    timeoutMs = 10_000,
  ): Promise<ServerMessage> {
    const rid = `r${this.nextRid++}`;
    const withRid = { ...message, rid } as ClientMessage;

    return new Promise<ServerMessage>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(rid);
        reject(new Error(`Signaling request "${message.type}" timed out`));
      }, timeoutMs);

      this.pending.set(rid, {
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });

      try {
        this.send(withRid);
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(rid);
        reject(error as Error);
      }
    });
  }

  close(): void {
    this.socket?.close();
  }

  private receive(event: MessageEvent): void {
    const parsed = parseServerMessage(String(event.data));
    if (!parsed.ok) {
      console.warn("Ignoring unparseable message from server:", parsed.error);
      return;
    }
    const message = parsed.value;

    const rid = "rid" in message ? message.rid : undefined;
    if (rid) {
      const waiter = this.pending.get(rid);
      if (waiter) {
        this.pending.delete(rid);
        if (message.type === "error") {
          waiter.reject(new Error(`${message.code}: ${message.message}`));
        } else {
          waiter.resolve(message);
        }
        return;
      }
    }

    // Iterate a copy. A handler may subscribe another one for the same type —
    // the answering side builds its PeerLink in response to the first signal,
    // and that link subscribes in its constructor. Iterating the live Set
    // would deliver this same message to it, so the offer gets handled twice
    // and the second answer fails with "called in wrong state: stable".
    for (const handler of [...(this.handlers.get(message.type) ?? [])]) {
      handler(message);
    }
  }
}

/** Best guess at the device kind, for the peer label. */
export function detectDeviceType(): DeviceType {
  const ua = navigator.userAgent;
  if (/iPad|Tablet/i.test(ua)) return "tablet";
  if (/Mobi|Android|iPhone/i.test(ua)) return "mobile";
  if (/Windows|Macintosh|Linux|CrOS/i.test(ua)) return "desktop";
  return "unknown";
}
