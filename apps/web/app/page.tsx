"use client";

import { useEffect, useRef, useState } from "react";
import { CodeInput } from "@/components/CodeInput";
import { Diagnostics } from "@/components/Diagnostics";
import { KeyIcon, Mark, PlusIcon, PulseIcon } from "@/components/Icons";
import { InviteCard } from "@/components/InviteCard";
import { Radar } from "@/components/Radar";
import { Sheet } from "@/components/Sheet";
import { TransferCard } from "@/components/TransferCard";
import ui from "@/components/ui.module.css";
import { useSlipway } from "@/hooks/useSlipway";
import styles from "./page.module.css";

const SIGNALING_URL =
  process.env["NEXT_PUBLIC_SIGNALING_URL"] ?? "ws://localhost:8080/ws";

export default function Home() {
  const slipway = useSlipway();
  const [sheet, setSheet] = useState<"join" | "diagnostics" | null>(null);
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

  // Dropping a file anywhere on the page opens an invite for it.
  const onDrop = (file: File | undefined) => {
    setDropping(false);
    dragDepth.current = 0;
    if (file) void slipway.createInvite(file);
  };

  const showInvite =
    slipway.invite !== null && slipway.transfer?.status === "pairing";
  const showTransfer = slipway.transfer !== null && !showInvite;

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
        onDrop(event.dataTransfer.files[0]);
      }}
    >
      <div className={styles.aurora} />
      <div className={styles.grain} />

      {slipway.phase !== "offline" && (
        <Radar self={slipway.self} peers={slipway.peers} onSend={slipway.sendTo} />
      )}

      <header className={styles.top}>
        <div className={styles.brand}>
          <span className={styles.brandMark}>
            <Mark size={18} />
          </span>
          <h1 className={styles.wordmark}>Slipway</h1>
        </div>

        <div className={styles.topRight}>
          <span className={styles.status}>
            <span
              className={`${styles.dot} ${
                slipway.phase === "ready"
                  ? styles.dotReady
                  : slipway.phase === "offline"
                    ? styles.dotOffline
                    : ""
              }`}
            />
            {slipway.phase === "ready"
              ? (slipway.self?.name ?? "ready")
              : slipway.phase === "connecting"
                ? "connecting"
                : "offline"}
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
            onClick={() => {
              setJoinError(null);
              setSheet("join");
            }}
            disabled={slipway.phase !== "ready"}
          >
            <KeyIcon size={17} />
            Enter code
          </button>
        </div>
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
            <Mark size={32} />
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
        <Sheet eyebrow="Ready to send" title={slipway.transfer?.name ?? "Share this code"} onClose={slipway.cancel}>
          <InviteCard invite={slipway.invite} />
        </Sheet>
      )}

      {showTransfer && slipway.transfer && (
        <Sheet
          eyebrow={slipway.transfer.direction === "sending" ? "Outgoing" : "Incoming"}
          title={
            slipway.transfer.status === "done"
              ? slipway.transfer.direction === "sending"
                ? "Sent"
                : "Received"
              : "Transfer"
          }
          onClose={slipway.transfer.status === "done" ? slipway.cancel : undefined}
        >
          <TransferCard
            transfer={slipway.transfer}
            received={slipway.received}
            awaitingDecision={slipway.offer !== null}
            onAccept={slipway.accept}
            onDecline={slipway.decline}
            onCancel={slipway.cancel}
          />
        </Sheet>
      )}

      {sheet === "join" && (
        <Sheet
          eyebrow="Receive"
          title="Enter the code"
          onClose={() => setSheet(null)}
        >
          <p className={ui.faint} style={{ textAlign: "center" }}>
            Six digits from the sending device
          </p>
          <CodeInput value={code} onChange={setCode} onComplete={(c) => void submit(c)} />
          <button
            type="button"
            className={`${ui.btn} ${ui.btnPrimary}`}
            style={{ width: "100%" }}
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
