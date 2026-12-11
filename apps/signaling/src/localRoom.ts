import { createHmac } from "node:crypto";

/**
 * Derives the "devices on this network" room id from a client address.
 *
 * Peers sharing a public IP are behind the same NAT, so bucketing by address
 * gives local discovery with no extra infrastructure — no mDNS, no broadcast,
 * nothing for the client to install.
 *
 * The address is never stored or logged. It is run through a keyed HMAC and
 * truncated, so the room id cannot be reversed into an address and ids from
 * one server run cannot be correlated with another (the key is regenerated at
 * boot unless IP_SALT is set).
 */
export function localRoomIdFor(address: string, salt: string): string {
  const normalised = normaliseAddress(address);
  const digest = createHmac("sha256", salt).update(normalised).digest("hex");
  return `local:${digest.slice(0, 16)}`;
}

/**
 * Strips IPv4-mapped IPv6 prefixes and zone identifiers so the same client
 * always lands in the same bucket regardless of how the socket reports it.
 */
function normaliseAddress(address: string): string {
  let value = address.trim().toLowerCase();
  const zone = value.indexOf("%");
  if (zone !== -1) value = value.slice(0, zone);
  if (value.startsWith("::ffff:")) value = value.slice("::ffff:".length);
  return value;
}
