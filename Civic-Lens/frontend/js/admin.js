/* Admin Dashboard: complaints table, filters, duplicate review, worker assignment, Chart.js analytics, map */
document.addEventListener('DOMContentLoaded', async () => {
  const user = await CivicLens.initSession('/admin');
  if (!user || user.role !== 'admin') {
    window.location.href = '/login?role=admin&next=/admin';
    return;
  }

  document.getElementById('admin-welcome').textContent =
    `Signed in as ${user.full_name} (${user.department}).`;

  // Populate filter selects
  const catFilter = document.getElementById('a-filter-category');
  const statusFilter = document.getElementById('a-filter-status');
  const priorityFilter = document.getElementById('a-filter-priority');
  const searchFilter = document.getElementById('a-filter-search');
  const dupsFilter = document.getElementById('a-filter-dups');

  CivicLens.CATEGORIES.forEach((c) => {
    const o = document.createElement('option');
    o.value = c;
    o.textContent = c;
    catFilter.appendChild(o);
  });
  CivicLens.STATUS_STEPS.forEach((s) => {
    const o = document.createElement('option');
    o.value = s;
    o.textContent = s;
    statusFilter.appendChild(o);
  });

  let workersCache = [];
  let charts = {};
  let adminMap = null;
  let adminMarkerLayer = null;
  let modalMap = null;

  // Tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const tab = btn.dataset.tab;
      ['complaints', 'analytics', 'map', 'workers'].forEach((t) => {
        document.getElementById(`panel-${t}`).classList.toggle('hidden', t !== tab);
      });
      if (tab === 'analytics') loadAnalytics();
      if (tab === 'map') loadAdminMap();
      if (tab === 'workers') loadWorkers();
    });
  });

  async function loadAnalytics() {
    try {
      const data = await CivicLens.api('/api/admin/analytics');
      const s = data.summary;
      document.getElementById('a-stat-total').textContent = s.total;
      document.getElementById('a-stat-rate').textContent = `${s.resolution_rate}% resolved`;
      document.getElementById('a-stat-pending').textContent = s.pending;
      document.getElementById('a-stat-high').textContent = `${s.high_priority_open} high priority open`;
      document.getElementById('a-stat-resolved').textContent = s.resolved;
      document.getElementById('a-stat-citizens').textContent = `${s.total_citizens} registered citizen${s.total_citizens === 1 ? '' : 's'}`;
      document.getElementById('a-stat-dups').textContent = s.suspected_duplicates;
      document.getElementById('a-stat-workers').textContent = `${s.active_workers} active worker${s.active_workers === 1 ? '' : 's'}`;

      if (typeof Chart === 'undefined') return;
      if (document.getElementById('panel-analytics').classList.contains('hidden')) return;

      Object.values(charts).forEach((ch) => ch.destroy());
      charts = {};

      // Category Bar Chart
      charts.category = new Chart(document.getElementById('chart-category'), {
        type: 'bar',
        data: {
          labels: Object.keys(data.by_category).map((l) => l.length > 18 ? `${l.slice(0, 16)}…` : l),
          datasets: [{
            label: 'Complaints',
            data: Object.values(data.by_category),
            backgroundColor: '#2563eb',
            borderRadius: 6,
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
        },
      });

      // Status Doughnut Chart
      charts.status = new Chart(document.getElementById('chart-status'), {
        type: 'doughnut',
        data: {
          labels: Object.keys(data.by_status),
          datasets: [{
            data: Object.values(data.by_status),
            backgroundColor: ['#0284c7', '#4f46e5', '#d97706', '#2563eb', '#16a34a'],
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { position: 'bottom' } },
        },
      });

      // Priority Bar Chart
      charts.priority = new Chart(document.getElementById('chart-priority'), {
        type: 'bar',
        data: {
          labels: Object.keys(data.by_priority),
          datasets: [{
            label: 'Complaints',
            data: Object.values(data.by_priority),
            backgroundColor: ['#16a34a', '#d97706', '#dc2626'],
            borderRadius: 6,
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
        },
      });

      // Monthly Trend Chart
      const trend = data.monthly_trend || [];
      charts.trend = new Chart(document.getElementById('chart-trend'), {
        type: 'line',
        data: {
          labels: trend.length ? trend.map((t) => t.month) : ['No data yet'],
          datasets: [
            {
              label: 'Submitted',
              data: trend.length ? trend.map((t) => t.total) : [0],
              borderColor: '#1d4ed8',
              backgroundColor: 'rgba(29,78,216,0.12)',
              fill: true,
              tension: 0.3,
            },
            {
              label: 'Resolved',
              data: trend.length ? trend.map((t) => t.resolved) : [0],
              borderColor: '#16a34a',
              backgroundColor: 'rgba(22,163,74,0.12)',
              fill: true,
              tension: 0.3,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
        },
      });
    } catch (err) {
      CivicLens.toast(err.message, 'error');
    }
  }

  async function loadWorkers() {
    try {
      const data = await CivicLens.api('/api/admin/workers');
      workersCache = data.workers || [];
      const wrap = document.getElementById('admin-workers-table');
      if (workersCache.length === 0) {
        wrap.innerHTML = '<div class="card empty-state"><h4>No field workers found</h4></div>';
        return;
      }
      wrap.innerHTML = `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Department</th>
                <th>Active / Resolved</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${workersCache.map((w) => `
                <tr>
                  <td>
                    <strong>${CivicLens.esc(w.full_name)}</strong>
                    <div class="text-muted" style="font-size:0.78rem;">${CivicLens.esc(w.email)}</div>
                    ${w.phone ? `<div class="text-muted" style="font-size:0.76rem;">${CivicLens.esc(w.phone)}</div>` : ''}
                  </td>
                  <td>
                    ${CivicLens.esc(w.department)}
                    ${w.specialization ? `<div class="text-muted" style="font-size:0.76rem;">${CivicLens.esc(w.specialization)}</div>` : ''}
                  </td>
                  <td><strong>${w.active_tasks}</strong> active &middot; <span style="color:var(--success-text);">${w.resolved_tasks}</span> done</td>
                  <td>${w.is_active ? '<span class="badge badge-resolved">Active</span>' : '<span class="badge badge-high">Inactive</span>'}</td>
                  <td>
                    <button type="button" class="btn btn-secondary btn-sm btn-toggle-worker" data-id="${w.id}">
                      ${w.is_active ? 'Deactivate' : 'Activate'}
                    </button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
      wrap.querySelectorAll('.btn-toggle-worker').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await CivicLens.api(`/api/admin/workers/${btn.dataset.id}/toggle`, { method: 'PATCH' });
            CivicLens.toast('Field worker status updated.', 'success');
            loadWorkers();
            loadAnalytics();
          } catch (err) {
            CivicLens.toast(err.message, 'error');
          }
        });
      });
    } catch (err) {
      CivicLens.toast(err.message, 'error');
    }
  }

  document.getElementById('add-worker-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await CivicLens.api('/api/admin/workers', {
        method: 'POST',
        body: {
          full_name: document.getElementById('w-name').value.trim(),
          email: document.getElementById('w-email').value.trim(),
          phone: document.getElementById('w-phone').value.trim(),
          department: document.getElementById('w-dept').value.trim(),
          specialization: document.getElementById('w-spec').value.trim(),
          password: document.getElementById('w-pass').value,
        },
      });
      CivicLens.toast('Field worker added successfully.', 'success');
      e.target.reset();
      loadWorkers();
      loadAnalytics();
    } catch (err) {
      CivicLens.toast(err.message, 'error');
    }
  });

  async function loadComplaints() {
    const params = new URLSearchParams();
    if (catFilter.value) params.set('category', catFilter.value);
    if (statusFilter.value) params.set('status', statusFilter.value);
    if (priorityFilter.value) params.set('priority', priorityFilter.value);
    if (searchFilter.value.trim()) params.set('search', searchFilter.value.trim());
    if (dupsFilter.checked) params.set('duplicates_only', 'true');

    const wrap = document.getElementById('admin-complaints-table');
    try {
      const data = await CivicLens.api(`/api/admin/complaints?${params.toString()}`);
      const list = data.complaints || [];
      if (list.length === 0) {
        wrap.innerHTML = `
          <div class="card empty-state">
            <h4>No complaints found</h4>
            <p class="text-muted mb-0">No civic complaints match your current filters. New citizen reports will appear here automatically.</p>
          </div>
        `;
        return;
      }

      wrap.innerHTML = `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Photo</th>
                <th>Issue &amp; Citizen</th>
                <th>Category</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Assigned To</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${list.map((c) => `
                <tr>
                  <td>
                    <span class="code-chip">${CivicLens.esc(c.complaint_code)}</span>
                    ${c.is_duplicate_suspected && !c.duplicate_reviewed ? '<div class="mt-1"><span class="badge badge-duplicate">Duplicate Flag</span></div>' : ''}
                  </td>
                  <td>
                    ${c.image_url
                      ? `<img src="${CivicLens.esc(c.image_url)}" class="thumb-img" alt="Issue photo" onclick="CivicLens.openImageModal('${CivicLens.esc(c.image_url)}', '${CivicLens.esc(c.complaint_code)}')">`
                      : '<div class="thumb-placeholder">No photo</div>'}
                  </td>
                  <td>
                    <strong>${CivicLens.esc(c.title)}</strong>
                    <div class="text-muted" style="font-size:0.78rem;">${CivicLens.esc(c.location_text)}</div>
                    <div class="text-muted" style="font-size:0.76rem;">By ${CivicLens.esc(c.citizen_name)}</div>
                  </td>
                  <td style="font-size:0.83rem;">${CivicLens.esc(c.category)}</td>
                  <td>${CivicLens.priorityBadge(c.priority)}</td>
                  <td>${CivicLens.statusBadge(c.status)}</td>
                  <td style="font-size:0.83rem;">
                    ${c.assignment
                      ? `<strong>${CivicLens.esc(c.assignment.worker_name)}</strong><div class="text-muted" style="font-size:0.75rem;">${CivicLens.esc(c.assignment.worker_department)}</div>`
                      : '<span class="text-muted">Unassigned</span>'}
                  </td>
                  <td>
                    <button type="button" class="btn btn-primary btn-sm btn-manage" data-id="${c.id}">Manage</button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;

      wrap.querySelectorAll('.btn-manage').forEach((btn) => {
        btn.addEventListener('click', () => openManageModal(btn.dataset.id));
      });
    } catch (err) {
      wrap.innerHTML = `<div class="alert alert-danger">${CivicLens.esc(err.message)}</div>`;
    }
  }

  async function loadAdminMap() {
    if (typeof L === 'undefined') return;
    setTimeout(async () => {
      if (!adminMap) {
        adminMap = L.map('admin-map').setView([20.5937, 78.9629], 5);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '&copy; OpenStreetMap contributors',
        }).addTo(adminMap);
        adminMarkerLayer = L.layerGroup().addTo(adminMap);
      } else {
        adminMap.invalidateSize();
      }
      const data = await CivicLens.api('/api/public/map-issues');
      adminMarkerLayer.clearLayers();
      const issues = data.issues || [];
      document.getElementById('admin-map-count').textContent = `${issues.length} pinned complaint${issues.length === 1 ? '' : 's'}`;
      const bounds = [];
      issues.forEach((issue) => {
        const lat = Number(issue.latitude);
        const lng = Number(issue.longitude);
        if (Number.isNaN(lat) || Number.isNaN(lng)) return;
        const m = L.marker([lat, lng], {
          icon: CivicLens.createColoredMarkerIcon(issue.status),
        }).bindPopup(`
          <strong>${CivicLens.esc(issue.complaint_code)}</strong><br>
          ${CivicLens.esc(issue.title)}<br>
          <span style="font-size:12px;">${CivicLens.esc(issue.category)}</span><br>
          ${CivicLens.statusBadge(issue.status)} ${CivicLens.priorityBadge(issue.priority)}
        `);
        adminMarkerLayer.addLayer(m);
        bounds.push([lat, lng]);
      });
      if (bounds.length === 1) adminMap.setView(bounds[0], 14);
      else if (bounds.length > 1) adminMap.fitBounds(bounds, { padding: [35, 35], maxZoom: 15 });
    }, 100);
  }

  // Modal helpers
  const modal = document.getElementById('admin-manage-modal');
  const closeModal = () => {
    modal.classList.add('hidden');
    if (modalMap) {
      modalMap.remove();
      modalMap = null;
    }
  };
  document.getElementById('amm-close').addEventListener('click', closeModal);
  document.getElementById('amm-close-btn').addEventListener('click', closeModal);
  modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });

  async function openManageModal(id) {
    if (workersCache.length === 0) await loadWorkers();
    try {
      const data = await CivicLens.api(`/api/admin/complaints/${id}`);
      const c = data.complaint;
      const activeWorkers = workersCache.filter((w) => w.is_active);

      document.getElementById('amm-title').textContent = `Manage ${c.complaint_code} — ${c.title}`;
      document.getElementById('amm-body').innerHTML = `
        <div class="flex gap-1 flex-wrap mb-2">
          ${CivicLens.statusBadge(c.status)}
          ${CivicLens.priorityBadge(c.priority)}
          <span class="badge badge-submitted">${CivicLens.esc(c.category)}</span>
          ${c.is_duplicate_suspected ? '<span class="badge badge-duplicate">Possible Duplicate</span>' : ''}
        </div>

        ${c.is_duplicate_suspected || c.duplicate_of_id ? `
          <div class="alert alert-warning mb-2" style="display:block;">
            <strong>Smart Duplicate Detection Alert (Manual Review Required)</strong><br>
            ${c.duplicate_reference
              ? `Flagged as near <span class="code-chip">${CivicLens.esc(c.duplicate_reference.complaint_code)}</span> — "${CivicLens.esc(c.duplicate_reference.title)}" (${c.duplicate_distance_m ?? '—'} m away).`
              : 'Flagged as a possible duplicate.'}
            <div class="mt-1" style="font-size:0.83rem;">Complaints are <strong>never</strong> merged automatically. Review and record your decision:</div>
            <div class="flex gap-1 flex-wrap mt-1">
              <input type="text" id="dup-review-note" class="form-control" style="flex:1;min-width:180px;" placeholder="Optional review note..." value="${CivicLens.esc(c.duplicate_note || '')}">
              <button type="button" class="btn btn-danger btn-sm" id="btn-dup-confirm">Confirm Related</button>
              <button type="button" class="btn btn-success btn-sm" id="btn-dup-dismiss">Mark Distinct</button>
            </div>
            ${c.duplicate_reviewed ? '<div class="mt-1" style="font-size:0.78rem;color:#166534;"><strong>Reviewed:</strong> ' + CivicLens.esc(c.duplicate_note || 'Decision recorded.') + '</div>' : ''}
          </div>
        ` : ''}

        <div class="grid-2 mb-2" style="align-items:start;">
          <div>
            <p style="font-size:0.88rem;"><strong>Citizen:</strong> ${CivicLens.esc(c.citizen_name)} (${CivicLens.esc(c.citizen_email)})${c.citizen_phone ? ' &middot; ' + CivicLens.esc(c.citizen_phone) : ''}</p>
            <p style="font-size:0.88rem;"><strong>Location:</strong> ${CivicLens.esc(c.location_text)}</p>
            <p style="font-size:0.88rem;"><strong>Description:</strong> ${CivicLens.esc(c.description)}</p>
            <p style="font-size:0.84rem;" class="text-muted">Submitted: ${CivicLens.esc(CivicLens.formatDate(c.created_at))}</p>
            ${c.image_url ? `<img src="${CivicLens.esc(c.image_url)}" alt="Issue photo" style="max-height:200px;border-radius:8px;border:1px solid var(--border);cursor:pointer;" onclick="CivicLens.openImageModal('${CivicLens.esc(c.image_url)}', '${CivicLens.esc(c.complaint_code)}')">` : '<p class="text-muted" style="font-size:0.84rem;">No photo attached by citizen.</p>'}
          </div>
          <div>
            ${c.latitude !== null && c.longitude !== null
              ? `<div id="modal-complaint-map" class="map-frame map-sm" style="height:220px;"></div>
                 <p class="form-hint">GPS: ${c.latitude}, ${c.longitude}</p>`
              : '<div class="alert alert-info">No GPS pin attached to this complaint.</div>'}
          </div>
        </div>

        <div class="grid-2 mb-2">
          <!-- Update Status & Priority -->
          <div class="card" style="background:var(--bg-subtle);padding:1rem;">
            <h4 style="color:var(--navy-900);margin-bottom:0.65rem;">Update Status &amp; Priority</h4>
            <div class="form-row">
              <div class="form-group mb-1">
                <label class="form-label" for="adm-status">Status</label>
                <select id="adm-status" class="form-select">
                  ${CivicLens.STATUS_STEPS.map((s) => `<option value="${s}" ${c.status === s ? 'selected' : ''}>${s}</option>`).join('')}
                </select>
              </div>
              <div class="form-group mb-1">
                <label class="form-label" for="adm-priority">Priority</label>
                <select id="adm-priority" class="form-select">
                  ${['Low', 'Medium', 'High'].map((p) => `<option value="${p}" ${c.priority === p ? 'selected' : ''}>${p}</option>`).join('')}
                </select>
              </div>
            </div>
            <div class="form-group mb-1">
              <label class="form-label" for="adm-note">Update Note (visible to citizen)</label>
              <input type="text" id="adm-note" class="form-control" placeholder="Optional note...">
            </div>
            <button type="button" class="btn btn-primary btn-sm mt-1" id="btn-save-status">Save Status &amp; Priority</button>
          </div>

          <!-- Assign Field Worker -->
          <div class="card" style="background:var(--bg-subtle);padding:1rem;">
            <h4 style="color:var(--navy-900);margin-bottom:0.65rem;">Assign Field Worker</h4>
            <div class="form-group mb-1">
              <label class="form-label" for="adm-worker">Select Field Worker</label>
              <select id="adm-worker" class="form-select">
                <option value="">Choose worker...</option>
                ${activeWorkers.map((w) => `<option value="${w.id}" ${c.assignment && c.assignment.worker_id === w.id ? 'selected' : ''}>${CivicLens.esc(w.full_name)} — ${CivicLens.esc(w.department)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group mb-1">
              <label class="form-label" for="adm-assign-note">Instructions for Worker</label>
              <input type="text" id="adm-assign-note" class="form-control" placeholder="e.g. Inspect and patch within 48 hours">
            </div>
            <button type="button" class="btn btn-success btn-sm mt-1" id="btn-assign-worker">Assign Complaint</button>
          </div>
        </div>

        <h4 style="color:var(--navy-900);margin:1rem 0 0.7rem;">Timeline &amp; Before/After Photos</h4>
        ${CivicLens.timelineHtml(c.updates)}
      `;

      modal.classList.remove('hidden');

      if (c.latitude !== null && c.longitude !== null && typeof L !== 'undefined') {
        setTimeout(() => {
          modalMap = L.map('modal-complaint-map').setView([Number(c.latitude), Number(c.longitude)], 15);
          L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '&copy; OpenStreetMap',
          }).addTo(modalMap);
          L.marker([Number(c.latitude), Number(c.longitude)], {
            icon: CivicLens.createColoredMarkerIcon(c.status),
          }).addTo(modalMap);
        }, 120);
      }

      document.getElementById('btn-save-status').addEventListener('click', async () => {
        try {
          await CivicLens.api(`/api/admin/complaints/${c.id}`, {
            method: 'PATCH',
            body: {
              status: document.getElementById('adm-status').value,
              priority: document.getElementById('adm-priority').value,
              note: document.getElementById('adm-note').value.trim(),
            },
          });
          CivicLens.toast('Status and priority updated.', 'success');
          refreshAll();
          openManageModal(c.id);
        } catch (err) {
          CivicLens.toast(err.message, 'error');
        }
      });

      document.getElementById('btn-assign-worker').addEventListener('click', async () => {
        const wid = document.getElementById('adm-worker').value;
        if (!wid) {
          CivicLens.toast('Please select a field worker.', 'warning');
          return;
        }
        try {
          await CivicLens.api(`/api/admin/complaints/${c.id}/assign`, {
            method: 'POST',
            body: {
              worker_id: Number(wid),
              priority: document.getElementById('adm-priority').value,
              note: document.getElementById('adm-assign-note').value.trim(),
            },
          });
          CivicLens.toast('Complaint assigned to field worker.', 'success');
          refreshAll();
          openManageModal(c.id);
        } catch (err) {
          CivicLens.toast(err.message, 'error');
        }
      });

      const handleDupReview = async (decision) => {
        try {
          await CivicLens.api(`/api/admin/complaints/${c.id}/review-duplicate`, {
            method: 'POST',
            body: {
              decision,
              note: document.getElementById('dup-review-note').value.trim(),
            },
          });
          CivicLens.toast('Duplicate review saved.', 'success');
          refreshAll();
          openManageModal(c.id);
        } catch (err) {
          CivicLens.toast(err.message, 'error');
        }
      };
      document.getElementById('btn-dup-confirm')?.addEventListener('click', () => handleDupReview('confirm'));
      document.getElementById('btn-dup-dismiss')?.addEventListener('click', () => handleDupReview('dismiss'));
    } catch (err) {
      CivicLens.toast(err.message, 'error');
    }
  }

  function refreshAll() {
    loadAnalytics();
    loadComplaints();
    loadWorkers();
  }

  let searchTimer = null;
  searchFilter.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadComplaints, 250);
  });
  catFilter.addEventListener('change', loadComplaints);
  statusFilter.addEventListener('change', loadComplaints);
  priorityFilter.addEventListener('change', loadComplaints);
  dupsFilter.addEventListener('change', loadComplaints);
  document.getElementById('btn-refresh-admin').addEventListener('click', refreshAll);

  refreshAll();
});
