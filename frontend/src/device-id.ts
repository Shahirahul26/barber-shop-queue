export function getDeviceId(storageKey: string): string {
  const savedId = localStorage.getItem(storageKey);
  if (savedId) return savedId;

  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const deviceId = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  localStorage.setItem(storageKey, deviceId);
  return deviceId;
}
