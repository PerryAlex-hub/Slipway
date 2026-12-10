"use client";

import type { LogEntry } from "@/hooks/useSlipway";
import type { ConnectionFacts } from "@/lib/peer";
import styles from "./Diagnostics.module.css";

/**
 * Connection details, collapsed by default.
 *
 * This is the panel to open when a transfer will not start. `candidateType`
 * is the useful field: `host` means a local network path, `srflx` means ICE
 * punched through NAT, and `none` means it never found a route — the failure
 * that decides whether Slipway eventually needs a relay.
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
  return (
    <details className={styles.details}>
      <summary className={styles.summary}>Connection details</summary>

      <dl className={styles.grid}>
        <dt>State</dt>
        <dd>{connectionState}</dd>
        <dt>Route</dt>
        <dd>{facts?.candidateType ?? "—"}</dd>
        <dt>IP</dt>
        <dd>{facts?.ipVersion ?? "—"}</dd>
        <dt>Network</dt>
        <dd>{networkType}</dd>
        <dt>Connected in</dt>
        <dd>{facts ? `${facts.elapsedMs} ms` : "—"}</dd>
        <dt>Signaling</dt>
        <dd>{signalingUrl}</dd>
      </dl>

      <p className={styles.note}>
        A route of <code>relay</code> should never appear — no TURN server is
        configured, by design. <code>unknown</code> for IP is normal on a local
        connection, because browsers hide the device address behind an mDNS
        name.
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
    </details>
  );
}
