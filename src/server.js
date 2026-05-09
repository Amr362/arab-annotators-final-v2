// =============================================
// Arab Annotators Platform - Server
// =============================================
import express    from "express";
import dotenv     from "dotenv";
import path       from "path";
import cors       from "cors";
import multer     from "multer";
import fs         from "fs";
import { fileURLToPath } from "url";

import { agent }              from "./agent.js";
import { generateAIResponse, getProviderInfo } from "./services/aiProvider.js";
import { handleLogin, authMiddleware, requireAdmin, seedAdminIfNeeded, hashPassword } from "./auth.js";
import { uploadFile, isCloudinaryEnabled }        from "./storage.js";
import { notify, NOTIF }                            from "./notifications.js";
import { aiLimiter, authLimiter, apiLimiter, validate } from "./middleware.js";
import {
  initDB,
  createTask, listTasks, getTask,
  assignTask, submitTask, updateTask,
  addFileToTask, addAiLog, getStats,
  addAnnotationItems, getAnnotationItems, getAnnotationProgress,
  saveAnnotation, getAnnotationsForTask, deleteAnnotationItems,
  createUser, listUsers, getUserById, updateUser, deleteUser, getAnalytics,
  getNotifications, getUnreadCount, markAsRead, markAllAsRead, createNotification,
} from "./db.js";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);

const app  = express();
const PORT = process.env.PORT || 8080;

// ── Middleware ───────────────────────────────
app.use(cors({ origin: "*", methods: ["GET","POST","PUT","OPTIONS"], allowedHeaders: ["Content-Type","Authorization"] }));
app.use(express.json());
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  next();
});

// Auth middleware (protects all API + tasks routes)
app.use(authMiddleware);

// ── AUTH ROUTES ───────────────────────────────
app.post("/auth/login", authLimiter, handleLogin);

app.get("/auth/me", (req, res) => {
  if (!req.user) return res.status(401).json({ success: false });
  res.json({ success: true, user: req.user });
});
app.get("/auth/me", (req, res) => {
  const token = req.headers["authorization"]?.slice(7);
  if (!token) return res.status(401).json({ success: false });
  try {
    const { verifyToken } = authMiddleware;
    res.json({ success: true });
  } catch { res.status(401).json({ success: false }); }
});

// ── File Upload Setup ────────────────────────
const uploadsDir = path.join(__dirname, "../uploads");
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename:    (req, file, cb) => {
    const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}-${safe}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (req, file, cb) => {
    const allowed = ['image/jpeg','image/png','image/gif','application/pdf','text/plain','text/csv'];
    cb(null, allowed.includes(file.mimetype));
  },
});

// ── Static Files ─────────────────────────────
app.use(express.static(path.join(__dirname, "../public")));
app.use('/uploads', express.static(uploadsDir));

// ── Routes ───────────────────────────────────

// Health check (Railway)
app.get("/setup/healthz", (req, res) => res.status(200).json({ status: "ok", timestamp: new Date().toISOString() }));
app.get("/health",        (req, res) => res.status(200).json({ status: "ok" }));

// Pages
app.get("/",           (req, res) => res.sendFile(path.join(__dirname, "../public/index.html")));
app.get("/login",      (req, res) => res.sendFile(path.join(__dirname, "../public/login.html")));
app.get("/login.html", (req, res) => res.sendFile(path.join(__dirname, "../public/login.html")));
app.get("/task/:id",       (req, res) => res.sendFile(path.join(__dirname, "../public/task.html")));
app.get("/annotate/:id",   (req, res) => res.sendFile(path.join(__dirname, "../public/annotate.html")));
app.get("/users",          (req, res) => res.sendFile(path.join(__dirname, "../public/users.html")));
app.get("/analytics",      (req, res) => res.sendFile(path.join(__dirname, "../public/analytics.html")));

// ── Analytics API ─────────────────────────────
app.get("/api/analytics", async (req, res) => {
  try {
    const data = await getAnalytics();
    res.json({ success: true, ...data });
  } catch(e) {
    console.error('Analytics error:', e);
    res.status(500).json({ success: false, error: e.message });
  }
});

// ── Provider info ──────────────────────────
app.get("/api/provider", (req, res) => res.json({
  ...getProviderInfo(),
  storage: isCloudinaryEnabled() ? 'cloudinary' : 'local',
}));

// ── Stats ─────────────────────────────────
app.get("/api/stats", (req, res) => res.json(getStats()));

// ── TASKS CRUD ────────────────────────────
app.use("/tasks",    apiLimiter);
app.use("/api/",     apiLimiter);

// List (admins see all, taskers see only their assigned tasks)
app.get("/tasks", async (req, res) => {
  const all = await listTasks();
  if (req.user?.role === 'admin') return res.json(all);
  // Tasker: filter to assigned tasks only
  const mine = all.filter(t => t.assignedTo === req.user?.username);
  res.json(mine);
});

// Create
app.post("/tasks", validate.createTask, (req, res) => {
  const { title, description, assignedTo } = req.body;
  if (!title || typeof title !== 'string' || !title.trim()) {
    return res.status(400).json({ success: false, error: "title is required" });
  }
  const task = createTask({ title, description, assignedTo });
  res.status(201).json({ success: true, task });
});

// Get single task
app.get("/tasks/:id", (req, res) => {
  const task = getTask(req.params.id);
  if (!task) return res.status(404).json({ success: false, error: "Task not found" });
  res.json(task);
});

// Assign
app.post("/tasks/:id/assign", validate.assignTask, async (req, res) => {
  const { assignedTo } = req.body;
  if (!assignedTo) return res.status(400).json({ success: false, error: "assignedTo is required" });
  const task = await assignTask(req.params.id, assignedTo);
  if (!task) return res.status(404).json({ success: false, error: "Task not found" });
  notify(NOTIF.TASK_ASSIGNED, { task, assignedTo, actor: req.user?.username });
  res.json({ success: true, task });
});

// Submit / complete
app.post("/tasks/:id/submit", async (req, res) => {
  const task = await submitTask(req.params.id);
  if (!task) return res.status(404).json({ success: false, error: "Task not found" });
  notify(NOTIF.TASK_SUBMITTED, { task, actor: req.user?.username });
  res.json({ success: true, task });
});

// Update status/description
app.put("/tasks/:id", validate.updateTask, async (req, res) => {
  const allowed = ['title','description','status','assignedTo'];
  const patch   = {};
  for (const k of allowed) if (req.body[k] !== undefined) patch[k] = req.body[k];
  const oldTask = await getTask(req.params.id);
  const task    = await updateTask(req.params.id, patch);
  if (!task) return res.status(404).json({ success: false, error: "Task not found" });
  if (patch.status && oldTask?.status !== patch.status) {
    notify(NOTIF.TASK_UPDATED, { task, field:'status', oldValue: oldTask.status, newValue: patch.status });
  }
  res.json({ success: true, task });
});

// Upload file to task
app.post("/tasks/:id/upload", upload.single("file"), async (req, res) => {
  const task = await getTask(req.params.id);
  if (!task) return res.status(404).json({ success: false, error: "Task not found" });
  if (!req.file) return res.status(400).json({ success: false, error: "No file uploaded" });

  // Extract text content before uploading (for AI context)
  let textContent = null;
  if (req.file.mimetype === 'text/plain' || req.file.mimetype === 'text/csv') {
    try { textContent = fs.readFileSync(req.file.path, 'utf8').slice(0, 3000); } catch {}
  }

  try {
    // Upload to Cloudinary or keep local
    const stored = await uploadFile(req.file.path, {
      taskId:       req.params.id,
      originalName: req.file.originalname,
      mimetype:     req.file.mimetype,
    });

    const fileInfo = {
      filename:    req.file.filename,
      originalName:req.file.originalname,
      mimetype:    req.file.mimetype,
      size:        req.file.size,
      url:         stored.url,
      publicId:    stored.publicId || null,
      provider:    stored.provider,
      textContent,
      uploadedAt:  new Date().toISOString(),
    };

    await addFileToTask(req.params.id, fileInfo);
    res.json({ success: true, file: fileInfo, storage: stored.provider });
  } catch (err) {
    console.error('Upload error:', err);
    res.status(500).json({ success: false, error: 'فشل رفع الملف: ' + err.message });
  }
});

// ── AI TASK RUN (preserved + enhanced) ───────
app.post("/task/run", aiLimiter, validate.runTask, async (req, res) => {
  const { task, taskId } = req.body;

  if (!task || typeof task !== 'string' || !task.trim()) {
    return res.status(400).json({ success: false, error: "task is required" });
  }

  // Check API key
  const hasGemini = process.env.GEMINI_API_KEY &&
    process.env.GEMINI_API_KEY !== 'your_api_key_here' &&
    process.env.GEMINI_API_KEY !== 'dummy_key';
  const hasOpenRouter = process.env.OPENROUTER_API_KEY;
  const provider = (process.env.AI_PROVIDER || 'gemini').toLowerCase();

  if (provider === 'gemini' && !hasGemini) {
    return res.status(401).json({
      success: false,
      error: "GEMINI_API_KEY is missing. Set it in Railway environment variables.",
    });
  }
  if (provider === 'openrouter' && !hasOpenRouter) {
    return res.status(401).json({
      success: false,
      error: "OPENROUTER_API_KEY is missing.",
    });
  }

  // Load task context if taskId provided
  let taskContext = null;
  if (taskId) {
    taskContext = getTask(taskId);
  }

  console.log(`>>> Processing task via ${provider}${taskId ? ` (taskId: ${taskId})` : ''}`);

  try {
    const initialState = { task, taskId, taskContext, logs: [] };
    const finalState   = await agent.invoke(initialState);

    const result = {
      success:    true,
      output:     finalState.result || "No output generated",
      analysis:   finalState.analysis,
      assignedTo: finalState.assignedTo,
      qa:         finalState.qa,
      logs:       finalState.logs,
      timestamp:  new Date().toISOString(),
    };

    // Save AI interaction to task log
    if (taskId) {
      addAiLog(taskId, { role: 'user',      content: task });
      addAiLog(taskId, { role: 'assistant', content: result.output });
    }

    console.log(">>> Task completed successfully");
    res.json(result);
  } catch (error) {
    console.error(">>> Agent Error:", error.message);

    let statusCode = 500;
    let errorMessage = "AI Agent failed to process the task";
    if (error.message.includes("GEMINI_QUOTA_ERROR") || error.message.includes("429")) {
      statusCode = 429; errorMessage = "Gemini API Quota exceeded. Please wait and retry.";
    } else if (error.message.includes("GEMINI_AUTH_ERROR") || error.message.includes("401")) {
      statusCode = 401; errorMessage = "Authentication failed. Check your API Key.";
    }

    res.status(statusCode).json({
      success: false, error: errorMessage, details: error.message,
      output: "I'm sorry, I encountered an error. Please try again later.",
    });
  }
});

// ── AI Chat endpoint (simpler, for task detail page) ──
app.post("/api/chat", aiLimiter, validate.chat, async (req, res) => {
  const { message, taskId, history = [] } = req.body;
  if (!message) return res.status(400).json({ success: false, error: "message is required" });

  const task = taskId ? getTask(taskId) : null;

  const systemPrompt = task
    ? `You are an expert AI assistant for Arab Annotators, an Arabic NLP annotation platform.
You are helping with this specific task:
- Title: ${task.title}
- Description: ${task.description || 'No description provided'}
- Status: ${task.status}
${task.files.length > 0 ? `- Uploaded files: ${task.files.map(f => f.originalName).join(', ')}` : ''}
${task.files.some(f => f.textContent) ? `\nFile content preview:\n${task.files.find(f => f.textContent)?.textContent || ''}` : ''}

Help the user understand, plan, and complete this task. Be specific and practical. Respond in Arabic or English based on the user's language.`
    : `You are an expert AI assistant for Arab Annotators, an Arabic NLP annotation platform. Be helpful, concise, and practical.`;

  // Build messages from history
  const messages = [
    ...history.slice(-10).map(h => ({ role: h.role, content: h.content })),
    { role: 'user', content: message },
  ];

  try {
    const response = await generateAIResponse({ messages, systemPrompt });

    // Save to task log
    if (taskId) {
      addAiLog(taskId, { role: 'user',      content: message });
      addAiLog(taskId, { role: 'assistant', content: response });
    }

    res.json({ success: true, response, timestamp: new Date().toISOString() });
  } catch (error) {
    console.error(">>> Chat Error:", error.message);
    res.status(500).json({ success: false, error: error.message });
  }
});

// ── USER MANAGEMENT (admin only) ─────────────

// List all users
app.get("/api/users", requireAdmin, async (req, res) => {
  const users = await listUsers();
  res.json({ success: true, users });
});

// Create user
app.post("/api/users", requireAdmin, async (req, res) => {
  const { username, password, displayName, email, role } = req.body;
  if (!username?.trim()) return res.status(400).json({ success: false, error: 'username مطلوب' });
  if (!password || password.length < 6) return res.status(400).json({ success: false, error: 'كلمة المرور يجب أن تكون 6 أحرف على الأقل' });
  if (role && !['admin','tasker'].includes(role)) return res.status(400).json({ success: false, error: 'role غير صحيح' });
  try {
    const hashed = await hashPassword(password);
    const user   = await createUser({ username: username.trim().toLowerCase(), password: hashed, displayName: displayName || '', email: email || '', role: role || 'tasker' });
    res.status(201).json({ success: true, user });
  } catch(e) {
    res.status(400).json({ success: false, error: e.message });
  }
});

// Update user
app.put("/api/users/:id", requireAdmin, async (req, res) => {
  const { displayName, email, role, isActive, password } = req.body;
  const patch = {};
  if (displayName !== undefined) patch.displayName = displayName;
  if (email       !== undefined) patch.email       = email;
  if (role        !== undefined) patch.role        = role;
  if (isActive    !== undefined) patch.isActive    = isActive ? 1 : 0;
  if (password) {
    if (password.length < 6) return res.status(400).json({ success: false, error: 'كلمة المرور قصيرة جداً' });
    patch.password = await hashPassword(password);
  }
  const user = await updateUser(req.params.id, patch);
  res.json({ success: true, user });
});

// Delete user
app.delete("/api/users/:id", requireAdmin, async (req, res) => {
  if (String(req.user.id) === String(req.params.id))
    return res.status(400).json({ success: false, error: 'لا يمكنك حذف حسابك الخاص' });
  await deleteUser(req.params.id);
  res.json({ success: true });
});

// ── ANNOTATION ENDPOINTS ─────────────────────

// Add items to annotate (bulk import)
app.post("/tasks/:id/items", async (req, res) => {
  const task = await getTask(req.params.id);
  if (!task) return res.status(404).json({ success: false, error: "Task not found" });

  const { items } = req.body;
  if (!Array.isArray(items) || !items.length)
    return res.status(400).json({ success: false, error: "items: مصفوفة مطلوبة" });
  if (items.length > 10000)
    return res.status(400).json({ success: false, error: "الحد الأقصى 10,000 عنصر لكل مرة" });

  // Validate items
  const invalid = items.findIndex(i => !i.content || typeof i.content !== 'string' || !i.content.trim());
  if (invalid !== -1)
    return res.status(400).json({ success: false, error: `العنصر رقم ${invalid + 1}: content مطلوب` });

  const result = await addAnnotationItems(req.params.id, items);
  res.status(201).json({ success: true, count: result.length, items: result });
});

// Get all items
app.get("/tasks/:id/items", async (req, res) => {
  const task = await getTask(req.params.id);
  if (!task) return res.status(404).json({ success: false, error: "Task not found" });
  const items    = await getAnnotationItems(req.params.id);
  const progress = await getAnnotationProgress(req.params.id);
  res.json({ success: true, items, progress });
});

// Get progress only
app.get("/tasks/:id/progress", async (req, res) => {
  const progress = await getAnnotationProgress(req.params.id);
  res.json({ success: true, ...progress });
});

// Save a single annotation
app.post("/tasks/:id/annotate", async (req, res) => {
  const { itemId, label, note } = req.body;
  if (!itemId) return res.status(400).json({ success: false, error: "itemId مطلوب" });
  if (!label || typeof label !== 'string' || !label.trim())
    return res.status(400).json({ success: false, error: "label مطلوب" });

  const annotator = req.user?.username || 'admin';
  const result    = await saveAnnotation(itemId, req.params.id, {
    label: label.trim().slice(0, 100),
    note:  (note || '').slice(0, 500),
    annotator,
  });

  const progress = await getAnnotationProgress(req.params.id);
  res.json({ success: true, annotation: result, progress });
});

// Get all annotations for export
app.get("/tasks/:id/annotations", async (req, res) => {
  const annotations = await getAnnotationsForTask(req.params.id);
  const progress    = await getAnnotationProgress(req.params.id);
  res.json({ success: true, annotations, progress });
});

// Export as JSON/CSV
app.get("/tasks/:id/export", async (req, res) => {
  const format      = req.query.format || 'json';
  const annotations = await getAnnotationsForTask(req.params.id);
  const task        = await getTask(req.params.id);

  if (format === 'csv') {
    const rows = ['id,content,label,note,annotator,updatedAt',
      ...annotations.map(a =>
        [`"${a.id}"`,`"${(a.content||'').replace(/"/g,'""')}"`,
         `"${a.label}"`,`"${(a.note||'').replace(/"/g,'""')}"`,
         `"${a.annotator}"`,`"${a.updatedAt}"`].join(',')
      )].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="task-${req.params.id}-annotations.csv"`);
    return res.send('\uFEFF' + rows); // BOM for Excel Arabic
  }

  res.setHeader('Content-Disposition', `attachment; filename="task-${req.params.id}-annotations.json"`);
  res.json({ task: { id: task?.id, title: task?.title }, annotations, exportedAt: new Date().toISOString() });
});

// Delete all items (reset annotation)
app.delete("/tasks/:id/items", async (req, res) => {
  await deleteAnnotationItems(req.params.id);
  res.json({ success: true, message: "تم حذف جميع العناصر" });
});

// ── NOTIFICATION ENDPOINTS ───────────────────

// Get my notifications
app.get("/api/notifications", async (req, res) => {
  const userId      = req.user?.username;
  const unreadOnly  = req.query.unread === 'true';
  const notifs      = await getNotifications(userId, { unreadOnly });
  const unreadCount = await getUnreadCount(userId);
  res.json({ success: true, notifications: notifs, unreadCount });
});

// Get unread count only (for polling)
app.get("/api/notifications/count", async (req, res) => {
  const count = await getUnreadCount(req.user?.username);
  res.json({ success: true, count });
});

// Mark one as read
app.post("/api/notifications/:id/read", async (req, res) => {
  await markAsRead(req.params.id, req.user?.username);
  res.json({ success: true });
});

// Mark all as read
app.post("/api/notifications/read-all", async (req, res) => {
  await markAllAsRead(req.user?.username);
  res.json({ success: true });
});

// ── Global Error Handler ─────────────────────
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ success: false, error: 'خطأ داخلي في الخادم' });
});

// ── Start ─────────────────────────────────────
initDB().then(() => seedAdminIfNeeded()).then(() => {
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`\n🚀 Arab Annotators Platform running on http://0.0.0.0:${PORT}`);
    console.log(`   AI Provider: ${(process.env.AI_PROVIDER || 'gemini').toUpperCase()}`);
    console.log(`   Database:    ${process.env.DB_PATH || 'data/annotators.db'}`);
    console.log(`   Environment: ${process.env.NODE_ENV || 'development'}\n`);
  });
}).catch(err => {
  console.error('❌ Failed to initialize database:', err);
  process.exit(1);
});
