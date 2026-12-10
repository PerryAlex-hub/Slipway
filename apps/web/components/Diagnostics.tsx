"use client";

import type { LogEntry } from "@/hooks/useSlipway";
import type { ConnectionFacts } from "@/lib/peer";
import styles from "./Diagnostics.module.css";

/**
 * What actually happened on the wire.
 *
 * `route` is the field that matters: `host` is a local network path, `srflx`
 * means ICE punched through NAT, and `none` means it never found a route —
 * the failure that decides whether Slipway eventually needs a relay.
 */
export function Diagnostics({
  facts,
  connectionState,
  networkType,
  signalingUrl,
  log,
}: {
  facts: ConnectionFacts | null;
  connectionState: string;
  networkType: string;
  signalingUrl: string;
  log: LogEntry[];
}) {
  const route = facts?.candidateType ?? "—";
  const routeClass =
    route === "relay" ? styles.pillBad : route === "none" ? styles.pillBad : styles.pillOk;

  return (
    <>
      <dl className={styles.grid}>
        <dt>Connection</dt>
        <dd>
          <span
            className={`${styles.pill} ${
              connectionState === "connected" ? styles.pillOk : ""
            }`}
          >
            {connectionState}
          </span>
        </dd>

        <dt>Route</dt>
        <dd>
          <span className={`${styles.pill} ${facts ? routeClass : ""}`}>{route}</span>
        </dd>

        <dt>IP version</dt>
        <dd>{facts?.ipVersion ?? "—"}</dd>

        <dt>Network</dt>
        <dd>{networkType}</dd>

        <dt>Time to connect</dt>
        <dd>{facts ? `${facts.elapsedMs} ms` : "—"}</dd>

        <dt>Signaling</dt>
        <dd>{signalingUrl}</dd>
      </dl>

      <p className={styles.note}>
        A route of <code>relay</code> should never appear — no TURN server is
        configured, by design. <code>unknown</code> for IP version is normal on a
        local connection, because browsers hide the device address behind an
        mDNS name.
      </p>

      <div className={styles.log}>
        {log.length === 0 ? (
          <span className={styles.time}>Nothing yet.</span>
        ) : (
          log.map((entry) => (
            <div key={`${entry.at}-${entry.text}`} className={styles.entry}>
              <span className={styles.time}>
                {new Date(entry.at).toLocaleTimeString()}
              </span>
              <span>{entry.text}</span>
            </div>
          ))
        )}
      </div>
    </>
  );
}
