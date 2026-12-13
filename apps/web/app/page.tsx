"use client";

import { useEffect, useRef, useState } from "react";
import { CodeInput } from "@/components/CodeInput";
import { Diagnostics } from "@/components/Diagnostics";
import {
  KeyIcon,
  Mark,
  PlusIcon,
  PulseIcon,
  TextIcon,
} from "@/components/Icons";
import { InviteCard } from "@/components/InviteCard";
import { Radar, type Flow, type LinkState } from "@/components/Radar";
import { Sheet } from "@/components/Sheet";
import { TextComposer, TextMessage } from "@/components/TextCard";
import { TransferCard } from "@/components/TransferCard";
import ui from "@/components/ui.module.css";
import { useSlipway } from "@/hooks/useSlipway";
import styles from "./page.module.css";

const SIGNALING_URL =
  process.env["NEXT_PUBLIC_SIGNALING_URL"] ?? "ws://localhost:8080/ws";

type SheetName = "join" | "compose" | "diagnostics";

export default function Home() {
  const slipway = useSlipway();
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const [code, setCode] = useState("");
  const [joinError, setJoinError] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);

  const sendInput = useRef<HTMLInputElement>(null);
  const joinedFromLink = useRef(false);
  const dragDepth = useRef(0);

  // Opening a /#r=TOKEN link joins that room straight away.
  useEffect(() => {
    if (joinedFromLink.current || slipway.phase !== "ready") return;
    const token = new URLSearchParams(window.location.hash.slice(1)).get("r");
    if (!token) return;
    joinedFromLink.current = true;
    void slipway.join({ kind: "token", value: token }).catch(() => {
      setJoinError("That link is no longer valid.");
      setSheet("join");
    });
  }, [slipway]);

  const submit = async (value: string) => {
    setJoinError(null);
    if (!/^\d{6}$/.test(value)) {
      setJoinError("A code is six digits.");
      return;
    }
    try {
      await slipway.join({ kind: "code", value });
      setCode("");
      setSheet(null);
    } catch {
      setJoinError("No transfer found for that code.");
    }
  };

  const transfer = slipway.transfer;

  // What the graph should show on the edge to the peer we are linked to.
  const linkState: LinkState =
    slipway.connectionState === "connected"
      ? "connected"
      : slipway.linkedPeer
        ? "connecting"
        : "idle";

  // Only an active transfer has a direction worth animating. A finished or
  // failed one would otherwise leave the edge pulsing for ever.
  const flow: Flow = transfer?.status === "active" ? transfer.direction : null;

  const showInvite = slipway.invite !== null && transfer?.status === "pairing";
  const showTransfer = transfer !== null && !showInvite;
  const isText = transfer?.kind === "text";

  return (
    <main
      className={styles.stage}
      onDragEnter={(event) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        dragDepth.current += 1;
        setDropping(true);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={() => {
        dragDepth.current -= 1;
        if (dragDepth.current <= 0) setDropping(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDropping(false);
        dragDepth.current = 0;
        const file = event.dataTransfer.files[0];
        if (file) void slipway.createInvite(file);
      }}
    >
      <div className={styles.glow} />
      <div className={styles.grain} />

      {slipway.phase !== "offline" && (
        <Radar
          self={slipway.self}
          peers={slipway.peers}
          linkedPeer={slipway.linkedPeer}
          linkState={linkState}
          flow={flow}
          onSend={slipway.sendTo}
        />
      )}

      <header className={styles.top}>
        <div className={styles.brand}>
          <Mark size={19} />
          <h1 className={styles.wordmark}>Slipway</h1>
        </div>

        <div className={styles.topRight}>
          <span className={styles.who}>
            {slipway.phase === "ready" ? slipway.self?.name : "Connecting…"}
          </span>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={() => setSheet("diagnostics")}
            aria-label="Connection details"
          >
            <PulseIcon />
          </button>
        </div>
      </header>

      <div className={styles.dock}>
        <p className={styles.dockHint}>
          {slipway.peers.length > 0
            ? "Tap a device, or drop a file onto it"
            : "Drop a file anywhere to get a code"}
        </p>
        <div className={styles.dockActions}>
          <button
            type="button"
            className={`${ui.btn} ${ui.btnPrimary}`}
            onClick={() => sendInput.current?.click()}
            disabled={slipway.phase !== "ready"}
          >
            <PlusIcon size={17} />
            Send a file
          </button>
          <button
            type="button"
            className={ui.btn}
            onClick={() => setSheet("compose")}
            disabled={slipway.phase !== "ready"}
          >
            <TextIcon size={17} />
            Send text
          </button>
        </div>
        <button
          type="button"
          className={`${ui.btn} ${ui.btnGhost}`}
          onClick={() => {
            setJoinError(null);
            setSheet("join");
          }}
          disabled={slipway.phase !== "ready"}
        >
          <KeyIcon size={15} />
          Have a code?
        </button>
      </div>

      <input
        ref={sendInput}
        type="file"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void slipway.createInvite(file);
          event.target.value = "";
        }}
      />

      {dropping && (
        <div className={styles.dropVeil}>
          <div className={styles.dropInner}>
            <Mark size={30} />
            <span className={styles.dropTitle}>Drop to send</span>
            <span className={ui.faint}>
              You will get a code to share with the other device
            </span>
          </div>
        </div>
      )}

      {slipway.phase === "offline" && (
        <Sheet eyebrow="Offline" title="Cannot reach the signaling server">
          <p className={styles.offlineNote}>
            Slipway needs it only to introduce two devices — your files never
            pass through it. Check that it is running at:
            <br />
            <code>{SIGNALING_URL}</code>
          </p>
        </Sheet>
      )}

      {showInvite && slipway.invite && (
        <Sheet
          eyebrow={isText ? "Message ready" : "Ready to send"}
          title={isText ? "Share this code" : (transfer?.name ?? "Share this code")}
          onClose={slipway.cancel}
        >
          <InviteCard invite={slipway.invite} />
        </Sheet>
      )}

      {showTransfer && transfer && isText && (
        <Sheet
          eyebrow={transfer.direction === "sending" ? "Sent" : "Message"}
          title={transfer.direction === "sending" ? "Message sent" : "A message arrived"}
          onClose={slipway.cancel}
        >
          <TextMessage
            body={transfer.name}
            sent={transfer.direction === "sending"}
            onClose={slipway.cancel}
          />
        </Sheet>
      )}

      {showTransfer && transfer && !isText && (
        <Sheet
          eyebrow={transfer.direction === "sending" ? "Outgoing" : "Incoming"}
          title={
            transfer.status === "done"
              ? transfer.direction === "sending"
                ? "Sent"
                : "Received"
              : "Transfer"
          }
          onClose={transfer.status === "done" ? slipway.cancel : undefined}
          anchor={transfer.status === "active" ? "bottom" : "center"}
        >
          <TransferCard
            transfer={transfer}
            received={slipway.received}
            awaitingDecision={slipway.offer !== null}
            onAccept={slipway.accept}
            onDecline={slipway.decline}
            onCancel={slipway.cancel}
          />
        </Sheet>
      )}

      {sheet === "compose" && (
        <Sheet eyebrow="Send" title="Write a message" onClose={() => setSheet(null)}>
          <TextComposer
            peers={slipway.peers}
            onSendToPeer={(peer, body) => {
              setSheet(null);
              slipway.sendTextTo(peer, body);
            }}
            onCreateInvite={(body) => {
              setSheet(null);
              void slipway.createTextInvite(body);
            }}
          />
        </Sheet>
      )}

      {sheet === "join" && (
        <Sheet eyebrow="Receive" title="Enter the code" onClose={() => setSheet(null)}>
          <p className={`${ui.faint} ${styles.centred}`}>
            Six digits from the sending device
          </p>
          <CodeInput value={code} onChange={setCode} onComplete={(c) => void submit(c)} />
          <button
            type="button"
            className={`${ui.btn} ${ui.btnPrimary} ${styles.fullWidth}`}
            onClick={() => void submit(code)}
            disabled={code.length !== 6}
          >
            Connect
          </button>
          {joinError && <p className={styles.error}>{joinError}</p>}
        </Sheet>
      )}

      {sheet === "diagnostics" && (
        <Sheet
          eyebrow="Under the hood"
          title="Connection details"
          onClose={() => setSheet(null)}
        >
          <Diagnostics
            facts={slipway.facts}
            connectionState={slipway.connectionState}
            networkType={slipway.networkType}
            signalingUrl={SIGNALING_URL}
            log={slipway.log}
          />
        </Sheet>
      )}
    </main>
  );
}
