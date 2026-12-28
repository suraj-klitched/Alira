import { apiFetch } from "./api";

export function isNativeAndroid() {
  return typeof window !== "undefined" && !!window.AliraNative;
}

export function getNativeAppInfo() {
  try {
    if (!isNativeAndroid() || typeof window.AliraNative.getAppInfo !== "function") {
      return { flavor: "lean", versionName: "", versionCode: 0, packageName: "" };
    }
    const raw = window.AliraNative.getAppInfo();
    const parsed = JSON.parse(raw || "{}");
    return {
      flavor: String(parsed.flavor || "lean"),
      versionName: String(parsed.versionName || ""),
      versionCode: Number(parsed.versionCode || 0),
      packageName: String(parsed.packageName || "")
    };
  } catch {
    return { flavor: "lean", versionName: "", versionCode: 0, packageName: "" };
  }
}

export function openDecoyArticleClean(url) {
  const target = String(url || "").trim();
  if (!target) return;
  if (isNativeAndroid() && typeof window.AliraNative.openExternalUrl === "function") {
    window.AliraNative.openExternalUrl(target);
    return;
  }
  try {
    document.body.style.background = "#000";
    document.body.replaceChildren();
  } catch {}
  window.location.replace(target);
}

export function verifyNativeBiometric(title = "Unlock Alira", subtitle = "Verify with your fingerprint", allowRecreate = false) {
  return new Promise((resolve, reject) => {
    if (!isNativeAndroid() || typeof window.AliraNative.authenticateBiometric !== "function") {
      reject(Object.assign(new Error("Native biometric bridge unavailable."), { code: "NO_NATIVE_BIO" }));
      return;
    }
    const reqId = "bio_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      window.removeEventListener("alira:biometric-result", onResult);
      reject(new Error("Biometric prompt timed out."));
    }, 35000);
    function onResult(ev) {
      const d = ev?.detail || {};
      if (String(d.id || "") !== reqId) return;
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener("alira:biometric-result", onResult);
      if (d.ok) resolve({ ok: true });
      else reject(new Error(d.error || "Biometric verification canceled."));
    }
    window.addEventListener("alira:biometric-result", onResult);
    try {
      if (allowRecreate && typeof window.AliraNative.authenticateBiometricEx === "function") window.AliraNative.authenticateBiometricEx(reqId, title, subtitle, true); else window.AliraNative.authenticateBiometric(reqId, title, subtitle);
    } catch (err) {
      if (!done) {
        done = true;
        clearTimeout(timer);
        window.removeEventListener("alira:biometric-result", onResult);
        reject(err);
      }
    }
  });
}

export async function runDeviceAttestation() {
  if (!isNativeAndroid() || typeof window.AliraNative.signAttestation !== "function") return null;
  const ch = await apiFetch("/api/device/attest/challenge", { method: "POST" });
  if (!ch?.nonce) return null;
  const raw = window.AliraNative.signAttestation(ch.nonce);
  const signed = JSON.parse(raw || "{}");
  if (!signed?.ok) throw new Error(signed?.error || "Device attestation failed");
  return apiFetch("/api/device/attest/verify", {
    method: "POST",
    body: {
      nonce: ch.nonce,
      packageName: signed.packageName,
      versionName: signed.versionName,
      certSha256: signed.certSha256,
      keyId: signed.keyId,
      publicKeySpkiB64: signed.publicKeySpkiB64,
      signatureB64: signed.signatureB64,
      deviceLabel: signed.deviceLabel
    }
  });
}

export function isLeanApp() {
  return isNativeAndroid() && getNativeAppInfo().flavor === "lean";
}

export function hasAutoBlurSupport() {
  return isNativeAndroid()
    && getNativeAppInfo().flavor === "full"
    && typeof window.AliraNative?.isImageSensitive === "function";
}

export async function checkImageSensitiveBlob(blob) {
  try {
    if (!hasAutoBlurSupport() || !blob) return false;
    const type = String(blob.type || "");
    if (!type.startsWith("image/") || type === "image/gif") return false;
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = url;
      });
      const size = 224;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) return false;
      ctx.drawImage(img, 0, 0, size, size);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
      const comma = dataUrl.indexOf(",");
      if (comma < 0) return false;
      const b64 = dataUrl.slice(comma + 1);
      return !!window.AliraNative.isImageSensitive(b64);
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return false;
  }
}
