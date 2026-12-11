"use client";

import type { PeerInfo } from "@slipway/protocol";
import { Fragment, useState } from "react";
import { CheckIcon, CopyIcon, DeviceIcon } from "./Icons";
import styles from "./TextCard.module.css";
import ui from "./ui.module.css";

/**
 * Write a message and pick where it goes.
 *
 * A nearby device takes it straight away; otherwise it becomes a code, the
 * same pairing a file uses.
 */
export function TextComposer({
  peers,
  onSendToPeer,
  onCreateInvite,
}: {
  peers: PeerInfo[];
  onSendToPeer: (peer: PeerInfo, body: string) => void;
  onCreateInvite: (body: string) => void;
}) {
  const [body, setBody] = useState("");
  const ready = body.trim().length > 0;

  return (
    <>
      <textarea
        className={styles.area}
        value={body}
        onChange={(event) => setBody(event.target.value)}
        placeholder="Paste a link, or type anything…"
        autoFocus
        onKeyDown={(event) => {
          if (ready && (event.metaKey || event.ctrlKey) && event.key === "Enter") {
            onCreateInvite(body.trim());
          }
        }}
      />

      {peers.length > 0 && (
        <>
          <div className={styles.peers}>
            <span className={styles.peersLabel}>Send to a nearby device</span>
            <div className={styles.chips}>
              {peers.map((peer) => (
                <button
                  key={peer.id}
                  type="button"
                  className={styles.chip}
                  disabled={!ready}
                  onClick={() => onSendToPeer(peer, body.trim())}
                >
                  <DeviceIcon type={peer.deviceType} size={16} />
                  {peer.name}
                </button>
              ))}
            </div>
          </div>
          <div className={styles.divider}>or</div>
        </>
      )}

      <button
        type="button"
        className={`${ui.btn} ${ui.btnPrimary}`}
        style={{ width: "100%" }}
        disabled={!ready}
        onClick={() => onCreateInvite(body.trim())}
      >
        Get a code
      </button>
    </>
  );
}

/** A message that arrived, or one just sent. Links are clickable. */
export function TextMessage({
  body,
  sent,
  onClose,
}: {
  body: string;
  sent: boolean;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    await navigator.clipboard.writeText(body);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <>
      <div className={styles.body}>{linkify(body)}</div>

      <div className={styles.meta}>
        <span className={styles.metaText}>
          {sent ? "Delivered directly" : `${body.length} characters`}
        </span>
        <div className={styles.actions}>
          <button type="button" className={ui.btn} onClick={onClose}>
            Done
          </button>
          <button
            type="button"
            className={`${ui.btn} ${ui.btnPrimary}`}
            onClick={() => void copy()}
          >
            {copied ? <CheckIcon size={15} /> : <CopyIcon />}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>
    </>
  );
}

/**
 * Turns bare URLs into links.
 *
 * Deliberately narrow: only http(s), and the text is rendered as React
 * children rather than HTML, so nothing from the other device can inject
 * markup.
 */
function linkify(text: string) {
  const parts = text.split(/(https?:\/\/[^\s<>"']+)/g);
  return parts.map((part, index) =>
    /^https?:\/\//.test(part) ? (
      <a
        key={index}
        className={styles.link}
        href={part}
        target="_blank"
        rel="noopener noreferrer nofollow"
      >
        {part}
      </a>
    ) : (
      <Fragment key={index}>{part}</Fragment>
    ),
  );
}
