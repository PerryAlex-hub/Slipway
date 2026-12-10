"use client";

import type { PeerInfo } from "@slipway/protocol";
import { useRef, useState } from "react";
import { DeviceIcon, Mark } from "./Icons";
import styles from "./Radar.module.css";

/**
 * Devices on this network, as a field rather than a list.
 *
 * Peers come from the signaling server's local room, which groups
 * connections by a hash of their public address — same NAT, same room.
 * Click one to pick a file, or drop a file straight onto it.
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
  const target = useRef<PeerInfo | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  return (
    <div className={styles.stage}>
      <div className={styles.origin}>
        <span className={styles.ripple} />
        <span className={styles.ripple} />
        <span className={styles.ripple} />
        <span className={styles.ripple} />

        {[26, 44, 64, 86].map((size) => (
          <span
            key={size}
            className={styles.guide}
            style={{ width: `${size}vmax`, height: `${size}vmax` }}
          />
        ))}

        <div className={styles.self}>
          <div className={styles.selfNode}>
            <Mark size={30} />
          </div>
          <div className={styles.selfMeta}>
            <span className={styles.selfName}>{self?.name ?? "Connecting…"}</span>
            <span className={styles.selfLabel}>this device</span>
          </div>
        </div>

        {peers.map((peer, index) => {
          const { x, y } = placeOnArc(index, peers.length);
          return (
            <button
              key={peer.id}
              type="button"
              className={`${styles.peer} ${dragOver === peer.id ? styles.over : ""}`}
              style={{
                left: `${x}px`,
                top: `${y}px`,
                animationDelay: `${index * 90}ms, ${index * 700}ms`,
              }}
              onClick={() => {
                target.current = peer;
                fileInput.current?.click();
              }}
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
              <span className={styles.peerNode}>
                <DeviceIcon type={peer.deviceType} size={26} />
              </span>
              <span className={styles.peerName}>{peer.name}</span>
              <span className={styles.peerKind}>{peer.deviceType}</span>
            </button>
          );
        })}

        {peers.length === 0 && (
          <p className={styles.empty} style={{ top: "-30vh" }}>
            <span className={styles.emptyTitle}>Listening for devices</span>
            Open Slipway on another device on this network and it will appear
            here. To send somewhere else, use a code.
          </p>
        )}
      </div>

      <input
        ref={fileInput}
        type="file"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          const peer = target.current;
          if (file && peer) onSend(peer, file);
          event.target.value = "";
        }}
      />
    </div>
  );
}

/**
 * Lays peers out on an arc above the origin.
 *
 * One peer sits straight up; more fan out across a widening spread so the
 * field stays balanced without ever colliding with the self node.
 */
function placeOnArc(index: number, total: number): { x: number; y: number } {
  const radius = Math.min(
    320,
    typeof window === "undefined" ? 280 : Math.min(window.innerWidth, window.innerHeight) * 0.36,
  );
  const spread = Math.min(Math.PI * 0.92, 0.5 + total * 0.42);
  const step = total > 1 ? spread / (total - 1) : 0;
  const angle = -Math.PI / 2 + (total > 1 ? -spread / 2 + step * index : 0);

  // Stagger alternate peers outward so dense rooms do not form a flat line.
  const ring = radius * (index % 2 === 1 ? 1.24 : 1);

  return { x: Math.cos(angle) * ring, y: Math.sin(angle) * ring };
}
