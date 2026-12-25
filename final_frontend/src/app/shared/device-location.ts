/** Call directly from a tap so mobile browsers can present their permission prompt. */
export function deviceLocation(purpose: 'shop' | 'nearby'): Promise<GeolocationCoordinates> {
  const alternative = purpose === 'shop'
    ? 'You can enter the shop coordinates manually.'
    : 'You can still search by shop or area.';
  return new Promise((resolve, reject) => {
    const fail = (message: string) => reject(new Error(message + ' ' + alternative));
    if (!window.isSecureContext) {
      fail('Open this page over HTTPS to use device location.');
      return;
    }
    if (!navigator.geolocation) {
      fail('This browser does not support location. Try opening the page in Safari or Chrome.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      position => resolve(position.coords),
      error => {
        if (error.code === 1) {
          fail('Location access is blocked. Allow location for this site in your browser settings and check your phone’s location permissions, then try again.');
        } else if (error.code === 3) {
          fail('Finding your location took too long. Move to a spot with a clearer signal and try again.');
        } else {
          fail('Your location could not be determined. Turn on location services and try again.');
        }
      },
      { enableHighAccuracy: purpose === 'shop', maximumAge: 0, timeout: 15000 },
    );
  });
}

export function shopLocationMessage(coords: GeolocationCoordinates): string {
  const accuracy = Math.ceil(coords.accuracy);
  return accuracy > 100
    ? 'Approximate location only (±' + accuracy + ' m). Check the pin before saving or try again with precise location enabled.'
    : 'Shop coordinates filled in. Check the pin before saving.';
}
