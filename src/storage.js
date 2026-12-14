import fs from "node:fs";
import path from "node:path";
import { S3Client, PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { config } from "./config.js";

/**
 * Template preview images.
 *  - DigitalOcean Spaces configured (DO_SPACES_*): uploaded there, public-read, served from the Space/CDN.
 *  - otherwise: saved in public/templates on this server (development).
 * save() returns { url, key }: `url` goes into the template, `key` is needed to delete the file later.
 */
let client;
let clientFor;

function s3() {
  const sig = [config.spaces.endpoint, config.spaces.key, config.spaces.secret, config.spaces.pathStyle].join("|");
  if (!client || clientFor !== sig) {
    client = new S3Client({
      endpoint: config.spaces.endpoint,
      region: config.spaces.region,
      credentials: { accessKeyId: config.spaces.key, secretAccessKey: config.spaces.secret },
      forcePathStyle: config.spaces.pathStyle,
      // DigitalOcean Spaces does not support the SDK's newer default checksum trailers.
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
    clientFor = sig;
  }
  return client;
}

function publicUrl(key) {
  if (config.spaces.publicUrl) return `${config.spaces.publicUrl}/${key}`;
  const host = new URL(config.spaces.endpoint);
  if (config.spaces.pathStyle) return `${config.spaces.endpoint}/${config.spaces.bucket}/${key}`;
  return `${host.protocol}//${config.spaces.bucket}.${host.host}/${key}`;
}

export const storageKind = () => (config.spaces.enabled ? "spaces" : "local");

export async function savePreview(slug, buffer, ext, contentType) {
  // A new name each time, so CDNs and the app never show a stale image.
  const file = `${slug}-${Date.now().toString(36)}.${ext}`;
  if (config.spaces.enabled) {
    const key = `${config.spaces.prefix}/${file}`;
    await s3().send(new PutObjectCommand({
      Bucket: config.spaces.bucket, Key: key, Body: buffer, ContentType: contentType,
      ACL: "public-read", CacheControl: "public, max-age=31536000, immutable",
    }));
    return { url: publicUrl(key), key };
  }
  const dir = path.join(config.publicDir, "templates");
  fs.mkdirSync(dir, { recursive: true });
  await fs.promises.writeFile(path.join(dir, file), buffer);
  return { url: `/templates/${file}`, key: `local:${file}` };
}

export async function deletePreview(key) {
  if (!key) return;
  try {
    if (key.startsWith("local:")) {
      await fs.promises.unlink(path.join(config.publicDir, "templates", path.basename(key.slice(6))));
    } else if (config.spaces.enabled) {
      await s3().send(new DeleteObjectCommand({ Bucket: config.spaces.bucket, Key: key }));
    }
  } catch (e) {
    console.error("[storage] could not delete", key, e.message); // an orphaned file is harmless
  }
}
