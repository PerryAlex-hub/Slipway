import type { DeviceType } from "@slipway/protocol";

const base = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

export function DeviceIcon({
  type,
  size = 22,
}: {
  type: DeviceType;
  size?: number;
}) {
  const p = { ...base, width: size, height: size, viewBox: "0 0 24 24" };

  if (type === "mobile") {
    return (
      <svg {...p}>
        <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
        <line x1="10.5" y1="18.5" x2="13.5" y2="18.5" />
      </svg>
    );
  }
  if (type === "tablet") {
    return (
      <svg {...p}>
        <rect x="4.5" y="2.5" width="15" height="19" rx="2.5" />
        <line x1="10.5" y1="18.5" x2="13.5" y2="18.5" />
      </svg>
    );
  }
  if (type === "desktop") {
    return (
      <svg {...p}>
        <rect x="2.5" y="4" width="19" height="12.5" rx="2.5" />
        <line x1="8" y1="20.5" x2="16" y2="20.5" />
        <line x1="12" y1="16.5" x2="12" y2="20.5" />
      </svg>
    );
  }
  return (
    <svg {...p}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 8v4.5" />
      <circle cx="12" cy="15.8" r="0.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** The mark: a signal radiating outward. */
export function Mark({ size = 26 }: { size?: number }) {
  return (
    <svg {...base} width={size} height={size} viewBox="0 0 24 24" strokeWidth={1.7}>
      <circle cx="12" cy="12" r="2.1" fill="currentColor" stroke="none" />
      <path d="M7.4 16.6a6.5 6.5 0 0 1 0-9.2" />
      <path d="M16.6 7.4a6.5 6.5 0 0 1 0 9.2" />
      <path d="M4.3 19.7a10.9 10.9 0 0 1 0-15.4" opacity="0.55" />
      <path d="M19.7 4.3a10.9 10.9 0 0 1 0 15.4" opacity="0.55" />
    </svg>
  );
}

export function PlusIcon({ size = 20 }: { size?: number }) {
  return (
    <svg {...base} width={size} height={size} viewBox="0 0 24 24" strokeWidth={1.8}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function KeyIcon({ size = 20 }: { size?: number }) {
  return (
    <svg {...base} width={size} height={size} viewBox="0 0 24 24">
      <circle cx="8" cy="12" r="3.3" />
      <path d="M11.3 12H20l-.001 3M16.4 12v2.6" />
    </svg>
  );
}

export function PulseIcon({ size = 18 }: { size?: number }) {
  return (
    <svg {...base} width={size} height={size} viewBox="0 0 24 24">
      <path d="M3 12h3.6l2.2-6 3.4 12 2.5-7.4 1.6 3.4H21" />
    </svg>
  );
}

export function CloseIcon({ size = 18 }: { size?: number }) {
  return (
    <svg {...base} width={size} height={size} viewBox="0 0 24 24" strokeWidth={1.8}>
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

export function CheckIcon({ size = 18 }: { size?: number }) {
  return (
    <svg {...base} width={size} height={size} viewBox="0 0 24 24" strokeWidth={2}>
      <path d="M4.5 12.5l5 5 10-11" />
    </svg>
  );
}

export function CopyIcon({ size = 16 }: { size?: number }) {
  return (
    <svg {...base} width={size} height={size} viewBox="0 0 24 24">
      <rect x="9" y="9" width="11" height="11" rx="2.5" />
      <path d="M5.5 15H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v.5" />
    </svg>
  );
}

export function DownloadIcon({ size = 18 }: { size?: number }) {
  return (
    <svg {...base} width={size} height={size} viewBox="0 0 24 24" strokeWidth={1.7}>
      <path d="M12 4v11m0 0l-4-4m4 4l4-4" />
      <path d="M4.5 18.5h15" />
    </svg>
  );
}

export function TextIcon({ size = 20 }: { size?: number }) {
  return (
    <svg {...base} width={size} height={size} viewBox="0 0 24 24">
      <path d="M20 14.5a2.5 2.5 0 0 1-2.5 2.5H9l-4 3.2V17H6.5A2.5 2.5 0 0 1 4 14.5v-8A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5z" />
      <path d="M8.5 8.8h7M8.5 12h4.5" />
    </svg>
  );
}
