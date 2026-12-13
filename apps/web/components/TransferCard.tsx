"use client";

import { useEffect, useState } from "react";
import type { TransferState } from "@/hooks/useSlipway";
import { bestSinkKind } from "@/lib/sink";
import { formatBytes, type ReceivedFile } from "@/lib/transfer";
import { CheckIcon, DownloadIcon } from "./Icons";
import styles from "./TransferCard.module.css";
import ui from "./ui.module.css";

const RADIUS = 66;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function TransferCard({
  transfer,
  received,
  awaitingDecision,
  onAccept,
  onDecline,
  onCancel,
}: {
  transfer: TransferState;
  received: ReceivedFile | null;
  awaitingDecision: boolean;
  onAccept: () => void;
  onDecline: () => void;
  onCancel: () => void;
}) {
  const progress = transfer.progress;
  const percent = progress?.totalBytes
    ? (progress.bytes / progress.totalBytes) * 100
    : 0;
  const done = transfer.status === "done";

  return (
    <>
      <div className={styles.dial}>
        <svg className={styles.ring} viewBox="0 0 152 152" aria-hidden>
          <circle
            className={styles.ringTrack}
            cx="76"
            cy="76"
            r={RADIUS}
            fill="none"
            strokeWidth="7"
          />
          <circle
            className={styles.ringFill}
            cx="76"
            cy="76"
            r={RADIUS}
            fill="none"
            strokeWidth="7"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={CIRCUMFERENCE * (1 - percent / 100)}
          />
        </svg>

        <div className={styles.dialInner}>
          {done ? (
            <span className={styles.doneMark}>
              <CheckIcon size={26} />
            </span>
          ) : (
            <>
              <span className={styles.percent}>{Math.round(percent)}%</span>
              <span className={styles.dialLabel}>
                {transfer.direction === "sending"
                  ? "sending"
                  : transfer.resumedFrom
                    ? "resuming"
                    : "receiving"}
              </span>
            </>
          )}
        </div>
      </div>

      <div className={styles.file}>
        <span className={styles.fileName}>{transfer.name}</span>
        <span className={styles.fileSize}>{formatBytes(transfer.size)}</span>
      </div>

      {transfer.resumedFrom && transfer.status !== "done" && (
        <p className={styles.carried}>
          {formatBytes(transfer.resumedFrom.bytes)} of this is already here —
          only the rest will transfer.
        </p>
      )}

      {progress && !awaitingDecision && (
        <div className={styles.stats}>
          <span className={styles.stat}>
            <span className={styles.statValue}>{formatBytes(progress.bytes)}</span>
            <span className={styles.statLabel}>moved</span>
          </span>
          <span className={styles.stat}>
            <span className={styles.statValue}>
              {formatBytes(progress.bytesPerSecond)}/s
            </span>
            <span className={styles.statLabel}>speed</span>
          </span>
          <span className={styles.stat}>
            <span className={styles.statValue}>
              {progress.chunks}/{progress.totalChunks}
            </span>
            <span className={styles.statLabel}>chunks</span>
          </span>
        </div>
      )}

      <Status
        transfer={transfer}
        received={received}
        awaitingDecision={awaitingDecision}
      />

      <div className={styles.actions}>
        {awaitingDecision ? (
          <>
            <button type="button" className={ui.btn} onClick={onDecline}>
              Decline
            </button>
            <button
              type="button"
              className={`${ui.btn} ${ui.btnPrimary}`}
              onClick={onAccept}
            >
              {transfer.resumedFrom ? "Resume" : "Accept"}
            </button>
          </>
        ) : done ? (
          <>
            <button type="button" className={ui.btn} onClick={onCancel}>
              Done
            </button>
            {received?.blob && <SaveLink file={received} blob={received.blob} />}
          </>
        ) : (
          <button
            type="button"
            className={`${ui.btn} ${ui.btnDanger}`}
            onClick={onCancel}
          >
            Cancel
          </button>
        )}
      </div>
    </>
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
      <p className={styles.status}>
        {transfer.resumedFrom
          ? "Picking up where it stopped. Nothing moves until you say so."
          : bestSinkKind() === "disk"
            ? "Accept to choose where it saves. Nothing moves until you do."
            : "Accept to start. Nothing moves until you do."}
      </p>
    );
  }

  switch (transfer.status) {
    case "pairing":
      return <p className={styles.status}>Opening a direct connection…</p>;
    case "waiting":
      return (
        <p className={styles.status}>Waiting for the other device to accept…</p>
      );
    case "declined":
      return <p className={styles.status}>The other device declined.</p>;
    case "failed":
      return (
        <p className={`${styles.status} ${ui.alert}`}>
          {transfer.error ?? "Transfer failed."}
        </p>
      );
    case "done":
      return (
        <p className={styles.status}>
          {received ? (
            <span className={styles.verified}>
              <CheckIcon size={14} />
              {received.where === "disk"
                ? " Verified, and written straight to disk"
                : " Every chunk verified"}
            </span>
          ) : (
            "Sent — it never touched a server."
          )}
        </p>
      );
    default:
      return null;
  }
}

/** Object URLs leak until revoked, so tie one to this component's lifetime. */
function SaveLink({ file, blob }: { file: ReceivedFile; blob: Blob }) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [blob]);

  if (!url) return null;
  return (
    <a
      className={`${ui.btn} ${ui.btnPrimary}`}
      href={url}
      download={file.name}
      style={{ textDecoration: "none" }}
    >
      <DownloadIcon size={17} />
      Save
    </a>
  );
}
