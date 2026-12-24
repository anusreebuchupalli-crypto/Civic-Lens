/* Homepage script: live stats, quick track form, public Leaflet issues map */
document.addEventListener('DOMContentLoaded', async () => {
  await CivicLens.initSession('/');

  const quickForm = document.getElementById('quick-track-form');
  quickForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const id = document.getElementById('quick-track-input').value.trim().toUpperCase();
    if (id) window.location.href = `/track?id=${encodeURIComponent(id)}`;
  });

  // Load live public statistics from SQLite backend
  try {
    const stats = await CivicLens.api('/api/public/stats');
    document.getElementById('stat-total').textContent = stats.total;
    document.getElementById('stat-resolved').textContent = stats.resolved;
    document.getElementById('stat-pending').textContent = stats.pending;
    document.getElementById('stat-rate').textContent = `${stats.resolution_rate}%`;
  } catch (err) {
    console.error('Could not load stats:', err);
  }

  // Populate filter dropdowns
  const catSelect = document.getElementById('map-filter-category');
  const statusSelect = document.getElementById('map-filter-status');
  CivicLens.CATEGORIES.forEach((c) => {
    const opt = document.createElement('option');
    opt.value = c;
    opt.textContent = c;
    catSelect.appendChild(opt);
  });
  CivicLens.STATUS_STEPS.forEach((s) => {
    const opt = document.createElement('option');
    opt.value = s;
    opt.textContent = s;
    statusSelect.appendChild(opt);
  });

  // Initialize Leaflet map centered on India (auto-fits markers once complaints exist)
  const mapEl = document.getElementById('home-map');
  if (!mapEl || typeof L === 'undefined') return;

  const map = L.map('home-map').setView([20.5937, 78.9629], 5);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors',
  }).addTo(map);

  const markerLayer = L.layerGroup().addTo(map);

  async function loadMapIssues() {
    const params = new URLSearchParams();
    if (catSelect.value) params.set('category', catSelect.value);
    if (statusSelect.value) params.set('status', statusSelect.value);
    const countEl = document.getElementById('map-issue-count');

    try {
      const data = await CivicLens.api(`/api/public/map-issues?${params.toString()}`);
      markerLayer.clearLayers();
      const issues = data.issues || [];

      if (issues.length === 0) {
        countEl.textContent = 'No pinned complaints match the selected filter yet. Be the first to report a civic issue.';
        return;
      }

      const bounds = [];
      issues.forEach((issue) => {
        const lat = Number(issue.latitude);
        const lng = Number(issue.longitude);
        if (Number.isNaN(lat) || Number.isNaN(lng)) return;

        const marker = L.marker([lat, lng], {
          icon: CivicLens.createColoredMarkerIcon(issue.status),
        }).bindPopup(`
          <div style="min-width:200px;font-family:Inter,sans-serif;">
            <div style="margin-bottom:4px;"><strong>${CivicLens.esc(issue.complaint_code)}</strong></div>
            <div style="font-weight:600;margin-bottom:4px;">${CivicLens.esc(issue.title)}</div>
            <div style="font-size:12px;color:#475569;margin-bottom:4px;">${CivicLens.esc(issue.category)}</div>
            <div style="font-size:12px;color:#64748b;margin-bottom:6px;">${CivicLens.esc(issue.location_text)}</div>
            <div style="margin-bottom:6px;">${CivicLens.statusBadge(issue.status)} ${CivicLens.priorityBadge(issue.priority)}</div>
            <a href="/track?id=${encodeURIComponent(issue.complaint_code)}" style="font-size:12px;font-weight:600;">Track details &rarr;</a>
          </div>
        `);
        markerLayer.addLayer(marker);
        bounds.push([lat, lng]);
      });

      if (bounds.length === 1) {
        map.setView(bounds[0], 14);
      } else if (bounds.length > 1) {
        map.fitBounds(bounds, { padding: [35, 35], maxZoom: 15 });
      }
      countEl.textContent = `Showing ${issues.length} pinned civic complaint${issues.length === 1 ? '' : 's'} on OpenStreetMap.`;
    } catch (err) {
      countEl.textContent = 'Unable to load map issues right now.';
    }
  }

  catSelect.addEventListener('change', loadMapIssues);
  statusSelect.addEventListener('change', loadMapIssues);
  loadMapIssues();
});
