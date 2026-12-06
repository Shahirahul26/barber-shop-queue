// @ts-nocheck
// Existing dashboard behavior, loaded after its Angular template renders.
const error = document.querySelector("#staff-error"), success = document.querySelector("#staff-success");
let errorTimer = null;
new MutationObserver(() => {
  clearTimeout(errorTimer);
  if (error.textContent.trim()) {
    error.scrollIntoView({ behavior: "smooth", block: "center" });
    errorTimer = setTimeout(() => { error.textContent = ""; }, 7000);
  }
}).observe(error, { childList: true, characterData: true, subtree: true });
let accessToken = sessionStorage.getItem("groomnizeStaffToken");
if (sessionStorage.getItem("groomnizeIsPlatformAdmin") === "true") { document.querySelector("#staff-admin-link")?.classList.remove("hidden"); }
const staffDeviceId = localStorage.getItem("groomnizeStaffDeviceId") || crypto.randomUUID();
localStorage.setItem("groomnizeStaffDeviceId", staffDeviceId);
let shopId = Number(sessionStorage.getItem("groomnizeShopId")) || 1;
let staffRole = sessionStorage.getItem("groomnizeStaffRole") || "owner";
let staffBarberId = Number(sessionStorage.getItem("groomnizeBarberId")) || null;
let shop = null, socket = null, analytics = null, requiresMpinSetup = false, allShopBarbers = [], allShopStaff = [];
function getTodayYmd() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const localToday = getTodayYmd();
function dateInputDisplay(value) { const [year, month, day] = value.split("-"); return `${day}/${month}/${year}`; }
function dateInputIso(value) {
  if (!value) throw new Error("Please select a date.");
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const parsed = new Date(`${trimmed}T00:00:00`);
    if (!Number.isNaN(parsed.getTime())) return trimmed;
  }
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (match) {
    const [, d, m, year] = match;
    const day = d.padStart(2, "0");
    const month = m.padStart(2, "0");
    const iso = `${year}-${month}-${day}`;
    const parsed = new Date(`${iso}T00:00:00`);
    if (!Number.isNaN(parsed.getTime()) && parsed.getFullYear() === Number(year) && parsed.getMonth() + 1 === Number(month) && parsed.getDate() === Number(day)) return iso;
  }
  throw new Error("Enter a valid calendar date in DD/MM/YYYY format.");
}
document.querySelector("#analytics-start-date").value = localToday;
document.querySelector("#analytics-end-date").value = localToday;
["#analytics-start-date", "#analytics-end-date"].forEach((selector) => {
  const input = document.querySelector(selector);
  if (input) {
    input.addEventListener("click", () => {
      if (typeof input.showPicker === "function") {
        try { input.showPicker(); } catch (_) {}
      }
    });
  }
});

function consolidateManagementSection(sectionId, childIds) {
  const section = document.querySelector(sectionId), container = document.createElement("div"); container.className = "panel management-section";
  childIds.forEach((id) => { const child = document.querySelector(id); child.classList.remove("panel"); container.appendChild(child); });
  section.appendChild(container);
}
consolidateManagementSection("#tab-services", ["#service-form", "#service-list"]);
consolidateManagementSection("#tab-team", ["#barber-list", "#staff-form", "#team-invitations-list", "#staff-list"]);
const staffRoleSelectEl = document.querySelector("#staff-role");
const staffBarberFieldsEl = document.querySelector("#staff-barber-fields");
if (staffRoleSelectEl && staffBarberFieldsEl) {
  const syncStaffBarberFields = () => {
    staffBarberFieldsEl.classList.toggle("hidden", staffRoleSelectEl.value !== "barber");
  };
  staffRoleSelectEl.addEventListener("change", syncStaffBarberFields);
  syncStaffBarberFields();
}
const barberCareerInput = document.querySelector("#barber-career-start");
const barberCareerPicker = document.querySelector("#barber-career-picker");
const barberCalendarBtn = document.querySelector("#barber-career-calendar-btn");
if (barberCareerInput && barberCareerPicker) {
  const todayStr = getTodayYmd();
  barberCareerPicker.max = todayStr;
  barberCareerPicker.value = todayStr;
  barberCareerInput.value = dateInputDisplay(todayStr);
  barberCareerInput.addEventListener("input", (e) => {
    let val = barberCareerInput.value.replace(/[^\d/]/g, "");
    if (e.inputType !== "deleteContentBackward") {
      if (/^\d{2}$/.test(val)) val = val + "/";
      else if (/^\d{2}\/\d{2}$/.test(val)) val = val + "/";
    }
    barberCareerInput.value = val;
    try {
      const iso = dateInputIso(val);
      if (iso) barberCareerPicker.value = iso;
    } catch (_) {}
  });
  if (barberCalendarBtn) {
    barberCalendarBtn.addEventListener("click", () => {
      try {
        const curToday = getTodayYmd();
        barberCareerPicker.max = curToday;
        if (barberCareerInput.value) {
          try { barberCareerPicker.value = dateInputIso(barberCareerInput.value); } catch (_) { barberCareerPicker.value = curToday; }
        } else {
          barberCareerPicker.value = curToday;
        }
        if (typeof barberCareerPicker.showPicker === "function") {
          barberCareerPicker.showPicker();
        } else {
          barberCareerPicker.focus();
        }
      } catch (_) {}
    });
  }
  barberCareerPicker.addEventListener("change", () => {
    if (barberCareerPicker.value) {
      barberCareerInput.value = formatAppDate(barberCareerPicker.value);
    }
  });
}
document.querySelector("#barber-list").insertAdjacentHTML("afterend", `<section class="team-profile-tools"><form id="invite-barber-form" class="compact-form"><h2>Invite existing barber</h2><p class="muted">Search by permanent barber number. The barber must approve before transfer.</p><label>Barber number<input id="invite-barber-number" placeholder="BRB-K7M4P2" required /></label><button type="button" id="preview-barber">Preview</button><button type="submit" class="secondary">Send invitation</button><p id="invite-barber-preview" class="muted"></p></form><section id="barber-profile-panel" class="hidden"><div class="section-heading"><div><p class="eyebrow">PERMANENT BARBER PROFILE</p><h2 id="barber-profile-heading">Barber profile</h2></div><button type="button" id="close-barber-profile" class="ghost">Close</button></div><div id="barber-profile-summary"></div><form id="barber-services-form"><h3>Shop services</h3><div id="barber-profile-services" class="barber-services-checklist"></div><button>Save services</button></form><form id="barber-availability-form"><div><h3>Weekly availability</h3><p class="muted">Toggle availability day-wise and customize working hours. Defaults to shop hours.</p></div><div class="availability-quick-actions"><button type="button" id="avail-all-on">All days available</button><button type="button" id="avail-weekdays">Mon – Fri only</button><button type="button" id="avail-reset-shop">Reset all to shop hours</button></div><div id="barber-availability-rows" class="availability-schedule"></div><button type="submit">Save schedule</button></form><form id="barber-leave-form"><h3>Leave or calendar exception</h3><label>Type<select id="barber-exception-type"><option value="leave">Leave</option><option value="unavailable">Unavailable</option><option value="emergency">Emergency</option><option value="extra_hours">Extra working hours</option></select></label><label>Starts<input id="barber-exception-start" type="datetime-local" required /></label><label>Ends<input id="barber-exception-end" type="datetime-local" required /></label><label>Reason<input id="barber-exception-reason" /></label><button>Add calendar exception</button></form><div id="barber-membership-history"></div></section></section>`);
let activeBarberProfileId = null, activeBarberProfile = null;
function consolidateWholeSection(sectionId) {
  const section = document.querySelector(sectionId), container = document.createElement("div");
  container.className = "panel management-section";
  Array.from(section.children).forEach((child) => { child.classList.remove("panel"); container.appendChild(child); });
  section.appendChild(container);
}
consolidateWholeSection("#tab-analytics");
consolidateWholeSection("#tab-settings");
document.querySelector("#tab-settings .management-section").insertAdjacentHTML("afterbegin", '<section id="barber-invitations-panel" class="hidden"><h2>Shop invitations</h2><p class="muted">Only you can approve moving your permanent barber profile to another shop.</p><div id="barber-invitations-list"></div></section>');
consolidateWholeSection("#tab-shop");

fetch("/api/platform/banner").then((response) => response.json()).then((banner) => {
  document.querySelector("#banner-eyebrow").textContent = banner.eyebrow;
  document.querySelector("#banner-title").textContent = banner.title;
  document.querySelector("#banner-message").textContent = banner.message;
  if (banner.login_image_url) document.querySelector("#register-promo-image").style.backgroundImage = `url("${banner.login_image_url}")`;
}).catch(() => {});

function formatApiError(detail) {
  if (Array.isArray(detail)) return detail.map((item) => `${(item.loc || []).filter((part) => part !== "body").join(" → ") || "Input"}: ${item.msg || "Invalid value"}`).join(" | ");
  if (detail && typeof detail === "object") return detail.message || JSON.stringify(detail);
  return detail || "Request failed";
}

async function request(path, options = {}) {
  const response = await fetch(path, { cache: "no-store", ...options, headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}`, ...(options.headers || {}) } });
  if (!response.ok) { const body = await response.json().catch(() => ({})); if (response.status === 401) logout(); throw new Error(formatApiError(body.detail)); }
  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}
function message(text) { success.textContent = text; setTimeout(() => success.textContent = "", 3000); }
function escapeHtml(value) { const node = document.createElement("span"); node.textContent = value ?? ""; return node.innerHTML; }
function formatAppDate(value) {
  if (!value) return "";
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|T00:00:00)/.exec(String(value).trim());
  if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();
  return `${day}/${month}/${year}`;
}
function formatAppDateTime(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();
  let hours = d.getHours();
  const minutes = String(d.getMinutes()).padStart(2, "0");
  const ampm = hours >= 12 ? "PM" : "AM";
  hours = hours % 12;
  hours = hours ? hours : 12;
  const strHours = String(hours).padStart(2, "0");
  return `${day}/${month}/${year}, ${strHours}:${minutes} ${ampm}`;
}
function formatReportDate(value) { return formatAppDate(value); }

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
          statusEl.textContent = "Browser geolocation is not supported on this device. Try locating from address.";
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
            statusEl.textContent = `Location unavailable (${err.message}). Try finding from address or opening Google Maps.`;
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
          statusEl.textContent = "Please enter a shop address first.";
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
        if (!list || !list.length) throw new Error("Could not find coordinates for this address. Try typing city/pincode or use current location.");
        setCoordinates(parseFloat(list[0].lat), parseFloat(list[0].lon), "Coordinates found for address");
      } catch (e) {
        if (statusEl) {
          statusEl.className = "geo-status-msg error";
          statusEl.textContent = e.message || "Failed to locate address. Try opening Google Maps.";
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
        statusEl.textContent = "Google Maps opened. Locate your shop, copy its link or coordinates, and paste below.";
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
          statusEl.textContent = "Interactive map tile service is loading or unavailable. You can use 'Detect location' or 'Open Google Maps'.";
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

function acceptSession(session, identifier = "") {
  requiresMpinSetup = Boolean(session.requires_mpin_setup);
  accessToken = session.access_token; shopId = session.shop_id; staffRole = session.role; staffBarberId = session.barber_id;
  sessionStorage.setItem("groomnizeStaffToken", accessToken); sessionStorage.setItem("groomnizeShopId", shopId || ""); sessionStorage.setItem("groomnizeStaffRole", staffRole); sessionStorage.setItem("groomnizeBarberId", staffBarberId || ""); sessionStorage.setItem("groomnizeLoginIdentifier", identifier);
  sessionStorage.setItem("groomnizeIsPlatformAdmin", session.is_platform_admin ? "true" : "false");
  if (session.is_platform_admin && !session.shop_id) {
    sessionStorage.setItem("groomnizeAdminToken", accessToken);
    location.replace("/admin");
    return;
  }
  const adminLink = document.querySelector("#staff-admin-link");
  if (adminLink) adminLink.classList.toggle("hidden", !session.is_platform_admin);
  const savedIdentifier = identifier || session.staff_email || session.identifier;
  if (savedIdentifier) {
    localStorage.setItem("groomnizeStaffIdentifier", savedIdentifier);
  }
  if (session.requires_mpin_setup && !session.must_change_password) { document.querySelector("#login-panel").classList.add("hidden"); document.querySelector("#staff-mpin-setup-panel").classList.remove("hidden"); return; }
  showBoard();
  if (session.must_change_password) { document.querySelector('[data-tab="settings"]').click(); document.querySelector("#password-notice").textContent = "Your administrator issued a temporary password. Change it now before continuing."; error.textContent = "Please change your temporary password."; }
}

function redirectToStaffRegistration(identifier, msg) {
  error.textContent = msg || "User is not authorized. Please register your shop.";
  document.querySelector("#login-panel")?.classList.add("hidden");
  document.querySelector("#registration-panel")?.classList.remove("hidden");
  document.querySelector("#tab-staff-register")?.classList.add("active");
  document.querySelector("#tab-staff-signin")?.classList.remove("active");
  if (identifier && identifier.includes("@")) {
    const regEmailEl = document.querySelector("#register-email");
    if (regEmailEl) regEmailEl.value = identifier;
  } else if (identifier) {
    const regPhoneEl = document.querySelector("#register-phone");
    if (regPhoneEl) regPhoneEl.value = identifier;
  }
  document.querySelector("#registration-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

document.querySelector("#login-form").addEventListener("submit", async (event) => {
  event.preventDefault(); error.textContent = ""; success.textContent = "";
  const button = event.submitter;
  try {
    button.disabled = true; button.textContent = "Signing in…";
    const identifier = document.querySelector("#email").value.trim();
    const response = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ identifier, email: identifier, password: document.querySelector("#password").value, device_id: staffDeviceId, device_name: navigator.userAgent.slice(0, 160) }) });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      const detail = formatApiError(body.detail);
      if (response.status === 404) {
        redirectToStaffRegistration(identifier, detail);
        return;
      }
      throw new Error(detail);
    }
    acceptSession(await response.json(), identifier);
  } catch (reason) { error.textContent = reason.message; }
  finally { button.disabled = false; button.textContent = "Sign in"; }
});

document.querySelector("#show-registration")?.addEventListener("click", () => {
  document.querySelector("#login-panel")?.classList.add("hidden");
  document.querySelector("#registration-panel")?.classList.remove("hidden");
  document.querySelector("#tab-staff-register")?.classList.add("active");
  document.querySelector("#tab-staff-signin")?.classList.remove("active");
  document.querySelector("#tab-staff-register")?.setAttribute("aria-selected", "true");
  document.querySelector("#tab-staff-signin")?.setAttribute("aria-selected", "false");
  error.textContent = "";
});
document.querySelector("#back-to-login")?.addEventListener("click", () => {
  document.querySelector("#registration-panel")?.classList.add("hidden");
  document.querySelector("#login-panel")?.classList.remove("hidden");
  document.querySelector("#tab-staff-signin")?.classList.add("active");
  document.querySelector("#tab-staff-register")?.classList.remove("active");
  document.querySelector("#tab-staff-signin")?.setAttribute("aria-selected", "true");
  document.querySelector("#tab-staff-register")?.setAttribute("aria-selected", "false");
  error.textContent = "";
});
function showStaffMpinLogin(identifier, name = null) {
  const mpinStep = document.querySelector("#staff-mpin-step");
  const passwordStep = document.querySelector("#staff-password-step");
  if (!mpinStep || !passwordStep) return;
  mpinStep.classList.remove("hidden");
  passwordStep.classList.add("hidden");
  const title = document.querySelector("#staff-mpin-title");
  if (title) {
    title.textContent = name ? `Welcome back, ${name}!` : "Sign in with MPIN";
  }
  const badge = document.querySelector("#staff-saved-email-badge");
  const banner = document.querySelector("#staff-saved-device-banner");
  if (badge && banner) {
    badge.textContent = identifier;
    banner.classList.remove("hidden");
  }
  const input = document.querySelector("#staff-fast-login-mpin");
  if (input) {
    input.value = "";
    setTimeout(() => input.focus(), 80);
  }
  error.textContent = "";
}

function showStaffPasswordLogin() {
  const mpinStep = document.querySelector("#staff-mpin-step");
  const passwordStep = document.querySelector("#staff-password-step");
  const otpStep = document.querySelector("#staff-otp-step");
  if (mpinStep) mpinStep.classList.add("hidden");
  if (otpStep) otpStep.classList.add("hidden");
  if (passwordStep) passwordStep.classList.remove("hidden");
  const savedIdentifier = localStorage.getItem("groomnizeStaffIdentifier");
  const emailInput = document.querySelector("#email");
  if (emailInput && savedIdentifier && !emailInput.value) {
    emailInput.value = savedIdentifier;
  }
  const passwordInput = document.querySelector("#password");
  if (passwordInput) setTimeout(() => passwordInput.focus(), 80);
  error.textContent = "";
}

async function checkReturningStaffDevice() {
  const savedIdentifier = localStorage.getItem("groomnizeStaffIdentifier");
  if (!savedIdentifier || !staffDeviceId) return;
  try {
    const check = await fetch("/api/auth/check-device", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: savedIdentifier, device_id: staffDeviceId })
    }).then((r) => r.json()).catch(() => ({}));

    if (check && check.mpin_login) {
      showStaffMpinLogin(check.identifier || savedIdentifier, check.name || null);
    }
  } catch (err) {
    console.warn("Staff device check error:", err);
  }
}

document.querySelector("#tab-staff-signin")?.addEventListener("click", () => {
  document.querySelector("#registration-panel")?.classList.add("hidden");
  document.querySelector("#login-panel")?.classList.remove("hidden");
  document.querySelector("#tab-staff-signin")?.classList.add("active");
  document.querySelector("#tab-staff-register")?.classList.remove("active");
  document.querySelector("#tab-staff-signin")?.setAttribute("aria-selected", "true");
  document.querySelector("#tab-staff-register")?.setAttribute("aria-selected", "false");
  error.textContent = "";
  checkReturningStaffDevice();
});
document.querySelector("#tab-staff-register")?.addEventListener("click", () => {
  document.querySelector("#login-panel")?.classList.add("hidden");
  document.querySelector("#registration-panel")?.classList.remove("hidden");
  document.querySelector("#tab-staff-register")?.classList.add("active");
  document.querySelector("#tab-staff-signin")?.classList.remove("active");
  document.querySelector("#tab-staff-register")?.setAttribute("aria-selected", "true");
  document.querySelector("#tab-staff-signin")?.setAttribute("aria-selected", "false");
  error.textContent = "";
});
if (!accessToken && new URLSearchParams(location.search).get("auth") === "signup") document.querySelector("#show-registration").click();
document.querySelector("#show-forgot-password").addEventListener("click", () => { document.querySelector("#login-panel").classList.add("hidden"); document.querySelector("#forgot-password-panel").classList.remove("hidden"); });
document.querySelectorAll(".back-to-login").forEach((button) => button.addEventListener("click", () => {
  document.querySelector("#forgot-password-panel").classList.add("hidden");
  document.querySelector("#staff-mpin-login-panel").classList.add("hidden");
  document.querySelector("#login-panel").classList.remove("hidden");
  showStaffPasswordLogin();
}));

document.querySelector("#staff-fast-mpin-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  error.textContent = "";
  const submitBtn = document.querySelector("#staff-fast-mpin-submit");
  const mpinInput = document.querySelector("#staff-fast-login-mpin");
  const mpin = mpinInput?.value.trim() || "";
  const identifier = localStorage.getItem("groomnizeStaffIdentifier") || document.querySelector("#staff-saved-email-badge")?.textContent.trim() || document.querySelector("#email")?.value.trim();

  if (!identifier) {
    error.textContent = "Identifier missing. Please sign in with password.";
    showStaffPasswordLogin();
    return;
  }
  if (mpin.length !== 6) {
    error.textContent = "Please enter your 6-digit MPIN.";
    return;
  }

  try {
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "Signing in…"; }
    const response = await fetch("/api/auth/login-mpin", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        identifier,
        mpin,
        device_id: staffDeviceId,
        device_name: navigator.userAgent.slice(0, 160)
      })
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(formatApiError(body.detail));
    acceptSession(body, identifier);
  } catch (reason) {
    error.textContent = reason.message;
    if (mpinInput) {
      mpinInput.value = "";
      mpinInput.focus();
    }
  } finally {
    if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "Sign in →"; }
  }
});

document.querySelector("#staff-switch-account-btn")?.addEventListener("click", () => {
  localStorage.removeItem("groomnizeStaffIdentifier");
  const emailInput = document.querySelector("#email");
  if (emailInput) emailInput.value = "";
  const mpinStep = document.querySelector("#staff-mpin-step");
  const passwordStep = document.querySelector("#staff-password-step");
  if (mpinStep) mpinStep.classList.add("hidden");
  if (passwordStep) passwordStep.classList.remove("hidden");
  if (emailInput) setTimeout(() => emailInput.focus(), 50);
  error.textContent = "";
});
document.querySelectorAll(".back-to-password-login").forEach((btn) => btn.addEventListener("click", showStaffPasswordLogin));
document.querySelector("#staff-fast-forgot-password")?.addEventListener("click", () => {
  const identifier = localStorage.getItem("groomnizeStaffIdentifier") || document.querySelector("#staff-saved-email-badge")?.textContent.trim();
  document.querySelector("#login-panel").classList.add("hidden");
  document.querySelector("#forgot-password-panel").classList.remove("hidden");
  if (identifier) document.querySelector("#forgot-identifier").value = identifier;
});
document.querySelector("#staff-fast-forgot-mpin")?.addEventListener("click", () => {
  const identifier = localStorage.getItem("groomnizeStaffIdentifier") || document.querySelector("#staff-saved-email-badge")?.textContent.trim();
  document.querySelector("#login-panel").classList.add("hidden");
  document.querySelector("#forgot-password-panel").classList.remove("hidden");
  if (identifier) document.querySelector("#forgot-identifier").value = identifier;
});

async function sendStaffOtp(identifier) {
  error.textContent = "";
  const resp = await fetch("/api/auth/request-otp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: identifier.trim() }),
  });
  const body = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const detail = formatApiError(body.detail);
    if (resp.status === 404) {
      redirectToStaffRegistration(identifier, detail);
      return;
    }
    throw new Error(detail);
  }
  const verifyForm = document.querySelector("#staff-otp-verify-form");
  const statusEl = document.querySelector("#staff-otp-status");
  const devEl = document.querySelector("#staff-otp-dev-helper");
  const otpInput = document.querySelector("#staff-otp-code");
  verifyForm?.classList.remove("hidden");
  if (statusEl) statusEl.textContent = body.message || "OTP sent. Valid for 5 minutes.";
  if (devEl && body.development_otp) {
    devEl.textContent = `Development OTP code: ${body.development_otp}`;
    devEl.classList.remove("hidden");
    if (otpInput) otpInput.value = body.development_otp;
  } else {
    devEl?.classList.add("hidden");
  }
  otpInput?.focus();
}

function openStaffEmailOtpStep() {
  const savedId = localStorage.getItem("groomnizeStaffIdentifier") || document.querySelector("#staff-saved-email-badge")?.textContent.trim() || document.querySelector("#email")?.value.trim() || "";
  document.querySelector("#staff-mpin-step")?.classList.add("hidden");
  document.querySelector("#staff-password-step")?.classList.add("hidden");
  document.querySelector("#staff-otp-step")?.classList.remove("hidden");
  const idInput = document.querySelector("#staff-otp-identifier");
  if (idInput) idInput.value = savedId;
  error.textContent = "";
  if (savedId) {
    sendStaffOtp(savedId).catch((r) => { error.textContent = r.message; });
  } else {
    idInput?.focus();
  }
}

document.querySelector("#staff-signin-email-otp-btn")?.addEventListener("click", openStaffEmailOtpStep);
document.querySelector("#staff-pw-email-otp-btn")?.addEventListener("click", openStaffEmailOtpStep);
document.querySelector("#staff-otp-request-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await sendStaffOtp(document.querySelector("#staff-otp-identifier").value);
  } catch (r) { error.textContent = r.message; }
});
document.querySelector("#staff-resend-otp-btn")?.addEventListener("click", async () => {
  try {
    await sendStaffOtp(document.querySelector("#staff-otp-identifier").value);
  } catch (r) { error.textContent = r.message; }
});
document.querySelector("#staff-otp-verify-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  error.textContent = "";
  const identifier = document.querySelector("#staff-otp-identifier").value.trim();
  const otp = document.querySelector("#staff-otp-code").value.trim();
  try {
    const resp = await fetch("/api/auth/verify-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        identifier,
        otp,
        device_id: staffDeviceId,
        device_name: navigator.userAgent.slice(0, 160),
      }),
    });
    const body = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(formatApiError(body.detail));
    acceptSession(body, identifier);
  } catch (r) { error.textContent = r.message; }
});

document.querySelector("#show-mpin-login").addEventListener("click", async () => {
  const typedId = document.querySelector("#email")?.value.trim() || localStorage.getItem("groomnizeStaffIdentifier");
  if (typedId) {
    try {
      const check = await fetch("/api/auth/check-device", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: typedId, device_id: staffDeviceId })
      }).then((r) => r.json()).catch(() => ({}));
      if (check && check.mpin_login) {
        showStaffMpinLogin(typedId, check.name || null);
        return;
      }
    } catch (_) {}
  }
  document.querySelector("#staff-mpin-identifier").value = typedId || "";
  document.querySelector("#login-panel").classList.add("hidden");
  document.querySelector("#staff-mpin-login-panel").classList.remove("hidden");
});
document.querySelector("#staff-forgot-mpin").addEventListener("click", () => { document.querySelector("#staff-mpin-login-panel").classList.add("hidden"); document.querySelector("#forgot-password-panel").classList.remove("hidden"); document.querySelector("#forgot-identifier").value = document.querySelector("#staff-mpin-identifier").value; });
document.querySelector("#staff-mpin-login-form").addEventListener("submit", async (event) => { event.preventDefault(); error.textContent = ""; const identifier = document.querySelector("#staff-mpin-identifier").value.trim(); try { const response = await fetch("/api/auth/login-mpin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ identifier, mpin: document.querySelector("#staff-login-mpin").value, device_id: staffDeviceId, device_name: navigator.userAgent.slice(0, 160) }) }); const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(formatApiError(body.detail)); document.querySelector("#staff-mpin-login-panel").classList.add("hidden"); acceptSession(body, identifier); } catch (reason) { error.textContent = reason.message; } });
document.querySelector("#staff-mpin-setup-form").addEventListener("submit", async (event) => { event.preventDefault(); error.textContent = ""; const mpin = document.querySelector("#staff-new-mpin").value, confirm = document.querySelector("#staff-confirm-mpin").value; try { const response = await request("/api/auth/set-mpin", { method: "POST", body: JSON.stringify({ mpin, confirm_mpin: confirm, device_id: staffDeviceId, device_name: navigator.userAgent.slice(0, 160) }) }); document.querySelector("#staff-mpin-setup-panel").classList.add("hidden"); message(response.message); showBoard(); } catch (reason) { error.textContent = reason.message; } });

async function requestPasswordReset(identifier, resultElement) {
  const response = await fetch("/api/auth/forgot-password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ identifier }) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(formatApiError(body.detail));
  resultElement.replaceChildren(document.createTextNode(body.message));
  if (body.development_reset_url) { const link = document.createElement("a"); link.href = body.development_reset_url; link.textContent = " Open local reset link"; resultElement.append(link); }
}

document.querySelector("#forgot-password-form").addEventListener("submit", async (event) => { event.preventDefault(); error.textContent = ""; try { await requestPasswordReset(document.querySelector("#forgot-identifier").value.trim(), document.querySelector("#forgot-result")); } catch (reason) { error.textContent = reason.message; } });
document.querySelector("#settings-forgot-form").addEventListener("submit", async (event) => { event.preventDefault(); error.textContent = ""; try { await requestPasswordReset(document.querySelector("#settings-forgot-identifier").value.trim(), document.querySelector("#settings-forgot-result")); } catch (reason) { error.textContent = reason.message; } });
document.querySelector("#reset-password-form").addEventListener("submit", async (event) => {
  event.preventDefault(); error.textContent = ""; const newPassword = document.querySelector("#reset-new-password").value;
  if (newPassword !== document.querySelector("#reset-confirm-password").value) { error.textContent = "New password and confirmation do not match."; return; }
  try { const response = await fetch("/api/auth/reset-password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: new URLSearchParams(location.search).get("reset_token"), new_password: newPassword }) }); const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(formatApiError(body.detail)); history.replaceState({}, "", "/staff"); document.querySelector("#reset-password-panel").classList.add("hidden"); document.querySelector("#login-panel").classList.remove("hidden"); success.textContent = body.message; } catch (reason) { error.textContent = reason.message; }
});
document.querySelector("#registration-form").addEventListener("submit", async (event) => {
  event.preventDefault(); error.textContent = ""; const button = event.submitter;
  const regPhone = document.querySelector("#register-phone").value.trim();
  const regEmail = document.querySelector("#register-email").value.trim().toLowerCase();
  const regAadhaar = document.querySelector("#register-aadhaar")?.value.trim() || "";
  const regPan = (document.querySelector("#register-pan")?.value.trim() || "").toUpperCase();
  const kycFile = document.querySelector("#register-kyc-doc")?.files?.[0];
  if (!/^[0-9]{12}$/.test(regAadhaar)) {
    error.textContent = "Please enter a valid 12-digit Aadhaar card number.";
    return;
  }
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(regPan)) {
    error.textContent = "Please enter a valid 10-character PAN card number (e.g. ABCDE1234F).";
    return;
  }
  if (!kycFile) {
    error.textContent = "Please upload a photo of your Aadhaar card or PAN card.";
    return;
  }
  if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(regEmail)) {
    error.textContent = "Please enter a valid email address (e.g. owner@example.com).";
    return;
  }
  if (regPhone && !/^(?:\+?91[\s-]?)?[6-9]\d{9}$|^\+[1-9]\d{9,14}$/.test(regPhone)) {
    error.textContent = "Please enter a valid 10-digit mobile number (starting with 6-9) or +country code.";
    return;
  }
  try {
    button.disabled = true; button.textContent = "Creating shop…";
    const kycFd = new FormData();
    kycFd.append("document", kycFile);
    const kycResp = await fetch("/api/auth/upload-kyc-doc", { method: "POST", body: kycFd });
    const kycBody = await kycResp.json().catch(() => ({}));
    if (!kycResp.ok) throw new Error(formatApiError(kycBody.detail));
    const latitude = document.querySelector("#register-latitude").value, longitude = document.querySelector("#register-longitude").value;
    const genderType = document.querySelector("#register-gender-type")?.value || "unisex";
    const response = await fetch("/api/auth/register-shop", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: document.querySelector("#register-shop-name").value.trim(), phone: document.querySelector("#register-phone").value.trim() || null, gst_number: document.querySelector("#register-gst").value.trim().toUpperCase() || null, aadhaar_number: regAadhaar, pan_number: regPan, kyc_document_url: kycBody.kyc_document_url, address: document.querySelector("#register-address").value.trim(), latitude: latitude ? Number(latitude) : null, longitude: longitude ? Number(longitude) : null, gender_type: genderType, owner_name: document.querySelector("#register-owner-name").value.trim(), owner_email: document.querySelector("#register-email").value.trim().toLowerCase(), owner_password: document.querySelector("#register-password").value, terms_accepted: document.querySelector("#register-terms").checked }) });
    const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(formatApiError(body.detail));
    document.querySelector("#registration-panel").classList.add("hidden");
    if (body.requires_approval || body.approval_status === "pending") {
      message("Shop registration submitted successfully! Your account is pending administrator verification. Once approved by the admin, you can sign in with your email & password.");
      document.querySelector("#login-panel").classList.remove("hidden");
      document.querySelector("#tab-staff-signin")?.classList.add("active");
      document.querySelector("#tab-staff-register")?.classList.remove("active");
      success.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    message("Shop created successfully"); acceptSession(body, document.querySelector("#register-email").value.trim().toLowerCase());
  } catch (reason) { error.textContent = reason.message; }
  finally { button.disabled = false; button.textContent = "Create shop and sign in"; }
});

function resetDashboardTabs() {
  resetWalkinForm();
  document.querySelectorAll(".tab-section").forEach((section) => {
    section.classList.toggle("hidden", section.id !== "tab-queue");
  });
  document.querySelectorAll(".dashboard-nav [data-tab]").forEach((item) => {
    item.classList.toggle("active", item.dataset.tab === "queue");
  });
  const accountNav = document.querySelector("#account-management-nav");
  if (accountNav) {
    accountNav.classList.add("hidden");
    accountNav.querySelectorAll("[data-tab]").forEach((item) => item.classList.remove("active"));
  }
  document.querySelector("#barber-profile-panel")?.classList.add("hidden");
  document.querySelector("#barber-invitations-panel")?.classList.add("hidden");
  activeBarberProfileId = null;
  activeBarberProfile = null;
}

function logout() {
  sessionStorage.clear();
  accessToken = null;
  resetDashboardTabs();
  document.querySelector("#login-panel").classList.remove("hidden");
  document.querySelector("#dashboard").classList.add("hidden");
  document.querySelector("#staff-banner")?.classList.remove("hidden");
  document.querySelector("#staff-auth-tabs-wrap")?.classList.remove("hidden");
  if (socket) socket.close();
  checkReturningStaffDevice();
}

async function showBoard() {
  document.querySelector("#login-panel").classList.add("hidden");
  document.querySelector("#registration-panel").classList.add("hidden");
  document.querySelector("#staff-banner")?.classList.add("hidden");
  document.querySelector("#staff-auth-tabs-wrap")?.classList.add("hidden");
  document.querySelector("#dashboard").classList.remove("hidden");
  resetDashboardTabs();
  document.querySelector("#settings-forgot-identifier").value = sessionStorage.getItem("groomnizeLoginIdentifier") || "";
  document.querySelector("#pause-queue").classList.toggle("hidden", staffRole === "barber");
  document.querySelectorAll(".manager-only").forEach((item) => item.classList.toggle("hidden", !["owner", "manager"].includes(staffRole)));
  try { await refreshAll(); connectRealtime(); }
  catch (reason) { error.textContent = reason.message || "Dashboard data could not be loaded. Refresh the page and sign in again."; }
}

let activeRefreshPromise = null;
async function refreshAll() {
  if (!shopId) return;
  if (activeRefreshPromise) return activeRefreshPromise;
  activeRefreshPromise = (async () => {
    const sDate = document.querySelector("#analytics-start-date");
    const eDate = document.querySelector("#analytics-end-date");
    if (sDate && !sDate.value) sDate.value = localToday;
    if (eDate && !eDate.value) eDate.value = localToday;
    const analyticsRange = new URLSearchParams({
      start_date: dateInputIso(document.querySelector("#analytics-start-date").value),
      end_date: dateInputIso(document.querySelector("#analytics-end-date").value),
    });
    const [shopData, analyticsData, barbersData, staffData, queueEntries, appointmentItems, teamInvites] = await Promise.all([
      fetch(`/api/shops/${shopId}`).then((r) => r.json()),
      request(`/api/shops/${shopId}/analytics?${analyticsRange}`),
      request(`/api/staff/shops/${shopId}/barbers`).catch(() => null),
      request(`/api/shops/${shopId}/staff`).catch(() => []),
      request(`/api/shops/${shopId}/queue`),
      request(`/api/shops/${shopId}/appointments`),
      request(`/api/shops/${shopId}/team-invitations`).catch(() => null),
    ]);
    shop = shopData;
    analytics = analyticsData;
    allShopBarbers = barbersData || shop.barbers || [];
    allShopStaff = staffData || [];
    document.querySelector("#pause-queue").textContent = shop.queue_paused ? "Resume new joins" : "Pause new joins";
    const walkInButton = document.querySelector("#staff-queue-submit");
    walkInButton.disabled = shop.queue_paused;
    walkInButton.textContent = shop.queue_paused ? "New joins are paused" : "Add to live queue";
    document.querySelector("#shop-qr").src = `/api/shops/${shopId}/qr`;
    document.querySelector("#download-qr").href = `/api/shops/${shopId}/qr`;
    fillShopForm(); renderServices(); renderPackages(); fillPackageFormHelpers(); renderBarbers(); fillStaffBarberSelect();
    document.querySelector("#queue-nav-count").textContent = queueEntries.filter((entry) => ["waiting", "serving"].includes(entry.status)).length;
    document.querySelector("#appointment-nav-count").textContent = appointmentItems.length;
    renderQueue(queueEntries);
    renderAppointments(appointmentItems);
    renderRangeAnalytics(analytics);
    renderStaff(allShopStaff);
    if (teamInvites) renderTeamInvitations(teamInvites);
    await Promise.all([
      staffRole === "barber" ? loadBarberInvitations().catch(() => {}) : Promise.resolve(),
      loadOffersAndCampaigns().catch(() => {}),
    ]);
  })();
  try {
    await activeRefreshPromise;
  } finally {
    activeRefreshPromise = null;
  }
}

async function loadBarberInvitations() { const panel = document.querySelector("#barber-invitations-panel"), list = document.querySelector("#barber-invitations-list"); panel.classList.remove("hidden"); const items = await request("/api/my-barber/invitations"); list.innerHTML = items.length ? items.map((item) => `<article class="mini-card"><strong>${escapeHtml(item.shop_name)}</strong><span>${item.status}</span>${item.message ? `<p>${escapeHtml(item.message)}</p>` : ""}${item.status === "pending" ? `<div class="actions"><button data-invite-action="approve" data-invite-id="${item.id}">Approve</button><button data-invite-action="reject" data-invite-id="${item.id}" class="ghost">Reject</button></div>` : ""}</article>`).join("") : '<p class="muted">No shop invitations.</p>'; list.querySelectorAll("[data-invite-action]").forEach((button) => button.onclick = async () => { try { await request(`/api/barber-invitations/${button.dataset.inviteId}/action`, {method:"POST",body:JSON.stringify({action:button.dataset.inviteAction})}); message(`Invitation ${button.dataset.inviteAction}d`); await loadBarberInvitations(); } catch (reason) { error.textContent = reason.message; } }); }

function renderAppointments(items) {
  const list = document.querySelector("#appointment-list");
  if (!items.length) { list.innerHTML = '<div class="panel empty">No appointments booked.</div>'; return; }
  list.innerHTML = items.map((item) => {
    const terminal = ["completed", "cancelled", "no_show"].includes(item.status);
    const actions = terminal ? "" : `<button data-appointment="${item.id}" data-appointment-status="cancelled" class="ghost">Cancel appointment</button>`;
    const posLabel = item.status === "queued" ? "PRIORITY · Live queue" : item.status;
    return `<article class="queue-item appointment-item"><div class="token">${escapeHtml(item.token)}</div><div class="customer"><strong>${escapeHtml(item.customer_name)}</strong><span>${escapeHtml(item.service_name)} · ${formatAppDateTime(item.scheduled_at)}</span></div><div class="position">${posLabel}</div><div class="actions">${actions}</div></article>`;
  }).join("");
  list.querySelectorAll("[data-appointment]").forEach((button) => button.addEventListener("click", async () => {
    try {
      await request(`/api/appointments/${button.dataset.appointment}`, { method: "PATCH", body: JSON.stringify({ status: button.dataset.appointmentStatus }) });
      message(button.dataset.appointmentStatus === "cancelled" ? "Appointment cancelled" : "Appointment updated");
      await refreshAll();
    } catch (reason) { error.textContent = reason.message; }
  }));
}

function renderRangeAnalytics(data) {
  const barberCards = (data.barbers || []).map((barber) => `<article class="mini-card"><span>Barber</span><strong>${escapeHtml(barber.barber_name)}</strong><small>${barber.waiting} waiting &middot; ${barber.serving} serving</small><span>${barber.completed_services} completed &middot; ${barber.appointments} appointments &middot; ${barber.cancelled_appointments || 0} cancelled</span><span>&#9733; ${barber.average_rating || 0} &middot; ${barber.review_count || 0} reviews</span><span>&#8377;${barber.estimated_revenue_rupees} revenue</span></article>`).join("");
  const dailyCards = (data.daily_revenue || []).map((day) => `<article class="mini-card"><span>${formatReportDate(day.date)}</span><strong>&#8377;${day.total_revenue_rupees}</strong>${day.barbers.map((barber) => `<small>${escapeHtml(barber.barber_name)}: &#8377;${barber.revenue_rupees}</small>`).join("")}</article>`).join("");
  const dailySection = dailyCards || '<article class="mini-card"><span>Daily revenue</span><strong>&#8377;0</strong><small>No completed services in this date range.</small></article>';
  document.querySelector("#analytics-grid").innerHTML = `<article class="mini-card"><span>Revenue</span><strong>&#8377;${data.estimated_revenue_rupees}</strong></article><article class="mini-card"><span>Completed services</span><strong>${data.completed_services}</strong></article><article class="mini-card"><span>Appointments</span><strong>${data.appointments || 0}</strong></article><article class="mini-card"><span>Cancelled appointments</span><strong>${data.cancelled_appointments || 0}</strong></article><article class="mini-card"><span>Queue entries</span><strong>${data.total_queue_entries || 0}</strong></article>${barberCards}<div class="analytics-daily"><h2>Daily revenue &middot; ${formatReportDate(data.range_start)} to ${formatReportDate(data.range_end)}</h2><div class="management-grid">${dailySection}</div></div>`;
}

function updateStaffServicesSummary() {
  const checked = [...document.querySelectorAll('#staff-service-options input[name="staff_service"]:checked, #staff-queue-services-list input[name="staff_service"]:checked')];
  const summaryBar = document.querySelector("#staff-services-summary-bar");
  const toggleSpan = document.querySelector("#staff-service-toggle span");
  if (!summaryBar) return;
  if (checked.length === 0) {
    summaryBar.classList.add("hidden");
    if (toggleSpan) toggleSpan.textContent = "Choose services / packages";
    return;
  }
  const names = checked.map((input) => input.dataset.name).join(", ");
  const totalDuration = checked.reduce((acc, input) => acc + Number(input.dataset.duration || 0), 0);
  const totalPrice = checked.reduce((acc, input) => acc + Number(input.dataset.price || 0), 0);
  if (toggleSpan) toggleSpan.textContent = `${names} · ${totalDuration} min · ₹${totalPrice}`;
  document.querySelector("#staff-summary-names").textContent = names;
  document.querySelector("#staff-summary-duration").textContent = `${totalDuration} min`;
  document.querySelector("#staff-summary-price").textContent = `₹${totalPrice}`;
  summaryBar.classList.remove("hidden");
}

function fillStaffBarberSelect() {
  const staffBarberEl = document.querySelector("#staff-barber");
  if (staffBarberEl) staffBarberEl.innerHTML = `<option value="">Not applicable</option>${shop.barbers.map((item) => `<option value="${item.id}">${escapeHtml(item.name)}</option>`).join("")}`;
  const servicesList = document.querySelector("#staff-service-options") || document.querySelector("#staff-queue-services-list");
  if (servicesList) {
    const svcHtml = (shop.services || []).map((item) => `
      <label class="service-checkbox-item staff-service-option">
        <input type="checkbox" name="staff_service" value="${item.id}" data-kind="service" data-name="${escapeHtml(item.name)}" data-duration="${item.duration_minutes}" data-price="${item.price_rupees}" />
        <span class="service-option-name">${escapeHtml(item.name)}</span>
        <span class="service-option-badge">${item.duration_minutes} min · ₹${item.price_rupees}</span>
      </label>
    `).join("");
    const pkgHtml = (shop.packages && shop.packages.length)
      ? `<div style="padding:6px 10px 2px;font-size:0.75rem;font-weight:800;color:#0f3d32;text-transform:uppercase;border-top:1px solid #e5e7eb;margin-top:4px;">Packages</div>` +
        shop.packages.map((pkg) => `
          <label class="service-checkbox-item staff-service-option">
            <input type="checkbox" name="staff_service" value="${pkg.id}" data-kind="package" data-name="📦 ${escapeHtml(pkg.name)}" data-duration="${pkg.total_duration_minutes}" data-price="${pkg.offer_price_rupees}" />
            <span class="service-option-name">📦 ${escapeHtml(pkg.name)}</span>
            <span class="service-option-badge">${pkg.total_duration_minutes} min · ₹${pkg.offer_price_rupees}</span>
          </label>
        `).join("")
      : "";
    servicesList.innerHTML = (svcHtml || pkgHtml)
      ? `${svcHtml}${pkgHtml}`
      : '<p class="muted">No services or packages available (add one first).</p>';
    servicesList.querySelectorAll('input[name="staff_service"]').forEach((input) => {
      input.addEventListener("change", updateStaffServicesSummary);
    });
    updateStaffServicesSummary();
  }
  const queueBarbers = staffRole === "barber" ? shop.barbers.filter((item) => item.id === staffBarberId) : shop.barbers;
  const queueBarberSelect = document.querySelector("#staff-queue-barber");
  if (queueBarberSelect) {
    queueBarberSelect.innerHTML = `${staffRole === "barber" ? "" : '<option value="">Any available barber</option>'}${queueBarbers.map((item) => `<option value="${item.id}">${escapeHtml(item.name)}</option>`).join("")}`;
    queueBarberSelect.disabled = staffRole === "barber";
  }
}

function resetWalkinForm() {
  const form = document.querySelector("#staff-queue-form");
  if (form) form.reset();
  const toggle = document.querySelector("#staff-service-toggle");
  if (toggle) {
    toggle.setAttribute("aria-expanded", "false");
    const span = toggle.querySelector("span");
    if (span) span.textContent = "Choose services";
  }
  const opts = document.querySelector("#staff-service-options");
  if (opts) opts.classList.add("hidden");
  const summaryBar = document.querySelector("#staff-services-summary-bar");
  if (summaryBar) summaryBar.classList.add("hidden");
  const result = document.querySelector("#staff-queue-result");
  if (result) result.textContent = "";
}

const staffServiceToggle = document.querySelector("#staff-service-toggle");
const staffServiceOptions = document.querySelector("#staff-service-options");
if (staffServiceToggle && staffServiceOptions) {
  staffServiceToggle.addEventListener("click", (e) => {
    e.stopPropagation();
    const isHidden = staffServiceOptions.classList.contains("hidden");
    staffServiceOptions.classList.toggle("hidden", !isHidden);
    staffServiceToggle.setAttribute("aria-expanded", String(isHidden));
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest("#staff-service-picker")) {
      staffServiceOptions.classList.add("hidden");
      staffServiceToggle.setAttribute("aria-expanded", "false");
    }
  });
}

function fillShopForm() {
  document.querySelector("#shop-profile-name").value = shop.name;
  const genderEl = document.querySelector("#shop-profile-gender-type");
  if (genderEl) genderEl.value = shop.gender_type || "unisex";
  document.querySelector("#shop-phone").value = shop.phone || "";
  document.querySelector("#shop-gst").value = shop.gst_number || ""; document.querySelector("#shop-profile-address").value = shop.address;
  const latEl = document.querySelector("#shop-profile-latitude");
  if (latEl) latEl.value = (shop.latitude !== null && shop.latitude !== undefined) ? shop.latitude : "";
  const lngEl = document.querySelector("#shop-profile-longitude");
  if (lngEl) lngEl.value = (shop.longitude !== null && shop.longitude !== undefined) ? shop.longitude : "";
  document.querySelector("#opens-at").value = shop.opens_at; document.querySelector("#closes-at").value = shop.closes_at; document.querySelector("#shop-timezone").value = shop.timezone;
  const preview = document.querySelector("#shop-photo-preview");
  preview.classList.toggle("hidden", !shop.photo_url);
  if (shop.photo_url) preview.src = shop.photo_url;
  const photoSubmit = document.querySelector("#shop-photo-submit");
  if (photoSubmit) photoSubmit.textContent = shop.photo_url ? "Change shop photo" : "Upload shop photo";
  const removePhotoBtn = document.querySelector("#remove-shop-photo");
  if (removePhotoBtn) removePhotoBtn.classList.toggle("hidden", !shop.photo_url);
}

function formatEstimatedTurnTime(entry) {
  if (!entry || entry.status !== "waiting") return "";
  const waitMins = Number(entry.estimated_wait_minutes || 0);
  const baseMs = entry.calculated_at ? Date.parse(entry.calculated_at) : Date.now();
  const turnDate = new Date((Number.isFinite(baseMs) ? baseMs : Date.now()) + waitMins * 60000);
  const timeStr = turnDate.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return waitMins <= 0 ? `Now (${timeStr})` : `Turn ~${timeStr}`;
}

function renderQueue(entries) {
  const list = document.querySelector("#queue-list"); list.replaceChildren();
  if (!entries.length) { list.innerHTML = '<div class="panel empty">No customer is currently waiting.</div>'; return; }
  entries.forEach((entry) => {
    const card = document.createElement("article"); card.className = `queue-item ${entry.status}`;
    const availableBarbers = staffRole === "barber" ? shop.barbers.filter((barber) => barber.id === staffBarberId) : shop.barbers;
    const options = availableBarbers.map((barber) => `<option value="${barber.id}" ${entry.barber_id === barber.id || (staffRole === "barber" && barber.id === staffBarberId) ? "selected" : ""}>${escapeHtml(barber.name)}</option>`).join("");
    const selectedServiceIds = new Set(entry.service_ids || (entry.service_id ? [entry.service_id] : []));
    const serviceOptions = shop.services.map((service) => `<label><input type="checkbox" value="${service.id}" ${selectedServiceIds.has(service.id) ? "checked" : ""} ${staffRole === "barber" || entry.source === "appointment" ? "disabled" : ""} /><span>${escapeHtml(service.name)} <small>₹${service.price_rupees}</small></span></label>`).join("");
    const actions = entry.status === "waiting" ? `<button data-action="start">${staffRole === "barber" ? "Claim & start" : "Start"}</button>${staffRole === "barber" ? "" : '<button data-action="skip" class="secondary">Skip</button>'}` : entry.status === "serving" ? '<button data-action="complete">Mark done</button>' : '<button data-action="restore" class="secondary">Restore to queue</button>';
    const fitsGapBadge = (entry.status === "waiting" && entry.source !== "appointment" && Number(entry.estimated_wait_minutes) === 0) ? '<span class="gap-fit-badge" title="Service fits in open gap before next appointment">⚡ Fits open chair gap</span>' : "";
    const turnTime = formatEstimatedTurnTime(entry);
    const turnBadge = turnTime
      ? `<span class="queue-turn-time" style="display:inline-block;margin-top:2px;font-size:0.82rem;font-weight:700;color:#0f3d32;background:#eef7ed;border:1px solid #c8e6d2;padding:3px 9px;border-radius:999px;width:fit-content;">🕒 ${Number(entry.estimated_wait_minutes) > 0 ? `~${entry.estimated_wait_minutes} min · ` : ""}${turnTime}</span>`
      : "";
    const position = entry.status === "serving"
      ? "In chair"
      : entry.availability_message
        ? `${entry.availability_message}${turnTime ? ` · ${turnTime}` : ""}`
        : `${entry.people_ahead} ${entry.ahead_label || "people ahead"} · ~${entry.estimated_wait_minutes} min${turnTime ? ` · ${turnTime}` : ""}`;
    card.innerHTML = `<div class="token">${entry.token}</div><div class="customer"><strong>${escapeHtml(entry.customer_name)}</strong><span>${escapeHtml(entry.service_name)} · ${entry.source === "appointment" ? "PRIORITY APPOINTMENT" : entry.source.replace("_", " ")}${fitsGapBadge}</span>${turnBadge}${entry.email ? `<small>${escapeHtml(entry.email)}</small>` : ""}<div class="queue-assignment-controls"><div class="queue-assignment-control"><span class="control-caption">Choose services</span><details class="queue-service-picker"><summary>Select services</summary><div class="queue-service-checks">${serviceOptions}</div></details></div><div class="queue-assignment-control"><span class="control-caption">Assign barber</span><select class="barber-select" ${staffRole === "barber" ? "disabled" : ""}><option value="">Assign barber</option>${options}</select></div></div><p class="queue-card-error error" aria-live="polite"></p></div><div class="position">${position}</div><div class="actions">${actions}${staffRole === "barber" ? "" : '<button data-action="cancel" class="ghost">Cancel</button>'}</div>`;
    card.querySelectorAll("button").forEach((button) => button.addEventListener("click", () => queueAction(entry.id, button.dataset.action, card.querySelector(".barber-select").value, [...card.querySelectorAll(".queue-service-checks input:checked")].map((input) => Number(input.value)), card))); list.append(card);
  });
}

function calcOfferPrice(sellPrice, dtype, dval) {
  const sell = Math.max(0, Number(sellPrice) || 0);
  const val = Math.max(0, Number(dval) || 0);
  if (dtype === "percent") {
    const pct = Math.min(100, val);
    return Math.max(0, sell - Math.round((sell * pct) / 100));
  }
  if (dtype === "flat") {
    return Math.max(0, sell - Math.min(sell, val));
  }
  return sell;
}

function renderServices() {
  const list = document.querySelector("#service-list");
  if (!shop.services || !shop.services.length) {
    list.innerHTML = '<div class="panel empty">No services added yet. Add a service above.</div>';
    return;
  }
  list.innerHTML = shop.services.map((service) => {
    const sell = service.sell_price_rupees ?? service.price_rupees;
    const hasDisc = service.discount_type && service.discount_type !== "none" && Number(service.discount_value) > 0 && sell > service.price_rupees;
    const discLabel = service.discount_type === "percent" ? `${service.discount_value}% OFF` : `₹${service.discount_value} OFF`;
    const priceHtml = hasDisc
      ? `<s>₹${sell}</s> <strong>₹${service.price_rupees}</strong> <small style="color:#166534;font-weight:700;">(${discLabel})</small>`
      : `₹${service.price_rupees}`;
    return `<article class="mini-card"><strong>${escapeHtml(service.name)}</strong><span>${service.duration_minutes} min · ${priceHtml}</span><div class="actions"><button data-service="${service.id}" class="secondary">Edit</button><button data-delete-service="${service.id}" class="ghost">Delete</button></div></article>`;
  }).join("");
  list.querySelectorAll("[data-service]").forEach((button) => button.addEventListener("click", () => editService(Number(button.dataset.service))));
  list.querySelectorAll("[data-delete-service]").forEach((button) => button.addEventListener("click", () => deleteService(Number(button.dataset.deleteService))));
}

const DEFAULT_PACKAGE_TEMPLATES = [
  {
    key: "preset:groom_combo",
    name: "Groom Complete Combo",
    day_before_label: "1 Day Before",
    items: [
      { name: "Classic haircut", duration_minutes: 25, sell_price_rupees: 250 },
      { name: "Beard trim", duration_minutes: 15, sell_price_rupees: 150 },
      { name: "Head massage", duration_minutes: 20, sell_price_rupees: 200 },
    ],
    discount_type: "percent",
    discount_value: 10,
  },
  {
    key: "preset:wedding_glow",
    name: "Pre-Wedding Grooming Package",
    day_before_label: "2 Days Before",
    items: [
      { name: "Hair + beard", duration_minutes: 40, sell_price_rupees: 350 },
      { name: "Facial & Cleanup", duration_minutes: 45, sell_price_rupees: 650 },
    ],
    discount_type: "percent",
    discount_value: 15,
  },
  {
    key: "preset:relax_spa",
    name: "Relaxation Hair Spa",
    day_before_label: "Same Day",
    items: [
      { name: "Classic haircut", duration_minutes: 25, sell_price_rupees: 250 },
      { name: "Head massage", duration_minutes: 20, sell_price_rupees: 200 },
    ],
    discount_type: "flat",
    discount_value: 50,
  },
];

let pkgBuilderItems = [];
let editingPackageId = null;

function renderPackageBuilderItems() {
  const container = document.querySelector("#pkg-items-list");
  if (!container) return;
  if (!pkgBuilderItems.length) {
    container.innerHTML = '<p class="muted" style="margin:0;font-size:0.85rem;">No services added to package yet. Pick a service or add a custom item above.</p>';
  } else {
    container.innerHTML = pkgBuilderItems.map((it, idx) => `
      <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;background:#fff;padding:6px 8px;border:1px solid #e5e7eb;border-radius:8px;">
        <input type="text" data-pkg-item-name="${idx}" value="${escapeHtml(it.name)}" placeholder="Service name" style="flex:2;min-width:130px;padding:6px;" required />
        <input type="number" data-pkg-item-dur="${idx}" value="${it.duration_minutes}" min="5" placeholder="Min" style="width:76px;padding:6px;" required />
        <input type="number" data-pkg-item-price="${idx}" value="${it.sell_price_rupees}" min="0" placeholder="₹" style="width:86px;padding:6px;" required />
        <button type="button" data-pkg-item-rm="${idx}" class="ghost" style="padding:4px 8px;">✕</button>
      </div>`).join("");
    container.querySelectorAll("[data-pkg-item-name]").forEach((el) => el.addEventListener("input", () => { pkgBuilderItems[Number(el.dataset.pkgItemName)].name = el.value; }));
    container.querySelectorAll("[data-pkg-item-dur]").forEach((el) => el.addEventListener("input", () => { pkgBuilderItems[Number(el.dataset.pkgItemDur)].duration_minutes = Number(el.value) || 0; syncPackageTotals(); }));
    container.querySelectorAll("[data-pkg-item-price]").forEach((el) => el.addEventListener("input", () => { pkgBuilderItems[Number(el.dataset.pkgItemPrice)].sell_price_rupees = Number(el.value) || 0; syncPackageTotals(); }));
    container.querySelectorAll("[data-pkg-item-rm]").forEach((el) => el.addEventListener("click", () => { pkgBuilderItems.splice(Number(el.dataset.pkgItemRm), 1); renderPackageBuilderItems(); syncPackageTotals(); }));
  }
}

function syncPackageTotals() {
  const durEl = document.querySelector("#package-duration");
  const sellEl = document.querySelector("#package-sell-price");
  if (durEl) durEl.value = String(pkgBuilderItems.reduce((a, b) => a + (Number(b.duration_minutes) || 0), 0) || 30);
  if (sellEl) sellEl.value = String(pkgBuilderItems.reduce((a, b) => a + (Number(b.sell_price_rupees) || 0), 0));
  updatePackageOfferPrice();
}

function updatePackageOfferPrice() {
  const sell = Number(document.querySelector("#package-sell-price")?.value || 0);
  const dtype = document.querySelector("#package-discount-type")?.value || "none";
  const dval = Number(document.querySelector("#package-discount-value")?.value || 0);
  const offerEl = document.querySelector("#package-offer-price");
  if (offerEl) offerEl.value = String(calcOfferPrice(sell, dtype, dval));
}

function fillPackageFormHelpers() {
  const tplSel = document.querySelector("#package-template");
  if (tplSel) {
    const existingOpts = (shop?.packages || []).map((p) => `<option value="pkg:${p.id}">${escapeHtml(p.name)} (Existing)</option>`).join("");
    const presetOpts = DEFAULT_PACKAGE_TEMPLATES.map((p) => `<option value="${p.key}">${escapeHtml(p.name)} (Default)</option>`).join("");
    tplSel.innerHTML = `<option value="">Custom package</option>${existingOpts}${presetOpts}`;
  }
  const svcSel = document.querySelector("#pkg-add-existing-service");
  if (svcSel) {
    svcSel.innerHTML = '<option value="">-- Pick existing service --</option>' + (shop?.services || []).map((s) => `<option value="${s.id}">${escapeHtml(s.name)} (${s.duration_minutes} min · ₹${s.sell_price_rupees ?? s.price_rupees})</option>`).join("");
  }
  renderPackageBuilderItems();
}

function renderPackages() {
  const list = document.querySelector("#package-list");
  if (!list) return;
  const pkgs = shop?.packages || [];
  if (!pkgs.length) {
    list.innerHTML = '<div class="panel empty">No packages created yet. Switch to Package above to create one.</div>';
    return;
  }
  list.innerHTML = pkgs.map((pkg) => {
    const hasDisc = pkg.discount_type && pkg.discount_type !== "none" && Number(pkg.discount_value) > 0 && pkg.sell_price_rupees > pkg.offer_price_rupees;
    const discLabel = pkg.discount_type === "percent" ? `${pkg.discount_value}% OFF` : `₹${pkg.discount_value} OFF`;
    const priceHtml = hasDisc
      ? `<s>₹${pkg.sell_price_rupees}</s> <strong>₹${pkg.offer_price_rupees}</strong> <small style="color:#166534;font-weight:700;">(${discLabel})</small>`
      : `₹${pkg.offer_price_rupees}`;
    const itemNames = (pkg.items || []).map((it) => escapeHtml(it.name)).join(" + ");
    return `<article class="mini-card">
      <strong>📦 ${escapeHtml(pkg.name)}${pkg.day_before_label ? ` <small style="background:#eef7ed;color:#0f3d32;padding:2px 7px;border-radius:999px;">${escapeHtml(pkg.day_before_label)}</small>` : ""}</strong>
      <span>${pkg.total_duration_minutes} min (+30m buffer) · ${priceHtml}</span>
      <small>${itemNames}</small>
      <div class="actions">
        <button type="button" data-edit-package="${pkg.id}" class="secondary">Edit</button>
        <button type="button" data-delete-package="${pkg.id}" class="ghost">Delete</button>
      </div>
    </article>`;
  }).join("");
  list.querySelectorAll("[data-edit-package]").forEach((btn) => btn.addEventListener("click", () => startEditPackage(Number(btn.dataset.editPackage))));
  list.querySelectorAll("[data-delete-package]").forEach((btn) => btn.addEventListener("click", () => deletePackage(Number(btn.dataset.deletePackage))));
}

function startEditPackage(pkgId) {
  const pkg = (shop?.packages || []).find((p) => p.id === pkgId);
  if (!pkg) return;
  editingPackageId = pkg.id;
  document.querySelector("#toggle-mode-package")?.click();
  document.querySelector("#package-name").value = pkg.name;
  document.querySelector("#package-day-before").value = pkg.day_before_label || "";
  pkgBuilderItems = (pkg.items || []).map((i) => ({ ...i }));
  renderPackageBuilderItems();
  document.querySelector("#package-duration").value = pkg.total_duration_minutes;
  document.querySelector("#package-sell-price").value = pkg.sell_price_rupees;
  document.querySelector("#package-discount-type").value = pkg.discount_type || "none";
  document.querySelector("#package-discount-value").value = pkg.discount_value || 0;
  updatePackageOfferPrice();
  const btn = document.querySelector("#package-submit-btn");
  if (btn) btn.textContent = "Save package changes";
  document.querySelector("#package-cancel-edit")?.classList.remove("hidden");
  document.querySelector("#package-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function deletePackage(pkgId) {
  if (!confirm("Delete this package?")) return;
  try {
    await request(`/api/packages/${pkgId}`, { method: "DELETE" });
    message("Package deleted");
    await refreshAll();
  } catch (reason) { error.textContent = reason.message; }
}
function renderStaff(users) {
  const list = document.querySelector("#staff-list");
  const barberIdsInList = new Set((allShopBarbers || []).map((b) => b.id));
  const nonBarberStaff = (users || []).filter((user) => !(user.role === "barber" && user.barber_id && barberIdsInList.has(user.barber_id)));
  list.innerHTML = nonBarberStaff.map((user) => {
    const statusPill = user.is_active
      ? '<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:0.72rem;font-weight:800;background:#dcfce7;color:#166534;">Active</span>'
      : '<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:0.72rem;font-weight:800;background:#fee2e2;color:#991b1b;">Inactive</span>';
    return `<article class="mini-card">
      <strong>${escapeHtml(user.name)}</strong>
      <span>${escapeHtml(user.email)} · ${escapeHtml(user.role)}</span>
      <small>${statusPill}${user.must_change_password ? " · Password change required" : ""}</small>
      <div class="actions">
        ${user.is_active ? `<button type="button" data-reset-staff="${user.id}" class="secondary">Reset password</button>` : ""}
        <button type="button" data-toggle-staff="${user.id}" data-active="${!user.is_active}" class="secondary">${user.is_active ? "Deactivate" : "Activate"}</button>
        ${user.role === "owner" ? "" : `<button type="button" data-delete-staff="${user.id}" class="ghost">Delete</button>`}
      </div>
    </article>`;
  }).join("");
  list.querySelectorAll("[data-reset-staff]").forEach((button) => button.addEventListener("click", () => resetStaffPassword(Number(button.dataset.resetStaff))));
  list.querySelectorAll("[data-toggle-staff]").forEach((button) => button.addEventListener("click", () => setStaffStatus(Number(button.dataset.toggleStaff), button.dataset.active === "true")));
  list.querySelectorAll("[data-delete-staff]").forEach((button) => button.addEventListener("click", () => deleteStaff(Number(button.dataset.deleteStaff))));
}

async function resetStaffPassword(staffId) {
  const temporaryPassword = prompt("Enter a temporary password (minimum 8 characters)");
  if (temporaryPassword === null) return;
  if (temporaryPassword.length < 8) { error.textContent = "Temporary password must contain at least 8 characters."; return; }
  try { await request(`/api/staff/${staffId}/password`, { method: "PATCH", body: JSON.stringify({ temporary_password: temporaryPassword }) }); message("Temporary password set. The staff member must change it after signing in."); await refreshAll(); }
  catch (reason) { error.textContent = reason.message; }
}

async function setStaffStatus(staffId, isActive) {
  try { await request(`/api/staff/${staffId}/status`, { method: "PATCH", body: JSON.stringify({ is_active: isActive }) }); message(isActive ? "Staff account activated" : "Staff account deactivated"); await refreshAll(); }
  catch (reason) { error.textContent = reason.message; }
}

async function deleteStaff(staffId) {
  if (!confirm("Delete this staff login? This action cannot be undone.")) return;
  try { await request(`/api/staff/${staffId}`, { method: "DELETE" }); message("Staff account deleted"); await refreshAll(); }
  catch (reason) { error.textContent = reason.message; }
}

async function queueAction(id, action, barberId, serviceIds, card) {
  const cardError = card?.querySelector(".queue-card-error");
  const showCardError = (text) => { if (cardError) { cardError.textContent = text; setTimeout(() => { if (cardError.textContent === text) cardError.textContent = ""; }, 5000); } else error.textContent = text; };
  if (action === "start" && !serviceIds.length && !barberId) { showCardError("Please choose a service and assign a barber before starting."); return; }
  if (action === "start" && !serviceIds.length) { showCardError("Please choose at least one service before starting."); return; }
  if (action === "start" && !barberId) { showCardError("Please assign a barber before starting."); return; }
  try { await request(`/api/queue/${id}/action`, { method: "POST", body: JSON.stringify({ action, barber_id: barberId ? Number(barberId) : null, service_ids: serviceIds }) }); await refreshAll(); }
  catch (reason) { showCardError(reason.message); }
}
async function editService(id) {
  const service = shop.services.find((item) => item.id === id);
  const name = prompt("Service name", service.name); if (!name) return;
  const duration = Number(prompt("Duration in minutes", service.duration_minutes)); if (!duration) return;
  const sellPrice = Number(prompt("Sell price in rupees (₹)", service.sell_price_rupees ?? service.price_rupees));
  if (Number.isNaN(sellPrice) || sellPrice < 0) return;
  const discTypeInput = prompt("Discount type: enter 'percent', 'flat', or 'none'", service.discount_type || "none");
  if (discTypeInput === null) return;
  const dtype = ["percent", "flat"].includes(discTypeInput.trim().toLowerCase()) ? discTypeInput.trim().toLowerCase() : "none";
  let dval = 0;
  if (dtype !== "none") {
    dval = Number(prompt(dtype === "percent" ? "Discount percentage (%)" : "Flat discount (₹)", service.discount_value || 0));
    if (Number.isNaN(dval) || dval < 0) return;
  }
  const offerPrice = calcOfferPrice(sellPrice, dtype, dval);
  try {
    await request(`/api/services/${id}`, {
      method: "PATCH",
      body: JSON.stringify({
        name: name.trim(),
        duration_minutes: duration,
        sell_price_rupees: sellPrice,
        discount_type: dtype,
        discount_value: dval,
        price_rupees: offerPrice,
        is_active: true,
      }),
    });
    message("Service updated");
    await refreshAll();
  } catch (reason) { error.textContent = reason.message; }
}
async function deleteService(id) {
  if (!confirm("Delete this service? Historical queue and revenue records will be preserved.")) return;
  try { await request(`/api/services/${id}`, { method: "DELETE" }); message("Service deleted"); await refreshAll(); }
  catch (reason) { error.textContent = reason.message; }
}
async function renameBarber(id) {
  const barber = shop.barbers.find((item) => item.id === id); const name = prompt("Barber name", barber.name); if (!name) return;
  await request(`/api/barbers/${id}`, { method: "PATCH", body: JSON.stringify({ name, is_active: true }) }); message("Barber updated"); await refreshAll();
}
async function deleteBarber(id) {
  if (!confirm("Delete this barber? Past service history will be preserved.")) return;
  try { await request(`/api/barbers/${id}`, { method: "DELETE" }); message("Barber deleted"); await refreshAll(); }
  catch (reason) { error.textContent = reason.message; }
}

let currentAccountSubTab = "services";
let currentDashboardTarget = "queue";

function activateDashboardTab(target) {
  const managementTargets = ["services", "team", "offers", "analytics", "settings", "shop"];
  const canManage = ["owner", "manager"].includes(staffRole);

  let targetSectionId = null;
  let activeSubTab = null;

  if (target === "walkin") {
    targetSectionId = "tab-walkin";
    fillStaffBarberSelect();
    document.querySelector("#account-management-nav")?.classList.add("hidden");
    setTimeout(() => document.querySelector("#staff-queue-name")?.focus(), 50);
  } else if (target === "queue") {
    targetSectionId = "tab-queue";
    document.querySelector("#account-management-nav")?.classList.add("hidden");
  } else if (target === "appointments") {
    targetSectionId = "tab-appointments";
    document.querySelector("#account-management-nav")?.classList.add("hidden");
  } else if (target === "account") {
    document.querySelector("#account-management-nav")?.classList.remove("hidden");
    activeSubTab = canManage ? (currentAccountSubTab || "services") : "settings";
    if (!canManage && !["analytics", "settings"].includes(activeSubTab)) activeSubTab = "settings";
    currentAccountSubTab = activeSubTab;
    targetSectionId = `tab-${activeSubTab}`;
  } else if (managementTargets.includes(target)) {
    document.querySelector("#account-management-nav")?.classList.remove("hidden");
    activeSubTab = target;
    currentAccountSubTab = target;
    targetSectionId = `tab-${target}`;
  } else {
    targetSectionId = `tab-${target}`;
    document.querySelector("#account-management-nav")?.classList.add("hidden");
  }

  // Update Main Dashboard Nav Active States
  const dashboardTarget = (managementTargets.includes(target) || target === "account") ? "account" : target;
  currentDashboardTarget = dashboardTarget;
  document.querySelectorAll(".dashboard-nav [data-tab]").forEach((item) => {
    item.classList.toggle("active", item.dataset.tab === dashboardTarget);
  });

  // Update Account Sub-Nav Active States
  if (activeSubTab) {
    document.querySelectorAll("#account-management-nav [data-tab]").forEach((item) => {
      item.classList.toggle("active", item.dataset.tab === activeSubTab);
    });
  }

  // Smooth Section Switch: never collapse layout height to prevent focus/scroll jumps
  const targetSection = document.querySelector(`#${targetSectionId}`);
  if (targetSection) {
    // If it's already visible, no need to touch DOM visibility
    if (!targetSection.classList.contains("hidden")) {
      return;
    }
    // Show target section first so height never collapses
    targetSection.classList.remove("hidden");
    // Hide all other sections
    document.querySelectorAll(".tab-section").forEach((section) => {
      if (section !== targetSection) {
        section.classList.add("hidden");
      }
    });
    document.querySelector("#barber-profile-panel")?.classList.add("hidden");
  }
}

document.querySelectorAll("[data-tab]").forEach((button) => {
  button.addEventListener("click", () => {
    activateDashboardTab(button.dataset.tab);
  });
});
document.querySelector("#logout").addEventListener("click", logout);
document.querySelector("#analytics-filter").addEventListener("submit", async (event) => {
  event.preventDefault(); error.textContent = "";
  let startDate, endDate;
  try { startDate = dateInputIso(document.querySelector("#analytics-start-date").value); endDate = dateInputIso(document.querySelector("#analytics-end-date").value); }
  catch (reason) { error.textContent = reason.message; return; }
  if (endDate < startDate) { error.textContent = "To date must be the same as or later than From date."; return; }
  try { await refreshAll(); message(`Report generated for ${formatReportDate(startDate)} to ${formatReportDate(endDate)}`); }
  catch (reason) { error.textContent = reason.message; }
});
document.querySelector("#pause-queue").addEventListener("click", async () => { await request(`/api/shops/${shopId}/state`, { method: "PATCH", body: JSON.stringify({ queue_paused: !shop.queue_paused }) }); await refreshAll(); });
document.querySelector("#staff-queue-form").addEventListener("submit", async (event) => {
  event.preventDefault(); error.textContent = "";
  const result = document.querySelector("#staff-queue-result"), submit = document.querySelector("#staff-queue-submit");
  result.className = "form-result"; result.textContent = "";
  const barberId = document.querySelector("#staff-queue-barber").value;
  try {
    const checkedServices = [...document.querySelectorAll('#staff-service-options input[name="staff_service"]:checked, #staff-queue-services-list input[name="staff_service"]:checked')];
    if (!checkedServices.length) throw new Error("Please select at least one service or package before generating a token.");
    const serviceIds = checkedServices.filter((input) => input.dataset.kind !== "package").map((input) => Number(input.value));
    const packageIds = checkedServices.filter((input) => input.dataset.kind === "package").map((input) => Number(input.value));
    submit.disabled = true; submit.textContent = "Generating token...";
    const created = await request(`/api/shops/${shopId}/queue`, {
      method: "POST",
      body: JSON.stringify({
        customer_name: document.querySelector("#staff-queue-name").value.trim(),
        phone: document.querySelector("#staff-queue-phone").value.trim() || null,
        email: document.querySelector("#staff-queue-email").value.trim().toLowerCase() || null,
        service_id: serviceIds[0] || null,
        service_ids: serviceIds,
        package_ids: packageIds,
        barber_id: barberId ? Number(barberId) : null,
        source: "walk_in"
      })
    });
    const totalDur = checkedServices.reduce((acc, input) => acc + Number(input.dataset.duration || 0), 0);
    resetWalkinForm();
    resetDashboardTabs();
    const queueEntries = await request(`/api/shops/${shopId}/queue`);
    renderQueue(queueEntries); document.querySelector("#queue-nav-count").textContent = queueEntries.filter((entry) => ["waiting", "serving"].includes(entry.status)).length;
    const turnTime = formatEstimatedTurnTime(created);
    const waitText = created.estimated_wait_minutes ? `~${created.estimated_wait_minutes} min (${turnTime})` : turnTime;
    message(`Token ${created.token} generated for ${created.customer_name} (${totalDur} min)${waitText ? ` · Expected: ${waitText}` : ""}`);
    await refreshAll();
  } catch (reason) { result.classList.add("error"); result.textContent = reason.message; error.textContent = reason.message; }
  finally { submit.disabled = Boolean(shop?.queue_paused); submit.innerHTML = 'Generate token & add to live queue <span>→</span>'; }
});
document.querySelector("#shop-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const latVal = document.querySelector("#shop-profile-latitude")?.value?.trim();
  const lngVal = document.querySelector("#shop-profile-longitude")?.value?.trim();
  const genderVal = document.querySelector("#shop-profile-gender-type")?.value || "unisex";
  await request(`/api/shops/${shopId}`, {
    method: "PATCH",
    body: JSON.stringify({
      name: document.querySelector("#shop-profile-name").value,
      phone: document.querySelector("#shop-phone").value || null,
      gst_number: document.querySelector("#shop-gst").value.toUpperCase() || null,
      address: document.querySelector("#shop-profile-address").value,
      gender_type: genderVal,
      latitude: latVal ? Number(latVal) : null,
      longitude: lngVal ? Number(lngVal) : null,
      opens_at: document.querySelector("#opens-at").value,
      closes_at: document.querySelector("#closes-at").value,
      timezone: document.querySelector("#shop-timezone").value
    })
  });
  message("Shop details saved");
  await refreshAll();
});
document.querySelector("#shop-photo-form").addEventListener("submit", async (event) => {
  event.preventDefault(); error.textContent = ""; const file = document.querySelector("#shop-photo").files[0]; if (!file) return;
  const form = new FormData(); form.append("photo", file);
  try { const response = await fetch(`/api/shops/${shopId}/photo`, { method: "POST", headers: { Authorization: `Bearer ${accessToken}` }, body: form }); const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(formatApiError(body.detail)); event.target.reset(); message("Shop photo updated"); await refreshAll(); }
  catch (reason) { error.textContent = reason.message; }
});
document.querySelector("#shop-photo")?.addEventListener("change", (event) => {
  const file = event.target.files?.[0];
  const preview = document.querySelector("#shop-photo-preview");
  if (file && preview) {
    preview.src = URL.createObjectURL(file);
    preview.classList.remove("hidden");
  }
});
document.querySelector("#remove-shop-photo")?.addEventListener("click", async () => {
  if (!confirm("Remove the current shop photo?")) return;
  error.textContent = "";
  try {
    await request(`/api/shops/${shopId}/photo`, { method: "DELETE" });
    message("Shop photo removed");
    await refreshAll();
  } catch (reason) { error.textContent = reason.message; }
});
function updateServiceOfferPrice() {
  const sell = Number(document.querySelector("#service-sell-price")?.value || 0);
  const dtype = document.querySelector("#service-discount-type")?.value || "none";
  const dval = Number(document.querySelector("#service-discount-value")?.value || 0);
  const offerEl = document.querySelector("#service-offer-price");
  if (offerEl) offerEl.value = String(calcOfferPrice(sell, dtype, dval));
}

document.querySelector("#service-sell-price")?.addEventListener("input", updateServiceOfferPrice);
document.querySelector("#service-discount-type")?.addEventListener("change", updateServiceOfferPrice);
document.querySelector("#service-discount-value")?.addEventListener("input", updateServiceOfferPrice);

document.querySelector("#toggle-mode-service")?.addEventListener("click", () => {
  document.querySelector("#toggle-mode-service")?.classList.add("active");
  document.querySelector("#toggle-mode-package")?.classList.remove("active");
  document.querySelector("#service-form")?.classList.remove("hidden");
  document.querySelector("#package-form")?.classList.add("hidden");
  document.querySelector("#staff-services-section")?.classList.remove("hidden");
  document.querySelector("#staff-packages-section")?.classList.add("hidden");
});
document.querySelector("#toggle-mode-package")?.addEventListener("click", () => {
  document.querySelector("#toggle-mode-package")?.classList.add("active");
  document.querySelector("#toggle-mode-service")?.classList.remove("active");
  document.querySelector("#package-form")?.classList.remove("hidden");
  document.querySelector("#service-form")?.classList.add("hidden");
  document.querySelector("#staff-packages-section")?.classList.remove("hidden");
  document.querySelector("#staff-services-section")?.classList.add("hidden");
});

document.querySelector("#service-template").addEventListener("change", (event) => {
  const option = event.target.selectedOptions[0];
  if (!option.dataset.name) return;
  document.querySelector("#service-name").value = option.dataset.name;
  document.querySelector("#service-duration").value = option.dataset.duration;
  document.querySelector("#service-sell-price").value = option.dataset.price;
  updateServiceOfferPrice();
});

document.querySelector("#service-form").addEventListener("submit", async (event) => {
  event.preventDefault(); error.textContent = "";
  const serviceName = document.querySelector("#service-name").value.trim();
  const existing = (shop?.services || []).find((s) => s.name.trim().toLowerCase() === serviceName.toLowerCase());
  if (existing) {
    error.textContent = "This service already exists. You can edit its price and time below.";
    document.querySelector("#service-list")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    return;
  }
  const sellPrice = Number(document.querySelector("#service-sell-price").value);
  const dtype = document.querySelector("#service-discount-type").value || "none";
  const dval = Number(document.querySelector("#service-discount-value").value || 0);
  const offerPrice = calcOfferPrice(sellPrice, dtype, dval);
  try {
    await request(`/api/shops/${shopId}/services`, {
      method: "POST",
      body: JSON.stringify({
        name: serviceName,
        duration_minutes: Number(document.querySelector("#service-duration").value),
        sell_price_rupees: sellPrice,
        discount_type: dtype,
        discount_value: dval,
        price_rupees: offerPrice,
      })
    });
    event.target.reset();
    document.querySelector("#service-offer-price").value = "0";
    message("Service added");
    await refreshAll();
  } catch (reason) { error.textContent = reason.message; }
});

document.querySelector("#package-template")?.addEventListener("change", (event) => {
  const val = event.target.value;
  if (!val) return;
  let tpl = null;
  if (val.startsWith("pkg:")) {
    tpl = (shop?.packages || []).find((p) => p.id === Number(val.slice(4)));
  } else {
    tpl = DEFAULT_PACKAGE_TEMPLATES.find((p) => p.key === val);
  }
  if (!tpl) return;
  document.querySelector("#package-name").value = tpl.name;
  document.querySelector("#package-day-before").value = tpl.day_before_label || "";
  pkgBuilderItems = (tpl.items || []).map((i) => ({ ...i }));
  renderPackageBuilderItems();
  syncPackageTotals();
  document.querySelector("#package-discount-type").value = tpl.discount_type || "none";
  document.querySelector("#package-discount-value").value = String(tpl.discount_value || 0);
  updatePackageOfferPrice();
});

document.querySelector("#pkg-add-existing-btn")?.addEventListener("click", () => {
  const svcId = Number(document.querySelector("#pkg-add-existing-service")?.value || 0);
  const svc = (shop?.services || []).find((s) => s.id === svcId);
  if (!svc) return;
  pkgBuilderItems.push({ service_id: svc.id, name: svc.name, duration_minutes: svc.duration_minutes, sell_price_rupees: svc.sell_price_rupees ?? svc.price_rupees });
  renderPackageBuilderItems();
  syncPackageTotals();
});

document.querySelector("#pkg-add-custom-btn")?.addEventListener("click", () => {
  pkgBuilderItems.push({ name: "", duration_minutes: 20, sell_price_rupees: 200 });
  renderPackageBuilderItems();
  syncPackageTotals();
  const idx = pkgBuilderItems.length - 1;
  document.querySelector(`[data-pkg-item-name="${idx}"]`)?.focus();
});

document.querySelector("#package-sell-price")?.addEventListener("input", updatePackageOfferPrice);
document.querySelector("#package-discount-type")?.addEventListener("change", updatePackageOfferPrice);
document.querySelector("#package-discount-value")?.addEventListener("input", updatePackageOfferPrice);

document.querySelector("#package-cancel-edit")?.addEventListener("click", () => {
  editingPackageId = null;
  pkgBuilderItems = [];
  document.querySelector("#package-form")?.reset();
  renderPackageBuilderItems();
  document.querySelector("#package-offer-price").value = "0";
  document.querySelector("#package-submit-btn").textContent = "Add package";
  document.querySelector("#package-cancel-edit")?.classList.add("hidden");
});

document.querySelector("#package-form")?.addEventListener("submit", async (event) => {
  event.preventDefault(); error.textContent = "";
  const pkgName = document.querySelector("#package-name").value.trim();
  if (!pkgBuilderItems.length) {
    error.textContent = "Please add at least one service to the package.";
    return;
  }
  const cleanItems = pkgBuilderItems.map((i) => ({
    ...(i.service_id ? { service_id: i.service_id } : {}),
    name: String(i.name || "").trim(),
    duration_minutes: Number(i.duration_minutes) || 5,
    sell_price_rupees: Number(i.sell_price_rupees) || 0,
  }));
  const payload = {
    name: pkgName,
    day_before_label: document.querySelector("#package-day-before").value.trim() || null,
    items: cleanItems,
    total_duration_minutes: Number(document.querySelector("#package-duration").value),
    sell_price_rupees: Number(document.querySelector("#package-sell-price").value),
    discount_type: document.querySelector("#package-discount-type").value || "none",
    discount_value: Number(document.querySelector("#package-discount-value").value || 0),
  };
  try {
    if (editingPackageId) {
      await request(`/api/packages/${editingPackageId}`, { method: "PATCH", body: JSON.stringify({ ...payload, is_active: true }) });
      message("Package updated");
      editingPackageId = null;
      document.querySelector("#package-submit-btn").textContent = "Add package";
      document.querySelector("#package-cancel-edit")?.classList.add("hidden");
    } else {
      await request(`/api/shops/${shopId}/packages`, { method: "POST", body: JSON.stringify(payload) });
      message("Package created");
    }
    event.target.reset();
    pkgBuilderItems = [];
    renderPackageBuilderItems();
    document.querySelector("#package-offer-price").value = "0";
    await refreshAll();
  } catch (reason) { error.textContent = reason.message; }
});
document.querySelector("#staff-form").addEventListener("submit", async (event) => {
  event.preventDefault(); error.textContent = "";
  const staffEmail = document.querySelector("#staff-email").value.trim().toLowerCase();
  if (!staffEmail || !/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(staffEmail)) {
    error.textContent = "Please enter a valid email address.";
    return;
  }
  const staffPhone = document.querySelector("#staff-phone").value.trim();
  if (staffPhone && !/^(?:\+?91[\s-]?)?[6-9]\d{9}$|^\+[1-9]\d{9,14}$/.test(staffPhone)) {
    error.textContent = "Please enter a valid 10-digit mobile number (starting with 6-9) or +country code.";
    return;
  }
  const role = document.querySelector("#staff-role").value;
  let careerStart = null;
  if (role === "barber") {
    const careerStartRaw = (document.querySelector("#barber-career-start")?.value || "").trim();
    if (careerStartRaw) {
      try {
        careerStart = dateInputIso(careerStartRaw);
      } catch (err) {
        error.textContent = "Please enter a valid career start date in DD/MM/YYYY format.";
        return;
      }
    }
    if (careerStart && careerStart > getTodayYmd()) {
      error.textContent = "Career start date cannot be in the future.";
      return;
    }
  }
  try {
    const res = await request(`/api/shops/${shopId}/team-invitations`, {
      method: "POST",
      body: JSON.stringify({
        invite_type: role === "barber" ? "barber" : "staff",
        name: document.querySelector("#staff-name").value.trim(),
        email: staffEmail,
        phone: staffPhone || null,
        role,
        career_started_on: careerStart || null,
        specialities: role === "barber"
          ? (document.querySelector("#barber-specialities")?.value || "").split(",").map((item) => item.trim()).filter(Boolean)
          : []
      })
    });
    event.target.reset();
    const curToday = getTodayYmd();
    if (barberCareerPicker) { barberCareerPicker.max = curToday; barberCareerPicker.value = curToday; }
    if (barberCareerInput) barberCareerInput.value = dateInputDisplay(curToday);
    if (staffBarberFieldsEl && staffRoleSelectEl) {
      staffBarberFieldsEl.classList.toggle("hidden", staffRoleSelectEl.value !== "barber");
    }
    message(`Invitation email sent to ${res.email}. They will be added as ${role} after approving the link.`);
    await refreshAll();
  } catch (reason) {
    error.textContent = reason.message;
  }
});
document.querySelector("#change-password-form").addEventListener("submit", async (event) => {
  event.preventDefault(); error.textContent = "";
  const currentPassword = document.querySelector("#current-password").value;
  const newPassword = document.querySelector("#new-password").value;
  if (newPassword !== document.querySelector("#confirm-password").value) { error.textContent = "New password and confirmation do not match."; return; }
  try { await request("/api/auth/change-password", { method: "POST", body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }) }); event.target.reset(); document.querySelector("#password-notice").textContent = "Your password is up to date."; error.textContent = ""; message("Password changed successfully"); if (requiresMpinSetup) { document.querySelector("#dashboard").classList.add("hidden"); document.querySelector("#staff-mpin-setup-panel").classList.remove("hidden"); } }
  catch (reason) { error.textContent = reason.message; }
});
document.querySelector("#settings-mpin-form").addEventListener("submit", async (event) => { event.preventDefault(); error.textContent = ""; const secret = document.querySelector("#settings-current-secret").value, mpin = document.querySelector("#settings-new-mpin").value, confirm = document.querySelector("#settings-confirm-mpin").value; const payload = { mpin, confirm_mpin: confirm, device_id: staffDeviceId, device_name: navigator.userAgent.slice(0, 160) }; if (/^[0-9]{6}$/.test(secret)) payload.current_mpin = secret; else payload.password = secret; try { const body = await request("/api/auth/set-mpin", { method: "POST", body: JSON.stringify(payload) }); event.target.reset(); message(body.message); } catch (reason) { error.textContent = reason.message; } });

let wsRefreshTimer = null;
function connectRealtime() {
  if (socket) socket.close();
  const protocol = location.protocol === "https:" ? "wss" : "ws";
  socket = new WebSocket(`${protocol}://${location.host}/ws/staff/${shopId}?token=${encodeURIComponent(accessToken)}`);
  socket.onmessage = () => {
    if (wsRefreshTimer) clearTimeout(wsRefreshTimer);
    wsRefreshTimer = setTimeout(() => { wsRefreshTimer = null; refreshAll(); }, 120);
  };
  socket.onclose = () => { if (accessToken) setTimeout(connectRealtime, 2000); };
}
if (new URLSearchParams(location.search).get("reset_token")) { document.querySelector("#login-panel").classList.add("hidden"); document.querySelector("#reset-password-panel").classList.remove("hidden"); }
else if (accessToken) showBoard();
else checkReturningStaffDevice();

// Permanent barber profiles, shop memberships, services and calendar controls.
function renderBarbers() {
  const list = document.querySelector("#barber-list");
  const barbersSource = (allShopBarbers && allShopBarbers.length) ? allShopBarbers : (shop.barbers || []);
  list.innerHTML = barbersSource.map((barber) => {
    const counts = (analytics?.barbers || []).find((item) => item.barber_id === barber.id);
    const linkedStaff = (allShopStaff || []).find((u) => u.barber_id === barber.id);
    const isActive = linkedStaff ? Boolean(linkedStaff.is_active && barber.is_active) : Boolean(barber.is_active);
    const statusPill = isActive
      ? '<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:0.72rem;font-weight:800;background:#dcfce7;color:#166534;">Active</span>'
      : '<span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:0.72rem;font-weight:800;background:#fee2e2;color:#991b1b;">Inactive</span>';
    const resetBtn = (linkedStaff && isActive) ? `<button type="button" data-barber-reset-pw="${linkedStaff.id}" class="secondary">Reset password</button>` : "";
    const toggleBtn = linkedStaff
      ? `<button type="button" data-barber-toggle-staff="${linkedStaff.id}" data-active="${!isActive}" class="secondary">${isActive ? "Deactivate" : "Activate"}</button>`
      : `<button type="button" data-barber-toggle="${barber.id}" data-name="${escapeHtml(barber.name)}" data-active="${!isActive}" class="secondary">${isActive ? "Deactivate" : "Activate"}</button>`;
    return `<article class="mini-card barber-profile-card">
      <strong>${escapeHtml(barber.name)} ${statusPill}</strong>
      <span>${escapeHtml(barber.barber_number || "Profile pending")} · ${barber.experience_years || 0} years${linkedStaff ? ` · ${escapeHtml(linkedStaff.email)}` : ""}</span>
      <small>★ ${barber.career_rating || 0} career (${barber.career_rating_count || 0}) · ★ ${barber.shop_rating || 0} here (${barber.shop_rating_count || 0})</small>
      <span>${counts?.waiting || 0} waiting · ${counts?.serving || 0} serving · ${counts?.completed_services || 0} completed</span>
      <div class="actions">
        <button type="button" data-view-barber="${barber.id}">Profile &amp; calendar</button>
        ${resetBtn}
        ${toggleBtn}
        <button type="button" data-delete-barber="${barber.id}" data-linked-staff="${linkedStaff ? linkedStaff.id : ""}" class="ghost">Delete</button>
      </div>
    </article>`;
  }).join("");
  list.querySelectorAll("[data-view-barber]").forEach((button) => button.addEventListener("click", () => openBarberProfile(Number(button.dataset.viewBarber))));
  list.querySelectorAll("[data-barber-reset-pw]").forEach((button) => button.addEventListener("click", () => resetStaffPassword(Number(button.dataset.barberResetPw))));
  list.querySelectorAll("[data-barber-toggle-staff]").forEach((button) => button.addEventListener("click", () => setStaffStatus(Number(button.dataset.barberToggleStaff), button.dataset.active === "true")));
  list.querySelectorAll("[data-barber-toggle]").forEach((button) => button.addEventListener("click", async () => {
    try {
      const nextActive = button.dataset.active === "true";
      await request(`/api/barbers/${button.dataset.barberToggle}`, { method: "PATCH", body: JSON.stringify({ name: button.dataset.name, is_active: nextActive }) });
      message(nextActive ? "Barber activated" : "Barber deactivated");
      await refreshAll();
    } catch (reason) { error.textContent = reason.message; }
  }));
  list.querySelectorAll("[data-delete-barber]").forEach((button) => button.addEventListener("click", async () => {
    const linkedStaffId = button.dataset.linkedStaff ? Number(button.dataset.linkedStaff) : null;
    if (!confirm("Delete this barber? This action cannot be undone.")) return;
    try {
      if (linkedStaffId) {
        await request(`/api/staff/${linkedStaffId}`, { method: "DELETE" });
      }
      await request(`/api/barbers/${button.dataset.deleteBarber}`, { method: "DELETE" });
      message("Barber deleted");
      await refreshAll();
    } catch (reason) { error.textContent = reason.message; }
  }));
}
const WEEKDAYS = [
  { id: 0, name: "Monday" },
  { id: 1, name: "Tuesday" },
  { id: 2, name: "Wednesday" },
  { id: 3, name: "Thursday" },
  { id: 4, name: "Friday" },
  { id: 5, name: "Saturday" },
  { id: 6, name: "Sunday" }
];

function renderWeeklyAvailability(availabilityList = []) {
  const container = document.querySelector("#barber-availability-rows");
  const shopOpens = shop?.opens_at || "09:00";
  const shopCloses = shop?.closes_at || "20:00";

  container.innerHTML = WEEKDAYS.map((day) => {
    const existing = (availabilityList || []).find((item) => Number(item.weekday) === day.id);
    const isActive = existing ? Boolean(existing.is_active) : true;
    const startsAt = (existing && existing.starts_at) || shopOpens;
    const endsAt = (existing && existing.ends_at) || shopCloses;

    return `<div class="availability-day-card ${isActive ? "active" : "inactive"}" data-day-card="${day.id}">
      <div class="availability-day-header">
        <div class="availability-day-info">
          <span class="availability-day-name">${day.name}</span>
          <span class="day-status-pill ${isActive ? "active" : "inactive"}" data-status-pill="${day.id}">
            ${isActive ? "Available" : "Not available"}
          </span>
        </div>
        <label class="switch-toggle" title="Toggle ${day.name} availability">
          <input type="checkbox" class="day-active-toggle" data-day="${day.id}" ${isActive ? "checked" : ""} />
          <span class="switch-slider"></span>
        </label>
      </div>
      <div class="availability-time-slots ${isActive ? "" : "disabled"}" data-time-slots="${day.id}">
        <div class="time-field">
          <label for="day-start-${day.id}">From</label>
          <input id="day-start-${day.id}" type="time" data-day-start="${day.id}" value="${startsAt}" ${isActive ? "" : "disabled"} required />
        </div>
        <span class="time-separator">–</span>
        <div class="time-field">
          <label for="day-end-${day.id}">To</label>
          <input id="day-end-${day.id}" type="time" data-day-end="${day.id}" value="${endsAt}" ${isActive ? "" : "disabled"} required />
        </div>
        <button type="button" class="reset-hours-btn" data-reset-day="${day.id}" title="Reset to shop hours (${shopOpens} – ${shopCloses})">Shop hours</button>
      </div>
    </div>`;
  }).join("");

  container.querySelectorAll(".day-active-toggle").forEach((toggle) => {
    toggle.addEventListener("change", () => {
      const dayId = Number(toggle.dataset.day);
      const isChecked = toggle.checked;
      const card = container.querySelector(`[data-day-card="${dayId}"]`);
      const pill = container.querySelector(`[data-status-pill="${dayId}"]`);
      const slots = container.querySelector(`[data-time-slots="${dayId}"]`);
      const startInput = container.querySelector(`[data-day-start="${dayId}"]`);
      const endInput = container.querySelector(`[data-day-end="${dayId}"]`);

      if (card) {
        card.classList.toggle("active", isChecked);
        card.classList.toggle("inactive", !isChecked);
      }
      if (pill) {
        pill.textContent = isChecked ? "Available" : "Not available";
        pill.classList.toggle("active", isChecked);
        pill.classList.toggle("inactive", !isChecked);
      }
      if (slots) slots.classList.toggle("disabled", !isChecked);
      if (startInput) {
        startInput.disabled = !isChecked;
        if (isChecked && !startInput.value) startInput.value = shopOpens;
      }
      if (endInput) {
        endInput.disabled = !isChecked;
        if (isChecked && !endInput.value) endInput.value = shopCloses;
      }
    });
  });

  container.querySelectorAll(".reset-hours-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const dayId = Number(btn.dataset.resetDay);
      const startInput = container.querySelector(`[data-day-start="${dayId}"]`);
      const endInput = container.querySelector(`[data-day-end="${dayId}"]`);
      if (startInput) startInput.value = shopOpens;
      if (endInput) endInput.value = shopCloses;
    });
  });
}

function setDayAvailability(dayId, active) {
  const container = document.querySelector("#barber-availability-rows");
  if (!container) return;
  const toggle = container.querySelector(`.day-active-toggle[data-day="${dayId}"]`);
  if (toggle && toggle.checked !== active) {
    toggle.checked = active;
    toggle.dispatchEvent(new Event("change"));
  }
}

const btnAllOn = document.querySelector("#avail-all-on");
if (btnAllOn) btnAllOn.onclick = () => WEEKDAYS.forEach((d) => setDayAvailability(d.id, true));
const btnWeekdays = document.querySelector("#avail-weekdays");
if (btnWeekdays) btnWeekdays.onclick = () => WEEKDAYS.forEach((d) => setDayAvailability(d.id, d.id < 5));
const btnResetShop = document.querySelector("#avail-reset-shop");
if (btnResetShop) btnResetShop.onclick = () => {
  const shopOpens = shop?.opens_at || "09:00", shopCloses = shop?.closes_at || "20:00";
  const container = document.querySelector("#barber-availability-rows");
  if (!container) return;
  WEEKDAYS.forEach((d) => {
    const s = container.querySelector(`[data-day-start="${d.id}"]`);
    const e = container.querySelector(`[data-day-end="${d.id}"]`);
    if (s) s.value = shopOpens;
    if (e) e.value = shopCloses;
  });
};

async function openBarberProfile(barberId) {
  activeBarberProfileId = barberId;
  activeBarberProfile = await request(`/api/barbers/${barberId}/profile`);
  document.querySelector("#barber-profile-heading").textContent = `${activeBarberProfile.full_name} · ${activeBarberProfile.barber_number || ""}`;
  document.querySelector("#barber-profile-summary").innerHTML = `<form id="barber-inline-rename-form" style="display:flex;flex-wrap:wrap;gap:8px;align-items:end;margin-bottom:14px;"><label style="flex:1;min-width:180px;">Barber name<input id="barber-inline-rename-input" value="${escapeHtml(activeBarberProfile.full_name)}" minlength="2" required /></label><button type="submit" class="secondary">Rename barber</button></form><div class="profile-stat-grid"><span><b>★ ${activeBarberProfile.career_rating}</b>Career · ${activeBarberProfile.career_rating_count}</span><span><b>★ ${activeBarberProfile.shop_rating}</b>This shop · ${activeBarberProfile.shop_rating_count}</span><span><b>${activeBarberProfile.experience_years} years</b>Experience</span></div><p>${escapeHtml(activeBarberProfile.biography || "No biography added yet.")}</p><p>${(activeBarberProfile.specialities || []).map(escapeHtml).join(" · ")}</p>`;
  document.querySelector("#barber-inline-rename-form")?.addEventListener("submit", async (e) => {
    e.preventDefault(); error.textContent = "";
    const newName = document.querySelector("#barber-inline-rename-input")?.value.trim();
    if (!newName || newName.length < 2) { error.textContent = "Barber name must be at least 2 characters."; return; }
    const barberObj = (allShopBarbers || shop.barbers || []).find((b) => b.id === barberId);
    try {
      await request(`/api/barbers/${barberId}`, { method: "PATCH", body: JSON.stringify({ name: newName, is_active: barberObj ? Boolean(barberObj.is_active) : true }) });
      message("Barber renamed");
      await refreshAll();
      await openBarberProfile(barberId);
    } catch (reason) { error.textContent = reason.message; }
  });
  const selected = new Set(activeBarberProfile.services);
  document.querySelector("#barber-profile-services").innerHTML = shop.services.map((service) => `<label><span>${escapeHtml(service.name)}</span><input type="checkbox" value="${service.id}" ${selected.has(service.id) ? "checked" : ""} /></label>`).join("");
  renderWeeklyAvailability(activeBarberProfile.weekly_availability);
  document.querySelector("#barber-membership-history").innerHTML = `<h3>Membership history</h3>${activeBarberProfile.memberships.map((item) => `<p>${escapeHtml(item.shop_name)} · ${formatAppDate(item.joined_on)} to ${item.left_on ? formatAppDate(item.left_on) : "present"} · ${item.status}</p>`).join("")}`;
  const panel = document.querySelector("#barber-profile-panel");
  panel.classList.remove("hidden");
  panel.scrollIntoView({ behavior: "smooth", block: "start" });
}
document.querySelector("#close-barber-profile").onclick = () => document.querySelector("#barber-profile-panel").classList.add("hidden");
document.querySelector("#barber-services-form").onsubmit = async (event) => { event.preventDefault(); try { const service_ids = [...document.querySelectorAll("#barber-profile-services input:checked")].map((item) => Number(item.value)); await request(`/api/barbers/${activeBarberProfileId}/services`, {method:"PUT",body:JSON.stringify({service_ids})}); message("Barber services updated"); await openBarberProfile(activeBarberProfileId); } catch (reason) { error.textContent = reason.message; } };
document.querySelector("#barber-availability-form").onsubmit = async (event) => {
  event.preventDefault();
  error.textContent = "";
  try {
    const shopOpens = shop?.opens_at || "09:00";
    const shopCloses = shop?.closes_at || "20:00";
    const container = document.querySelector("#barber-availability-rows");
    const periods = WEEKDAYS.map((day) => {
      const toggle = container.querySelector(`.day-active-toggle[data-day="${day.id}"]`);
      const isActive = toggle ? toggle.checked : false;
      const startInput = container.querySelector(`[data-day-start="${day.id}"]`);
      const endInput = container.querySelector(`[data-day-end="${day.id}"]`);
      const startsAt = (startInput && startInput.value) || shopOpens;
      const endsAt = (endInput && endInput.value) || shopCloses;
      if (isActive && startsAt >= endsAt) {
        throw new Error(`End time must be after start time on ${day.name}.`);
      }
      return {
        weekday: day.id,
        starts_at: startsAt,
        ends_at: endsAt,
        is_active: isActive
      };
    });
    await request(`/api/barbers/${activeBarberProfileId}/availability`, {
      method: "PUT",
      body: JSON.stringify({ periods })
    });
    message("Weekly availability saved");
    await openBarberProfile(activeBarberProfileId);
  } catch (reason) {
    error.textContent = reason.message;
  }
};
document.querySelector("#barber-leave-form").onsubmit = async (event) => { event.preventDefault(); try { await request(`/api/barbers/${activeBarberProfileId}/exceptions`, {method:"POST",body:JSON.stringify({exception_type:document.querySelector("#barber-exception-type").value,starts_at:new Date(document.querySelector("#barber-exception-start").value).toISOString(),ends_at:new Date(document.querySelector("#barber-exception-end").value).toISOString(),reason:document.querySelector("#barber-exception-reason").value || null,approval_status:"approved"})}); event.target.reset(); message("Calendar exception added"); await openBarberProfile(activeBarberProfileId); } catch (reason) { error.textContent = reason.message; } };
document.querySelector("#preview-barber").onclick = async () => { try { const profile = await request(`/api/barber-profiles/search?barber_number=${encodeURIComponent(document.querySelector("#invite-barber-number").value.trim())}`); document.querySelector("#invite-barber-preview").textContent = `${profile.full_name} · ★ ${profile.career_rating} (${profile.career_rating_count}) · ${profile.experience_years} years`; } catch (reason) { error.textContent = reason.message; } };
document.querySelector("#invite-barber-form").onsubmit = async (event) => { event.preventDefault(); try { const body = await request(`/api/shops/${shopId}/barber-invitations`, {method:"POST",body:JSON.stringify({barber_number:document.querySelector("#invite-barber-number").value.trim()})}); message(`Invitation sent (${body.status})`); } catch (reason) { error.textContent = reason.message; } };

setupGeoHelper({
  latInputId: "#register-latitude",
  lngInputId: "#register-longitude",
  addressInputId: "#register-address",
  statusId: "#register-geo-status",
  pasteInputId: "#register-geo-paste",
  applyPasteBtnId: "#register-geo-apply-paste",
  detectBtnId: "#register-geo-detect",
  fromAddressBtnId: "#register-geo-from-address",
  openGmapsBtnId: "#register-open-gmaps",
  toggleMapBtnId: "#register-toggle-map",
  mapContainerId: "#register-map-container",
  mapCloseBtnId: "#register-map-close",
  mapViewId: "register-map-view"
});

setupGeoHelper({
  latInputId: "#shop-profile-latitude",
  lngInputId: "#shop-profile-longitude",
  addressInputId: "#shop-profile-address",
  statusId: "#shop-profile-geo-status",
  pasteInputId: "#shop-profile-geo-paste",
  applyPasteBtnId: "#shop-profile-geo-apply-paste",
  detectBtnId: "#shop-profile-geo-detect",
  fromAddressBtnId: "#shop-profile-geo-from-address",
  openGmapsBtnId: "#shop-profile-open-gmaps",
  toggleMapBtnId: "#shop-profile-toggle-map",
  mapContainerId: "#shop-profile-map-container",
  mapCloseBtnId: "#shop-profile-map-close",
  mapViewId: "shop-profile-map-view"
});

let staffOffers = [], staffTemplates = [], staffCampaigns = [], offerThemes = [];

function pickDefaultThemeUrl(occasion, gender) {
  const occ = (occasion || "custom").toLowerCase();
  const gen = (gender || "unisex").toLowerCase();
  const exact = offerThemes.find((t) => t.occasion === occ && t.gender === gen);
  if (exact) return exact.url;
  const byGen = offerThemes.find((t) => t.gender === gen);
  if (byGen) return byGen.url;
  const byOcc = offerThemes.find((t) => t.occasion === occ);
  return byOcc ? byOcc.url : "/static/offer-themes/salon-men.jpg";
}

function renderOfferThemeGallery() {
  const gallery = document.querySelector("#offer-theme-gallery");
  const hiddenInput = document.querySelector("#offer-image-url");
  const campImgSelect = document.querySelector("#campaign-image-select");
  if (campImgSelect && offerThemes.length) {
    const prev = campImgSelect.value;
    campImgSelect.innerHTML = offerThemes.map((t) => `<option value="${escapeHtml(t.url)}">${escapeHtml(t.label)}</option>`).join("");
    if (prev) campImgSelect.value = prev;
  }
  if (!gallery || !offerThemes.length) return;
  if (hiddenInput && !hiddenInput.value) {
    hiddenInput.value = pickDefaultThemeUrl(document.querySelector("#offer-occasion")?.value, document.querySelector("#offer-gender")?.value);
  }
  const activeUrl = hiddenInput?.value || "";
  const thumbs = offerThemes.map((t) => {
    const selected = t.url === activeUrl;
    return `<button type="button" data-theme-url="${escapeHtml(t.url)}" style="padding:3px;border-radius:10px;border:${selected ? "2px solid #0f766e" : "1px solid #cbd5e1"};background:${selected ? "#ecfdf5" : "#fff"};display:flex;flex-direction:column;align-items:center;gap:3px;cursor:pointer;">
      <img src="${escapeHtml(t.url)}" alt="${escapeHtml(t.label)}" style="width:58px;height:72px;object-fit:cover;border-radius:7px;" />
      <small style="font-size:0.68rem;font-weight:700;color:#1e293b;">${escapeHtml(t.label)}</small>
    </button>`;
  }).join("");
  const plusBtn = `<button type="button" id="offer-gallery-plus-btn" title="Upload custom flyer photo" style="width:66px;min-height:96px;border-radius:10px;border:2px dashed #94a3b8;background:#f8fafc;color:#0f3d32;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;cursor:pointer;font-weight:800;"><span style="font-size:1.5rem;line-height:1;">+</span><small style="font-size:0.65rem;">Upload</small></button>`;
  gallery.innerHTML = `${thumbs}${plusBtn}`;
  gallery.querySelectorAll("[data-theme-url]").forEach((btn) => btn.addEventListener("click", () => {
    if (hiddenInput) hiddenInput.value = btn.dataset.themeUrl;
    renderOfferThemeGallery();
  }));
  gallery.querySelector("#offer-gallery-plus-btn")?.addEventListener("click", () => {
    document.querySelector("#offer-custom-image")?.click();
  });
}

async function uploadCustomOfferFlyer(file) {
  const fd = new FormData();
  fd.append("image", file);
  const resp = await fetch(`/api/staff/shops/${shopId}/offer-image`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: fd,
  });
  const body = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const detail = formatApiError(body.detail);
    if (resp.status === 404) {
      redirectToStaffRegistration(identifier, detail);
      return;
    }
    throw new Error(detail);
  }
  return body.image_url;
}

document.querySelector("#offer-custom-image")?.addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  error.textContent = "";
  try {
    const url = await uploadCustomOfferFlyer(file);
    offerThemes.push({ url, label: "Custom", occasion: "custom", gender: document.querySelector("#offer-gender")?.value || "unisex" });
    const hiddenEl = document.querySelector("#offer-image-url");
    if (hiddenEl) hiddenEl.value = url;
    renderOfferThemeGallery();
    message("Custom offer flyer uploaded");
  } catch (reason) { error.textContent = reason.message; }
});

document.querySelector("#campaign-custom-image")?.addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  error.textContent = "";
  try {
    const url = await uploadCustomOfferFlyer(file);
    const sel = document.querySelector("#campaign-image-select");
    if (sel) {
      const opt = document.createElement("option");
      opt.value = url;
      opt.textContent = "Custom Uploaded Flyer";
      sel.appendChild(opt);
      sel.value = url;
      updateCampaignPreview();
    }
    message("Custom flyer uploaded");
  } catch (reason) { error.textContent = reason.message; }
});

function renderOfferServiceCheckboxes() {
  const box = document.querySelector("#offer-services-checkboxes");
  if (!box || !shop?.services) return;
  box.innerHTML = shop.services.map((s) => `<label class="checkbox-pill"><input type="checkbox" value="${s.id}" /><span>${escapeHtml(s.name)} (₹${s.price_rupees})</span></label>`).join("");
}

function updateCampaignPreview() {
  const offerId = Number(document.querySelector("#campaign-offer-select")?.value || 0);
  const offer = staffOffers.find((o) => o.id === offerId) || null;
  const subjInput = document.querySelector("#campaign-subject")?.value || "";
  const bodyInput = document.querySelector("#campaign-body")?.value || "";
  const discountStr = offer ? (offer.discount_type === "percent" ? `${offer.discount_value}% OFF` : `₹${offer.discount_value} OFF`) : "Special Offer";
  const validStr = offer?.valid_until ? new Date(offer.valid_until).toLocaleDateString() : "Limited Time";
  const bookingLink = `${window.location.origin}/customer?shop=${shopId}${offer ? `&offer=${offer.promo_code}` : ""}`;
  const replaceVars = (str) => str
    .replaceAll("{{customer_name}}", "Rahul")
    .replaceAll("{{shop_name}}", shop?.name || "Our Salon")
    .replaceAll("{{offer_title}}", offer?.title || "Special Grooming Offer")
    .replaceAll("{{discount}}", discountStr)
    .replaceAll("{{promo_code}}", offer?.promo_code || "FESTIVAL")
    .replaceAll("{{valid_until}}", validStr)
    .replaceAll("{{booking_link}}", bookingLink);
  const prevSubj = document.querySelector("#campaign-preview-subject");
  const prevBody = document.querySelector("#campaign-preview-body");
  if (prevSubj) prevSubj.textContent = replaceVars(subjInput) || "Subject preview...";
  if (prevBody) prevBody.textContent = replaceVars(bodyInput) || "Message preview...";

  const flyerHeadline = document.querySelector("#flyer-preview-headline");
  const flyerImg = document.querySelector("#flyer-preview-img");
  const flyerOcc = document.querySelector("#flyer-preview-occasion");
  const flyerSvcs = document.querySelector("#flyer-preview-services");
  const flyerDisc = document.querySelector("#flyer-preview-discount");
  const flyerCode = document.querySelector("#flyer-preview-code");
  const chosenImg = document.querySelector("#campaign-image-select")?.value || offer?.image_url || pickDefaultThemeUrl(offer?.occasion, offer?.target_gender);
  if (flyerImg && chosenImg) flyerImg.src = chosenImg;
  const occWord = (offer?.occasion || "FESTIVAL").toUpperCase();
  if (flyerHeadline) flyerHeadline.textContent = offer ? `${offer.title} Valid Till ${validStr} ✨` : (replaceVars(subjInput) || "Festival Special Offer ✨");
  if (flyerOcc) flyerOcc.innerHTML = `<span style="color:#c084fc;">${escapeHtml(occWord)}</span> <span style="color:#f5c451;">SPECIAL</span>`;
  if (flyerSvcs) {
    const svcIds = offer?.service_ids || [];
    const matchingSvcs = (shop?.services || []).filter((s) => !svcIds.length || svcIds.includes(s.id)).slice(0, 6);
    flyerSvcs.innerHTML = matchingSvcs.length
      ? matchingSvcs.map((s) => `<div>${escapeHtml(s.name)}</div>`).join("")
      : "<div>All Salon Services</div>";
  }
  if (flyerDisc) flyerDisc.textContent = discountStr;
  if (flyerCode) flyerCode.textContent = offer?.promo_code ? `Use Code: ${offer.promo_code}` : "";
}

function renderStaffOffers() {
  const list = document.querySelector("#offers-list");
  const offerSelect = document.querySelector("#campaign-offer-select");
  if (offerSelect) {
    const prevVal = offerSelect.value;
    offerSelect.innerHTML = '<option value="">No promo attached</option>' + staffOffers.filter((o) => o.is_active).map((o) => `<option value="${o.id}">${escapeHtml(o.title)} (${escapeHtml(o.promo_code)})</option>`).join("");
    if (prevVal) offerSelect.value = prevVal;
  }
  if (!list) return;
  if (!staffOffers.length) {
    list.innerHTML = '<p class="muted">No offers created yet. Create a Diwali, Holi, Eid, or custom offer above.</p>';
    return;
  }
  list.innerHTML = staffOffers.map((o) => {
    const disc = o.discount_type === "percent" ? `${o.discount_value}% OFF` : `₹${o.discount_value} OFF`;
    const maxTxt = o.max_redemptions ? `${o.redemption_count} / ${o.max_redemptions} redeemed` : `${o.redemption_count} redeemed`;
    const statusLabel = o.is_active ? "Active" : "Paused";
    const imgTag = o.image_url ? `<img src="${escapeHtml(o.image_url)}" alt="${escapeHtml(o.title)}" style="width:100%;height:110px;object-fit:cover;border-radius:8px;margin-bottom:6px;" />` : "";
    return `<article class="mini-card">
      ${imgTag}
      <strong>${escapeHtml(o.title)}</strong>
      <span>Code: <code>${escapeHtml(o.promo_code)}</code> · ${disc} · ${escapeHtml(o.occasion.toUpperCase())} · ${escapeHtml((o.target_gender || "unisex").toUpperCase())}</span>
      <small>Valid until ${formatAppDateTime(o.valid_until)} · ${maxTxt} · ${statusLabel}</small>
      <div class="actions">
        <button type="button" data-use-offer="${o.id}">Broadcast</button>
        <button type="button" data-toggle-offer="${o.id}" data-active="${o.is_active ? "1" : "0"}" class="secondary">${o.is_active ? "Pause" : "Activate"}</button>
        <button type="button" data-delete-offer="${o.id}" class="ghost">Delete</button>
      </div>
    </article>`;
  }).join("");
  list.querySelectorAll("[data-use-offer]").forEach((btn) => btn.addEventListener("click", () => {
    const sel = document.querySelector("#campaign-offer-select");
    const offerObj = staffOffers.find((o) => o.id === Number(btn.dataset.useOffer));
    const campImgSel = document.querySelector("#campaign-image-select");
    if (campImgSel && offerObj?.image_url) campImgSel.value = offerObj.image_url;
    if (sel) { sel.value = btn.dataset.useOffer; updateCampaignPreview(); sel.scrollIntoView({ behavior: "smooth", block: "center" }); }
  }));
  list.querySelectorAll("[data-toggle-offer]").forEach((btn) => btn.addEventListener("click", async () => {
    try {
      const nextActive = btn.dataset.active !== "1";
      await request(`/api/staff/shops/${shopId}/offers/${btn.dataset.toggleOffer}`, { method: "PATCH", body: JSON.stringify({ is_active: nextActive }) });
      message(nextActive ? "Offer activated" : "Offer paused");
      await loadOffersAndCampaigns();
    } catch (reason) { error.textContent = reason.message; }
  }));
  list.querySelectorAll("[data-delete-offer]").forEach((btn) => btn.addEventListener("click", async () => {
    try {
      await request(`/api/staff/shops/${shopId}/offers/${btn.dataset.deleteOffer}`, { method: "DELETE" });
      message("Offer deleted");
      await loadOffersAndCampaigns();
    } catch (reason) { error.textContent = reason.message; }
  }));
}

function renderStaffTemplates() {
  const select = document.querySelector("#campaign-template-select");
  const list = document.querySelector("#templates-list");
  if (select) {
    select.innerHTML = '<option value="">-- Choose a template --</option>' + staffTemplates.map((t, idx) => `<option value="${idx}">${t.is_preset ? "[Preset] " : ""}${escapeHtml(t.name)}</option>`).join("");
  }
  const customOnly = staffTemplates.filter((t) => !t.is_preset);
  if (list) {
    list.innerHTML = customOnly.length
      ? customOnly.map((t) => `<article class="mini-card"><strong>${escapeHtml(t.name)}</strong><span>${escapeHtml(t.subject)}</span><small>${escapeHtml(t.occasion.toUpperCase())}</small><div class="actions"><button type="button" data-delete-tpl="${t.id}" class="ghost">Delete</button></div></article>`).join("")
      : '<p class="muted">No saved custom templates yet. Edit a message above and click "Save as custom template".</p>';
    list.querySelectorAll("[data-delete-tpl]").forEach((btn) => btn.addEventListener("click", async () => {
      try {
        await request(`/api/staff/shops/${shopId}/offer-templates/${btn.dataset.deleteTpl}`, { method: "DELETE" });
        message("Template deleted");
        await loadOffersAndCampaigns();
      } catch (reason) { error.textContent = reason.message; }
    }));
  }
}

function renderStaffCampaigns() {
  const list = document.querySelector("#campaigns-list");
  if (!list) return;
  if (!staffCampaigns.length) {
    list.innerHTML = '<p class="muted">No broadcasts sent yet.</p>';
    return;
  }
  list.innerHTML = staffCampaigns.map((c) => `<article class="mini-card">
    <strong>${escapeHtml(c.subject)}</strong>
    <span>Segment: ${escapeHtml(c.audience_segment)} · Channel: ${escapeHtml(c.channel.toUpperCase())}</span>
    <small>Targeted: ${c.recipient_count} · Sent: ${c.sent_count} · Failed: ${c.failed_count} · ${formatAppDateTime(c.created_at)}</small>
  </article>`).join("");
}

async function loadOffersAndCampaigns() {
  if (!shopId || !["owner", "manager"].includes(staffRole)) return;
  renderOfferServiceCheckboxes();
  const [offers, templates, campaigns, themes] = await Promise.all([
    request(`/api/staff/shops/${shopId}/offers`),
    request(`/api/staff/shops/${shopId}/offer-templates`),
    request(`/api/staff/shops/${shopId}/campaigns`),
    fetch("/api/offer-themes").then((r) => r.json()).catch(() => []),
  ]);
  staffOffers = offers || [];
  staffTemplates = templates || [];
  staffCampaigns = campaigns || [];
  offerThemes = themes || [];
  renderOfferThemeGallery();
  renderStaffOffers();
  renderStaffTemplates();
  renderStaffCampaigns();
  updateCampaignPreview();
}

["#offer-occasion", "#offer-gender"].forEach((sel) => {
  document.querySelector(sel)?.addEventListener("change", () => {
    const hiddenInput = document.querySelector("#offer-image-url");
    if (hiddenInput) {
      hiddenInput.value = pickDefaultThemeUrl(document.querySelector("#offer-occasion")?.value, document.querySelector("#offer-gender")?.value);
      renderOfferThemeGallery();
    }
  });
});

document.querySelector("#offer-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const selectedServiceIds = Array.from(document.querySelectorAll("#offer-services-checkboxes input:checked")).map((el) => Number(el.value));
    const validUntilVal = document.querySelector("#offer-valid-until").value;
    const maxRedVal = document.querySelector("#offer-max-redemptions").value;
    await request(`/api/staff/shops/${shopId}/offers`, {
      method: "POST",
      body: JSON.stringify({
        title: document.querySelector("#offer-title").value.trim(),
        occasion: document.querySelector("#offer-occasion").value,
        target_gender: document.querySelector("#offer-gender")?.value || "unisex",
        image_url: document.querySelector("#offer-image-url")?.value || null,
        discount_type: document.querySelector("#offer-discount-type").value,
        discount_value: Number(document.querySelector("#offer-discount-value").value),
        promo_code: document.querySelector("#offer-promo-code").value.trim().toUpperCase(),
        valid_until: new Date(validUntilVal).toISOString(),
        max_redemptions: maxRedVal ? Number(maxRedVal) : null,
        description: document.querySelector("#offer-description").value.trim() || null,
        service_ids: selectedServiceIds.length ? selectedServiceIds : null,
      }),
    });
    event.target.reset();
    if (document.querySelector("#offer-image-url")) document.querySelector("#offer-image-url").value = "";
    renderOfferThemeGallery();
    message("Festival offer created");
    await loadOffersAndCampaigns();
  } catch (reason) { error.textContent = reason.message; }
});

document.querySelector("#campaign-template-select")?.addEventListener("change", (event) => {
  const idx = event.target.value;
  if (idx === "") return;
  const tpl = staffTemplates[Number(idx)];
  if (!tpl) return;
  document.querySelector("#campaign-subject").value = tpl.subject;
  document.querySelector("#campaign-body").value = tpl.body_template;
  const campImgSel = document.querySelector("#campaign-image-select");
  if (campImgSel && tpl.image_url) campImgSel.value = tpl.image_url;
  updateCampaignPreview();
});

["#campaign-offer-select", "#campaign-image-select", "#campaign-subject", "#campaign-body"].forEach((sel) => {
  document.querySelector(sel)?.addEventListener("input", updateCampaignPreview);
  document.querySelector(sel)?.addEventListener("change", updateCampaignPreview);
});

document.querySelector("#download-flyer-btn")?.addEventListener("click", async () => {
  const offerId = Number(document.querySelector("#campaign-offer-select")?.value || 0);
  const offer = staffOffers.find((o) => o.id === offerId) || null;
  const imgUrl = document.querySelector("#campaign-image-select")?.value || offer?.image_url || "/static/offer-themes/holi-women.jpg";
  const canvas = document.createElement("canvas");
  canvas.width = 640; canvas.height = 860;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#06070b"; ctx.fillRect(0, 0, 640, 860);
  ctx.fillStyle = "#f5c451"; ctx.font = "bold 16px sans-serif"; ctx.textAlign = "center";
  ctx.fillText((shop?.name || "GROOMNIZE SALON").toUpperCase(), 320, 42);
  ctx.fillStyle = "#ffffff"; ctx.font = "italic bold 28px sans-serif";
  const validStr = offer?.valid_until ? new Date(offer.valid_until).toLocaleDateString() : "Limited Time";
  ctx.fillText(offer ? `${offer.title} Valid Till ${validStr}` : "Festival Special Offer", 320, 86);
  try {
    const img = new Image(); img.crossOrigin = "anonymous";
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = imgUrl; });
    ctx.drawImage(img, 20, 120, 280, 560);
  } catch (_) {}
  ctx.fillStyle = "#c084fc"; ctx.font = "900 32px sans-serif";
  ctx.fillText(`${(offer?.occasion || "FESTIVAL").toUpperCase()} SPECIAL`, 470, 195);
  ctx.fillStyle = "#ffffff"; ctx.font = "bold 20px sans-serif";
  const svcIds = offer?.service_ids || [];
  const svcs = (shop?.services || []).filter((s) => !svcIds.length || svcIds.includes(s.id)).slice(0, 6);
  (svcs.length ? svcs.map((s) => s.name) : ["All Salon Services"]).forEach((name, idx) => ctx.fillText(name, 470, 265 + idx * 38));
  ctx.fillStyle = "#f5c451"; ctx.font = "900 34px sans-serif";
  const discTxt = offer ? (offer.discount_type === "percent" ? `${offer.discount_value}% OFF` : `₹${offer.discount_value} OFF`) : "SPECIAL DEAL";
  ctx.fillText(discTxt, 470, 560);
  if (offer?.promo_code) { ctx.fillStyle = "#e2e8f0"; ctx.font = "bold 20px monospace"; ctx.fillText(`CODE: ${offer.promo_code}`, 470, 605); }
  ctx.fillStyle = "#ffffff"; ctx.font = "italic bold 28px sans-serif";
  ctx.fillText("Book your appointment", 320, 760);
  ctx.fillStyle = "#f5c451"; ctx.font = "bold 18px sans-serif";
  ctx.fillText("Hurry Up! Don't miss this opportunity", 320, 805);
  const a = document.createElement("a");
  a.download = `${(offer?.promo_code || "offer").toLowerCase()}-flyer.png`;
  a.href = canvas.toDataURL("image/png");
  a.click();
});

document.querySelectorAll("[data-placeholder]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const bodyEl = document.querySelector("#campaign-body");
    if (!bodyEl) return;
    bodyEl.value += (bodyEl.value && !bodyEl.value.endsWith(" ") ? " " : "") + `{{${btn.dataset.placeholder}}}`;
    updateCampaignPreview();
  });
});

document.querySelector("#save-template-btn")?.addEventListener("click", async () => {
  const subject = document.querySelector("#campaign-subject").value.trim();
  const body_template = document.querySelector("#campaign-body").value.trim();
  if (!subject || !body_template) { error.textContent = "Enter subject and message template first"; return; }
  const name = window.prompt("Name for this custom template (e.g. My Diwali VIP Offer):");
  if (!name || name.trim().length < 2) return;
  try {
    await request(`/api/staff/shops/${shopId}/offer-templates`, {
      method: "POST",
      body: JSON.stringify({ name: name.trim(), occasion: "custom", subject, body_template }),
    });
    message("Custom template saved");
    await loadOffersAndCampaigns();
  } catch (reason) { error.textContent = reason.message; }
});

document.querySelector("#campaign-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    const offerIdVal = document.querySelector("#campaign-offer-select").value;
    const tplIdx = document.querySelector("#campaign-template-select").value;
    const tplObj = tplIdx !== "" ? staffTemplates[Number(tplIdx)] : null;
    const res = await request(`/api/staff/shops/${shopId}/campaigns/broadcast`, {
      method: "POST",
      body: JSON.stringify({
        offer_id: offerIdVal ? Number(offerIdVal) : null,
        template_id: tplObj?.id || null,
        subject: document.querySelector("#campaign-subject").value.trim(),
        body_template: document.querySelector("#campaign-body").value.trim(),
        audience_segment: document.querySelector("#campaign-audience").value,
        channel: document.querySelector("#campaign-channel").value,
        image_url: document.querySelector("#campaign-image-select")?.value || null,
      }),
    });
    message(`Broadcast complete: ${res.sent_count} sent, ${res.failed_count} failed (out of ${res.recipient_count} past customers)`);
    await loadOffersAndCampaigns();
  } catch (reason) { error.textContent = reason.message; }
});

export {};

function renderTeamInvitations(items) {
  const list = document.querySelector("#team-invitations-list");
  if (!list) return;
  if (!items || !items.length) {
    list.innerHTML = "";
    return;
  }
  list.innerHTML = items.map((inv) => {
    const badge = inv.status === "pending" ? "⏳ Pending Email Approval" : inv.status === "approved" ? "✓ Approved & Added" : "✕ Declined";
    return `<article class="mini-card">
      <strong>${escapeHtml(inv.name)} (${escapeHtml(inv.invite_type.toUpperCase())} · ${escapeHtml(inv.role)})</strong>
      <span>${escapeHtml(inv.email)} · ${badge}</span>
      <div class="actions">
        ${inv.status === "pending" ? `<button type="button" data-cancel-team-invite="${inv.id}" class="ghost">Cancel invite</button>` : ""}
      </div>
    </article>`;
  }).join("");
  list.querySelectorAll("[data-cancel-team-invite]").forEach((btn) => btn.addEventListener("click", async () => {
    try {
      await request(`/api/shops/${shopId}/team-invitations/${btn.dataset.cancelTeamInvite}`, { method: "DELETE" });
      message("Invitation cancelled");
      await refreshAll();
    } catch (reason) { error.textContent = reason.message; }
  }));
}

const _inviteToken = new URLSearchParams(location.search).get("invite_token");
if (_inviteToken) {
  document.querySelector("#login-panel")?.classList.add("hidden");
  document.querySelector("#registration-panel")?.classList.add("hidden");
  document.querySelector("#staff-auth-tabs-wrap")?.classList.add("hidden");
  const panel = document.querySelector("#team-invite-panel");
  panel?.classList.remove("hidden");
  fetch(`/api/team-invitations/${encodeURIComponent(_inviteToken)}`)
    .then(async (r) => {
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(formatApiError(data.detail));
      document.querySelector("#team-invite-heading").textContent = `Join ${data.shop_name}`;
      document.querySelector("#team-invite-desc").textContent = `Hi ${data.name}, you have been invited as ${data.invite_type === "barber" ? "Barber" : data.role} (${data.email}). Set a password and approve to join.`;
    })
    .catch((err) => {
      document.querySelector("#team-invite-heading").textContent = "Invitation Link Not Valid";
      document.querySelector("#team-invite-desc").textContent = err.message || "This invitation link is no longer valid.";
      document.querySelector("#team-invite-form")?.classList.add("hidden");
      error.textContent = err.message;
    });

  document.querySelector("#team-invite-form")?.addEventListener("submit", async (e) => {
    e.preventDefault(); error.textContent = "";
    try {
      const pw = document.querySelector("#team-invite-password").value;
      const r = await fetch(`/api/team-invitations/${encodeURIComponent(_inviteToken)}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve", password: pw })
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(formatApiError(body.detail));
      panel?.classList.add("hidden");
      document.querySelector("#login-panel")?.classList.remove("hidden");
      document.querySelector("#staff-auth-tabs-wrap")?.classList.remove("hidden");
      history.replaceState({}, "", "/staff");
      message(body.message || "Approved! You can now sign in.");
    } catch (err) { error.textContent = err.message; }
  });

  document.querySelector("#team-invite-decline")?.addEventListener("click", async () => {
    error.textContent = "";
    try {
      const r = await fetch(`/api/team-invitations/${encodeURIComponent(_inviteToken)}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reject" })
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(formatApiError(body.detail));
      document.querySelector("#team-invite-form")?.classList.add("hidden");
      document.querySelector("#team-invite-heading").textContent = "Invitation Declined";
      document.querySelector("#team-invite-desc").textContent = "You have declined this invitation. This link is no longer valid and you may close this page.";
      message(body.message || "Invitation declined.");
    } catch (err) { error.textContent = err.message; }
  });
}

if (!accessToken && !_inviteToken && new URLSearchParams(location.search).get("mode") === "register") {
  document.querySelector("#tab-staff-register")?.click();
}
