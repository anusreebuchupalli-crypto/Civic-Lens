/* ============================================================================
   CivicLens - Shared API, Auth, Navigation, Toast, Badge & Formatting Helpers
   ============================================================================ */

const CivicLens = (() => {
  const STATUS_STEPS = ['Submitted', 'Under Review', 'Assigned', 'In Progress', 'Resolved'];

  const CATEGORIES = [
    'Road Damage & Potholes',
    'Garbage Accumulation',
    'Water Supply Problems',
    'Streetlight Failures',
    'Drainage Problems',
    'Other Public Infrastructure',
  ];

  // Escape user-provided text to prevent XSS
  function esc(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Wrapper around fetch with JSON & error handling
  async function api(url, options = {}) {
    const config = {
      credentials: 'same-origin',
      ...options,
    };
    if (config.body && !(config.body instanceof FormData) && typeof config.body === 'object') {
      config.headers = { 'Content-Type': 'application/json', ...(config.headers || {}) };
      config.body = JSON.stringify(config.body);
    }

    const res = await fetch(url, config);
    let data = {};
    try {
      data = await res.json();
    } catch {
      data = {};
    }
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  // Toast notifications
  function getToastContainer() {
    let el = document.getElementById('toast-container');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast-container';
      el.className = 'toast-container';
      document.body.appendChild(el);
    }
    return el;
  }

  function toast(message, type = 'info') {
    const container = getToastContainer();
    const item = document.createElement('div');
    item.className = `toast ${type}`;
    item.textContent = message;
    container.appendChild(item);
    setTimeout(() => {
      item.style.opacity = '0';
      item.style.transition = 'opacity 0.25s ease';
      setTimeout(() => item.remove(), 260);
    }, 3800);
  }

  // Status & Priority Badges
  function statusBadge(status) {
    const slug = (status || 'submitted').toLowerCase().replace(/\s+/g, '-');
    return `<span class="badge badge-${esc(slug)}">${esc(status)}</span>`;
  }

  function priorityBadge(priority) {
    const slug = (priority || 'medium').toLowerCase();
    return `<span class="badge badge-${esc(slug)}">${esc(priority)}</span>`;
  }

  function formatDate(dtStr) {
    if (!dtStr) return '—';
    const d = new Date(dtStr.replace(' ', 'T'));
    if (Number.isNaN(d.getTime())) return dtStr;
    return d.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  function statusStepperHtml(currentStatus) {
    const idx = STATUS_STEPS.indexOf(currentStatus);
    return `
      <div class="status-stepper">
        ${STATUS_STEPS.map((step, i) => {
          const cls = i < idx ? 'completed' : i === idx ? 'active' : '';
          const icon = i < idx ? '&#10003;' : i + 1;
          return `
            <div class="stepper-item ${cls}">
              <div class="stepper-dot">${icon}</div>
              <div class="stepper-label">${esc(step)}</div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function timelineHtml(updates) {
    if (!updates || updates.length === 0) {
      return '<p class="text-muted">No status updates recorded yet.</p>';
    }
    return `
      <ul class="timeline">
        ${updates.map((u) => {
          const roleClass = esc(u.actor_role || 'system');
          const statusChange = u.old_status && u.new_status && u.old_status !== u.new_status
            ? ` ${statusBadge(u.new_status)}`
            : (!u.old_status && u.new_status ? ` ${statusBadge(u.new_status)}` : '');
          const imagesHtml = (u.before_image_url || u.after_image_url) ? `
            <div class="ba-grid">
              ${u.before_image_url ? `
                <div class="ba-card">
                  <span>Before Photo</span>
                  <img src="${esc(u.before_image_url)}" alt="Before repair photo" onclick="CivicLens.openImageModal('${esc(u.before_image_url)}', 'Before Photo')">
                </div>` : ''}
              ${u.after_image_url ? `
                <div class="ba-card after">
                  <span>After Photo</span>
                  <img src="${esc(u.after_image_url)}" alt="After repair photo" onclick="CivicLens.openImageModal('${esc(u.after_image_url)}', 'After Photo')">
                </div>` : ''}
            </div>
          ` : '';
          return `
            <li class="timeline-item ${roleClass}">
              <div class="timeline-head">
                <div>
                  <span class="timeline-actor">${esc(u.actor_name)}</span>
                  <span class="text-muted" style="font-size:0.78rem;">(${esc(u.actor_role)})</span>
                  ${statusChange}
                </div>
                <span class="timeline-time">${esc(formatDate(u.created_at))}</span>
              </div>
              <p class="timeline-note">${esc(u.note)}</p>
              ${imagesHtml}
            </li>
          `;
        }).join('')}
      </ul>
    `;
  }

  function openImageModal(src, title = 'Complaint Image') {
    const existing = document.getElementById('cl-image-modal');
    if (existing) existing.remove();
    const wrap = document.createElement('div');
    wrap.id = 'cl-image-modal';
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = `
      <div class="modal" style="max-width:780px;">
        <div class="modal-header">
          <h3>${esc(title)}</h3>
          <button type="button" class="modal-close" aria-label="Close">&times;</button>
        </div>
        <div class="modal-body text-center" style="background:#0f172a;">
          <img src="${esc(src)}" alt="${esc(title)}" style="margin:0 auto;max-height:72vh;border-radius:8px;">
        </div>
      </div>
    `;
    wrap.addEventListener('click', (e) => {
      if (e.target === wrap || e.target.closest('.modal-close')) wrap.remove();
    });
    document.body.appendChild(wrap);
  }

  function dashboardPathForRole(role) {
    if (role === 'admin') return '/admin';
    if (role === 'worker') return '/worker';
    return '/citizen';
  }

  function roleLabel(role) {
    if (role === 'admin') return 'Admin';
    if (role === 'worker') return 'Field Worker';
    return 'Citizen';
  }

  // Build consistent header/navbar on every page
  function renderNavbar(activePath = '/') {
    const navHost = document.getElementById('site-header');
    if (!navHost) return;

    const links = [
      { href: '/', label: 'Home' },
      { href: '/about', label: 'About' },
      { href: '/report', label: 'Report Issue' },
      { href: '/track', label: 'Track Complaint' },
    ];

    navHost.innerHTML = `
      <div class="gov-strip">
        <div class="container">
          <div class="gov-strip-badge">
            <span class="gov-strip-dot"></span>
            CivicLens Digital Civic Governance Platform
          </div>
          <div>Transparent Public Issue Reporting &amp; Resolution</div>
        </div>
      </div>
      <nav class="navbar" id="main-navbar">
        <div class="container navbar-inner">
          <a href="/" class="brand">
            <span class="brand-mark" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="11" cy="11" r="7"></circle>
                <path d="M21 21l-4.35-4.35"></path>
                <path d="M11 8v6"></path>
                <path d="M8 11h6"></path>
              </svg>
            </span>
            <span>
              CivicLens
              <span class="brand-sub">Smart Civic Portal</span>
            </span>
          </a>

          <div class="nav-links" id="nav-links">
            ${links.map((l) => `<a href="${l.href}" class="${activePath === l.href ? 'active' : ''}">${l.label}</a>`).join('')}
          </div>

          <div class="nav-actions" id="nav-auth-area">
            <a href="/login" class="btn btn-primary btn-sm">Login</a>
          </div>

          <button type="button" class="nav-toggle" id="nav-toggle" aria-label="Toggle Menu">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <line x1="3" y1="6" x2="21" y2="6"></line>
              <line x1="3" y1="12" x2="21" y2="12"></line>
              <line x1="3" y1="18" x2="21" y2="18"></line>
            </svg>
          </button>
        </div>
      </nav>
    `;

    const toggle = document.getElementById('nav-toggle');
    const navbar = document.getElementById('main-navbar');
    if (toggle && navbar) {
      toggle.addEventListener('click', () => navbar.classList.toggle('open'));
    }
  }

  function renderFooter() {
    const footerHost = document.getElementById('site-footer');
    if (!footerHost) return;
    footerHost.innerHTML = `
      <footer class="footer">
        <div class="container">
          <div class="footer-grid">
            <div>
              <h4 style="font-size:1.15rem;">CivicLens</h4>
              <p style="font-size:0.87rem;color:#94a3b8;max-width:300px;">
                Smart Civic Issue Reporting and Management System connecting citizens,
                municipal administrators, and field workers for transparent public service.
              </p>
            </div>
            <div>
              <h4>Quick Links</h4>
              <ul>
                <li><a href="/">Home</a></li>
                <li><a href="/about">About CivicLens</a></li>
                <li><a href="/report">Report an Issue</a></li>
                <li><a href="/track">Track Complaint</a></li>
              </ul>
            </div>
            <div>
              <h4>Portals</h4>
              <ul>
                <li><a href="/login?role=citizen">Citizen Login / Register</a></li>
                <li><a href="/login?role=admin">Admin Dashboard</a></li>
                <li><a href="/login?role=worker">Field Worker Portal</a></li>
              </ul>
            </div>
            <div>
              <h4>Issue Categories</h4>
              <ul>
                <li>Road Damage &amp; Potholes</li>
                <li>Garbage Accumulation</li>
                <li>Water Supply &amp; Drainage</li>
                <li>Streetlight Failures</li>
              </ul>
            </div>
          </div>
          <div class="footer-bottom">
            <span>&copy; ${new Date().getFullYear()} CivicLens — Smart Civic Issue Management Platform.</span>
            <span>Powered by Flask, SQLite, Leaflet &amp; Chart.js</span>
          </div>
        </div>
      </footer>
    `;
  }

  // Hydrate navbar auth state and return current user (or null)
  async function initSession(activePath = '/') {
    renderNavbar(activePath);
    renderFooter();
    try {
      const res = await api('/api/auth/me');
      const authArea = document.getElementById('nav-auth-area');
      if (res.authenticated && res.user && authArea) {
        const dash = dashboardPathForRole(res.user.role);
        authArea.innerHTML = `
          <a href="${dash}" class="nav-user-pill" title="Open ${esc(roleLabel(res.user.role))} Dashboard">
            ${esc(res.user.full_name.split(' ')[0])} &middot; ${esc(roleLabel(res.user.role))}
          </a>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-logout">Logout</button>
        `;
        document.getElementById('btn-logout')?.addEventListener('click', async () => {
          try {
            await api('/api/auth/logout', { method: 'POST' });
            toast('Logged out successfully.', 'success');
            setTimeout(() => { window.location.href = '/'; }, 300);
          } catch (e) {
            toast(e.message, 'error');
          }
        });
        return res.user;
      }
      return null;
    } catch {
      return null;
    }
  }

  // Map marker color by status
  function statusColor(status) {
    switch (status) {
      case 'Resolved': return '#16a34a';
      case 'In Progress': return '#2563eb';
      case 'Assigned': return '#d97706';
      case 'Under Review': return '#4f46e5';
      default: return '#0284c7';
    }
  }

  function createColoredMarkerIcon(status) {
    const color = statusColor(status);
    return L.divIcon({
      className: 'cl-map-pin',
      html: `<div style="width:18px;height:18px;border-radius:50% 50% 50% 0;background:${color};transform:rotate(-45deg);border:2.5px solid #fff;box-shadow:0 2px 6px rgba(15,23,42,0.35);"></div>`,
      iconSize: [18, 18],
      iconAnchor: [9, 18],
      popupAnchor: [0, -16],
    });
  }

  return {
    STATUS_STEPS,
    CATEGORIES,
    esc,
    api,
    toast,
    statusBadge,
    priorityBadge,
    formatDate,
    statusStepperHtml,
    timelineHtml,
    openImageModal,
    dashboardPathForRole,
    roleLabel,
    initSession,
    statusColor,
    createColoredMarkerIcon,
  };
})();
