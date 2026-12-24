/* Report Issue page: Leaflet pin picker, GPS capture, live duplicate alert, image preview, submit */
document.addEventListener('DOMContentLoaded', async () => {
  const user = await CivicLens.initSession('/report');
  const authGate = document.getElementById('auth-gate');
  const authGateMsg = document.getElementById('auth-gate-msg');
  const form = document.getElementById('report-form');
  const successCard = document.getElementById('submit-success-card');

  if (!user) {
    authGate.classList.remove('hidden');
    return;
  }
  if (user.role !== 'citizen') {
    authGateMsg.textContent = `You are currently signed in as ${CivicLens.roleLabel(user.role)}. Please log in with a Citizen account to submit new complaints.`;
    authGate.classList.remove('hidden');
    return;
  }

  form.classList.remove('hidden');

  // Populate categories
  const catSelect = document.getElementById('issue-category');
  CivicLens.CATEGORIES.forEach((c) => {
    const opt = document.createElement('option');
    opt.value = c;
    opt.textContent = c;
    catSelect.appendChild(opt);
  });

  // Image preview
  const imageInput = document.getElementById('issue-image');
  const imagePreview = document.getElementById('image-preview');
  imageInput.addEventListener('change', () => {
    const file = imageInput.files?.[0];
    if (!file) {
      imagePreview.classList.add('hidden');
      imagePreview.src = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      imagePreview.src = e.target.result;
      imagePreview.classList.remove('hidden');
    };
    reader.readAsDataURL(file);
  });

  // Initialize Leaflet pin-picker map
  const map = L.map('picker-map').setView([20.5937, 78.9629], 5);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors',
  }).addTo(map);

  const latInput = document.getElementById('issue-lat');
  const lngInput = document.getElementById('issue-lng');
  const dupWarning = document.getElementById('duplicate-warning');
  let marker = null;
  let dupTimer = null;

  function placePin(lat, lng, zoom = null) {
    const fixedLat = Number(lat.toFixed(6));
    const fixedLng = Number(lng.toFixed(6));
    latInput.value = fixedLat;
    lngInput.value = fixedLng;

    if (!marker) {
      marker = L.marker([fixedLat, fixedLng], { draggable: true }).addTo(map);
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        latInput.value = pos.lat.toFixed(6);
        lngInput.value = pos.lng.toFixed(6);
        scheduleDuplicateCheck();
      });
    } else {
      marker.setLatLng([fixedLat, fixedLng]);
    }
    if (zoom) map.setView([fixedLat, fixedLng], zoom);
    scheduleDuplicateCheck();
  }

  map.on('click', (e) => placePin(e.latlng.lat, e.latlng.lng));

  // Sync manual coordinate entry back to map
  function onCoordInput() {
    const lat = parseFloat(latInput.value);
    const lng = parseFloat(lngInput.value);
    if (!Number.isNaN(lat) && !Number.isNaN(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      if (!marker) {
        marker = L.marker([lat, lng], { draggable: true }).addTo(map);
      } else {
        marker.setLatLng([lat, lng]);
      }
      map.setView([lat, lng], Math.max(map.getZoom(), 14));
      scheduleDuplicateCheck();
    }
  }
  latInput.addEventListener('change', onCoordInput);
  lngInput.addEventListener('change', onCoordInput);

  // GPS Capture
  document.getElementById('btn-use-gps').addEventListener('click', () => {
    if (!navigator.geolocation) {
      CivicLens.toast('Geolocation is not supported by your browser.', 'warning');
      return;
    }
    CivicLens.toast('Fetching your current location...', 'info');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        placePin(pos.coords.latitude, pos.coords.longitude, 16);
        CivicLens.toast('Location captured on map.', 'success');
      },
      () => CivicLens.toast('Unable to capture GPS location. Please click on the map instead.', 'warning'),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  });

  // Smart duplicate pre-check (informs citizen without blocking or auto-merging)
  function scheduleDuplicateCheck() {
    clearTimeout(dupTimer);
    dupTimer = setTimeout(async () => {
      const category = catSelect.value;
      const lat = latInput.value.trim();
      const lng = lngInput.value.trim();
      if (!category || !lat || !lng) {
        dupWarning.classList.add('hidden');
        return;
      }
      try {
        const res = await CivicLens.api('/api/complaints/check-duplicate', {
          method: 'POST',
          body: { category, latitude: lat, longitude: lng },
        });
        if (res.possible_duplicate) {
          const d = res.possible_duplicate;
          dupWarning.innerHTML = `
            <div>
              <strong>Possible Duplicate Detected (${d.distance_m} m away):</strong><br>
              An existing complaint <span class="code-chip">${CivicLens.esc(d.complaint_code)}</span> —
              "${CivicLens.esc(d.title)}" (${CivicLens.esc(d.status)}) is nearby in the same category.<br>
              <span style="font-size:0.82rem;">You can still submit; CivicLens will flag this for admin review and will <strong>not</strong> automatically merge it.</span>
            </div>
          `;
          dupWarning.classList.remove('hidden');
        } else {
          dupWarning.classList.add('hidden');
        }
      } catch {
        dupWarning.classList.add('hidden');
      }
    }, 350);
  }
  catSelect.addEventListener('change', scheduleDuplicateCheck);

  // Submit complaint
  const alertBox = document.getElementById('report-alert');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    alertBox.classList.add('hidden');
    const btn = document.getElementById('btn-submit-report');
    btn.disabled = true;
    btn.textContent = 'Submitting Complaint...';

    const fd = new FormData();
    fd.append('title', document.getElementById('issue-title').value.trim());
    fd.append('category', catSelect.value);
    fd.append('location_text', document.getElementById('issue-location').value.trim());
    fd.append('description', document.getElementById('issue-description').value.trim());
    if (latInput.value.trim()) fd.append('latitude', latInput.value.trim());
    if (lngInput.value.trim()) fd.append('longitude', lngInput.value.trim());
    if (imageInput.files?.[0]) fd.append('image', imageInput.files[0]);

    try {
      const res = await CivicLens.api('/api/complaints', { method: 'POST', body: fd });
      const code = res.complaint.complaint_code;
      document.getElementById('success-code').textContent = code;
      document.getElementById('success-track-link').href = `/track?id=${encodeURIComponent(code)}`;

      const dupNote = document.getElementById('success-duplicate-note');
      if (res.possible_duplicate_flagged && res.duplicate_reference) {
        dupNote.innerHTML = `<div><strong>Note:</strong> This complaint was flagged as a possible duplicate of <strong>${CivicLens.esc(res.duplicate_reference.complaint_code)}</strong> (${res.duplicate_reference.distance_m} m away) for admin review. It has been saved as a separate complaint.</div>`;
        dupNote.classList.remove('hidden');
      } else {
        dupNote.classList.add('hidden');
      }

      form.classList.add('hidden');
      successCard.classList.remove('hidden');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      CivicLens.toast(`Complaint ${code} submitted!`, 'success');
    } catch (err) {
      alertBox.className = 'alert alert-danger';
      alertBox.textContent = err.message;
      alertBox.classList.remove('hidden');
      CivicLens.toast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Submit Civic Complaint';
    }
  });

  document.getElementById('btn-report-another').addEventListener('click', () => {
    form.reset();
    imagePreview.classList.add('hidden');
    dupWarning.classList.add('hidden');
    if (marker) {
      map.removeLayer(marker);
      marker = null;
    }
    successCard.classList.add('hidden');
    form.classList.remove('hidden');
    setTimeout(() => map.invalidateSize(), 150);
  });
});
