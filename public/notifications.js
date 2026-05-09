// =============================================
// Arab Annotators - Notification Bell (Client)
// Include after auth.js in any protected page
// =============================================
(function() {

  let notifOpen   = false;
  let notifData   = [];
  let pollTimer   = null;

  // ── Build Bell UI ──────────────────────────
  function buildBell(container) {
    const wrapper = document.createElement('div');
    wrapper.id    = 'notifWrapper';
    wrapper.style.cssText = 'position:relative;display:inline-block';

    wrapper.innerHTML = `
      <button id="notifBell" title="الإشعارات" style="
        background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.08);
        border-radius:8px;width:36px;height:36px;cursor:pointer;
        display:flex;align-items:center;justify-content:center;
        font-size:1rem;position:relative;transition:all .2s;color:#F1F5F9">
        🔔
        <span id="notifBadge" style="
          position:absolute;top:-5px;right:-5px;
          background:#EF4444;color:#fff;
          border-radius:999px;font-size:.6rem;font-weight:700;
          min-width:16px;height:16px;display:none;
          align-items:center;justify-content:center;
          font-family:'Outfit',sans-serif;padding:0 4px">0</span>
      </button>

      <div id="notifPanel" style="
        position:absolute;top:calc(100% + 8px);left:0;right:auto;
        width:340px;max-height:420px;
        background:#111827;border:1px solid rgba(255,255,255,.08);
        border-radius:14px;box-shadow:0 16px 48px rgba(0,0,0,.5);
        z-index:1000;display:none;flex-direction:column;overflow:hidden">

        <div style="
          display:flex;align-items:center;justify-content:space-between;
          padding:.85rem 1rem;border-bottom:1px solid rgba(255,255,255,.06)">
          <span style="font-size:.9rem;font-weight:700;font-family:Tajawal,sans-serif">الإشعارات</span>
          <button id="markAllBtn" style="
            font-size:.75rem;color:#06B6D4;background:none;border:none;
            cursor:pointer;font-family:Tajawal,sans-serif">تعليم الكل مقروءًا</button>
        </div>

        <div id="notifList" style="overflow-y:auto;max-height:320px;flex:1"></div>

        <div style="
          padding:.65rem 1rem;border-top:1px solid rgba(255,255,255,.06);
          text-align:center">
          <span id="notifFooter" style="font-size:.75rem;color:#64748B;font-family:Tajawal,sans-serif"></span>
        </div>
      </div>`;

    container.insertBefore(wrapper, container.firstChild);

    // Events
    document.getElementById('notifBell').addEventListener('click', (e) => {
      e.stopPropagation();
      togglePanel();
    });
    document.getElementById('markAllBtn').addEventListener('click', markAll);
    document.addEventListener('click', (e) => {
      if (!wrapper.contains(e.target)) closePanel();
    });
  }

  // ── Toggle Panel ───────────────────────────
  function togglePanel() {
    notifOpen ? closePanel() : openPanel();
  }

  function openPanel() {
    notifOpen = true;
    document.getElementById('notifPanel').style.display = 'flex';
    document.getElementById('notifBell').style.background = 'rgba(6,182,212,.15)';
    document.getElementById('notifBell').style.borderColor = 'rgba(6,182,212,.4)';
    loadNotifications();
  }

  function closePanel() {
    notifOpen = false;
    const p = document.getElementById('notifPanel');
    const b = document.getElementById('notifBell');
    if (p) p.style.display = 'none';
    if (b) { b.style.background = 'rgba(255,255,255,0.05)'; b.style.borderColor = 'rgba(255,255,255,0.08)'; }
  }

  // ── Load Notifications ──────────────────────
  async function loadNotifications() {
    const list = document.getElementById('notifList');
    if (!list) return;
    list.innerHTML = '<div style="padding:1.5rem;text-align:center;color:#64748B;font-size:.85rem;font-family:Tajawal,sans-serif">جاري التحميل...</div>';

    try {
      const res  = await AA.fetch('/api/notifications');
      const data = await res.json();
      notifData  = data.notifications || [];
      updateBadge(data.unreadCount);
      renderList(notifData);
      document.getElementById('notifFooter').textContent =
        `${data.unreadCount} غير مقروء من ${notifData.length}`;
    } catch(e) {
      list.innerHTML = '<div style="padding:1rem;text-align:center;color:#EF4444;font-size:.82rem;font-family:Tajawal,sans-serif">خطأ في التحميل</div>';
    }
  }

  // ── Render List ─────────────────────────────
  const typeIcon = {
    task_assigned:  '📋',
    task_submitted: '✅',
    task_completed: '🎉',
    task_updated:   '🔄',
  };

  function renderList(items) {
    const list = document.getElementById('notifList');
    if (!items.length) {
      list.innerHTML = '<div style="padding:2rem;text-align:center;color:#64748B;font-family:Tajawal,sans-serif;font-size:.85rem">لا توجد إشعارات</div>';
      return;
    }
    list.innerHTML = items.map(n => `
      <div class="notif-item" data-id="${n.id}" data-task="${n.taskId||''}"
        style="
          display:flex;gap:.75rem;padding:.85rem 1rem;
          border-bottom:1px solid rgba(255,255,255,.04);
          cursor:pointer;transition:background .15s;
          background:${n.isRead ? 'transparent' : 'rgba(6,182,212,0.04)'};
          align-items:flex-start">
        <div style="font-size:1.2rem;flex-shrink:0;margin-top:.1rem">${typeIcon[n.type]||'🔔'}</div>
        <div style="flex:1;min-width:0">
          <div style="font-size:.85rem;font-weight:${n.isRead?'400':'700'};
            color:${n.isRead?'#94A3B8':'#F1F5F9'};font-family:Tajawal,sans-serif;
            white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(n.title)}</div>
          ${n.body ? `<div style="font-size:.78rem;color:#64748B;margin-top:.2rem;font-family:Tajawal,sans-serif;
            white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(n.body)}</div>` : ''}
          <div style="font-size:.7rem;color:#475569;margin-top:.25rem;font-family:Outfit,sans-serif">${relTime(n.createdAt)}</div>
        </div>
        ${!n.isRead ? '<div style="width:6px;height:6px;background:#06B6D4;border-radius:50%;flex-shrink:0;margin-top:.4rem"></div>' : ''}
      </div>`).join('');

    // Click handlers
    list.querySelectorAll('.notif-item').forEach(el => {
      el.addEventListener('click', async () => {
        const id     = el.dataset.id;
        const taskId = el.dataset.task;
        await AA.fetch(`/api/notifications/${id}/read`, { method:'POST' });
        el.style.background = 'transparent';
        el.querySelector('div:last-child[style*="6px"]')?.remove();
        pollCount();
        if (taskId) { closePanel(); window.location.href = `/task/${taskId}`; }
      });
      el.addEventListener('mouseover', () => el.style.background = 'rgba(255,255,255,.03)');
      el.addEventListener('mouseout',  () => el.style.background = el.querySelector('div[style*="6px"]') ? 'rgba(6,182,212,0.04)' : 'transparent');
    });
  }

  // ── Mark All ────────────────────────────────
  async function markAll() {
    await AA.fetch('/api/notifications/read-all', { method:'POST' });
    updateBadge(0);
    loadNotifications();
  }

  // ── Badge ────────────────────────────────────
  function updateBadge(count) {
    const badge = document.getElementById('notifBadge');
    if (!badge) return;
    if (count > 0) {
      badge.style.display  = 'flex';
      badge.textContent    = count > 99 ? '99+' : count;
    } else {
      badge.style.display = 'none';
    }
  }

  // ── Poll unread count every 30s ──────────────
  async function pollCount() {
    try {
      const token = AA.getToken();
      if (!token) return;
      const res  = await AA.fetch('/api/notifications/count');
      const data = await res?.json();
      if (data?.success) updateBadge(data.count);
      if (notifOpen) loadNotifications();
    } catch {}
  }

  // ── Helpers ──────────────────────────────────
  function relTime(iso) {
    const m = Math.floor((Date.now() - new Date(iso)) / 60000);
    if (m < 1)   return 'الآن';
    if (m < 60)  return `منذ ${m} دقيقة`;
    if (m < 1440)return `منذ ${Math.floor(m/60)} ساعة`;
    return `منذ ${Math.floor(m/1440)} يوم`;
  }
  function esc(s) {
    return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }

  // ── Init ─────────────────────────────────────
  document.addEventListener('DOMContentLoaded', () => {
    if (!AA.getToken()) return;

    // Find the right container in header
    const header = document.querySelector('.header-inner') ||
                   document.querySelector('.header-actions') ||
                   document.querySelector('.header');
    if (!header) return;

    // Find logout button to insert bell before it
    const logoutBtn = header.querySelector('.logout-btn') ||
                      header.querySelector('[onclick*="logout"]');
    if (logoutBtn) {
      const wrapper = document.createElement('div');
      wrapper.id    = 'notifWrapper';
      wrapper.style.cssText = 'position:relative;display:inline-block';
      logoutBtn.parentNode.insertBefore(wrapper, logoutBtn);

      // Build bell inside wrapper
      const tempDiv = document.createElement('div');
      buildBell(tempDiv);
      const bell = tempDiv.querySelector('#notifWrapper');
      if (bell) {
        wrapper.innerHTML = bell.innerHTML;
        // Re-bind events
        setTimeout(() => {
          const b = document.getElementById('notifBell');
          const m = document.getElementById('markAllBtn');
          if (b) b.addEventListener('click', (e) => { e.stopPropagation(); togglePanel(); });
          if (m) m.addEventListener('click', markAll);
          document.addEventListener('click', (e) => {
            if (!document.getElementById('notifWrapper')?.contains(e.target)) closePanel();
          });
        }, 0);
      }
    }

    // Initial poll + interval
    pollCount();
    pollTimer = setInterval(pollCount, 30000);
  });

})();
