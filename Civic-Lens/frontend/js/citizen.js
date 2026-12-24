/* Citizen Dashboard: complaint history, status details, notifications */
document.addEventListener('DOMContentLoaded', async () => {
  const user = await CivicLens.initSession('/citizen');
  if (!user || user.role !== 'citizen') {
    window.location.href = '/login?role=citizen&next=/citizen';
    return;
  }

  document.getElementById('citizen-welcome').textContent =
    `Welcome, ${user.full_name}. Track your reported issues and stay updated on every resolution step.`;

  // Populate filter selects
  const statusFilter = document.getElementById('c-filter-status');
  const catFilter = document.getElementById('c-filter-category');
  CivicLens.STATUS_STEPS.forEach((s) => {
    const o = document.createElement('option');
    o.value = s;
    o.textContent = s;
    statusFilter.appendChild(o);
  });
  CivicLens.CATEGORIES.forEach((c) => {
    const o = document.createElement('option');
    o.value = c;
    o.textContent = c;
    catFilter.appendChild(o);
  });

  // Tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const tab = btn.dataset.tab;
      document.getElementById('panel-history').classList.toggle('hidden', tab !== 'history');
      document.getElementById('panel-notifications').classList.toggle('hidden', tab !== 'notifications');
    });
  });

  async function loadComplaints() {
    const params = new URLSearchParams();
    if (statusFilter.value) params.set('status', statusFilter.value);
    if (catFilter.value) params.set('category', catFilter.value);
    const container = document.getElementById('citizen-complaints-container');

    try {
      const data = await CivicLens.api(`/api/complaints/mine?${params.toString()}`);
      document.getElementById('c-stat-total').textContent = data.stats.total;
      document.getElementById('c-stat-active').textContent = data.stats.active;
      document.getElementById('c-stat-resolved').textContent = data.stats.resolved;
      document.getElementById('tab-count-complaints').textContent = data.stats.total;

      const list = data.complaints || [];
      if (list.length === 0) {
        container.innerHTML = `
          <div class="card empty-state">
            <h4>No complaints found</h4>
            <p class="text-muted">You haven't submitted any civic issues matching this filter yet.</p>
            <a href="/report" class="btn btn-primary">Report an Issue</a>
          </div>
        `;
        return;
      }

      container.innerHTML = `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Complaint ID</th>
                <th>Photo</th>
                <th>Issue &amp; Location</th>
                <th>Category</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Submitted</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              ${list.map((c) => `
                <tr>
                  <td><span class="code-chip">${CivicLens.esc(c.complaint_code)}</span></td>
                  <td>
                    ${c.image_url
                      ? `<img src="${CivicLens.esc(c.image_url)}" class="thumb-img" alt="Issue photo" onclick="CivicLens.openImageModal('${CivicLens.esc(c.image_url)}', '${CivicLens.esc(c.complaint_code)}')">`
                      : '<div class="thumb-placeholder">No photo</div>'}
                  </td>
                  <td>
                    <strong>${CivicLens.esc(c.title)}</strong>
                    ${c.is_duplicate_suspected ? ' <span class="badge badge-duplicate" title="Flagged for admin review">Possible Duplicate</span>' : ''}
                    <div class="text-muted" style="font-size:0.8rem;">${CivicLens.esc(c.location_text)}</div>
                  </td>
                  <td>${CivicLens.esc(c.category)}</td>
                  <td>${CivicLens.priorityBadge(c.priority)}</td>
                  <td>${CivicLens.statusBadge(c.status)}</td>
                  <td style="white-space:nowrap;font-size:0.82rem;">${CivicLens.esc(CivicLens.formatDate(c.created_at))}</td>
                  <td style="white-space:nowrap;">
                    <button type="button" class="btn btn-secondary btn-sm btn-view-detail" data-id="${c.id}">View Details</button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;

      container.querySelectorAll('.btn-view-detail').forEach((btn) => {
        btn.addEventListener('click', () => openDetail(btn.dataset.id));
      });
    } catch (err) {
      container.innerHTML = `<div class="alert alert-danger">${CivicLens.esc(err.message)}</div>`;
    }
  }

  async function loadNotifications() {
    const container = document.getElementById('citizen-notifs-container');
    try {
      const data = await CivicLens.api('/api/complaints/notifications');
      document.getElementById('tab-count-notifs').textContent = data.unread_count;
      const list = data.notifications || [];
      if (list.length === 0) {
        container.innerHTML = `
          <div class="card empty-state">
            <h4>No notifications yet</h4>
            <p class="text-muted mb-0">You will receive alerts here whenever an admin or field worker updates your complaint status.</p>
          </div>
        `;
        return;
      }

      container.innerHTML = list.map((n) => `
        <div class="notif-item ${n.is_read ? '' : 'unread'}">
          <div>
            <div style="font-weight:700;color:var(--navy-900);margin-bottom:0.2rem;">${CivicLens.esc(n.title)}</div>
            <div style="font-size:0.88rem;color:var(--text-secondary);">${CivicLens.esc(n.message)}</div>
            <div class="text-muted mt-1" style="font-size:0.76rem;">${CivicLens.esc(CivicLens.formatDate(n.created_at))}</div>
          </div>
          <div class="flex gap-1 items-center">
            <a href="/track?id=${encodeURIComponent(n.complaint_code)}" class="btn btn-secondary btn-sm">Track</a>
            ${!n.is_read ? `<button type="button" class="btn btn-ghost btn-sm btn-read-one" data-id="${n.id}">Mark Read</button>` : ''}
          </div>
        </div>
      `).join('');

      container.querySelectorAll('.btn-read-one').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await CivicLens.api('/api/complaints/notifications/read', {
            method: 'POST',
            body: { notification_id: btn.dataset.id },
          });
          loadNotifications();
        });
      });
    } catch (err) {
      container.innerHTML = `<div class="alert alert-danger">${CivicLens.esc(err.message)}</div>`;
    }
  }

  document.getElementById('btn-mark-all-read').addEventListener('click', async () => {
    try {
      await CivicLens.api('/api/complaints/notifications/read', { method: 'POST', body: {} });
      CivicLens.toast('All notifications marked as read.', 'success');
      loadNotifications();
    } catch (err) {
      CivicLens.toast(err.message, 'error');
    }
  });

  // Modal helpers
  const modal = document.getElementById('citizen-detail-modal');
  const closeModal = () => modal.classList.add('hidden');
  document.getElementById('cdm-close').addEventListener('click', closeModal);
  document.getElementById('cdm-close-btn').addEventListener('click', closeModal);
  modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });

  async function openDetail(id) {
    try {
      const data = await CivicLens.api(`/api/complaints/${id}`);
      const c = data.complaint;
      document.getElementById('cdm-title').textContent = `${c.complaint_code} — ${c.title}`;
      document.getElementById('cdm-body').innerHTML = `
        <div class="flex gap-1 flex-wrap mb-1">
          ${CivicLens.statusBadge(c.status)}
          ${CivicLens.priorityBadge(c.priority)}
          <span class="badge badge-submitted">${CivicLens.esc(c.category)}</span>
          ${c.is_duplicate_suspected ? '<span class="badge badge-duplicate">Possible Duplicate (Under Admin Review)</span>' : ''}
        </div>
        ${CivicLens.statusStepperHtml(c.status)}
        <p style="font-size:0.9rem;"><strong>Location:</strong> ${CivicLens.esc(c.location_text)}</p>
        <p style="font-size:0.9rem;"><strong>Description:</strong> ${CivicLens.esc(c.description)}</p>
        <p style="font-size:0.9rem;"><strong>Assigned Worker:</strong> ${c.assignment ? `${CivicLens.esc(c.assignment.worker_name)} (${CivicLens.esc(c.assignment.worker_department)})` : 'Not assigned yet'}</p>
        ${c.image_url ? `<img src="${CivicLens.esc(c.image_url)}" alt="Issue photo" style="max-height:240px;border-radius:10px;border:1px solid var(--border);margin-bottom:1.25rem;cursor:pointer;" onclick="CivicLens.openImageModal('${CivicLens.esc(c.image_url)}', '${CivicLens.esc(c.complaint_code)}')">` : ''}
        <h4 style="color:var(--navy-900);margin:1rem 0 0.75rem;">Updates &amp; Before/After Photos</h4>
        ${CivicLens.timelineHtml(c.updates)}
      `;
      modal.classList.remove('hidden');
    } catch (err) {
      CivicLens.toast(err.message, 'error');
    }
  }

  statusFilter.addEventListener('change', loadComplaints);
  catFilter.addEventListener('change', loadComplaints);

  loadComplaints();
  loadNotifications();
});
