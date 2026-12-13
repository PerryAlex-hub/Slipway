"use client";

import { useEffect, type ReactNode } from "react";
import { CloseIcon } from "./Icons";
import styles from "./Sheet.module.css";

/**
 * Modal surface: a bottom sheet on phones, a centred card on wider screens.
 * Everything that interrupts the radar goes through this.
 *
 * `anchor="bottom"` keeps it docked at every width and lightens what is
 * behind it. That is for a transfer already under way: the decision has
 * been made, so the surface should stop covering the graph that is showing
 * the bytes moving.
 */
export function Sheet({
  eyebrow,
  title,
  onClose,
  anchor = "center",
  children,
}: {
  eyebrow?: string;
  title: string;
  onClose?: (() => void) | undefined;
  anchor?: "center" | "bottom";
  children: ReactNode;
}) {
  useEffect(() => {
    if (!onClose) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className={`${styles.backdrop} ${anchor === "bottom" ? styles.docked : ""}`}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div className={styles.sheet} role="dialog" aria-modal="true" aria-label={title}>
        <div className={styles.head}>
          <div className={styles.titles}>
            {eyebrow && <span className={styles.eyebrow}>{eyebrow}</span>}
            <h2 className={styles.title}>{title}</h2>
          </div>
          {onClose && (
            <button
              type="button"
              className={styles.close}
              onClick={onClose}
              aria-label="Close"
            >
              <CloseIcon />
            </button>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}
