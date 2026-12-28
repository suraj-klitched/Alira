import { apiFetch } from "./api";
import { isNativeAndroid, verifyNativeBiometric } from "./nativeBridge";

function bufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64ToBuffer(b64) {
  const pad = b64.padEnd(b64.length + (4 - (b64.length % 4)) % 4, '=');
  const bin = atob(pad.replace(/-/g, '+').replace(/_/g, '/'));
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf.buffer;
}

export function isWindowsDesktop() {
  const ua = navigator.userAgent || '';
  const plat = navigator.platform || '';
  return /Windows|Win32|Win64/i.test(ua) || /Win/i.test(plat);
}

export function isDesktopPointer() {
  if (typeof window === 'undefined') return false;
  const fine = !!window.matchMedia?.('(pointer: fine)')?.matches;
  const mobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
  return fine && !mobileUa;
}

export function isDesktopOS() {
  const ua = navigator.userAgent || '';
  const plat = navigator.platform || '';
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return false;
  return /Windows|Win32|Win64|Mac|Macintosh|Linux|X11/i.test(ua) || /Win|Mac|Linux|X11/i.test(plat);
}

export function isPlatformBiometricSupported() {
  if (isNativeAndroid()) return !!window.AliraNative?.hasNativeBiometric?.();
  return !!(
    window.PublicKeyCredential &&
    typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function'
  );
}

export async function hasPlatformBiometricAvailable() {
  if (isNativeAndroid()) return !!window.AliraNative?.hasNativeBiometric?.();
  if (!isPlatformBiometricSupported()) return false;
  try {
    return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export function getBiometricStatus() {
  return apiFetch('/api/biometric/status');
}

export function verifyDesktopLoginKey(key) {
  return apiFetch('/api/biometric/verify-desktop-key', {
    method: 'POST',
    body: { key },
    skipAuthLogout: true
  });
}

export const verifyWindowsLoginKey = verifyDesktopLoginKey;

export async function registerBiometricKey() {
  if (isNativeAndroid()) {
    if (!window.AliraNative?.hasNativeBiometric?.()) {
      throw new Error("Set up a fingerprint or face lock in Android Settings first.");
    }
    await verifyNativeBiometric("Enable App Lock", "Verify your fingerprint to enable App Lock", true);
    const ch = await apiFetch("/api/device/attest/challenge", { method: "POST" });
    const raw = window.AliraNative.signAttestation(ch.nonce);
    const signed = JSON.parse(raw || "{}");
    if (!signed?.ok) throw new Error(signed?.error || "Device key registration failed.");
    await apiFetch("/api/biometric/register-native", {
      method: "POST",
      body: {
        nonce: ch.nonce,
        packageName: signed.packageName,
        certSha256: signed.certSha256,
        keyId: signed.keyId,
        publicKeySpkiB64: signed.publicKeySpkiB64,
        signatureB64: signed.signatureB64,
        deviceLabel: signed.deviceLabel
      }
    });
    return { ok: true, credId: "android:" + signed.keyId };
  }
  if (!isPlatformBiometricSupported()) {
    throw new Error('Hardware biometric authentication is not supported on this browser.');
  }
  const available = await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  if (!available) {
    throw new Error(
      isWindowsDesktop()
        ? 'Windows Hello is not set up on this PC.'
        : isDesktopOS()
          ? 'No platform biometric sensor (Touch ID / Windows Hello) is set up on this computer.'
          : 'No Face ID / Fingerprint sensor available on this device.'
    );
  }

  const chData = await apiFetch('/api/biometric/challenge', { method: 'POST' });
  const challengeBuf = base64ToBuffer(chData.challenge);
  const userIdBuf = new TextEncoder().encode(chData.user.id);

  const cred = await navigator.credentials.create({
    publicKey: {
      challenge: challengeBuf,
      rp: { name: 'Alira Vault', id: chData.rpId || window.location.hostname },
      user: {
        id: userIdBuf,
        name: chData.user.name,
        displayName: chData.user.displayName || chData.user.name
      },
      pubKeyCredParams: [
        { alg: -7, type: 'public-key' },
        { alg: -257, type: 'public-key' }
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'preferred'
      },
      timeout: 60000,
      attestation: 'none'
    }
  });

  if (!cred) throw new Error('Biometric registration canceled.');
  const credIdB64 = bufferToBase64(cred.rawId);
  await apiFetch('/api/biometric/register', {
    method: 'POST',
    body: {
      credId: credIdB64,
      clientDataJSON: bufferToBase64(cred.response.clientDataJSON),
      attestationObject: bufferToBase64(cred.response.attestationObject)
    }
  });
  return { ok: true, credId: credIdB64 };
}

export async function verifyBiometricKey() {
  if (isNativeAndroid()) {
    if (!window.AliraNative?.hasNativeBiometric?.()) {
      throw Object.assign(new Error("Device biometrics unavailable."), { code: "NO_NATIVE_BIO" });
    }
    await verifyNativeBiometric("Verify Identity", "Confirm with your fingerprint or face");
    const ch = await apiFetch("/api/device/attest/challenge", { method: "POST" });
    const raw = window.AliraNative.signAttestation(ch.nonce);
    const signed = JSON.parse(raw || "{}");
    if (!signed?.ok) throw new Error(signed?.error || "Device key verification failed.");
    await apiFetch("/api/biometric/verify-native", {
      method: "POST",
      skipAuthLogout: true,
      body: {
        nonce: ch.nonce,
        packageName: signed.packageName,
        certSha256: signed.certSha256,
        keyId: signed.keyId,
        signatureB64: signed.signatureB64
      }
    });
    return { ok: true };
  }
  if (!window.PublicKeyCredential) {
    throw Object.assign(new Error('Passkeys / biometrics not supported on this browser.'), { code: 'NO_WEBAUTHN' });
  }
  const chData = await apiFetch('/api/biometric/challenge', { method: 'POST' });
  if (!chData.challenge || !Array.isArray(chData.credIds) || chData.credIds.length === 0) {
    throw Object.assign(new Error('No passkey registered for your account yet.'), { code: 'NO_CREDS' });
  }

  const challengeBuf = base64ToBuffer(chData.challenge);
  const webCredIds = chData.credIds.filter((id) => typeof id === "string" && id && !id.startsWith("android:"));
  if (!webCredIds.length) {
    throw Object.assign(new Error("No browser passkey registered on this device."), { code: "NO_CREDS" });
  }
  const allowList = webCredIds.map((id) => ({
    id: base64ToBuffer(id),
    type: "public-key"
  }));

  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge: challengeBuf,
      rpId: chData.rpId || window.location.hostname,
      allowCredentials: allowList,
      userVerification: 'required',
      timeout: 60000
    }
  });

  if (!assertion) throw new Error('Biometric check canceled.');
  const credIdB64 = assertion.rawId ? bufferToBase64(assertion.rawId) : assertion.id;
  const sigB64 = bufferToBase64(assertion.response.signature);
  const authDataB64 = bufferToBase64(assertion.response.authenticatorData);
  const clientDataB64 = bufferToBase64(assertion.response.clientDataJSON);

  await apiFetch('/api/biometric/verify', {
    method: 'POST',
    skipAuthLogout: true,
    body: {
      credId: credIdB64,
      signature: sigB64,
      authenticatorData: authDataB64,
      clientDataJSON: clientDataB64
    }
  });
  return { ok: true };
}
