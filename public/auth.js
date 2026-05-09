// =============================================
// Arab Annotators - Client Auth Guard
// Include this in every protected HTML page
// =============================================

const AA = {
  getToken() { return localStorage.getItem('aa_token'); },
  getUser()  { try { return JSON.parse(localStorage.getItem('aa_user')); } catch { return null; } },

  logout() {
    localStorage.removeItem('aa_token');
    localStorage.removeItem('aa_user');
    window.location.href = '/login.html';
  },

  // Redirect to login if no token
  guard() {
    if (!this.getToken()) {
      window.location.href = '/login.html';
      return false;
    }
    return true;
  },

  // Authenticated fetch – adds Authorization header automatically
  async fetch(url, options = {}) {
    const token = this.getToken();
    const res = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
        ...(options.headers || {}),
      },
    });

    // Auto-logout on 401
    if (res.status === 401) {
      const data = await res.json().catch(() => ({}));
      if (data.code === 'TOKEN_EXPIRED' || data.code === 'INVALID_TOKEN' || data.code === 'NO_TOKEN') {
        this.logout();
        return;
      }
    }

    return res;
  },

  // Authenticated fetch that also handles FormData (no Content-Type header)
  async fetchForm(url, formData) {
    const token = this.getToken();
    return fetch(url, {
      method: 'POST',
      headers: token ? { 'Authorization': `Bearer ${token}` } : {},
      body: formData,
    });
  },
};

// Auto-guard on load
document.addEventListener('DOMContentLoaded', () => AA.guard());
