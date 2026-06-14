window.TFoodCrypto = (function () {
  const textEncoder = new TextEncoder();
  const textDecoder = new TextDecoder();

  function bytesToBase64(bytes) {
    const binary = Array.from(new Uint8Array(bytes), (byte) => String.fromCharCode(byte)).join("");
    return btoa(binary);
  }

  function base64ToBytes(base64) {
    const binary = atob(base64);
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  }

  async function deriveKey(password, saltBase64, iterations, usages) {
    const passwordKey = await crypto.subtle.importKey(
      "raw",
      textEncoder.encode(password),
      "PBKDF2",
      false,
      ["deriveBits", "deriveKey"]
    );

    return crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: base64ToBytes(saltBase64),
        iterations,
        hash: "SHA-256"
      },
      passwordKey,
      { name: "AES-GCM", length: 256 },
      false,
      usages
    );
  }

  async function hashPassword(password, saltBase64, iterations) {
    const passwordKey = await crypto.subtle.importKey(
      "raw",
      textEncoder.encode(password),
      "PBKDF2",
      false,
      ["deriveBits"]
    );

    const hashBuffer = await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        salt: base64ToBytes(saltBase64),
        iterations,
        hash: "SHA-256"
      },
      passwordKey,
      256
    );

    return bytesToBase64(hashBuffer);
  }

  function constantTimeEqual(a, b) {
    if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
      return false;
    }

    let diff = 0;
    for (let index = 0; index < a.length; index += 1) {
      diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
    }
    return diff === 0;
  }

  async function verifyPassword(password, passwordSecurity) {
    const computedHash = await hashPassword(
      password,
      passwordSecurity.salt,
      passwordSecurity.iterations
    );

    return constantTimeEqual(computedHash, passwordSecurity.hash);
  }

  async function encryptJson(payload, password, options) {
    const saltBytes = crypto.getRandomValues(new Uint8Array(16));
    const ivBytes = crypto.getRandomValues(new Uint8Array(12));
    const salt = bytesToBase64(saltBytes);
    const iv = bytesToBase64(ivBytes);
    const iterations = options?.iterations || 120000;
    const key = await deriveKey(password, salt, iterations, ["encrypt"]);
    const encryptedBuffer = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: ivBytes },
      key,
      textEncoder.encode(JSON.stringify(payload))
    );

    return {
      encrypted: true,
      algorithm: "AES-GCM",
      kdf: "PBKDF2-SHA256",
      iterations,
      salt,
      iv,
      cipherText: bytesToBase64(encryptedBuffer)
    };
  }

  async function decryptJson(envelope, password) {
    if (envelope.tag) {
      return decryptLegacyGcm(envelope, password);
    }

    const key = await deriveKey(password, envelope.salt, envelope.iterations, ["decrypt"]);
    const decryptedBuffer = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: base64ToBytes(envelope.iv) },
      key,
      base64ToBytes(envelope.cipherText)
    );

    return JSON.parse(textDecoder.decode(decryptedBuffer));
  }

  async function decryptLegacyGcm(envelope, password) {
    const key = await deriveKey(password, envelope.salt, envelope.iterations, ["decrypt"]);
    const cipherBytes = base64ToBytes(envelope.cipherText);
    const tagBytes = base64ToBytes(envelope.tag);
    const combined = new Uint8Array(cipherBytes.length + tagBytes.length);
    combined.set(cipherBytes);
    combined.set(tagBytes, cipherBytes.length);
    const decryptedBuffer = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: base64ToBytes(envelope.iv) },
      key,
      combined
    );

    return JSON.parse(textDecoder.decode(decryptedBuffer));
  }

  return {
    bytesToBase64,
    base64ToBytes,
    hashPassword,
    verifyPassword,
    encryptJson,
    decryptJson,
    decryptLegacyGcm
  };
})();
