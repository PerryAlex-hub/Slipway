"use client";

import { useRef, type ClipboardEvent, type KeyboardEvent } from "react";
import styles from "./CodeInput.module.css";

/**
 * Six digit boxes that behave the way people expect: typing advances,
 * backspace retreats, and pasting a whole code fills them all.
 */
export function CodeInput({
  value,
  onChange,
  onComplete,
}: {
  value: string;
  onChange: (next: string) => void;
  onComplete?: (code: string) => void;
}) {
  const boxes = useRef<Array<HTMLInputElement | null>>([]);

  const commit = (next: string) => {
    onChange(next);
    if (next.length === 6) onComplete?.(next);
  };

  const setDigit = (index: number, digit: string) => {
    const chars = value.padEnd(6, " ").split("");
    chars[index] = digit || " ";
    const next = chars.join("").trimEnd();
    commit(next);
    if (digit && index < 5) boxes.current[index + 1]?.focus();
  };

  const onKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Backspace" && !value[index] && index > 0) {
      boxes.current[index - 1]?.focus();
    }
    if (event.key === "ArrowLeft" && index > 0) boxes.current[index - 1]?.focus();
    if (event.key === "ArrowRight" && index < 5) boxes.current[index + 1]?.focus();
  };

  const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    event.preventDefault();
    const digits = event.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (!digits) return;
    commit(digits);
    boxes.current[Math.min(digits.length, 5)]?.focus();
  };

  return (
    <div className={styles.boxes}>
      {Array.from({ length: 6 }, (_, index) => (
        <input
          key={index}
          ref={(node) => {
            boxes.current[index] = node;
          }}
          className={`${styles.box} ${value[index] ? styles.filled : ""}`}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={1}
          value={value[index] ?? ""}
          onChange={(event) =>
            setDigit(index, event.target.value.replace(/\D/g, "").slice(-1))
          }
          onKeyDown={(event) => onKeyDown(index, event)}
          onPaste={onPaste}
          onFocus={(event) => event.target.select()}
          aria-label={`Digit ${index + 1} of 6`}
          autoFocus={index === 0}
        />
      ))}
    </div>
  );
}
