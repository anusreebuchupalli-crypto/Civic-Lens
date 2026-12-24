/* Authentication page: Login (Citizen/Admin/Field Worker) and Citizen Register */
document.addEventListener('DOMContentLoaded', async () => {
  const existingUser = await CivicLens.initSession('/login');
  const params = new URLSearchParams(window.location.search);
  const nextUrl = params.get('next');
  const initialRole = ['citizen', 'admin', 'worker'].includes(params.get('role'))
    ? params.get('role')
    : 'citizen';
  const initialMode = params.get('mode') === 'register' ? 'register' : 'login';

  if (existingUser) {
    // Only auto-redirect if user wasn't explicitly switching role
    if (!params.get('role') && !params.get('mode')) {
      window.location.href = CivicLens.dashboardPathForRole(existingUser.role);
      return;
    }
  }

  let selectedRole = initialRole;
  const loginForm = document.getElementById('login-form');
  const registerForm = document.getElementById('register-form');
  const alertBox = document.getElementById('auth-alert');
  const staffHint = document.getElementById('staff-hint');
  const heading = document.getElementById('auth-heading');
  const subheading = document.getElementById('auth-subheading');

  function showAlert(msg, type = 'danger') {
    alertBox.className = `alert alert-${type}`;
    alertBox.textContent = msg;
    alertBox.classList.remove('hidden');
  }

  function clearAlert() {
    alertBox.classList.add('hidden');
  }

  function setMode(mode) {
    clearAlert();
    document.querySelectorAll('#auth-mode-tabs .tab-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === mode);
    });
    if (mode === 'register') {
      loginForm.classList.add('hidden');
      registerForm.classList.remove('hidden');
      heading.textContent = 'Create Citizen Account';
      subheading.textContent = 'Register to report issues and track resolutions';
    } else {
      registerForm.classList.add('hidden');
      loginForm.classList.remove('hidden');
      heading.textContent = 'Welcome to CivicLens';
      subheading.textContent = `Sign in to the ${CivicLens.roleLabel(selectedRole)} Portal`;
    }
  }

  function setRole(role) {
    selectedRole = role;
    document.querySelectorAll('#role-selector .role-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.role === role);
    });
    subheading.textContent = `Sign in to the ${CivicLens.roleLabel(role)} Portal`;
    staffHint.classList.toggle('hidden', role === 'citizen');
  }

  document.querySelectorAll('#auth-mode-tabs .tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.dataset.mode));
  });

  document.querySelectorAll('#role-selector .role-btn').forEach((btn) => {
    btn.addEventListener('click', () => setRole(btn.dataset.role));
  });

  setRole(initialRole);
  setMode(initialMode);

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAlert();
    const btn = document.getElementById('login-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Signing in...';

    try {
      const res = await CivicLens.api('/api/auth/login', {
        method: 'POST',
        body: {
          role: selectedRole,
          email: document.getElementById('login-email').value.trim(),
          password: document.getElementById('login-password').value,
        },
      });
      CivicLens.toast(`Welcome back, ${res.user.full_name}!`, 'success');
      const target = nextUrl && nextUrl.startsWith('/') ? nextUrl : CivicLens.dashboardPathForRole(res.user.role);
      setTimeout(() => { window.location.href = target; }, 300);
    } catch (err) {
      showAlert(err.message, 'danger');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign In';
    }
  });

  registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAlert();
    const btn = document.getElementById('reg-submit-btn');
    btn.disabled = true;
    btn.textContent = 'Creating account...';

    try {
      const res = await CivicLens.api('/api/auth/register', {
        method: 'POST',
        body: {
          full_name: document.getElementById('reg-name').value.trim(),
          email: document.getElementById('reg-email').value.trim(),
          phone: document.getElementById('reg-phone').value.trim(),
          address: document.getElementById('reg-address').value.trim(),
          password: document.getElementById('reg-password').value,
        },
      });
      CivicLens.toast(`Account created! Welcome, ${res.user.full_name}.`, 'success');
      const target = nextUrl && nextUrl.startsWith('/') ? nextUrl : '/citizen';
      setTimeout(() => { window.location.href = target; }, 350);
    } catch (err) {
      showAlert(err.message, 'danger');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Create Citizen Account';
    }
  });
});
