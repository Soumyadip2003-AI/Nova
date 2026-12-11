import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const KEY_LENGTH_BYTES = 32;
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;
const FORMAT_VERSION = "v1";
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Reads and validates the 256-bit AES encryption key from
 * `process.env.NOVA_ENV_ENCRYPTION_KEY`.
 */
function getEncryptionKey(): Buffer {
    const raw = process.env.NOVA_ENV_ENCRYPTION_KEY?.trim();
    if (!raw) {
        throw new Error(
            "NOVA_ENV_ENCRYPTION_KEY is not configured. Provide a base64-encoded 32-byte key.",
        );
    }
    if (!BASE64_RE.test(raw)) {
        throw new Error(
            "NOVA_ENV_ENCRYPTION_KEY is invalid. Expected base64 encoding of 32 bytes.",
        );
    }
    const key = Buffer.from(raw, "base64");
    if (key.length !== KEY_LENGTH_BYTES) {
        throw new Error(
            `NOVA_ENV_ENCRYPTION_KEY must decode to ${KEY_LENGTH_BYTES} bytes (got ${key.length}).`,
        );
    }
    return key;
}

/**
 * Returns true when `NOVA_ENV_ENCRYPTION_KEY` is present and decodes to 32 bytes.
 */
export function isEnvEncryptionConfigured(): boolean {
    try {
        getEncryptionKey();
        return true;
    } catch {
        return false;
    }
}

/**
 * Encrypts a plaintext secret using AES-256-GCM with a random 12-byte IV.
 * Output format: `v1:<iv b64>:<tag b64>:<ciphertext b64>`.
 */
export function encryptSecret(plain: string): string {
    const key = getEncryptionKey();
    const iv = randomBytes(IV_LENGTH_BYTES);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();

    return [
        FORMAT_VERSION,
        iv.toString("base64"),
        tag.toString("base64"),
        encrypted.toString("base64"),
    ].join(":");
}

/**
 * Decrypts a secret produced by `encryptSecret`.
 * Throws a clear Error if the encryption key is missing/invalid or decryption fails.
 */
export function decryptSecret(stored: string): string {
    const key = getEncryptionKey();
    const parts = stored.split(":");
    if (parts.length !== 4 || parts[0] !== FORMAT_VERSION) {
        throw new Error("Invalid encrypted secret format.");
    }

    const [, ivB64, tagB64, cipherB64] = parts;
    if (!ivB64 || !tagB64 || (cipherB64 !== "" && !BASE64_RE.test(cipherB64))) {
        throw new Error("Invalid encrypted secret payload.");
    }

    const iv = Buffer.from(ivB64, "base64");
    const tag = Buffer.from(tagB64, "base64");
    const ciphertext = Buffer.from(cipherB64, "base64");

    if (iv.length !== IV_LENGTH_BYTES || tag.length !== AUTH_TAG_LENGTH_BYTES) {
        throw new Error("Invalid encrypted secret parameters.");
    }

    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString("utf8");
}
