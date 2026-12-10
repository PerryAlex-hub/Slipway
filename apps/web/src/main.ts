import type { PeerInfo } from "@slipway/protocol";
import { PeerLink, detectNetworkType } from "./peer.js";
import { SignalingClient, detectDeviceType } from "./signaling.js";
import { receiveFile, sendFile, type Progress } from "./transfer.js";

const SIGNALING_URL =
  import.meta.env["VITE_SIGNALING_URL"] ?? "ws://localhost:8080/ws";

const el = <T extends HTMLElement>(id: string): T => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
};

const ui = {
  status: el("status"),
  selfName: el("self-name"),
  network: el("network"),
  pair: el("pair"),
  btnSend: el<HTMLButtonElement>("btn-send"),
  btnReceive: el<HTMLButtonElement>("btn-receive"),
  codeBox: el("code-box"),
  code: el("code"),
  link: el("link"),
  entry: el("entry"),
  codeInput: el<HTMLInputElement>("code-input"),
  btnJoin: el<HTMLButtonElement>("btn-join"),
  fileSection: el("file-section"),
  file: el<HTMLInputElement>("file"),
  btnStart: el<HTMLButtonElement>("btn-start"),
  progressSection: el("progress-section"),
  bar: el<HTMLProgressElement>("bar"),
  moved: el("moved"),
  speed: el("speed"),
  chunks: el("chunks"),
  result: el("result"),
  pcState: el("pc-state"),
  candidate: el("candidate"),
  ipVersion: el("ip-version"),
  elapsed: el("elapsed"),
  log: el("log"),
};

function log(message: string): void {
  const time = new Date().toLocaleTimeString();
  ui.log.textContent = `${time}  ${message}\n${ui.log.textContent ?? ""}`;
}

const signaling = new SignalingClient(SIGNALING_URL);
let selfId = "";
let link: PeerLink | undefined;
let channel: RTCDataChannel | undefined;
let amSender = false;

async function main(): Promise<void> {
  ui.network.textContent = detectNetworkType();

  try {
    const welcome = await signaling.connect(detectDeviceType());
    selfId = welcome.self.id;
    ui.selfName.textContent = welcome.self.name;
    ui.status.textContent = "connected to signaling";
    ui.status.className = "ok";
    log(`Signaling connected as ${welcome.self.name}`);
  } catch (error) {
    ui.status.textContent = `signaling unreachable — ${(error as Error).message}`;
    ui.status.className = "bad";
    log(`FAILED: ${(error as Error).message}`);
    return;
  }

  // Whoever redeems the code joins the room the sender created; the sender is
  // told about the arrival and starts negotiating.
  signaling.on("peer-joined", (message) => {
    if (!amSender || link) return;
    log(`${message.peer.name} joined — negotiating`);
    void connectTo(message.peer, true);
  });

  ui.btnSend.addEventListener("click", () => void startAsSender());
  ui.btnReceive.addEventListener("click", () => {
    ui.entry.hidden = false;
    ui.codeBox.hidden = true;
  });
  ui.btnJoin.addEventListener("click", () => void startAsReceiver());
  ui.file.addEventListener("change", () => {
    ui.btnStart.disabled = !ui.file.files?.length || !channel;
  });
  ui.btnStart.addEventListener("click", () => void start());

  // Opening a /#r=TOKEN link jumps straight to joining.
  const token = new URLSearchParams(location.hash.slice(1)).get("r");
  if (token) {
    ui.entry.hidden = false;
    log(`Joining from link token ${token}`);
    void joinWith({ kind: "token", value: token });
  }
}

async function startAsSender(): Promise<void> {
  amSender = true;
  ui.btnSend.disabled = true;
  ui.btnReceive.disabled = true;

  const reply = await signaling.request({ type: "create-invite" });
  if (reply.type !== "invite") throw new Error(`Unexpected ${reply.type}`);

  ui.codeBox.hidden = false;
  ui.code.textContent = reply.code;
  ui.link.textContent = `${location.origin}${location.pathname}#r=${reply.token}`;
  ui.fileSection.hidden = false;
  log(`Invite ready — code ${reply.code}, token ${reply.token}`);
}

async function startAsReceiver(): Promise<void> {
  const value = ui.codeInput.value.trim();
  if (!/^\d{6}$/.test(value)) {
    log("That is not a 6-digit code");
    return;
  }
  await joinWith({ kind: "code", value });
}

async function joinWith(
  credential: { kind: "code"; value: string } | { kind: "token"; value: string },
): Promise<void> {
  ui.btnJoin.disabled = true;
  ui.btnSend.disabled = true;

  try {
    const reply = await signaling.request({ type: "redeem-invite", credential });
    if (reply.type !== "room") throw new Error(`Unexpected ${reply.type}`);

    const other = reply.peers.find((p) => p.id !== selfId);
    if (!other) {
      log("Nobody is waiting in that room yet");
      ui.btnJoin.disabled = false;
      return;
    }
    log(`Joined — ${other.name} is here`);
    await connectTo(other, false);
  } catch (error) {
    log(`FAILED: ${(error as Error).message}`);
    ui.btnJoin.disabled = false;
  }
}

async function connectTo(peer: PeerInfo, initiator: boolean): Promise<void> {
  link = new PeerLink({
    signaling,
    remotePeerId: peer.id,
    initiator,
    onStateChange: (state) => {
      ui.pcState.textContent = state;
      ui.pcState.className = state === "connected" ? "ok" : state === "failed" ? "bad" : "";
    },
  });

  try {
    channel = await link.open();
    log("Data channel open");
  } catch (error) {
    log(`FAILED: ${(error as Error).message}`);
    await report("failed");
    return;
  }

  await report("connected");

  if (initiator) {
    ui.fileSection.hidden = false;
    ui.btnStart.disabled = !ui.file.files?.length;
  } else {
    ui.progressSection.hidden = false;
    ui.result.textContent = "Waiting for the file…";
    void receive();
  }
}

/**
 * Tells the server how the connection went. This is the only telemetry, and
 * it is what decides whether running without a TURN relay holds up in the
 * real world — especially mobile-to-mobile.
 */
async function report(outcome: "connected" | "failed"): Promise<void> {
  if (!link) return;
  const facts = await link.facts();

  ui.candidate.textContent = facts.candidateType;
  ui.ipVersion.textContent = facts.ipVersion;
  ui.elapsed.textContent = `${facts.elapsedMs} ms`;
  if (facts.candidateType === "relay") ui.candidate.className = "bad";

  signaling.send({ type: "report", outcome, ...facts });
  log(
    `Reported ${outcome} via ${facts.candidateType}/${facts.ipVersion} ` +
      `on ${facts.networkType} in ${facts.elapsedMs} ms`,
  );
}

async function start(): Promise<void> {
  const file = ui.file.files?.[0];
  if (!file || !channel) return;

  ui.btnStart.disabled = true;
  ui.progressSection.hidden = false;
  log(`Sending ${file.name} (${formatBytes(file.size)})`);

  try {
    await sendFile(channel, file, showProgress);
    ui.result.textContent = "Sent.";
    ui.result.className = "ok";
    log("Transfer complete");
  } catch (error) {
    ui.result.textContent = `Failed: ${(error as Error).message}`;
    ui.result.className = "bad";
    log(`FAILED: ${(error as Error).message}`);
  }
}

async function receive(): Promise<void> {
  if (!channel) return;
  try {
    const received = await receiveFile(channel, showProgress);
    const url = URL.createObjectURL(received.blob);
    ui.result.innerHTML = "";

    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = received.name;
    anchor.textContent = `Save ${received.name}`;
    ui.result.append(anchor);

    const verdict = document.createElement("span");
    verdict.textContent = received.verified
      ? "  — checksum matches"
      : "  — CHECKSUM MISMATCH";
    verdict.className = received.verified ? "ok" : "bad";
    ui.result.append(verdict);

    log(received.verified ? "Received and verified" : "Received but CORRUPT");
  } catch (error) {
    ui.result.textContent = `Failed: ${(error as Error).message}`;
    ui.result.className = "bad";
    log(`FAILED: ${(error as Error).message}`);
  }
}

function showProgress(progress: Progress): void {
  const percent = progress.totalBytes
    ? (progress.bytes / progress.totalBytes) * 100
    : 0;
  ui.bar.value = percent;
  ui.moved.textContent = `${formatBytes(progress.bytes)} of ${formatBytes(progress.totalBytes)} (${percent.toFixed(1)}%)`;
  ui.speed.textContent = `${formatBytes(progress.bytesPerSecond)}/s`;
  ui.chunks.textContent = `${progress.chunks} of ${progress.totalChunks}`;
}

function formatBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

void main();
