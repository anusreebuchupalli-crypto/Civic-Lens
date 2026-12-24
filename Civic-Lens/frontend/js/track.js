/* Track Complaint page: public lookup by ID, stepper, timeline, map, before/after viewer */
document.addEventListener('DOMContentLoaded', async () => {
  await CivicLens.initSession('/track');

  const form = document.getElementById('track-form');
  const input = document.getElementById('track-code-input');
  const alertBox = document.getElementById('track-alert');
  const resultEl = document.getElementById('track-result');
  let trackMap = null;
  let trackMarker = null;

  async function lookup(code) {
    const cleanCode = code.trim().toUpperCase();
    if (!cleanCode) return;
    alertBox.classList.add('hidden');
    resultEl.classList.add('hidden');

    const btn = document.getElementById('track-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Searching...';

    try {
      const data = await CivicLens.api(`/api/public/track/${encodeURIComponent(cleanCode)}`);
      const c = data.complaint;

      document.getElementById('res-code').textContent = c.complaint_code;
      document.getElementById('res-title').textContent = c.title;
      document.getElementById('res-status-badge').innerHTML = CivicLens.statusBadge(c.status);
      document.getElementById('res-priority-badge').innerHTML = CivicLens.priorityBadge(c.priority);
      document.getElementById('res-stepper').innerHTML = CivicLens.statusStepperHtml(c.status);

      document.getElementById('res-category').textContent = c.category;
      document.getElementById('res-location').textContent = c.location_text;
      document.getElementById('res-description').textContent = c.description;
      document.getElementById('res-created').textContent = CivicLens.formatDate(c.created_at);
      document.getElementById('res-updated').textContent = CivicLens.formatDate(c.updated_at);

      const resolvedRow = document.getElementById('res-resolved-row');
      if (c.resolved_at) {
        document.getElementById('res-resolved').textContent = CivicLens.formatDate(c.resolved_at);
        resolvedRow.classList.remove('hidden');
      } else {
        resolvedRow.classList.add('hidden');
      }

      document.getElementById('res-worker').textContent = c.assignment
        ? `${c.assignment.worker_name} (${c.assignment.worker_department})`
        : 'Not assigned yet';

      const dupBanner = document.getElementById('res-duplicate-banner');
      if (c.is_duplicate_suspected && c.duplicate_reference) {
        dupBanner.innerHTML = `<div><strong>Suspected Duplicate Flag:</strong> Flagged as potentially related to <strong>${CivicLens.esc(c.duplicate_reference.complaint_code)}</strong> (${c.duplicate_distance_m ?? '—'} m away). Maintained separately for admin review.</div>`;
        dupBanner.classList.remove('hidden');
      } else {
        dupBanner.classList.add('hidden');
      }

      const imgWrap = document.getElementById('res-image-wrap');
      const imgEl = document.getElementById('res-image');
      if (c.image_url) {
        imgEl.src = c.image_url;
        imgEl.onclick = () => CivicLens.openImageModal(c.image_url, `${c.complaint_code} — Submitted Image`);
        imgWrap.classList.remove('hidden');
      } else {
        imgWrap.classList.add('hidden');
      }

      document.getElementById('res-timeline').innerHTML = CivicLens.timelineHtml(c.updates);
      resultEl.classList.remove('hidden');

      const mapWrap = document.getElementById('res-map-wrap');
      if (c.latitude !== null && c.longitude !== null) {
        mapWrap.classList.remove('hidden');
        const lat = Number(c.latitude);
        const lng = Number(c.longitude);
        setTimeout(() => {
          if (!trackMap) {
            trackMap = L.map('track-map').setView([lat, lng], 15);
            L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
              maxZoom: 19,
              attribution: '&copy; OpenStreetMap contributors',
            }).addTo(trackMap);
          } else {
            trackMap.setView([lat, lng], 15);
            trackMap.invalidateSize();
          }
          if (trackMarker) trackMap.removeLayer(trackMarker);
          trackMarker = L.marker([lat, lng], {
            icon: CivicLens.createColoredMarkerIcon(c.status),
          })
            .addTo(trackMap)
            .bindPopup(`<strong>${CivicLens.esc(c.complaint_code)}</strong><br>${CivicLens.esc(c.location_text)}`)
            .openPopup();
        }, 100);
      } else {
        mapWrap.classList.add('hidden');
      }

      // Keep URL query param in sync
      const url = new URL(window.location.href);
      url.searchParams.set('id', cleanCode);
      window.history.replaceState({}, '', url);
    } catch (err) {
      alertBox.className = 'alert alert-danger';
      alertBox.textContent = err.message;
      alertBox.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Check Status';
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    lookup(input.value);
  });

  // Auto-load if `?id=...` was provided
  const params = new URLSearchParams(window.location.search);
  const initialId = params.get('id');
  if (initialId) {
    input.value = initialId.toUpperCase();
    lookup(initialId);
  }
});
