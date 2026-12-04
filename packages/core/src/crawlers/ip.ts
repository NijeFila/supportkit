export type ParsedIp = { version: 4; value: number } | { version: 6; value: bigint };

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function parseV4(text: string): number | undefined {
  const m = IPV4.exec(text);
  if (!m) return undefined;
  let value = 0;
  for (let i = 1; i <= 4; i++) {
    const octet = Number(m[i]);
    if (octet > 255 || (m[i]!.length > 1 && m[i]!.startsWith('0'))) return undefined;
    value = value * 256 + octet;
  }
  return value;
}

function parseV6(text: string): bigint | undefined {
  let address = text;
  let tail: number[] = [];
  const lastColon = address.lastIndexOf(':');
  if (address.includes('.', lastColon)) {
    const v4 = parseV4(address.slice(lastColon + 1));
    if (v4 === undefined) return undefined;
    tail = [v4 >>> 16, v4 & 0xffff];
    address = `${address.slice(0, lastColon + 1)}0:0`;
  }
  const halves = address.split('::');
  if (halves.length > 2) return undefined;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const groups =
    halves.length === 2
      ? [...head, ...Array(8 - head.length - rest.length).fill('0'), ...rest]
      : head;
  if (groups.length !== 8 || (halves.length === 2 && head.length + rest.length > 7))
    return undefined;
  let value = 0n;
  for (const group of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(group)) return undefined;
    value = (value << 16n) | BigInt(parseInt(group, 16));
  }
  if (tail.length) value = ((value >> 32n) << 32n) | (BigInt(tail[0]!) << 16n) | BigInt(tail[1]!);
  return value;
}

/**
 * Parses the client address as access logs write it: IPv4 (optionally with a port), IPv6
 * (optionally bracketed or with a zone id), and IPv4-mapped IPv6, which is reported as IPv4.
 * Anything else, including masked or pseudonymised addresses, yields undefined.
 */
export function parseIp(input: string): ParsedIp | undefined {
  let text = input.trim();
  if (!text) return undefined;
  if (text.startsWith('[')) {
    const end = text.indexOf(']');
    if (end === -1) return undefined;
    text = text.slice(1, end);
  }
  if (!text.includes(':') || /^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(text)) {
    const v4 = parseV4(text.split(':')[0]!);
    return v4 === undefined ? undefined : { version: 4, value: v4 };
  }
  const zone = text.indexOf('%');
  if (zone !== -1) text = text.slice(0, zone);
  const v6 = parseV6(text);
  if (v6 === undefined) return undefined;
  if (v6 >> 32n === 0xffffn) return { version: 4, value: Number(v6 & 0xffffffffn) };
  return { version: 6, value: v6 };
}

function inV4(value: number, base: string, bits: number): boolean {
  const start = parseV4(base)!;
  const size = 2 ** (32 - bits);
  return value >= start && value < start + size;
}

/** Loopback, private (RFC 1918), shared (CGNAT), link-local and unique-local addresses. */
export function isPrivateIp(ip: ParsedIp): boolean {
  if (ip.version === 4) {
    const v = ip.value;
    return (
      inV4(v, '10.0.0.0', 8) ||
      inV4(v, '172.16.0.0', 12) ||
      inV4(v, '192.168.0.0', 16) ||
      inV4(v, '127.0.0.0', 8) ||
      inV4(v, '169.254.0.0', 16) ||
      inV4(v, '100.64.0.0', 10)
    );
  }
  const v = ip.value;
  return v === 1n || v >> 121n === 0x7en || v >> 118n === 0x3fan;
}

/** Inclusive numeric range covered by a CIDR prefix (a bare address is a /32 or /128). */
export function prefixRange(
  prefix: string,
):
  | { version: 4; start: number; end: number }
  | { version: 6; start: bigint; end: bigint }
  | undefined {
  const [address, bitsText] = prefix.split('/');
  const ip = parseIp(address ?? '');
  if (!ip) return undefined;
  if (ip.version === 4) {
    const bits = bitsText === undefined ? 32 : Number(bitsText);
    if (!(bits >= 0 && bits <= 32)) return undefined;
    const size = 2 ** (32 - bits);
    const start = Math.floor(ip.value / size) * size;
    return { version: 4, start, end: start + size - 1 };
  }
  const bits = bitsText === undefined ? 128 : Number(bitsText);
  if (!(bits >= 0 && bits <= 128)) return undefined;
  const hostBits = BigInt(128 - bits);
  const start = (ip.value >> hostBits) << hostBits;
  return { version: 6, start, end: start + (1n << hostBits) - 1n };
}
