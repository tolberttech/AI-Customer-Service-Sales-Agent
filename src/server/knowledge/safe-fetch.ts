import { lookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { AppError } from "../errors";

const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96], ["2002::", 16]] as const)
  blocked.addSubnet(net, bits, "ipv6");

export function isPrivateAddress(ip: string): boolean {
  const mapped = ip.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)?.[1];
  if (mapped) return isPrivateAddress(mapped);
  const family = isIP(ip);
  return family === 0 || (family === 6 && ip.toLowerCase().startsWith("::ffff:")) || blocked.check(ip, family === 6 ? "ipv6" : "ipv4");
}

/** Checks the address actually connected to, so DNS rebinding cannot slip past a separate pre-check. */
const guardedLookup: LookupFunction = (host, options, callback) => {
  lookup(host, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 4);
    if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) {
      return callback(new Error("This address is not publicly reachable"), "", 4);
    }
    if (options.all) (callback as unknown as (e: null, a: typeof addresses) => void)(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  });
};

const MAX_BYTES = 5 * 1024 * 1024;

/** Fetches a public web page chosen by a tenant without letting it reach internal services. */
export async function safeFetch(raw: string, redirects = 3): Promise<{ body: Buffer; contentType: string; url: string }> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AppError("That is not a valid URL.");
  }
  if (!["http:", "https:"].includes(url.protocol)) throw new AppError("Only http and https URLs are supported.");
  if (url.username || url.password) throw new AppError("URLs with embedded credentials are not supported.");
  if (url.port && !["80", "443"].includes(url.port)) throw new AppError("Only standard web ports are supported.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && isPrivateAddress(host)) throw new AppError("This address is not publicly reachable.");

  const result = await new Promise<{ status: number; location?: string; body: Buffer; contentType: string }>((resolve, reject) => {
    const req = (url.protocol === "https:" ? https : http).get(
      url,
      { lookup: guardedLookup, signal: AbortSignal.timeout(20_000), headers: { "user-agent": "AISalesAgentBot/1.0", accept: "text/html,text/plain" } },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return resolve({ status, location: res.headers.location, body: Buffer.alloc(0), contentType: "" });
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > MAX_BYTES) req.destroy(new Error("The page is larger than 5 MB"));
          else chunks.push(c);
        });
        res.on("end", () => resolve({ status, body: Buffer.concat(chunks), contentType: res.headers["content-type"] ?? "" }));
        res.on("error", reject);
      },
    );
    req.on("error", reject);
  }).catch((e: Error) => {
    throw new AppError(`Could not fetch the page: ${e.message}`);
  });

  if (result.location) {
    if (redirects <= 0) throw new AppError("Too many redirects.");
    return safeFetch(new URL(result.location, url).href, redirects - 1);
  }
  if (result.status !== 200) throw new AppError(`The page returned HTTP ${result.status}.`);
  return { body: result.body, contentType: result.contentType, url: url.href };
}
