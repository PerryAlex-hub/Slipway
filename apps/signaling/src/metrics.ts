import type {
  CandidateType,
  ConnectionOutcome,
  IpVersion,
  NetworkType,
} from "@slipway/protocol";

/**
 * Aggregate counters, held in memory and exposed at `/metrics`.
 *
 * Slipway ships without a TURN relay, which means some peers behind symmetric
 * or carrier-grade NAT simply cannot connect. The direct-connection success
 * rate — especially on cellular — is the number that says whether that choice
 * was right. These counters exist to answer that question.
 *
 * Nothing here identifies anyone: no addresses, no peer ids, no file data.
 */
export class Metrics {
  readonly startedAt = Date.now();

  connectionsOpened = 0;
  connectionsRejected = 0;
  messagesReceived = 0;
  messagesRejected = 0;
  signalsForwarded = 0;
  signalsDropped = 0;
  invitesCreated = 0;
  invitesRedeemed = 0;
  invitesFailed = 0;
  sessionsAnnounced = 0;
  sessionsRematched = 0;

  private readonly outcomes = new Map<string, number>();

  recordConnectionReport(report: {
    outcome: ConnectionOutcome;
    candidateType: CandidateType;
    networkType: NetworkType;
    ipVersion: IpVersion;
  }): void {
    const key = [
      report.outcome,
      report.candidateType,
      report.networkType,
      report.ipVersion,
    ].join("|");
    this.outcomes.set(key, (this.outcomes.get(key) ?? 0) + 1);
  }

  snapshot(extra: Record<string, number> = {}): Record<string, unknown> {
    const breakdown = [...this.outcomes].map(([key, count]) => {
      const [outcome, candidateType, networkType, ipVersion] = key.split("|");
      return { outcome, candidateType, networkType, ipVersion, count };
    });

    const attempted = breakdown.reduce((sum, row) => sum + row.count, 0);
    const connected = breakdown
      .filter((row) => row.outcome === "connected")
      .reduce((sum, row) => sum + row.count, 0);

    return {
      uptimeSeconds: Math.floor((Date.now() - this.startedAt) / 1000),
      connectionsOpened: this.connectionsOpened,
      connectionsRejected: this.connectionsRejected,
      messagesReceived: this.messagesReceived,
      messagesRejected: this.messagesRejected,
      signalsForwarded: this.signalsForwarded,
      signalsDropped: this.signalsDropped,
      invitesCreated: this.invitesCreated,
      invitesRedeemed: this.invitesRedeemed,
      invitesFailed: this.invitesFailed,
      sessionsAnnounced: this.sessionsAnnounced,
      sessionsRematched: this.sessionsRematched,
      peerConnections: {
        attempted,
        connected,
        successRate: attempted === 0 ? null : connected / attempted,
        breakdown,
      },
      ...extra,
    };
  }
}
