import { createHash, createHmac } from "node:crypto";

// Abstração de arquivos: Cloudflare R2 em produção (S3 compatível, assinatura
// SigV4 feita aqui, sem SDK novo) e banco local/dev quando o R2 não está
// configurado. Credencial só por variável de ambiente, nunca no código.
export type StorageConfig = { accountId: string; accessKeyId: string; secretAccessKey: string; bucket: string; publicBaseUrl: string };
export function storageConfig(env: Record<string, string | undefined> = process.env): StorageConfig | null {
  const accountId = env.R2_ACCOUNT_ID?.trim() ?? "";
  const accessKeyId = env.R2_ACCESS_KEY_ID?.trim() ?? "";
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY?.trim() ?? "";
  const bucket = env.R2_BUCKET?.trim() ?? "";
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) return null;
  return { accountId, accessKeyId, secretAccessKey, bucket, publicBaseUrl: (env.R2_PUBLIC_BASE_URL ?? "").replace(/\/$/, "") };
}

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, data: string) => createHmac("sha256", key).update(data).digest();

export function signedR2Request(config: StorageConfig, method: "PUT" | "GET" | "DELETE", key: string, body: Uint8Array, contentType: string, now = new Date()) {
  const host = `${config.accountId}.r2.cloudflarestorage.com`;
  const path = `/${config.bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = amzDate.slice(0, 8);
  const payloadHash = sha256(body);
  const headers: Record<string, string> = {
    "content-type": contentType,
    host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  const signedHeaders = Object.keys(headers).sort().join(";");
  const canonicalHeaders = Object.keys(headers).sort().map((h) => `${h}:${headers[h]}\n`).join("");
  const canonical = [method, path, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const scope = `${date}/auto/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonical)].join("\n");
  const kDate = hmac(`AWS4${config.secretAccessKey}`, date);
  const kRegion = hmac(kDate, "auto");
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(toSign).digest("hex");
  return {
    url: `https://${host}${path}`,
    headers: { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}` },
  };
}

export async function putObject(key: string, bytes: Uint8Array, mime: string, fetchFn: typeof fetch = fetch, env: Record<string, string | undefined> = process.env): Promise<boolean> {
  const config = storageConfig(env);
  if (!config) return false;
  const signed = signedR2Request(config, "PUT", key, bytes, mime);
  const response = await fetchFn(signed.url, { method: "PUT", headers: signed.headers, body: Buffer.from(bytes) });
  if (!response.ok) throw new Error(`Armazenamento respondeu ${response.status}.`);
  return true;
}

export async function getObject(key: string, fetchFn: typeof fetch = fetch, env: Record<string, string | undefined> = process.env): Promise<Buffer | null> {
  const config = storageConfig(env);
  if (!config) return null;
  if (config.publicBaseUrl) {
    const response = await fetchFn(`${config.publicBaseUrl}/${key.split("/").map(encodeURIComponent).join("/")}`);
    return response.ok ? Buffer.from(await response.arrayBuffer()) : null;
  }
  const signed = signedR2Request(config, "GET", key, new Uint8Array(), "application/octet-stream");
  const response = await fetchFn(signed.url, { headers: signed.headers });
  return response.ok ? Buffer.from(await response.arrayBuffer()) : null;
}
