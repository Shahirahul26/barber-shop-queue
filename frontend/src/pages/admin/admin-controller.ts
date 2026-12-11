// @ts-nocheck
// Existing dashboard behavior, loaded after its Angular template renders.
let adminToken = sessionStorage.getItem("groomnizeAdminToken") || (sessionStorage.getItem("groomnizeIsPlatformAdmin") === "true" ? sessionStorage.getItem("groomnizeStaffToken") : null);
const error = document.querySelector("#admin-error"), success = document.querySelector("#admin-success");

function formatApiError(detail) {
  if (Array.isArray(detail)) {
    return detail.map((item) => {
      const location = Array.isArray(item.loc) ? item.loc.filter((part) => part !== "body").join(" → ") : "Input";
      return `${location || "Input"}: ${item.msg || "Invalid value"}`;
    }).join(" | ");
  }
  if (detail && typeof detail === "object") return detail.message || JSON.stringify(detail);
  return detail || "Request failed";
}

async function adminRequest(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}`, ...(options.headers || {}) } });
  if (!response.ok) { const body = await response.json().catch(() => ({})); throw new Error(formatApiError(body.detail)); }
  return response.json();
}
function value(id) { return document.querySelector(id).value; }
function safe(text) { const node = document.createElement("span"); node.textContent = text ?? ""; return node.innerHTML; }

document.querySelector("#admin-login-form").addEventListener("submit", async (event) => {
  event.preventDefault(); error.textContent = "";
  try {
    const response = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: value("#admin-email"), password: value("#admin-password") }) });
    const session = await response.json(); if (!response.ok) throw new Error(formatApiError(session.detail));
    if (!session.is_platform_admin) throw new Error("This account is not a platform administrator");
    adminToken = session.access_token; sessionStorage.setItem("groomnizeAdminToken", adminToken); showAdmin();
  } catch (reason) { error.textContent = reason.message; }
});

async function showAdmin() {
  document.querySelector("#admin-login").classList.add("hidden"); document.querySelector("#admin-dashboard").classList.remove("hidden");
  const banner = await fetch("/api/platform/banner").then((response) => response.json());
  document.querySelector("#banner-admin-eyebrow").value = banner.eyebrow; document.querySelector("#banner-admin-title").value = banner.title; document.querySelector("#banner-admin-message").value = banner.message;
  document.querySelector("#software-name").value = banner.software_name;
  const imagePreview = document.querySelector("#admin-login-image-preview"); imagePreview.classList.toggle("hidden", !banner.login_image_url); if (banner.login_image_url) imagePreview.src = banner.login_image_url;
  await Promise.all([loadAdminShops(), loadAdminCustomers()]);
}

document.querySelector("#banner-form").addEventListener("submit", async (event) => {
  event.preventDefault(); error.textContent = "";
  try { await adminRequest("/api/admin/banner", { method: "PUT", body: JSON.stringify({ software_name: value("#software-name").trim(), eyebrow: value("#banner-admin-eyebrow").trim(), title: value("#banner-admin-title").trim(), message: value("#banner-admin-message").trim() }) }); success.textContent = "Software branding and advertisement updated."; }
  catch (reason) { error.textContent = reason.message; }
});

document.querySelector("#login-image-form").addEventListener("submit", async (event) => {
  event.preventDefault(); error.textContent = ""; const file = document.querySelector("#admin-login-image").files[0]; if (!file) return;
  const form = new FormData(); form.append("image", file);
  try { const response = await fetch("/api/admin/login-image", { method: "POST", headers: { Authorization: `Bearer ${adminToken}` }, body: form }); const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(formatApiError(body.detail)); document.querySelector("#admin-login-image-preview").src = body.login_image_url; document.querySelector("#admin-login-image-preview").classList.remove("hidden"); event.target.reset(); success.textContent = "Staff sign-in image updated."; }
  catch (reason) { error.textContent = reason.message; }
});

function renderShopCardHtml(shop, staffListPrefix = "admin-staff") {
  const isPending = shop.approval_status === "pending";
  const isApproved = shop.approval_status === "approved";
  const badgeClasses = isPending
    ? "[background:#fef3c7]! text-[color:#92400e]! [border:1px_solid_#fde68a]!"
    : isApproved
    ? "[background:#dcfce7]! text-[color:#166534]! [border:1px_solid_#bbf7d0]!"
    : "[background:#fee2e2]! text-[color:#991b1b]! [border:1px_solid_#fecaca]!";
  const badgeText = isPending ? "⏳ PENDING ADMIN APPROVAL" : isApproved ? "✓ APPROVED & ACTIVE" : "✕ SUSPENDED";
  const actionBtn = isApproved
    ? `<button data-id="${shop.id}" data-status="suspended" class="secondary">Suspend</button>`
    : isPending
    ? `<button data-id="${shop.id}" data-status="approved" class="[background:#0f3d32]! text-[color:white]! font-bold! primary">Approve Shop ✓</button><button data-id="${shop.id}" data-status="suspended" class="ghost">Reject</button>`
    : `<button data-id="${shop.id}" data-status="approved" class="[background:#0f3d32]! text-[color:white]! font-bold! primary">Approve Shop ✓</button>`;
  return `<article class="panel admin-shop-card"><div><span class="[padding:3px_9px]! rounded-[999px]! font-extrabold! text-[length:0.72rem]! eyebrow ${badgeClasses}">${badgeText}</span><h3>${safe(shop.name)}</h3><p>${safe(shop.address)}</p><small>Category: <strong>${safe(shop.gender_type || "unisex").toUpperCase()}</strong> · Customer QR route: /customer?shop=${shop.id}</small>${(shop.aadhaar_number || shop.pan_number || shop.kyc_document_url) ? `<div class="mt-[6px]! text-[length:0.8rem]! text-[color:#334155]!">${shop.aadhaar_number ? `Aadhaar: <strong>${safe(shop.aadhaar_number)}</strong>` : ""}${shop.pan_number ? ` · PAN: <strong>${safe(shop.pan_number)}</strong>` : ""}${shop.kyc_document_url ? ` · <a class="font-bold! text-[color:#0f3d32]!" href="${safe(shop.kyc_document_url)}" target="_blank" rel="noopener">View KYC Photo ↗</a>` : ""}</div>` : ""}<div class="mt-[10px]! flex! items-center! gap-[10px]! shop-admin-features"><strong class="text-[length:0.85rem]!">Book Appointment:</strong><button type="button" data-appointment-toggle="${shop.id}" data-enabled="${shop.appointments_enabled ? "true" : "false"}" class="[padding:4px_10px]! text-[length:0.82rem]! ${shop.appointments_enabled ? "secondary" : "ghost"}">${shop.appointments_enabled ? "✓ Enabled" : "✕ Disabled"}</button></div></div><img src="/api/shops/${shop.id}/qr" alt="QR for ${safe(shop.name)}" /><div class="actions"><button class="[background:#0f3d32]! text-[color:white]!" type="button" data-manage-shop="${shop.id}">⚙️ Manage Shop</button><a class="button-link" href="/customer?shop=${shop.id}" target="_blank">Open</a>${actionBtn}</div><div id="${staffListPrefix}-${shop.id}" class="admin-staff-list"><small>Loading staff…</small></div></article>`;
}

let allAdminShops = [];
let activeManagedShopId = null;
let activeMgrTab = "details";
let allAdminCustomers = [];

async function loadAdminShops() {
  const shops = await adminRequest("/api/admin/shops");
  allAdminShops = shops;
  shops.sort((a, b) => {
    const rank = (s) => (s.approval_status === "pending" ? 0 : s.approval_status === "approved" ? 1 : 2);
    return rank(a) - rank(b) || b.id - a.id;
  });
  const pendingShops = shops.filter((s) => s.approval_status === "pending");
  const pendingCountEl = document.querySelector("#pending-shops-count");
  const pendingListEl = document.querySelector("#admin-pending-list");
  if (pendingCountEl) pendingCountEl.textContent = String(pendingShops.length);
  if (pendingListEl) {
    pendingListEl.innerHTML = pendingShops.length
      ? pendingShops.map((shop) => renderShopCardHtml(shop, "admin-pending-staff")).join("")
      : '<p class="muted">No shops currently waiting for approval.</p>';
  }
  document.querySelector("#admin-shop-list").innerHTML = shops.map((shop) => renderShopCardHtml(shop, "admin-staff")).join("");
  document.querySelectorAll("[data-status]").forEach((button) => button.addEventListener("click", async () => { await adminRequest(`/api/admin/shops/${button.dataset.id}/approval`, { method: "PATCH", body: JSON.stringify({ approval_status: button.dataset.status }) }); await loadAdminShops(); }));
  document.querySelectorAll("[data-manage-shop]").forEach((button) => button.addEventListener("click", () => openAdminShopManager(Number(button.dataset.manageShop))));
  document.querySelectorAll("[data-appointment-toggle]").forEach((button) => button.addEventListener("click", async () => {
    const nextState = button.dataset.enabled !== "true";
    await adminRequest(`/api/admin/shops/${button.dataset.appointmentToggle}/appointments-feature`, {
      method: "PATCH",
      body: JSON.stringify({ appointments_enabled: nextState })
    });
    await loadAdminShops();
  }));
  await Promise.all(shops.map(async (shop) => {
    try {
      const users = await adminRequest(`/api/shops/${shop.id}/staff`);
      renderAdminStaff(shop.id, users, "admin-staff");
      if (shop.approval_status === "pending") renderAdminStaff(shop.id, users, "admin-pending-staff");
    } catch (_) {}
  }));
}

function renderAdminStaff(shopId, users, prefix = "admin-staff") {
  const list = document.querySelector(`#${prefix}-${shopId}`);
  if (!list) return;
  list.innerHTML = `<h4>Staff accounts</h4>${users.map((user) => `<div class="admin-staff-row"><span><strong>${safe(user.name)}</strong><small>${safe(user.email)} · ${safe(user.role)} · ${user.is_active ? "Active" : "Inactive"}${user.must_change_password ? " · Password change required" : ""}</small></span><div class="actions"><button type="button" data-admin-reset="${user.id}" class="secondary">Reset password</button><button type="button" data-admin-toggle="${user.id}" data-active="${!user.is_active}" class="ghost">${user.is_active ? "Deactivate" : "Activate"}</button></div></div>`).join("")}`;
  list.querySelectorAll("[data-admin-reset]").forEach((button) => button.addEventListener("click", () => adminResetPassword(Number(button.dataset.adminReset))));
  list.querySelectorAll("[data-admin-toggle]").forEach((button) => button.addEventListener("click", () => adminSetStatus(Number(button.dataset.adminToggle), button.dataset.active === "true")));
}

async function adminResetPassword(staffId) {
  const temporaryPassword = prompt("Enter a temporary password (minimum 8 characters)");
  if (temporaryPassword === null) return;
  if (temporaryPassword.length < 8) { error.textContent = "Temporary password must contain at least 8 characters."; return; }
  try { await adminRequest(`/api/staff/${staffId}/password`, { method: "PATCH", body: JSON.stringify({ temporary_password: temporaryPassword }) }); success.textContent = "Temporary password set. The staff member must change it after signing in."; await loadAdminShops(); }
  catch (reason) { error.textContent = reason.message; }
}

async function adminSetStatus(staffId, isActive) {
  try { await adminRequest(`/api/staff/${staffId}/status`, { method: "PATCH", body: JSON.stringify({ is_active: isActive }) }); success.textContent = isActive ? "Staff account activated." : "Staff account deactivated."; await loadAdminShops(); }
  catch (reason) { error.textContent = reason.message; }
}

document.querySelector("#new-shop-form").addEventListener("submit", async (event) => {
  event.preventDefault(); error.textContent = ""; success.textContent = "";
  const submitButton = event.submitter;
  try {
    submitButton.disabled = true; submitButton.textContent = "Creating…";
    const latitude = value("#new-shop-latitude").trim(), longitude = value("#new-shop-longitude").trim();
    const shop = await adminRequest("/api/admin/shops", { method: "POST", body: JSON.stringify({ name: value("#new-shop-name").trim(), phone: value("#new-shop-phone").trim() || null, gst_number: value("#new-shop-gst").trim().toUpperCase() || null, address: value("#new-shop-address").trim(), latitude: latitude ? Number(latitude) : null, longitude: longitude ? Number(longitude) : null, owner_name: value("#new-owner-name").trim(), owner_email: value("#new-owner-email").trim().toLowerCase(), owner_password: value("#new-owner-password") }) });
    event.target.reset(); success.textContent = `${shop.name} was created. Its unique QR code is shown below.`; await loadAdminShops();
  } catch (reason) {
    error.textContent = reason.message;
    error.scrollIntoView({ behavior: "smooth", block: "center" });
  } finally {
    submitButton.disabled = false; submitButton.textContent = "Create shop and unique QR";
  }
});

function setupGeoHelper({
  latInputId,
  lngInputId,
  addressInputId,
  statusId,
  pasteInputId,
  applyPasteBtnId,
  detectBtnId,
  fromAddressBtnId,
  openGmapsBtnId,
  toggleMapBtnId,
  mapContainerId,
  mapCloseBtnId,
  mapViewId
}) {
  const latInput = document.querySelector(latInputId);
  const lngInput = document.querySelector(lngInputId);
  const addressInput = document.querySelector(addressInputId);
  const statusEl = document.querySelector(statusId);
  const pasteInput = document.querySelector(pasteInputId);
  const applyPasteBtn = document.querySelector(applyPasteBtnId);
  const detectBtn = document.querySelector(detectBtnId);
  const fromAddressBtn = document.querySelector(fromAddressBtnId);
  const openGmapsBtn = document.querySelector(openGmapsBtnId);
  const toggleMapBtn = document.querySelector(toggleMapBtnId);
  const mapContainer = document.querySelector(mapContainerId);
  const mapCloseBtn = document.querySelector(mapCloseBtnId);

  if (!latInput || !lngInput) return;
  let mapInstance = null, marker = null;

  function setCoordinates(lat, lng, sourceLabel) {
    latInput.value = Number(lat.toFixed(6));
    lngInput.value = Number(lng.toFixed(6));
    if (statusEl) {
      statusEl.className = "geo-status-msg success";
      statusEl.textContent = `✓ ${sourceLabel}: ${lat.toFixed(6)}, ${lng.toFixed(6)}`;
    }
    if (mapInstance && marker) {
      marker.setLatLng([lat, lng]);
      mapInstance.setView([lat, lng], 16);
    }
  }

  function parseCoordinatesOrUrl(input) {
    if (!input) return null;
    const str = input.trim();
    const directMatch = /^(-?\d{1,2}(?:\.\d+)?)[,\s]+(-?\d{1,3}(?:\.\d+)?)$/.exec(str);
    if (directMatch) {
      const lat = parseFloat(directMatch[1]), lng = parseFloat(directMatch[2]);
      if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) return { latitude: lat, longitude: lng };
    }
    const atMatch = /@(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/.exec(str);
    if (atMatch) {
      const lat = parseFloat(atMatch[1]), lng = parseFloat(atMatch[2]);
      if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) return { latitude: lat, longitude: lng };
    }
    const queryMatch = /[?&](?:q|query|ll|destination)=(-?\d{1,2}(?:\.\d+)?)[,\s]+(-?\d{1,3}(?:\.\d+)?)/.exec(str);
    if (queryMatch) {
      const lat = parseFloat(queryMatch[1]), lng = parseFloat(queryMatch[2]);
      if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) return { latitude: lat, longitude: lng };
    }
    const genericMatch = /(-?\d{1,2}\.\d{3,})[,\s]+(-?\d{1,3}\.\d{3,})/.exec(str);
    if (genericMatch) {
      const lat = parseFloat(genericMatch[1]), lng = parseFloat(genericMatch[2]);
      if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) return { latitude: lat, longitude: lng };
    }
    return null;
  }

  if (detectBtn) {
    detectBtn.addEventListener("click", () => {
      if (!navigator.geolocation) {
        if (statusEl) {
          statusEl.className = "geo-status-msg error";
          statusEl.textContent = "Browser geolocation is not supported on this device.";
        }
        return;
      }
      if (statusEl) {
        statusEl.className = "geo-status-msg";
        statusEl.textContent = "Detecting GPS location…";
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => setCoordinates(pos.coords.latitude, pos.coords.longitude, "Current GPS location captured"),
        (err) => {
          if (statusEl) {
            statusEl.className = "geo-status-msg error";
            statusEl.textContent = `Location unavailable (${err.message}).`;
          }
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
      );
    });
  }

  if (fromAddressBtn && addressInput) {
    fromAddressBtn.addEventListener("click", async () => {
      const address = addressInput.value.trim();
      if (!address || address.length < 3) {
        if (statusEl) {
          statusEl.className = "geo-status-msg error";
          statusEl.textContent = "Please enter an address first.";
        }
        return;
      }
      if (statusEl) {
        statusEl.className = "geo-status-msg";
        statusEl.textContent = "Searching coordinates for address…";
      }
      try {
        const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(address)}&limit=1`, { headers: { "Accept-Language": "en" } });
        const list = await res.json();
        if (!list || !list.length) throw new Error("Could not find coordinates for this address.");
        setCoordinates(parseFloat(list[0].lat), parseFloat(list[0].lon), "Coordinates found for address");
      } catch (e) {
        if (statusEl) {
          statusEl.className = "geo-status-msg error";
          statusEl.textContent = e.message || "Failed to locate address.";
        }
      }
    });
  }

  if (openGmapsBtn) {
    openGmapsBtn.addEventListener("click", () => {
      const address = addressInput ? addressInput.value.trim() : "";
      const url = address
        ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`
        : (latInput.value && lngInput.value)
          ? `https://www.google.com/maps/search/?api=1&query=${latInput.value},${lngInput.value}`
          : "https://www.google.com/maps";
      window.open(url, "_blank");
      if (statusEl) {
        statusEl.className = "geo-status-msg";
        statusEl.textContent = "Google Maps opened. Locate shop, copy coordinates/link, and paste below.";
      }
    });
  }

  function applyPaste() {
    if (!pasteInput) return;
    const parsed = parseCoordinatesOrUrl(pasteInput.value);
    if (parsed) {
      setCoordinates(parsed.latitude, parsed.longitude, "Google Maps coordinates applied");
      pasteInput.value = "";
    } else {
      if (statusEl) {
        statusEl.className = "geo-status-msg error";
        statusEl.textContent = "Could not parse coordinates. Example: 19.0760, 72.8777 or paste full Google Maps URL.";
      }
    }
  }
  if (applyPasteBtn) applyPasteBtn.addEventListener("click", applyPaste);
  if (pasteInput) {
    pasteInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        applyPaste();
      }
    });
  }

  if (toggleMapBtn && mapContainer) {
    toggleMapBtn.addEventListener("click", () => {
      mapContainer.classList.toggle("hidden");
      if (mapContainer.classList.contains("hidden")) return;
      if (typeof window.L === "undefined") {
        if (statusEl) {
          statusEl.className = "geo-status-msg error";
          statusEl.textContent = "Interactive map tile service is loading or unavailable.";
        }
        return;
      }
      const currentLat = parseFloat(latInput.value) || 20.5937;
      const currentLng = parseFloat(lngInput.value) || 78.9629;
      const hasCoords = Boolean(latInput.value && lngInput.value);

      if (!mapInstance) {
        mapInstance = window.L.map(mapViewId).setView([currentLat, currentLng], hasCoords ? 15 : 5);
        window.L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution: "&copy; OpenStreetMap"
        }).addTo(mapInstance);
        marker = window.L.marker([currentLat, currentLng], { draggable: true }).addTo(mapInstance);
        const onPinChange = (pos) => setCoordinates(pos.lat, pos.lng, "Map pin placed");
        marker.on("dragend", () => onPinChange(marker.getLatLng()));
        mapInstance.on("click", (e) => {
          marker.setLatLng(e.latlng);
          onPinChange(e.latlng);
        });
      } else {
        if (hasCoords) {
          marker.setLatLng([currentLat, currentLng]);
          mapInstance.setView([currentLat, currentLng], 15);
        }
      }
      setTimeout(() => mapInstance.invalidateSize(), 200);
    });
  }
  if (mapCloseBtn && mapContainer) {
    mapCloseBtn.addEventListener("click", () => mapContainer.classList.add("hidden"));
  }
}

setupGeoHelper({
  latInputId: "#new-shop-latitude",
  lngInputId: "#new-shop-longitude",
  addressInputId: "#new-shop-address",
  statusId: "#admin-geo-status",
  pasteInputId: "#admin-geo-paste",
  applyPasteBtnId: "#admin-geo-apply-paste",
  detectBtnId: "#admin-geo-detect",
  fromAddressBtnId: "#admin-geo-from-address",
  openGmapsBtnId: "#admin-open-gmaps",
  toggleMapBtnId: "#admin-toggle-map",
  mapContainerId: "#admin-map-container",
  mapCloseBtnId: "#admin-map-close",
  mapViewId: "admin-map-view"
});

const smtpCheckBtn = document.querySelector("#admin-smtp-check-btn");
const smtpTestBtn = document.querySelector("#admin-smtp-test-btn");
const smtpDiagText = document.querySelector("#smtp-diag-text");
const smtpDiagStatus = document.querySelector("#smtp-diag-status");

async function checkSmtpHealth() {
  if (!smtpDiagText) return;
  smtpDiagText.innerHTML = "<em>Testing server SMTP connections on Port 465 (SSL) and Port 587 (STARTTLS)...</em>";
  if (smtpDiagStatus) smtpDiagStatus.textContent = "";
  try {
    const res = await adminRequest("/api/admin/smtp-diagnostic");
    if (!res.configured) {
      smtpDiagText.innerHTML = `<span class="text-[color:#dc2626]! font-bold!">✕ SMTP NOT CONFIGURED ON SERVER</span><br/>${safe(res.error)}<br/><small class="muted">${safe(res.instructions || "")}</small>`;
      return;
    }
    const brevoOk = (res.brevo_api_status || "").includes("SUCCESS");
    const brevoLine = res.brevo_configured
      ? `<strong>Brevo HTTPS API (Port 443):</strong> <span class="font-bold! ${brevoOk ? 'text-[color:#16a34a]!' : 'text-[color:#dc2626]!'}">${safe(res.brevo_api_status || 'Configured')}</span><br/>`
      : `<strong>Brevo HTTPS API (Port 443):</strong> <span class="text-[color:#d97706]!">Not configured (set BREVO_API_KEY on Render Free Tier)</span><br/>`;
    const p465Ok = (res.port_465_ssl || "").includes("SUCCESS");
    const p587Ok = (res.port_587_starttls || "").includes("SUCCESS");
    smtpDiagText.innerHTML = `
      ${brevoLine}
      <strong>Host:</strong> ${safe(res.host || 'N/A')} (Primary Port: ${res.primary_port})<br/>
      <strong>Username:</strong> ${safe(res.username || 'N/A')} · <strong>From:</strong> ${safe(res.from_email || 'N/A')}<br/>
      <strong>Port 465 SSL:</strong> <span class="font-bold! ${p465Ok ? 'text-[color:#16a34a]!' : 'text-[color:#dc2626]!'}">${safe(res.port_465_ssl || 'Not tested')}</span><br/>
      <strong>Port 587 STARTTLS:</strong> <span class="font-bold! ${p587Ok ? 'text-[color:#16a34a]!' : 'text-[color:#d97706]!'}">${safe(res.port_587_starttls || 'Not tested')}</span>
    `;
  } catch (err) {
    smtpDiagText.innerHTML = `<span class="text-[color:#dc2626]! font-bold!">Error checking SMTP:</span> ${safe(err.message)}`;
  }
}

if (smtpCheckBtn) {
  smtpCheckBtn.addEventListener("click", () => checkSmtpHealth());
}

if (smtpTestBtn) {
  smtpTestBtn.addEventListener("click", async () => {
    if (!smtpDiagStatus) return;
    smtpDiagStatus.textContent = "Sending test verification email via server...";
    smtpDiagStatus.dataset.result = "pending";
    try {
      const res = await adminRequest("/api/admin/smtp-test", { method: "POST" });
      if (res.test_email_sent) {
        smtpDiagStatus.textContent = `✓ Success! Verification email delivered via ${res.test_email_detail || 'SMTP'}. Check your inbox.`;
        smtpDiagStatus.dataset.result = "success";
      } else {
        smtpDiagStatus.textContent = `✕ Failed to send test email: ${res.test_email_detail || 'Check server logs'}`;
        smtpDiagStatus.dataset.result = "error";
      }
      checkSmtpHealth();
    } catch (err) {
      smtpDiagStatus.textContent = `✕ Error: ${err.message}`;
      smtpDiagStatus.dataset.result = "error";
    }
  });
}

if (adminToken) showAdmin().catch((reason) => error.textContent = reason.message);

document.querySelectorAll("[data-admin-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.adminTab;
    document.querySelectorAll("[data-admin-tab]").forEach((b) => b.classList.toggle("active", b === btn));
    document.querySelector("#admin-tab-shops")?.classList.toggle("hidden", tab !== "shops");
    document.querySelector("#admin-tab-customers")?.classList.toggle("hidden", tab !== "customers");
    document.querySelector("#admin-tab-settings")?.classList.toggle("hidden", tab !== "settings");
    if (tab === "customers") loadAdminCustomers().catch((r) => error.textContent = r.message);
  });
});

document.querySelector("#admin-mgr-close")?.addEventListener("click", () => {
  activeManagedShopId = null;
  document.querySelector("#admin-shop-manager")?.classList.add("hidden");
});

document.querySelectorAll("#admin-mgr-tabs [data-mgr-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    activeMgrTab = btn.dataset.mgrTab;
    document.querySelectorAll("#admin-mgr-tabs [data-mgr-tab]").forEach((b) => b.classList.toggle("active", b === btn));
    renderManagedShopTab().catch((r) => error.textContent = r.message);
  });
});

async function openAdminShopManager(shopId) {
  activeManagedShopId = shopId;
  const panel = document.querySelector("#admin-shop-manager");
  panel?.classList.remove("hidden");
  await renderManagedShopTab();
  panel?.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function renderManagedShopTab() {
  if (!activeManagedShopId) return;
  const body = document.querySelector("#admin-mgr-body");
  if (!body) return;
  const shop = await adminRequest(`/api/shops/${activeManagedShopId}`);
  const titleEl = document.querySelector("#admin-mgr-shop-title");
  if (titleEl) titleEl.textContent = `Manage: ${shop.name} (#${shop.id})`;

  if (activeMgrTab === "details") {
    body.innerHTML = `
      <form id="mgr-shop-details-form" class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label>Shop name<input id="mgr-name" value="${safe(shop.name)}" required /></label>
        <label>Category<select id="mgr-gender">
          <option value="unisex" ${shop.gender_type === "unisex" ? "selected" : ""}>✨ Unisex Salon</option>
          <option value="men" ${shop.gender_type === "men" ? "selected" : ""}>🧔 Men's Salon</option>
          <option value="women" ${shop.gender_type === "women" ? "selected" : ""}>💇‍♀️ Ladies Parlour</option>
        </select></label>
        <label>Address<input id="mgr-address" value="${safe(shop.address)}" required /></label>
        <label>Phone<input id="mgr-phone" value="${safe(shop.phone || "")}" /></label>
        <label>GST number<input id="mgr-gst" maxlength="15" value="${safe(shop.gst_number || "")}" /></label>
        <label>Timezone<input id="mgr-tz" value="${safe(shop.timezone || "Asia/Kolkata")}" required /></label>
        <label>Opens at<input id="mgr-opens" type="time" value="${safe(shop.opens_at)}" required /></label>
        <label>Closes at<input id="mgr-closes" type="time" value="${safe(shop.closes_at)}" required /></label>
        <div class="sm:col-span-2 actions">
          <button type="submit">Save shop details</button>
          <button type="button" id="mgr-queue-pause" class="secondary">${shop.queue_paused ? "Resume Live Queue" : "Pause Live Queue"}</button>
        </div>
      </form>
      <form class="mt-[16px]! pt-[14px]! [border-top:1px_solid_#e5e7eb]!" id="mgr-photo-form">
        <h3>Shop Photo</h3>
        ${shop.photo_url ? `<img src="${safe(shop.photo_url)}" class="max-h-[160px]! [margin:8px_0]! shop-photo-preview" alt="Shop photo" />` : '<p class="muted">No shop photo uploaded yet.</p>'}
        <label>Upload or change photo<input id="mgr-photo-input" type="file" accept="image/jpeg,image/png,image/webp" required /></label>
        <div class="actions">
          <button type="submit">${shop.photo_url ? "Change shop photo" : "Upload shop photo"}</button>
          ${shop.photo_url ? '<button type="button" id="mgr-photo-remove" class="ghost">Remove photo</button>' : ""}
        </div>
      </form>`;
    document.querySelector("#mgr-shop-details-form").addEventListener("submit", async (e) => {
      e.preventDefault(); error.textContent = ""; success.textContent = "";
      try {
        await adminRequest(`/api/shops/${shop.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            name: value("#mgr-name").trim(),
            gender_type: value("#mgr-gender"),
            address: value("#mgr-address").trim(),
            phone: value("#mgr-phone").trim() || null,
            gst_number: value("#mgr-gst").trim().toUpperCase() || null,
            timezone: value("#mgr-tz").trim(),
            opens_at: value("#mgr-opens"),
            closes_at: value("#mgr-closes"),
            latitude: shop.latitude,
            longitude: shop.longitude,
          }),
        });
        success.textContent = "Shop details updated.";
        await Promise.all([loadAdminShops(), renderManagedShopTab()]);
      } catch (r) { error.textContent = r.message; }
    });
    document.querySelector("#mgr-queue-pause").addEventListener("click", async () => {
      try {
        await adminRequest(`/api/shops/${shop.id}/pause`, { method: "PATCH", body: JSON.stringify({ queue_paused: !shop.queue_paused }) });
        success.textContent = shop.queue_paused ? "Queue resumed." : "Queue paused.";
        await renderManagedShopTab();
      } catch (r) { error.textContent = r.message; }
    });
    document.querySelector("#mgr-photo-form").addEventListener("submit", async (e) => {
      e.preventDefault(); error.textContent = "";
      const file = document.querySelector("#mgr-photo-input").files[0];
      if (!file) return;
      const fd = new FormData(); fd.append("photo", file);
      try {
        const resp = await fetch(`/api/shops/${shop.id}/photo`, { method: "POST", headers: { Authorization: `Bearer ${adminToken}` }, body: fd });
        const b = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(formatApiError(b.detail));
        success.textContent = "Shop photo updated.";
        await renderManagedShopTab();
      } catch (r) { error.textContent = r.message; }
    });
    document.querySelector("#mgr-photo-remove")?.addEventListener("click", async () => {
      if (!confirm("Remove this shop's photo?")) return;
      try {
        await adminRequest(`/api/shops/${shop.id}/photo`, { method: "DELETE" });
        success.textContent = "Shop photo removed.";
        await renderManagedShopTab();
      } catch (r) { error.textContent = r.message; }
    });
  } else if (activeMgrTab === "services") {
    body.innerHTML = `
      <form id="mgr-add-svc-form" class="mb-[14px]! grid grid-cols-1 sm:grid-cols-4 gap-2">
        <input id="mgr-svc-name" placeholder="Service name" required />
        <input id="mgr-svc-dur" type="number" min="5" placeholder="Duration (min)" required />
        <input id="mgr-svc-price" type="number" min="0" placeholder="Price (₹)" required />
        <button type="submit">Add Service</button>
      </form>
      <div class="management-grid">
        ${(shop.services || []).map((s) => `
          <article class="mini-card">
            <strong>${safe(s.name)}</strong>
            <span>${s.duration_minutes} min · ₹${s.price_rupees}</span>
            <div class="actions">
              <button type="button" data-mgr-edit-svc="${s.id}" data-name="${safe(s.name)}" data-dur="${s.duration_minutes}" data-price="${s.price_rupees}" class="secondary">Edit Price/Time</button>
              <button type="button" data-mgr-del-svc="${s.id}" class="ghost">Delete</button>
            </div>
          </article>`).join("") || '<p class="muted">No services yet.</p>'}
      </div>`;
    document.querySelector("#mgr-add-svc-form").addEventListener("submit", async (e) => {
      e.preventDefault(); error.textContent = "";
      try {
        await adminRequest(`/api/shops/${shop.id}/services`, {
          method: "POST",
          body: JSON.stringify({ name: value("#mgr-svc-name").trim(), duration_minutes: Number(value("#mgr-svc-dur")), price_rupees: Number(value("#mgr-svc-price")) }),
        });
        success.textContent = "Service added.";
        await renderManagedShopTab();
      } catch (r) { error.textContent = r.message; }
    });
    body.querySelectorAll("[data-mgr-edit-svc]").forEach((btn) => btn.addEventListener("click", async () => {
      const name = prompt("Service name:", btn.dataset.name); if (name === null) return;
      const dur = prompt("Duration (minutes):", btn.dataset.dur); if (dur === null) return;
      const price = prompt("Price (₹):", btn.dataset.price); if (price === null) return;
      try {
        await adminRequest(`/api/services/${btn.dataset.mgrEditSvc}`, {
          method: "PATCH",
          body: JSON.stringify({ name: name.trim(), duration_minutes: Number(dur), price_rupees: Number(price) }),
        });
        success.textContent = "Service updated.";
        await renderManagedShopTab();
      } catch (r) { error.textContent = r.message; }
    }));
    body.querySelectorAll("[data-mgr-del-svc]").forEach((btn) => btn.addEventListener("click", async () => {
      if (!confirm("Delete this service?")) return;
      try {
        await adminRequest(`/api/services/${btn.dataset.mgrDelSvc}`, { method: "DELETE" });
        success.textContent = "Service deleted.";
        await renderManagedShopTab();
      } catch (r) { error.textContent = r.message; }
    }));
  } else if (activeMgrTab === "barbers") {
    const barbers = await adminRequest(`/api/shops/${shop.id}/barbers`);
    body.innerHTML = `
      <form id="mgr-add-barber-form" class="mb-[14px]! flex gap-2">
        <input id="mgr-barber-name" placeholder="New barber name" minlength="2" required />
        <button type="submit">Add Barber</button>
      </form>
      <div class="management-grid">
        ${barbers.map((b) => `
          <article class="mini-card">
            <strong>${safe(b.name)} (${b.is_active ? "Active" : "Inactive"})</strong>
            <span>${safe(b.barber_number || "")} · ★ ${b.shop_rating || 0}</span>
            <div class="actions">
              <button type="button" data-mgr-rename-barber="${b.id}" data-name="${safe(b.name)}" data-active="${b.is_active}" class="secondary">Rename</button>
              <button type="button" data-mgr-toggle-barber="${b.id}" data-name="${safe(b.name)}" data-active="${!b.is_active}" class="secondary">${b.is_active ? "Deactivate" : "Activate"}</button>
              <button type="button" data-mgr-del-barber="${b.id}" class="ghost">Delete</button>
            </div>
          </article>`).join("") || '<p class="muted">No barbers yet.</p>'}
      </div>`;
    document.querySelector("#mgr-add-barber-form").addEventListener("submit", async (e) => {
      e.preventDefault(); error.textContent = "";
      try {
        await adminRequest(`/api/shops/${shop.id}/barbers`, { method: "POST", body: JSON.stringify({ name: value("#mgr-barber-name").trim() }) });
        success.textContent = "Barber added.";
        await renderManagedShopTab();
      } catch (r) { error.textContent = r.message; }
    });
    body.querySelectorAll("[data-mgr-rename-barber]").forEach((btn) => btn.addEventListener("click", async () => {
      const next = prompt("Barber name:", btn.dataset.name); if (!next) return;
      try {
        await adminRequest(`/api/barbers/${btn.dataset.mgrRenameBarber}`, { method: "PATCH", body: JSON.stringify({ name: next.trim(), is_active: btn.dataset.active === "true" }) });
        success.textContent = "Barber renamed.";
        await renderManagedShopTab();
      } catch (r) { error.textContent = r.message; }
    }));
    body.querySelectorAll("[data-mgr-toggle-barber]").forEach((btn) => btn.addEventListener("click", async () => {
      try {
        await adminRequest(`/api/barbers/${btn.dataset.mgrToggleBarber}`, { method: "PATCH", body: JSON.stringify({ name: btn.dataset.name, is_active: btn.dataset.active === "true" }) });
        success.textContent = "Barber status updated.";
        await renderManagedShopTab();
      } catch (r) { error.textContent = r.message; }
    }));
    body.querySelectorAll("[data-mgr-del-barber]").forEach((btn) => btn.addEventListener("click", async () => {
      if (!confirm("Permanently delete this barber?")) return;
      try {
        const resp = await fetch(`/api/barbers/${btn.dataset.mgrDelBarber}`, { method: "DELETE", headers: { Authorization: `Bearer ${adminToken}` } });
        if (!resp.ok) { const b = await resp.json().catch(() => ({})); throw new Error(formatApiError(b.detail)); }
        success.textContent = "Barber deleted.";
        await renderManagedShopTab();
      } catch (r) { error.textContent = r.message; }
    }));
  } else if (activeMgrTab === "staff") {
    const users = await adminRequest(`/api/shops/${shop.id}/staff`);
    body.innerHTML = `
      <form id="mgr-add-staff-form" class="mb-[14px]! grid grid-cols-1 sm:grid-cols-5 gap-2">
        <input id="mgr-st-name" placeholder="Full name" required />
        <input id="mgr-st-email" type="email" placeholder="Email" required />
        <input id="mgr-st-pw" type="password" minlength="8" placeholder="Temp password" required />
        <select id="mgr-st-role"><option value="manager">Manager</option><option value="receptionist">Receptionist</option><option value="staff">Staff</option><option value="owner">Owner</option></select>
        <button type="submit">Add Staff</button>
      </form>
      <div class="management-grid">
        ${users.map((u) => `
          <article class="mini-card">
            <strong>${safe(u.name)} (${safe(u.role)})</strong>
            <span>${safe(u.email)} · ${u.is_active ? "Active" : "Inactive"}</span>
            <div class="actions">
              <button type="button" data-mgr-st-reset="${u.id}" class="secondary">Reset Password</button>
              <button type="button" data-mgr-st-toggle="${u.id}" data-active="${!u.is_active}" class="secondary">${u.is_active ? "Deactivate" : "Activate"}</button>
              ${u.role !== "owner" ? `<button type="button" data-mgr-st-del="${u.id}" class="ghost">Delete</button>` : ""}
            </div>
          </article>`).join("") || '<p class="muted">No staff accounts.</p>'}
      </div>`;
    document.querySelector("#mgr-add-staff-form").addEventListener("submit", async (e) => {
      e.preventDefault(); error.textContent = "";
      try {
        await adminRequest(`/api/shops/${shop.id}/staff`, {
          method: "POST",
          body: JSON.stringify({ name: value("#mgr-st-name").trim(), email: value("#mgr-st-email").trim().toLowerCase(), password: value("#mgr-st-pw"), role: value("#mgr-st-role") }),
        });
        success.textContent = "Staff account created.";
        await Promise.all([loadAdminShops(), renderManagedShopTab()]);
      } catch (r) { error.textContent = r.message; }
    });
    body.querySelectorAll("[data-mgr-st-reset]").forEach((btn) => btn.addEventListener("click", async () => { await adminResetPassword(Number(btn.dataset.mgrStReset)); await renderManagedShopTab(); }));
    body.querySelectorAll("[data-mgr-st-toggle]").forEach((btn) => btn.addEventListener("click", async () => { await adminSetStatus(Number(btn.dataset.mgrStToggle), btn.dataset.active === "true"); await renderManagedShopTab(); }));
    body.querySelectorAll("[data-mgr-st-del]").forEach((btn) => btn.addEventListener("click", async () => {
      if (!confirm("Delete this staff account?")) return;
      try {
        await adminRequest(`/api/staff/${btn.dataset.mgrStDel}`, { method: "DELETE" });
        success.textContent = "Staff deleted.";
        await Promise.all([loadAdminShops(), renderManagedShopTab()]);
      } catch (r) { error.textContent = r.message; }
    }));
  } else if (activeMgrTab === "offers") {
    const offers = await adminRequest(`/api/staff/shops/${shop.id}/offers`);
    body.innerHTML = `
      <form id="mgr-add-offer-form" class="mb-[14px]! grid grid-cols-1 sm:grid-cols-5 gap-2">
        <input id="mgr-of-title" placeholder="Offer title" required />
        <input id="mgr-of-code" placeholder="PROMO CODE" required />
        <select id="mgr-of-type"><option value="percent">% Off</option><option value="flat">₹ Flat Off</option></select>
        <input id="mgr-of-val" type="number" min="1" placeholder="Discount value" required />
        <button type="submit">Create Offer</button>
      </form>
      <div class="management-grid">
        ${offers.map((o) => `
          <article class="mini-card">
            <strong>${safe(o.title)} (${safe(o.promo_code)})</strong>
            <span>${o.discount_type === "percent" ? `${o.discount_value}% off` : `₹${o.discount_value} off`} · Used ${o.redemption_count}x</span>
            <div class="actions"><button type="button" data-mgr-del-offer="${o.id}" class="ghost">Delete</button></div>
          </article>`).join("") || '<p class="muted">No offers yet.</p>'}
      </div>`;
    document.querySelector("#mgr-add-offer-form").addEventListener("submit", async (e) => {
      e.preventDefault(); error.textContent = "";
      const validUntil = new Date(Date.now() + 30 * 86400000).toISOString();
      try {
        await adminRequest(`/api/staff/shops/${shop.id}/offers`, {
          method: "POST",
          body: JSON.stringify({
            title: value("#mgr-of-title").trim(),
            promo_code: value("#mgr-of-code").trim().toUpperCase(),
            discount_type: value("#mgr-of-type"),
            discount_value: Number(value("#mgr-of-val")),
            valid_until: validUntil,
          }),
        });
        success.textContent = "Offer created.";
        await renderManagedShopTab();
      } catch (r) { error.textContent = r.message; }
    });
    body.querySelectorAll("[data-mgr-del-offer]").forEach((btn) => btn.addEventListener("click", async () => {
      try {
        const resp = await fetch(`/api/staff/shops/${shop.id}/offers/${btn.dataset.mgrDelOffer}`, { method: "DELETE", headers: { Authorization: `Bearer ${adminToken}` } });
        if (!resp.ok) { const b = await resp.json().catch(() => ({})); throw new Error(formatApiError(b.detail)); }
        success.textContent = "Offer deleted.";
        await renderManagedShopTab();
      } catch (r) { error.textContent = r.message; }
    }));
  } else if (activeMgrTab === "activity") {
    const [queue, appts] = await Promise.all([
      adminRequest(`/api/shops/${shop.id}/queue`),
      adminRequest(`/api/shops/${shop.id}/appointments`),
    ]);
    body.innerHTML = `
      <h3>Live Queue (${queue.length})</h3>
      <div class="mb-[16px]! management-grid">
        ${queue.map((q) => `
          <article class="mini-card">
            <strong>${safe(q.token)} · ${safe(q.customer_name)}</strong>
            <span>${safe(q.service_name)} · ${safe(q.status)}</span>
            <div class="actions">
              ${q.status === "waiting" ? `<button type="button" data-mgr-q="${q.id}" data-act="start" class="secondary">Start</button>` : ""}
              ${q.status === "serving" ? `<button type="button" data-mgr-q="${q.id}" data-act="complete" class="secondary">Complete</button>` : ""}
              <button type="button" data-mgr-q="${q.id}" data-act="cancel" class="ghost">Cancel</button>
            </div>
          </article>`).join("") || '<p class="muted">Queue is empty.</p>'}
      </div>
      <h3>Appointments (${appts.length})</h3>
      <div class="management-grid">
        ${appts.map((a) => `
          <article class="mini-card">
            <strong>${safe(a.booking_code || "")} · ${safe(a.customer_name)}</strong>
            <span>${safe(a.service_name)} · ${new Date(a.scheduled_at).toLocaleString()} · ${safe(a.status)}</span>
            <div class="actions">
              <button type="button" data-mgr-a="${a.id}" data-st="completed" class="secondary">Mark Done</button>
              <button type="button" data-mgr-a="${a.id}" data-st="cancelled" class="ghost">Cancel</button>
            </div>
          </article>`).join("") || '<p class="muted">No active appointments.</p>'}
      </div>`;
    body.querySelectorAll("[data-mgr-q]").forEach((btn) => btn.addEventListener("click", async () => {
      try {
        await adminRequest(`/api/queue/${btn.dataset.mgrQ}`, { method: "PATCH", body: JSON.stringify({ action: btn.dataset.act }) });
        await renderManagedShopTab();
      } catch (r) { error.textContent = r.message; }
    }));
    body.querySelectorAll("[data-mgr-a]").forEach((btn) => btn.addEventListener("click", async () => {
      try {
        await adminRequest(`/api/appointments/${btn.dataset.mgrA}`, { method: "PATCH", body: JSON.stringify({ status: btn.dataset.st }) });
        await renderManagedShopTab();
      } catch (r) { error.textContent = r.message; }
    }));
  }
}

async function loadAdminCustomers() {
  allAdminCustomers = await adminRequest("/api/admin/customers");
  const countEl = document.querySelector("#admin-customers-count");
  if (countEl) countEl.textContent = String(allAdminCustomers.length);
  renderAdminCustomers();
}

function renderAdminCustomers() {
  const list = document.querySelector("#admin-customer-list");
  if (!list) return;
  const q = (document.querySelector("#admin-customer-search")?.value || "").trim().toLowerCase();
  const filtered = q
    ? allAdminCustomers.filter((c) => (c.name || "").toLowerCase().includes(q) || (c.email || "").toLowerCase().includes(q) || (c.phone || "").toLowerCase().includes(q))
    : allAdminCustomers;
  list.innerHTML = filtered.map((c) => `
    <article class="mini-card">
      <strong>${safe(c.name)} (${c.is_active ? "Active" : "Inactive"})</strong>
      <span>${safe(c.email)}${c.phone ? ` · ${safe(c.phone)}` : ""}</span>
      <small>Age: ${c.age ?? "—"} · Gender: ${safe(c.gender || "—")} · Queue: ${c.queue_count} · Appts: ${c.appointment_count}</small>
      <div class="actions">
        <button type="button" data-cust-edit="${c.id}" class="secondary">Edit</button>
        <button type="button" data-cust-toggle="${c.id}" data-active="${!c.is_active}" class="secondary">${c.is_active ? "Deactivate" : "Activate"}</button>
        <button type="button" data-cust-del="${c.id}" class="ghost">Delete</button>
      </div>
    </article>`).join("") || '<p class="muted">No matching customers found.</p>';

  list.querySelectorAll("[data-cust-edit]").forEach((btn) => btn.addEventListener("click", async () => {
    const c = allAdminCustomers.find((item) => item.id === Number(btn.dataset.custEdit));
    if (!c) return;
    const name = prompt("Customer name:", c.name || ""); if (name === null) return;
    const phone = prompt("Phone:", c.phone || ""); if (phone === null) return;
    const age = prompt("Age:", c.age != null ? String(c.age) : ""); if (age === null) return;
    try {
      await adminRequest(`/api/admin/customers/${c.id}`, {
        method: "PATCH",
        body: JSON.stringify({ name: name.trim(), phone: phone.trim() || null, age: age.trim() ? Number(age) : null }),
      });
      success.textContent = "Customer updated.";
      await loadAdminCustomers();
    } catch (r) { error.textContent = r.message; }
  }));
  list.querySelectorAll("[data-cust-toggle]").forEach((btn) => btn.addEventListener("click", async () => {
    try {
      await adminRequest(`/api/admin/customers/${btn.dataset.custToggle}`, { method: "PATCH", body: JSON.stringify({ is_active: btn.dataset.active === "true" }) });
      success.textContent = "Customer status updated.";
      await loadAdminCustomers();
    } catch (r) { error.textContent = r.message; }
  }));
  list.querySelectorAll("[data-cust-del]").forEach((btn) => btn.addEventListener("click", async () => {
    if (!confirm("Permanently delete this customer account?")) return;
    try {
      await adminRequest(`/api/admin/customers/${btn.dataset.custDel}`, { method: "DELETE" });
      success.textContent = "Customer deleted.";
      await loadAdminCustomers();
    } catch (r) { error.textContent = r.message; }
  }));
}

document.querySelector("#admin-customer-search")?.addEventListener("input", renderAdminCustomers);

export {};
