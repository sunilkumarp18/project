import { readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";

export interface LanAddress {
  iface: string;
  address: string;
}

function defaultInterface(): string {
  try {
    const routes = readFileSync("/proc/net/route", "utf8");
    for (const line of routes.split("\n").slice(1)) {
      const fields = line.trim().split(/\s+/);
      if (fields.length > 2 && fields[1] === "00000000") return fields[0];
    }
  } catch {
    /* not Linux, or no route: fall back to ordering below */
  }
  return "";
}

/** Non-internal IPv4 addresses, default-route interface first. */
export function lanAddresses(): LanAddress[] {
  const interfaces = networkInterfaces();
  const preferred = defaultInterface();
  const found: LanAddress[] = [];
  for (const [iface, addresses] of Object.entries(interfaces)) {
    for (const address of addresses ?? []) {
      if (address.family !== "IPv4" || address.internal) continue;
      if (/^(docker|veth|br-|virbr|tailscale|zt)/.test(iface)) continue;
      found.push({ iface, address: address.address });
    }
  }
  found.sort((a, b) => {
    if (a.iface === preferred) return -1;
    if (b.iface === preferred) return 1;
    return a.address.localeCompare(b.address);
  });
  return found;
}

export function preferredAddress(): string {
  return lanAddresses()[0]?.address ?? "127.0.0.1";
}

export function screenUrls(port: number, host = "0.0.0.0"): string[] {
  if (host === "127.0.0.1" || host === "localhost") return [`http://127.0.0.1:${port}`];
  const addresses = lanAddresses();
  const urls = addresses.map((entry) => `http://${entry.address}:${port}`);
  if (urls.length === 0) urls.push(`http://127.0.0.1:${port}`);
  return urls;
}
