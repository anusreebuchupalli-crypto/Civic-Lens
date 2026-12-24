/* Field Worker Portal: view assigned complaints, update progress, upload before/after images */
document.addEventListener('DOMContentLoaded', async () => {
  const user = await CivicLens.initSession('/worker');
  if (!user || user.role !== 'worker') {
    window.location.href = '/login?role=worker&next=/worker';
    return;
  }

  document.getElementById('worker-welcome').textContent =
    `${user.full_name} — ${user.department}. Update work progress and upload before-and-after photos.`;

  const statusFilter = document.getElementById('w-filter-status');
  const container = document.getElementById('worker-tasks-container');
  let tasksCache = [];
  let workerModalMap = null;

  async function loadTasks() {
    const params = new URLSearchParams();
    if (statusFilter.value) params.set('status', statusFilter.value);

    try {
      const data = await CivicLens.api(`/api/worker/assignments?${params.toString()}`);
      document.getElementById('w-stat-total').textContent = data.stats.total;
      document.getElementById('w-stat-assigned').textContent = data.stats.assigned;
      document.getElementById('w-stat-progress').textContent = data.stats.in_progress;
      document.getElementById('w-stat-resolved').textContent = data.stats.resolved;

      tasksCache = data.assignments || [];
      if (tasksCache.length === 0) {
        container.innerHTML = `
          <div class="card empty-state">
            <h4>No assigned complaints</h4>
            <p class="text-muted mb-0">When an administrator assigns a civic complaint to you, it will appear here with location details.</p>
          </div>
        `;
        return;
      }

      container.innerHTML = tasksCache.map((t) => `
        <div class="task-card priority-${CivicLens.esc(t.priority)} status-${CivicLens.esc(t.status.replace(/\s+/g, '-'))}">
          <div class="flex items-center justify-between flex-wrap gap-2 mb-1">
            <div>
              <span class="code-chip">${CivicLens.esc(t.complaint_code)}</span>
              <strong style="font-size:1.05rem;margin-left:0.5rem;color:var(--navy-900);">${CivicLens.esc(t.title)}</strong>
            </div>
            <div class="flex gap-1 items-center flex-wrap">
              ${CivicLens.priorityBadge(t.priority)}
              ${CivicLens.statusBadge(t.status)}
            </div>
          </div>

          <div class="grid-2" style="grid-template-columns:1.5fr 0.6fr;align-items:start;gap:1rem;">
            <div>
              <p style="font-size:0.88rem;margin-bottom:0.35rem;"><strong>Category:</strong> ${CivicLens.esc(t.category)}</p>
              <p style="font-size:0.88rem;margin-bottom:0.35rem;"><strong>Location:</strong> ${CivicLens.esc(t.location_text)}
                ${t.latitude !== null && t.longitude !== null
                  ? ` &nbsp;<a href="https://www.openstreetmap.org/?mlat=${t.latitude}&mlon=${t.longitude}#map=16/${t.latitude}/${t.longitude}" target="_blank" rel="noopener" style="font-size:0.8rem;">Open in OSM &nearr;</a>`
                  : ''}
              </p>
              <p style="font-size:0.88rem;margin-bottom:0.4rem;" class="text-muted">${CivicLens.esc(t.description)}</p>
              ${t.assignment_note ? `<div class="alert alert-info mb-1" style="padding:0.55rem 0.8rem;font-size:0.83rem;"><strong>Admin Note:</strong>&nbsp;${CivicLens.esc(t.assignment_note)}</div>` : ''}
              <div class="text-muted" style="font-size:0.78rem;">Assigned: ${CivicLens.esc(CivicLens.formatDate(t.assigned_at))}</div>
            </div>
            <div class="flex flex-wrap gap-1" style="justify-content:flex-end;align-items:center;">
              ${t.image_url
                ? `<img src="${CivicLens.esc(t.image_url)}" alt="Citizen issue photo" style="width:110px;height:82px;object-fit:cover;border-radius:8px;border:1px solid var(--border);cursor:pointer;" onclick="CivicLens.openImageModal('${CivicLens.esc(t.image_url)}', '${CivicLens.esc(t.complaint_code)}')">`
                : ''}
              <button type="button" class="btn btn-primary btn-sm btn-update-task" data-id="${t.id}">
                Update Progress &amp; Photos
              </button>
            </div>
          </div>
        </div>
      `).join('');

      container.querySelectorAll('.btn-update-task').forEach((btn) => {
        btn.addEventListener('click', () => {
          const task = tasksCache.find((item) => String(item.id) === btn.dataset.id);
          if (task) openUpdateModal(task);
        });
      });
    } catch (err) {
      container.innerHTML = `<div class="alert alert-danger">${CivicLens.esc(err.message)}</div>`;
    }
  }

  const modal = document.getElementById('worker-update-modal');
  const closeModal = () => {
    modal.classList.add('hidden');
    if (workerModalMap) {
      workerModalMap.remove();
      workerModalMap = null;
    }
  };
  document.getElementById('wum-close').addEventListener('click', closeModal);
  document.getElementById('wum-close-btn').addEventListener('click', closeModal);
  modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });

  function openUpdateModal(task) {
    document.getElementById('wum-title').textContent = `Update ${task.complaint_code} — ${task.title}`;
    document.getElementById('wum-body').innerHTML = `
      <div class="grid-2 mb-2" style="align-items:start;">
        <div>
          <p style="font-size:0.88rem;"><strong>Location:</strong> ${CivicLens.esc(task.location_text)}</p>
          <p style="font-size:0.88rem;"><strong>Description:</strong> ${CivicLens.esc(task.description)}</p>
          <div class="flex gap-1 mb-1">
            ${CivicLens.statusBadge(task.status)}
            ${CivicLens.priorityBadge(task.priority)}
          </div>
          ${task.image_url ? `<img src="${CivicLens.esc(task.image_url)}" alt="Issue photo" style="max-height:170px;border-radius:8px;border:1px solid var(--border);cursor:pointer;" onclick="CivicLens.openImageModal('${CivicLens.esc(task.image_url)}', '${CivicLens.esc(task.complaint_code)}')">` : ''}
        </div>
        <div>
          ${task.latitude !== null && task.longitude !== null
            ? `<div id="worker-task-map" class="map-frame map-sm" style="height:210px;"></div>`
            : '<div class="alert alert-info">No GPS pin attached.</div>'}
        </div>
      </div>

      <form id="worker-progress-form" class="card mb-2" style="background:var(--bg-subtle);padding:1.1rem;">
        <h4 style="color:var(--navy-900);margin-bottom:0.7rem;">Submit Work Update</h4>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label" for="wp-status">Update Status <span class="req">*</span></label>
            <select id="wp-status" class="form-select" required>
              <option value="Assigned" ${task.status === 'Assigned' ? 'selected' : ''}>Assigned</option>
              <option value="In Progress" ${task.status === 'In Progress' ? 'selected' : ''}>In Progress</option>
              <option value="Resolved" ${task.status === 'Resolved' ? 'selected' : ''}>Resolved</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="wp-note">Progress Note <span class="req">*</span></label>
            <input type="text" id="wp-note" class="form-control" placeholder="e.g. Pothole filled and compacted" minlength="5" required>
          </div>
        </div>
        <div class="form-row">
          <div class="form-group mb-1">
            <label class="form-label" for="wp-before">Before Work Photo (optional)</label>
            <input type="file" id="wp-before" class="form-control" accept="image/png,image/jpeg,image/webp,image/gif">
          </div>
          <div class="form-group mb-1">
            <label class="form-label" for="wp-after">After Work Photo (optional)</label>
            <input type="file" id="wp-after" class="form-control" accept="image/png,image/jpeg,image/webp,image/gif">
          </div>
        </div>
        <button type="submit" class="btn btn-success mt-1" id="wp-submit">Save Progress Update</button>
      </form>

      <h4 style="color:var(--navy-900);margin:0.85rem 0 0.6rem;">Work History &amp; Before/After Photos</h4>
      ${CivicLens.timelineHtml(task.updates)}
    `;

    modal.classList.remove('hidden');

    if (task.latitude !== null && task.longitude !== null && typeof L !== 'undefined') {
      setTimeout(() => {
        workerModalMap = L.map('worker-task-map').setView([Number(task.latitude), Number(task.longitude)], 15);
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '&copy; OpenStreetMap',
        }).addTo(workerModalMap);
        L.marker([Number(task.latitude), Number(task.longitude)], {
          icon: CivicLens.createColoredMarkerIcon(task.status),
        }).addTo(workerModalMap);
      }, 120);
    }

    document.getElementById('worker-progress-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('wp-submit');
      btn.disabled = true;
      btn.textContent = 'Saving...';

      const fd = new FormData();
      fd.append('status', document.getElementById('wp-status').value);
      fd.append('note', document.getElementById('wp-note').value.trim());
      const beforeFile = document.getElementById('wp-before').files?.[0];
      const afterFile = document.getElementById('wp-after').files?.[0];
      if (beforeFile) fd.append('before_image', beforeFile);
      if (afterFile) fd.append('after_image', afterFile);

      try {
        const res = await CivicLens.api(`/api/worker/assignments/${task.id}/update`, {
          method: 'POST',
          body: fd,
        });
        CivicLens.toast('Progress update saved!', 'success');
        await loadTasks();
        openUpdateModal(res.complaint);
      } catch (err) {
        CivicLens.toast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Save Progress Update';
      }
    });
  }

  statusFilter.addEventListener('change', loadTasks);
  document.getElementById('btn-refresh-worker').addEventListener('click', loadTasks);
  loadTasks();
});
