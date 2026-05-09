// =============================================
// Arab Annotators - Rate Limiting + Validation
// =============================================
import rateLimit from 'express-rate-limit';

// ── Rate Limiters ─────────────────────────────

// AI endpoints: 30 requests / 10 minutes per IP
export const aiLimiter = rateLimit({
  windowMs:         10 * 60 * 1000,
  max:              30,
  standardHeaders:  true,
  legacyHeaders:    false,
  message: {
    success: false,
    error:   'تم تجاوز الحد المسموح به للطلبات. انتظر بضع دقائق وحاول مجدداً.',
    code:    'RATE_LIMIT_AI',
  },
  skip: () => process.env.NODE_ENV !== 'production',
});

// Auth login: 10 attempts / 15 minutes per IP (brute-force protection)
export const authLimiter = rateLimit({
  windowMs:         15 * 60 * 1000,
  max:              10,
  standardHeaders:  true,
  legacyHeaders:    false,
  message: {
    success: false,
    error:   'عدد كبير من محاولات الدخول. انتظر 15 دقيقة وحاول مجدداً.',
    code:    'RATE_LIMIT_AUTH',
  },
});

// General API: 200 requests / minute per IP
export const apiLimiter = rateLimit({
  windowMs:         60 * 1000,
  max:              200,
  standardHeaders:  true,
  legacyHeaders:    false,
  message: {
    success: false,
    error:   'طلبات كثيرة جداً. انتظر لحظة وحاول مجدداً.',
    code:    'RATE_LIMIT_API',
  },
  skip: () => process.env.NODE_ENV !== 'production',
});

// ── Validation Helpers ────────────────────────
function isString(v)  { return typeof v === 'string'; }
function notEmpty(v)  { return isString(v) && v.trim().length > 0; }
function maxLen(v, n) { return isString(v) && v.trim().length <= n; }

// Sanitize: strip HTML tags, trim
function sanitize(v) {
  if (!isString(v)) return v;
  return v
    .replace(/<[^>]*>/g, '')   // strip HTML
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '') // strip control chars
    .trim();
}

// ── Validation Rules ──────────────────────────
export const validate = {

  // POST /tasks
  createTask(req, res, next) {
    const { title, description, assignedTo } = req.body;
    const errors = [];

    if (!notEmpty(title))          errors.push('title: مطلوب ولا يجوز أن يكون فارغاً');
    if (title && !maxLen(title, 200)) errors.push('title: الحد الأقصى 200 حرف');
    if (description && !maxLen(description, 5000)) errors.push('description: الحد الأقصى 5000 حرف');
    if (assignedTo && !maxLen(assignedTo, 200))     errors.push('assignedTo: الحد الأقصى 200 حرف');

    if (errors.length) return res.status(400).json({ success: false, errors });

    // Sanitize
    req.body.title       = sanitize(title);
    req.body.description = description ? sanitize(description) : '';
    req.body.assignedTo  = assignedTo  ? sanitize(assignedTo)  : null;
    next();
  },

  // PUT /tasks/:id
  updateTask(req, res, next) {
    const { title, description, status, assignedTo } = req.body;
    const errors = [];
    const VALID_STATUSES = ['pending', 'in_progress', 'completed'];

    if (title !== undefined) {
      if (!notEmpty(title))        errors.push('title: لا يجوز أن يكون فارغاً');
      if (!maxLen(title, 200))     errors.push('title: الحد الأقصى 200 حرف');
    }
    if (description !== undefined && !maxLen(description, 5000))
      errors.push('description: الحد الأقصى 5000 حرف');
    if (status !== undefined && !VALID_STATUSES.includes(status))
      errors.push(`status: يجب أن يكون أحد هذه القيم: ${VALID_STATUSES.join(', ')}`);
    if (assignedTo !== undefined && assignedTo && !maxLen(assignedTo, 200))
      errors.push('assignedTo: الحد الأقصى 200 حرف');

    if (errors.length) return res.status(400).json({ success: false, errors });

    if (title)       req.body.title       = sanitize(title);
    if (description) req.body.description = sanitize(description);
    if (assignedTo)  req.body.assignedTo  = sanitize(assignedTo);
    next();
  },

  // POST /tasks/:id/assign
  assignTask(req, res, next) {
    const { assignedTo } = req.body;
    if (!notEmpty(assignedTo))
      return res.status(400).json({ success: false, error: 'assignedTo: مطلوب' });
    if (!maxLen(assignedTo, 200))
      return res.status(400).json({ success: false, error: 'assignedTo: الحد الأقصى 200 حرف' });
    req.body.assignedTo = sanitize(assignedTo);
    next();
  },

  // POST /task/run
  runTask(req, res, next) {
    const { task, taskId } = req.body;
    if (!notEmpty(task))
      return res.status(400).json({ success: false, error: 'task: مطلوب ولا يجوز أن يكون فارغاً' });
    if (!maxLen(task, 8000))
      return res.status(400).json({ success: false, error: 'task: الحد الأقصى 8000 حرف' });
    if (taskId !== undefined && taskId !== null && !isString(String(taskId)))
      return res.status(400).json({ success: false, error: 'taskId: يجب أن يكون نصاً' });

    req.body.task = sanitize(task);
    next();
  },

  // POST /api/chat
  chat(req, res, next) {
    const { message, history } = req.body;
    if (!notEmpty(message))
      return res.status(400).json({ success: false, error: 'message: مطلوب' });
    if (!maxLen(message, 4000))
      return res.status(400).json({ success: false, error: 'message: الحد الأقصى 4000 حرف' });
    if (history !== undefined && !Array.isArray(history))
      return res.status(400).json({ success: false, error: 'history: يجب أن يكون مصفوفة' });

    req.body.message = sanitize(message);
    // Limit history depth
    if (Array.isArray(history)) {
      req.body.history = history.slice(-20).map(h => ({
        role:    ['user','assistant'].includes(h.role) ? h.role : 'user',
        content: sanitize(String(h.content || '')).slice(0, 2000),
      }));
    }
    next();
  },
};
