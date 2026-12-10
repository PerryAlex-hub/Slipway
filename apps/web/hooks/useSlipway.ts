"use client";

import type { PeerInfo } from "@slipway/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import { PeerLink, detectNetworkType, type ConnectionFacts } from "@/lib/peer";
import { SignalingClient, detectDeviceType } from "@/lib/signaling";
import {
  TransferSession,
  type IncomingOffer,
  type Progress,
  type ReceivedFile,
} from "@/lib/transfer";

const SIGNALING_URL =
  process.env["NEXT_PUBLIC_SIGNALING_URL"] ?? "ws://localhost:8080/ws";

export type Phase = "connecting" | "ready" | "offline";

export interface Invite {
  code: string;
  token: string;
  expiresAt: number;
}

export interface TransferState {
  direction: "sending" | "receiving";
  name: string;
  size: number;
  progress: Progress | null;
  status: "pairing" | "waiting" | "active" | "done" | "failed" | "declined";
  error?: string;
}

export interface LogEntry {
  at: number;
  text: string;
}

/**
 * Everything the interface needs, in one place.
 *
 * Signaling, the peer connection and the transfer are three separate layers
 * underneath; this ties them to React state and owns the lifecycle so no
 * component has to think about sockets.
 */
export function useSlipway() {
  const [phase, setPhase] = useState<Phase>("connecting");
  const [self, setSelf] = useState<PeerInfo | null>(null);
  const [peers, setPeers] = useState<PeerInfo[]>([]);
  const [invite, setInvite] = useState<Invite | null>(null);
  const [transfer, setTransfer] = useState<TransferState | null>(null);
  const [offer, setOffer] = useState<IncomingOffer | null>(null);
  const [received, setReceived] = useState<ReceivedFile | null>(null);
  const [facts, setFacts] = useState<ConnectionFacts | null>(null);
  const [connectionState, setConnectionState] = useState<string>("—");
  const [log, setLog] = useState<LogEntry[]>([]);

  const signalingRef = useRef<SignalingClient | null>(null);
  const linkRef = useRef<PeerLink | null>(null);
  const sessionRef = useRef<TransferSession | null>(null);
  const selfIdRef = useRef<string>("");
  const queuedFileRef = useRef<File | null>(null);

  const note = useCallback((text: string) => {
    setLog((entries) => [{ at: Date.now(), text }, ...entries].slice(0, 60));
  }, []);

  // ---------------------------------------------------------------------
  // Connection setup
  // ---------------------------------------------------------------------

  const attachSession = useCallback(
    (channel: RTCDataChannel) => {
      const session = new TransferSession(channel, {
        onIncomingOffer: (incoming) => {
          setOffer(incoming);
          setTransfer({
            direction: "receiving",
            name: incoming.name,
            size: incoming.size,
            progress: null,
            status: "waiting",
          });
          note(`${incoming.name} offered`);
        },
        onProgress: (progress) =>
          setTransfer((current) =>
            current ? { ...current, progress, status: "active" } : current,
          ),
        onReceived: (file) => {
          setReceived(file);
          setTransfer((current) =>
            current ? { ...current, status: "done" } : current,
          );
          note(`Received ${file.name}`);
        },
        onSent: () => {
          setTransfer((current) =>
            current ? { ...current, status: "done" } : current,
          );
          note("Transfer complete");
        },
        onDeclined: () => {
          setTransfer((current) =>
            current ? { ...current, status: "declined" } : current,
          );
          note("The other device declined");
        },
        onError: (error) => {
          setTransfer((current) =>
            current
              ? { ...current, status: "failed", error: error.message }
              : current,
          );
          note(`Failed: ${error.message}`);
        },
      });
      sessionRef.current = session;
      return session;
    },
    [note],
  );

  const connectTo = useCallback(
    async (peer: PeerInfo, initiator: boolean, firstSignal?: unknown) => {
      const signaling = signalingRef.current;
      if (!signaling || linkRef.current) return;

      const link = new PeerLink({
        signaling,
        remotePeerId: peer.id,
        initiator,
        onStateChange: setConnectionState,
      });
      linkRef.current = link;

      setTransfer((current) => current ?? null);
      note(`Connecting to ${peer.name}`);

      const opening = link.open();
      if (firstSignal !== undefined) await link.ingest(firstSignal);

      try {
        const channel = await opening;
        const session = attachSession(channel);
        note("Direct connection open");

        const connectionFacts = await link.facts();
        setFacts(connectionFacts);
        signaling.send({
          type: "report",
          outcome: "connected",
          ...connectionFacts,
        });

        const queued = queuedFileRef.current;
        if (queued) {
          queuedFileRef.current = null;
          setTransfer({
            direction: "sending",
            name: queued.name,
            size: queued.size,
            progress: null,
            status: "waiting",
          });
          note(`Offering ${queued.name}`);
          await session.send(queued);
        }
      } catch (error) {
        const message = (error as Error).message;
        note(`Failed: ${message}`);
        setTransfer((current) =>
          current
            ? { ...current, status: "failed", error: message }
            : {
                direction: "sending",
                name: queuedFileRef.current?.name ?? "—",
                size: queuedFileRef.current?.size ?? 0,
                progress: null,
                status: "failed",
                error: message,
              },
        );

        const failedFacts = await link.facts();
        setFacts(failedFacts);
        signaling.send({ type: "report", outcome: "failed", ...failedFacts });
      }
    },
    [attachSession, note],
  );

  useEffect(() => {
    let cancelled = false;
    const signaling = new SignalingClient(SIGNALING_URL);
    signalingRef.current = signaling;

    void (async () => {
      try {
        const welcome = await signaling.connect(detectDeviceType());
        if (cancelled) return;
        selfIdRef.current = welcome.self.id;
        setSelf(welcome.self);
        setPhase("ready");
        note(`Connected as ${welcome.self.name}`);
      } catch (error) {
        if (cancelled) return;
        setPhase("offline");
        note(`Signaling unreachable: ${(error as Error).message}`);
      }
    })();

    const offRoom = signaling.on("room", (message) => {
      if (message.kind !== "local") return;
      setPeers(message.peers.filter((p) => p.id !== selfIdRef.current));
    });

    const offJoined = signaling.on("peer-joined", (message) => {
      setPeers((current) =>
        current.some((p) => p.id === message.peer.id)
          ? current
          : [...current, message.peer],
      );
      // Whoever issued the invite starts negotiating once someone turns up.
      if (queuedFileRef.current && !linkRef.current) {
        void connectTo(message.peer, true);
      }
    });

    const offLeft = signaling.on("peer-left", (message) => {
      setPeers((current) => current.filter((p) => p.id !== message.peerId));
    });

    // A signal from a peer we have no link with means we are the answering
    // side: build the link and hand it the offer that announced it.
    const offSignal = signaling.on("signal", (message) => {
      if (linkRef.current) return;
      const peer: PeerInfo = { id: message.from, name: "the other device", deviceType: "unknown" };
      void connectTo(peer, false, message.payload);
    });

    return () => {
      cancelled = true;
      offRoom();
      offJoined();
      offLeft();
      offSignal();
      linkRef.current?.close();
      signaling.close();
    };
  }, [connectTo, note]);

  // ---------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------

  /** Sends a file to a peer already visible on the local network. */
  const sendTo = useCallback(
    (peer: PeerInfo, file: File) => {
      queuedFileRef.current = file;
      setTransfer({
        direction: "sending",
        name: file.name,
        size: file.size,
        progress: null,
        status: "pairing",
      });
      void connectTo(peer, true);
    },
    [connectTo],
  );

  /** Opens a room reachable by code or link, and queues the file for it. */
  const createInvite = useCallback(
    async (file: File) => {
      const signaling = signalingRef.current;
      if (!signaling) return;
      queuedFileRef.current = file;
      setTransfer({
        direction: "sending",
        name: file.name,
        size: file.size,
        progress: null,
        status: "pairing",
      });

      const reply = await signaling.request({ type: "create-invite" });
      if (reply.type !== "invite") return;
      setInvite({
        code: reply.code,
        token: reply.token,
        expiresAt: reply.expiresAt,
      });
      note(`Invite ready — code ${reply.code}`);
    },
    [note],
  );

  const join = useCallback(
    async (credential: { kind: "code" | "token"; value: string }) => {
      const signaling = signalingRef.current;
      if (!signaling) return;
      try {
        const reply = await signaling.request({
          type: "redeem-invite",
          credential:
            credential.kind === "code"
              ? { kind: "code", value: credential.value }
              : { kind: "token", value: credential.value },
        });
        if (reply.type !== "room") return;

        const other = reply.peers.find((p) => p.id !== selfIdRef.current);
        if (!other) {
          note("Nobody is waiting in that room yet");
          return;
        }
        note(`Joined — ${other.name} is here`);
        // The inviter offers; we wait for their signal and answer it.
      } catch (error) {
        note(`Failed: ${(error as Error).message}`);
        throw error;
      }
    },
    [note],
  );

  const accept = useCallback(() => {
    offer?.accept();
    setOffer(null);
    setTransfer((current) =>
      current ? { ...current, status: "active" } : current,
    );
  }, [offer]);

  const decline = useCallback(() => {
    offer?.decline();
    setOffer(null);
    setTransfer(null);
  }, [offer]);

  const cancel = useCallback(() => {
    sessionRef.current?.cancel();
    linkRef.current?.close();
    linkRef.current = null;
    sessionRef.current = null;
    queuedFileRef.current = null;
    setTransfer(null);
    setInvite(null);
    setReceived(null);
    setConnectionState("—");
  }, []);

  return {
    phase,
    self,
    peers,
    invite,
    transfer,
    offer,
    received,
    facts,
    connectionState,
    networkType: typeof navigator === "undefined" ? "unknown" : detectNetworkType(),
    log,
    sendTo,
    createInvite,
    join,
    accept,
    decline,
    cancel,
  };
}
