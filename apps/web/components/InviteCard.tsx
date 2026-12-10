"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";
import type { Invite } from "@/hooks/useSlipway";
import { CheckIcon, CopyIcon } from "./Icons";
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
    void QRCode.toDataURL(url, {
      margin: 0,
      width: 420,
      color: { dark: "#07080c", light: "#ffffff" },
    }).then(setQr);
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
    <>
      <div className={styles.qrWrap}>
        {qr ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img className={styles.qr} src={qr} alt={`QR code linking to ${url}`} />
        ) : (
          <div className={styles.qrSkeleton} />
        )}
      </div>

      <p className={ui.faint} style={{ textAlign: "center", marginBottom: "0.5rem" }}>
        Scan it, or type this code on the other device
      </p>

      <div className={styles.digits}>
        {invite.code.split("").map((digit, index) => (
          <span
            key={`${index}-${digit}`}
            className={styles.digit}
            style={{ animationDelay: `${index * 55}ms` }}
          >
            {digit}
          </span>
        ))}
      </div>

      <p className={styles.waiting}>
        <span className={styles.spinner} />
        Waiting for the other device…
      </p>

      <div className={styles.footer}>
        <span className={styles.expiry}>
          {remaining > 0
            ? `Expires in ${minutes}:${String(seconds).padStart(2, "0")}`
            : "Expired — start again"}
        </span>
        <button type="button" className={ui.btn} onClick={() => void copy()}>
          {copied ? <CheckIcon size={15} /> : <CopyIcon />}
          {copied ? "Copied" : "Copy link"}
        </button>
      </div>
    </>
  );
}
