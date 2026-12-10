"use client";

import { useEffect, useRef, useState } from "react";
import { Diagnostics } from "@/components/Diagnostics";
import { InviteCard } from "@/components/InviteCard";
import { Radar } from "@/components/Radar";
import { TransferCard } from "@/components/TransferCard";
import ui from "@/components/ui.module.css";
import { useSlipway } from "@/hooks/useSlipway";
import styles from "./page.module.css";

const SIGNALING_URL =
  process.env["NEXT_PUBLIC_SIGNALING_URL"] ?? "ws://localhost:8080/ws";

export default function Home() {
  const slipway = useSlipway();
  const [joinError, setJoinError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const sendInput = useRef<HTMLInputElement>(null);
  const joinedFromLink = useRef(false);

  // Opening a /#r=TOKEN link joins that room straight away.
  useEffect(() => {
    if (joinedFromLink.current || slipway.phase !== "ready") return;
    const token = new URLSearchParams(window.location.hash.slice(1)).get("r");
    if (!token) return;
    joinedFromLink.current = true;
    void slipway.join({ kind: "token", value: token }).catch(() => {
      setJoinError("That link is no longer valid.");
    });
  }, [slipway]);

  const submitCode = async () => {
    setJoinError(null);
    const value = code.trim();
    if (!/^\d{6}$/.test(value)) {
      setJoinError("A code is six digits.");
      return;
    }
    try {
      await slipway.join({ kind: "code", value });
      setCode("");
    } catch {
      setJoinError("No transfer found for that code.");
    }
  };

  const busy = slipway.transfer !== null;

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.wordmark}>Slipway</h1>
          <p className={styles.tagline}>
            Any file, any size, anywhere. Never stored on a server.
          </p>
        </div>
        <span className={styles.state}>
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
      </header>

      {slipway.phase === "offline" && (
        <section className={styles.offline}>
          <h2 className={ui.panelTitle}>Cannot reach the signaling server</h2>
          <p className={ui.muted}>
            Slipway needs it only to introduce two devices — your files still
            travel directly. Check that it is running at{" "}
            <code>{SIGNALING_URL}</code>.
          </p>
        </section>
      )}

      {slipway.phase !== "offline" && (
        <Radar
          self={slipway.self}
          peers={slipway.peers}
          onSend={slipway.sendTo}
        />
      )}

      {slipway.transfer && (
        <TransferCard
          transfer={slipway.transfer}
          received={slipway.received}
          awaitingDecision={slipway.offer !== null}
          onAccept={slipway.accept}
          onDecline={slipway.decline}
          onCancel={slipway.cancel}
        />
      )}

      {/* Only while nobody has joined yet — once they have, the transfer card
          carries the state and a stale code is just noise. */}
      {slipway.invite && slipway.transfer?.status === "pairing" && (
        <InviteCard invite={slipway.invite} />
      )}

      {!busy && slipway.phase === "ready" && (
        <>
          <section className={ui.panel}>
            <h2 className={ui.panelTitle}>Send anywhere</h2>
            <p className={ui.muted} style={{ marginBottom: "0.75rem" }}>
              Pick a file and share the code or link with the other device. It
              works across any two networks.
            </p>
            <div className={styles.sendRow}>
              <button
                type="button"
                className={`${ui.btn} ${ui.btnPrimary}`}
                onClick={() => sendInput.current?.click()}
              >
                Choose a file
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
          </section>

          <section className={ui.panel}>
            <h2 className={ui.panelTitle}>Receive with a code</h2>
            <div className={styles.joinRow}>
              <input
                className={ui.input}
                inputMode="numeric"
                maxLength={6}
                placeholder="000000"
                value={code}
                onChange={(event) =>
                  setCode(event.target.value.replace(/\D/g, ""))
                }
                onKeyDown={(event) => {
                  if (event.key === "Enter") void submitCode();
                }}
                aria-label="Six-digit pairing code"
              />
              <button
                type="button"
                className={ui.btn}
                onClick={() => void submitCode()}
                disabled={code.length !== 6}
              >
                Connect
              </button>
            </div>
            {joinError && <p className={styles.error}>{joinError}</p>}
          </section>
        </>
      )}

      <Diagnostics
        facts={slipway.facts}
        connectionState={slipway.connectionState}
        networkType={slipway.networkType}
        signalingUrl={SIGNALING_URL}
        log={slipway.log}
      />

      <p className={styles.footer}>
        Files move directly between devices. Nothing is uploaded.
      </p>
    </main>
  );
}
