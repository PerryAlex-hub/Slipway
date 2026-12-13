/**
 * Human-readable peer names, in the spirit of ShareDrop's radar.
 *
 * Names are derived from the peer id rather than stored, so a peer that
 * reconnects keeps the same label without the server persisting anything.
 */

const ADJECTIVES = [
  "Amber", "Azure", "Bold", "Brave", "Bright", "Calm", "Clever", "Copper",
  "Coral", "Crimson", "Dapper", "Eager", "Emerald", "Fleet", "Gentle", "Golden",
  "Hidden", "Humble", "Indigo", "Ivory", "Jade", "Keen", "Lively", "Lucky",
  "Merry", "Mellow", "Noble", "Olive", "Patient", "Plucky", "Quick", "Quiet",
  "Royal", "Ruby", "Rustic", "Scarlet", "Silent", "Silver", "Sly", "Snowy",
  "Solar", "Spry", "Steady", "Sunny", "Swift", "Teal", "Tidy", "Velvet",
  "Violet", "Witty",
] as const;

const ANIMALS = [
  "Albatross", "Badger", "Beaver", "Bison", "Cheetah", "Cobra", "Condor",
  "Coyote", "Crane", "Dolphin", "Falcon", "Ferret", "Finch", "Gazelle",
  "Gecko", "Hedgehog", "Heron", "Ibex", "Jackal", "Jaguar", "Kestrel",
  "Lemur", "Leopard", "Lynx", "Magpie", "Marlin", "Meerkat", "Moose",
  "Narwhal", "Ocelot", "Osprey", "Otter", "Panther", "Pelican", "Puffin",
  "Python", "Quokka", "Rabbit", "Raven", "Salmon", "Seal", "Stingray",
  "Stork", "Tapir", "Tiger", "Toucan", "Walrus", "Weasel", "Wolf", "Wombat",
] as const;

/** FNV-1a. Not cryptographic — only needs to spread names evenly. */
function hash32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Stable display name for a peer id, e.g. "Golden Hedgehog".
 *
 * 50 adjectives and 50 animals give 2,500 combinations. Collisions are likely
 * once a room holds more than a few dozen peers, which is why local rooms are
 * capped — the name is a label for humans, never an identifier.
 */
export function displayNameFor(peerId: string): string {
  const h = hash32(peerId);
  const adjective = ADJECTIVES[h % ADJECTIVES.length] ?? "Quiet";
  const animal = ANIMALS[(h >>> 8) % ANIMALS.length] ?? "Otter";
  return `${adjective} ${animal}`;
}
