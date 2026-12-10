import type { DeviceType } from "@slipway/protocol";

/** Small outline glyph per device kind, so the radar reads at a glance. */
export function DeviceIcon({
  type,
  size = 20,
}: {
  type: DeviceType;
  size?: number;
}) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.6,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };

  if (type === "mobile") {
    return (
      <svg {...common}>
        <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
        <line x1="10.5" y1="18.5" x2="13.5" y2="18.5" />
      </svg>
    );
  }

  if (type === "tablet") {
    return (
      <svg {...common}>
        <rect x="4.5" y="2.5" width="15" height="19" rx="2.5" />
        <line x1="10.5" y1="18.5" x2="13.5" y2="18.5" />
      </svg>
    );
  }

  if (type === "desktop") {
    return (
      <svg {...common}>
        <rect x="2.5" y="4" width="19" height="12.5" rx="2" />
        <line x1="8" y1="20.5" x2="16" y2="20.5" />
        <line x1="12" y1="16.5" x2="12" y2="20.5" />
      </svg>
    );
  }

  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="8.5" />
      <line x1="12" y1="8" x2="12" y2="12.5" />
      <line x1="12" y1="15.5" x2="12" y2="15.6" />
    </svg>
  );
}
