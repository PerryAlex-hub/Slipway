"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";
import type { Invite } from "@/hooks/useSlipway";
import styles from "./InviteCard.module.css";
import ui from "./ui.module.css";

/**
 * The pairing code, its QR, and the shareable link.
 *
 * The token lives in the URL fragment, so it never reaches a server in an
 * HTTP request — only the two devices ever see it.
 */
export function InviteCard({ invite }: { invite: Invite }) {
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [remaining, setRemaining] = useState(() => invite.expiresAt - Date.now());

  const url =
    typeof window === "undefined"
      ? ""
      : `${window.location.origin}${window.location.pathname}#r=${invite.token}`;

  useEffect(() => {
    if (!url) return;
    void QRCode.toDataURL(url, { margin: 1, width: 320 }).then(setQr);
  }, [url]);

  useEffect(() => {
    const timer = setInterval(
      () => setRemaining(invite.expiresAt - Date.now()),
      1000,
    );
    return () => clearInterval(timer);
  }, [invite.expiresAt]);

  const copy = async () => {
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const minutes = Math.max(0, Math.floor(remaining / 60000));
  const seconds = Math.max(0, Math.floor((remaining % 60000) / 1000));

  return (
    <section className={ui.panel}>
      <h2 className={ui.panelTitle}>Waiting for the other device</h2>
      <div className={styles.body}>
        {qr ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className={styles.qr} src={qr} alt={`QR code for ${url}`} />
        ) : (
          <div className={styles.qr} />
        )}
        <div>
          <p className={ui.muted}>Enter this code on the other device</p>
          <p className={styles.code}>{invite.code}</p>
          <div className={ui.row}>
            <button type="button" className={ui.btn} onClick={() => void copy()}>
              {copied ? "Copied" : "Copy link"}
            </button>
          </div>
          <p className={styles.link}>{url}</p>
          <p className={styles.expiry}>
            {remaining > 0
              ? `Expires in ${minutes}:${String(seconds).padStart(2, "0")}`
              : "Expired — start again"}
          </p>
        </div>
      </div>
    </section>
  );
}
