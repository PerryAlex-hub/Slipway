"use client";

import { useEffect, useState } from "react";
import type { TransferState } from "@/hooks/useSlipway";
import { formatBytes, type ReceivedFile } from "@/lib/transfer";
import styles from "./TransferCard.module.css";
import ui from "./ui.module.css";

export function TransferCard({
  transfer,
  received,
  onAccept,
  onDecline,
  onCancel,
  awaitingDecision,
}: {
  transfer: TransferState;
  received: ReceivedFile | null;
  onAccept: () => void;
  onDecline: () => void;
  onCancel: () => void;
  awaitingDecision: boolean;
}) {
  const progress = transfer.progress;
  const percent = progress?.totalBytes
    ? (progress.bytes / progress.totalBytes) * 100
    : 0;

  return (
    <section className={ui.panel}>
      <h2 className={ui.panelTitle}>
        {transfer.direction === "sending" ? "Sending" : "Receiving"}
      </h2>

      <div className={styles.head}>
        <span className={styles.name}>{transfer.name}</span>
        <span className={styles.size}>{formatBytes(transfer.size)}</span>
      </div>

      <div className={styles.track}>
        <div className={styles.fill} style={{ width: `${percent}%` }} />
      </div>

      {progress && (
        <div className={styles.stats}>
          <span>
            {formatBytes(progress.bytes)} · {percent.toFixed(0)}%
          </span>
          <span>{formatBytes(progress.bytesPerSecond)}/s</span>
          <span>
            {progress.chunks}/{progress.totalChunks} chunks
          </span>
        </div>
      )}

      <Status
        transfer={transfer}
        received={received}
        awaitingDecision={awaitingDecision}
      />

      <div className={`${ui.row} ${styles.actions}`}>
        {awaitingDecision && (
          <>
            <button
              type="button"
              className={`${ui.btn} ${ui.btnPrimary}`}
              onClick={onAccept}
            >
              Accept
            </button>
            <button type="button" className={ui.btn} onClick={onDecline}>
              Decline
            </button>
          </>
        )}

        {received && transfer.status === "done" && (
          <SaveLink file={received} />
        )}

        {transfer.status !== "done" && !awaitingDecision && (
          <button type="button" className={`${ui.btn} ${ui.btnQuiet}`} onClick={onCancel}>
            Cancel
          </button>
        )}

        {transfer.status === "done" && (
          <button type="button" className={`${ui.btn} ${ui.btnQuiet}`} onClick={onCancel}>
            Done
          </button>
        )}
      </div>
    </section>
  );
}

function Status({
  transfer,
  received,
  awaitingDecision,
}: {
  transfer: TransferState;
  received: ReceivedFile | null;
  awaitingDecision: boolean;
}) {
  if (awaitingDecision) {
    return (
      <p className={styles.status}>Accept this file to start the transfer.</p>
    );
  }

  switch (transfer.status) {
    case "pairing":
      return <p className={`${styles.status} ${ui.muted}`}>Pairing…</p>;
    case "waiting":
      return (
        <p className={`${styles.status} ${ui.muted}`}>
          Waiting for the other device to accept…
        </p>
      );
    case "declined":
      return <p className={styles.status}>The other device declined.</p>;
    case "failed":
      return (
        <p className={`${styles.status} ${ui.bad}`}>
          {transfer.error ?? "Transfer failed."}
        </p>
      );
    case "done":
      return (
        <p className={`${styles.status} ${ui.ok}`}>
          {received
            ? "Received — every chunk verified."
            : "Sent."}
        </p>
      );
    default:
      return null;
  }
}

/** Object URLs leak until revoked, so tie one to this component's lifetime. */
function SaveLink({ file }: { file: ReceivedFile }) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    const objectUrl = URL.createObjectURL(file.blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);

  if (!url) return null;
  return (
    <a className={styles.save} href={url} download={file.name}>
      Save {file.name}
    </a>
  );
}
