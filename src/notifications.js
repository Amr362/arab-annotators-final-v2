// =============================================
// Arab Annotators - Notifications Service
// Channels: in-app DB | email SMTP | webhook
// =============================================
import nodemailer from 'nodemailer';
import { createNotification, getUserByAssignedTo } from './db.js';

// ── Config ────────────────────────────────────
const EMAIL_ENABLED   = !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
const WEBHOOK_URL     = process.env.WEBHOOK_URL || null;
const APP_URL         = process.env.APP_URL     || 'http://localhost:8080';
const APP_NAME        = 'Arab Annotators';

// ── Email Transport ───────────────────────────
let transporter = null;
if (EMAIL_ENABLED) {
  transporter = nodemailer.createTransport({
    host:   process.env.SMTP_HOST,
    port:   Number(process.env.SMTP_PORT) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
  console.log('📧 Email notifications: enabled');
} else {
  console.log('📧 Email notifications: disabled (set SMTP_* env vars to enable)');
}

if (WEBHOOK_URL) console.log('🔗 Webhook notifications: enabled →', WEBHOOK_URL);

// ── Event Types ───────────────────────────────
export const NOTIF = {
  TASK_ASSIGNED:  'task_assigned',
  TASK_SUBMITTED: 'task_submitted',
  TASK_COMPLETED: 'task_completed',
  TASK_UPDATED:   'task_updated',
};

// ── Main dispatcher ───────────────────────────
export async function notify(type, payload) {
  try {
    const { task, actor } = payload;

    switch (type) {

      case NOTIF.TASK_ASSIGNED: {
        const { assignedTo } = payload;
        const title = `تم تعيين مهمة لك: ${task.title}`;
        const body  = `قام ${actor || 'المدير'} بتعيين المهمة "${task.title}" إليك.`;

        // In-app (to assignee)
        await inApp(assignedTo, type, title, body, task.id);

        // Email (to assignee if has email)
        const user = await getUserByAssignedTo(assignedTo);
        if (user?.email) {
          await sendEmail({
            to:      user.email,
            subject: `[${APP_NAME}] ${title}`,
            html:    emailTemplate({
              heading: '📋 مهمة جديدة بانتظارك',
              body:    `<p>مرحباً ${user.displayName || user.username}،</p>
                        <p>تم تعيين المهمة التالية إليك:</p>
                        <div class="task-box"><strong>${esc(task.title)}</strong><br>${esc(task.description||'')}</div>`,
              btnText: 'عرض المهمة',
              btnUrl:  `${APP_URL}/task/${task.id}`,
            }),
          });
        }

        // Webhook
        await webhook(type, { taskId: task.id, taskTitle: task.title, assignedTo, actor });
        break;
      }

      case NOTIF.TASK_SUBMITTED: {
        const title = `تم تسليم مهمة: ${task.title}`;
        const body  = `قام ${task.assignedTo || 'المحقق'} بتسليم المهمة "${task.title}".`;

        // Notify all admins (actor is the submitter, notify admins)
        await inApp('admin', type, title, body, task.id);
        await webhook(type, { taskId: task.id, taskTitle: task.title, submittedBy: task.assignedTo });
        break;
      }

      case NOTIF.TASK_COMPLETED: {
        const title = `اكتملت المهمة: ${task.title}`;
        const body  = `تم الانتهاء من توصيف جميع عناصر المهمة "${task.title}".`;

        await inApp('admin', type, title, body, task.id);
        if (task.assignedTo) await inApp(task.assignedTo, type, title, body, task.id);
        await webhook(type, { taskId: task.id, taskTitle: task.title });
        break;
      }

      case NOTIF.TASK_UPDATED: {
        const { field, oldValue, newValue } = payload;
        if (task.assignedTo && field === 'status') {
          const statusLabel = { pending:'قيد الانتظار', in_progress:'جاري التنفيذ', completed:'مكتملة' };
          const title = `تم تحديث حالة مهمتك: ${task.title}`;
          const body  = `تغيرت الحالة من "${statusLabel[oldValue]||oldValue}" إلى "${statusLabel[newValue]||newValue}".`;
          await inApp(task.assignedTo, type, title, body, task.id);
        }
        await webhook(type, { taskId: task.id, taskTitle: task.title, field, oldValue, newValue });
        break;
      }
    }
  } catch (err) {
    // Never crash the main request due to notification failure
    console.error(`[Notifications] Error (${type}):`, err.message);
  }
}

// ── In-App ────────────────────────────────────
async function inApp(userId, type, title, body, taskId) {
  if (!userId) return;
  await createNotification({ userId, type, title, body, taskId: String(taskId) });
}

// ── Email ─────────────────────────────────────
async function sendEmail({ to, subject, html }) {
  if (!transporter || !to) return;
  try {
    await transporter.sendMail({
      from:    `"${APP_NAME}" <${process.env.SMTP_USER}>`,
      to,
      subject,
      html,
    });
    console.log(`[Email] Sent to ${to}: ${subject}`);
  } catch (e) {
    console.error('[Email] Failed:', e.message);
  }
}

// ── Webhook ───────────────────────────────────
async function webhook(type, data) {
  if (!WEBHOOK_URL) return;
  try {
    await fetch(WEBHOOK_URL, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', 'X-Arab-Annotators-Event': type },
      body:    JSON.stringify({ event: type, data, timestamp: new Date().toISOString() }),
      signal:  AbortSignal.timeout(5000),
    });
  } catch (e) {
    console.error('[Webhook] Failed:', e.message);
  }
}

// ── Email Template ────────────────────────────
function emailTemplate({ heading, body, btnText, btnUrl }) {
  return `<!DOCTYPE html><html dir="rtl" lang="ar">
  <head><meta charset="UTF-8"><style>
    body{font-family:Tahoma,Arial,sans-serif;background:#0B1120;color:#F1F5F9;margin:0;padding:20px}
    .card{background:#111827;border:1px solid rgba(255,255,255,.08);border-radius:12px;max-width:520px;margin:0 auto;padding:32px}
    .logo{font-size:1.2rem;font-weight:800;color:#06B6D4;margin-bottom:24px}
    h2{font-size:1.1rem;margin-bottom:16px;color:#F1F5F9}
    p{font-size:.9rem;color:#94A3B8;line-height:1.7;margin-bottom:12px}
    .task-box{background:#1E293B;border-right:3px solid #06B6D4;border-radius:8px;padding:12px 16px;margin:16px 0;font-size:.9rem}
    .btn{display:inline-block;background:linear-gradient(135deg,#06B6D4,#A855F7);color:#fff;text-decoration:none;padding:12px 28px;border-radius:10px;font-weight:700;margin-top:20px}
    .footer{margin-top:24px;font-size:.75rem;color:#475569;border-top:1px solid rgba(255,255,255,.06);padding-top:16px}
  </style></head>
  <body><div class="card">
    <div class="logo">🧩 ${APP_NAME}</div>
    <h2>${heading}</h2>
    ${body}
    ${btnUrl ? `<a class="btn" href="${btnUrl}">${btnText}</a>` : ''}
    <div class="footer">هذا البريد تلقائي من ${APP_NAME} – لا تحتاج للرد عليه.</div>
  </div></body></html>`;
}

function esc(s) {
  return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
