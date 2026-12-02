export function applyBranding(): void {
  fetch('/api/platform/banner').then((response) => response.json()).then((branding) => {
    const name = branding.software_name || 'GroomNize';
    document.querySelectorAll('.brand').forEach((element) => {
      element.textContent = name;
      element.setAttribute('aria-label', name);
    });
    document.querySelectorAll('[data-software-name]').forEach((element) => {
      element.textContent = name;
    });
  }).catch(() => {});
}
