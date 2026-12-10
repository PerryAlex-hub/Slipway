"use client";

import type { PeerInfo } from "@slipway/protocol";
import { useRef, useState } from "react";
import { DeviceIcon } from "./DeviceIcon";
import styles from "./Radar.module.css";

/**
 * Devices on the same network, arranged around you.
 *
 * Click a device to pick a file, or drop one straight onto it. Peers come
 * from the signaling server's local room, which groups connections by a hash
 * of their public address — same NAT, same room.
 */
export function Radar({
  self,
  peers,
  onSend,
}: {
  self: PeerInfo | null;
  peers: PeerInfo[];
  onSend: (peer: PeerInfo, file: File) => void;
}) {
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [target, setTarget] = useState<PeerInfo | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const pick = (peer: PeerInfo) => {
    setTarget(peer);
    fileInput.current?.click();
  };

  return (
    <div className={styles.wrap}>
      <div className={styles.ring} />
      <div className={styles.ring} />
      <div className={styles.ring} />

      <div className={styles.self}>
        <div className={styles.selfBadge}>
          <DeviceIcon type={self?.deviceType ?? "unknown"} size={24} />
        </div>
        <span className={styles.selfName}>{self?.name ?? "…"}</span>
        <span className={styles.selfLabel}>you</span>
      </div>

      {peers.map((peer, index) => {
        // Spread peers evenly around the circle, starting at the top.
        const angle = (index / Math.max(peers.length, 1)) * Math.PI * 2 - Math.PI / 2;
        const radius = 38;
        const left = 50 + Math.cos(angle) * radius;
        const top = 50 + Math.sin(angle) * radius;

        return (
          <button
            key={peer.id}
            type="button"
            className={`${styles.peer} ${dragOver === peer.id ? styles.over : ""}`}
            style={{ left: `${left}%`, top: `${top}%`, transform: "translate(-50%, -50%)" }}
            onClick={() => pick(peer)}
            onDragOver={(event) => {
              event.preventDefault();
              setDragOver(peer.id);
            }}
            onDragLeave={() => setDragOver(null)}
            onDrop={(event) => {
              event.preventDefault();
              setDragOver(null);
              const file = event.dataTransfer.files[0];
              if (file) onSend(peer, file);
            }}
            aria-label={`Send a file to ${peer.name}`}
          >
            <span className={styles.peerBadge}>
              <DeviceIcon type={peer.deviceType} />
            </span>
            <span className={styles.peerName}>{peer.name}</span>
            <span className={styles.peerType}>{peer.deviceType}</span>
          </button>
        );
      })}

      {peers.length === 0 && (
        <p className={styles.empty}>
          No other devices on this network. Use a code below to send anywhere.
        </p>
      )}

      <input
        ref={fileInput}
        type="file"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file && target) onSend(target, file);
          event.target.value = "";
        }}
      />
    </div>
  );
}
