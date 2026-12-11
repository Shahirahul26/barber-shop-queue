export function requestDeviceLocation(enableHighAccuracy = false): Promise<GeolocationCoordinates | null> {
  if (!window.isSecureContext || !navigator.geolocation) return Promise.resolve(null);

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve(coords),
      () => resolve(null),
      { enableHighAccuracy, timeout: 10000, maximumAge: 0 },
    );
  });
}
