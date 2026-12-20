import { lookup } from "node:dns/promises";
import { get } from "node:https";
import { isIP } from "node:net";
import { saveDocumentBuffer } from "./uploads";

// Only download public HTTPS PDFs. Pin the checked address and never forward cookies or follow redirects.
function publicAddress(ip: string) {
  const [a, b, c] = ip.split(".").map(Number);
  return (
    isIP(ip) === 4 &&
    a > 0 &&
    a < 224 &&
    ![10, 127].includes(a) &&
    !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && [0, 88, 168].includes(b)) &&
    !(a === 198 && [18, 19, 51].includes(b)) &&
    !(a === 203 && b === 0 && c === 113)
  );
}
export async function copyManual(orgId: string, source: string) {
  const url = new URL(source);
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    isIP(url.hostname) ||
    !url.hostname.includes(".")
  )
    return;
  const signal = AbortSignal.timeout(10000);
  const { address } = await lookup(url.hostname, { family: 4 });
  if (!publicAddress(address)) return;
  const body = await new Promise<Buffer>((resolve, reject) => {
    const req = get(
      url,
      {
        signal,
        family: 4,
        lookup: (_host, _options, cb) => cb(null, address, 4),
        headers: { Accept: "application/pdf" },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("error", reject);
        if (res.statusCode !== 200) {
          res.destroy();
          reject(new Error("No direct PDF"));
          return;
        }
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 15 * 1024 * 1024) res.destroy(new Error("Too large"));
          else chunks.push(chunk);
        });
        res.on("end", () => resolve(Buffer.concat(chunks)));
      },
    );
    req.on("error", reject);
  });
  if (body.subarray(0, 5).toString() !== "%PDF-" || !body.subarray(-1024).includes("%%EOF")) return;
  return (await saveDocumentBuffer(orgId, body, "manual.pdf")).storedName;
}
