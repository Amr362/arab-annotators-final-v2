// =============================================
// Arab Annotators - Auth (JWT + bcrypt)
// Supports: admin (env) + taskers (DB)
// =============================================
import jwt      from 'jsonwebtoken';
import bcrypt   from 'bcryptjs';
import dotenv   from 'dotenv';
import {
  getUserByUsername, createUser,
  updateLastLogin, getUserCount,
} from './db.js';
dotenv.config();

const JWT_SECRET  = process.env.JWT_SECRET  || 'arab-annotators-dev-secret-change-in-prod';
const JWT_EXPIRES = process.env.JWT_EXPIRES || '7d';

// ── Token helpers ─────────────────────────────
export function generateToken(payload) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES });
}
export function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

// ── Password helpers ──────────────────────────
export async function hashPassword(plain) {
  return bcrypt.hash(plain, 10);
}
export async function comparePassword(plain, hashed) {
  return bcrypt.compare(plain, hashed);
}

// ── Seed admin on first run ───────────────────
export async function seedAdminIfNeeded() {
  const count = await getUserCount();
  if (count > 0) return;

  const adminUser = process.env.ADMIN_USERNAME || 'admin';
  const adminPass = process.env.ADMIN_PASSWORD || 'admin123';
  const hashed    = await hashPassword(adminPass);

  await createUser({
    username:    adminUser,
    password:    hashed,
    displayName: 'مدير النظام',
    role:        'admin',
  });
  console.log(`✅ Admin seeded: ${adminUser}`);
}

// ── Login handler ─────────────────────────────
export async function handleLogin(req, res) {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ success: false, error: 'اسم المستخدم وكلمة المرور مطلوبان' });
  }

  const user = await getUserByUsername(username);
  if (!user) {
    return res.status(401).json({ success: false, error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
  }

  const valid = await comparePassword(password, user.password);
  if (!valid) {
    return res.status(401).json({ success: false, error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
  }

  await updateLastLogin(user.id);

  const token = generateToken({
    id:          user.id,
    username:    user.username,
    displayName: user.displayName,
    role:        user.role,
  });

  res.json({
    success: true,
    token,
    user: {
      id:          user.id,
      username:    user.username,
      displayName: user.displayName,
      role:        user.role,
    },
    expiresIn: JWT_EXPIRES,
  });
}

// ── Auth middleware ───────────────────────────
export function requireAuth(req, res, next) {
  const token = req.headers['authorization']?.slice(7) || null;
  if (!token) {
    return res.status(401).json({ success: false, error: 'غير مصرح', code: 'NO_TOKEN' });
  }
  try {
    req.user = verifyToken(token);
    next();
  } catch (err) {
    const code = err.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN';
    return res.status(401).json({ success: false, error: 'انتهت الجلسة، يرجى تسجيل الدخول مجدداً', code });
  }
}

// ── Admin-only middleware ─────────────────────
export function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (req.user?.role !== 'admin') {
      return res.status(403).json({ success: false, error: 'غير مسموح – للمديرين فقط', code: 'FORBIDDEN' });
    }
    next();
  });
}

// ── Route-level middleware ────────────────────
const PUBLIC = [
  { method: 'POST', path: '/auth/login' },
  { method: 'GET',  path: '/setup/healthz' },
  { method: 'GET',  path: '/health' },
  { method: 'GET',  path: '/api/provider' },
];

export function authMiddleware(req, res, next) {
  const isPublic = PUBLIC.some(r => r.method === req.method && req.path.startsWith(r.path));
  if (isPublic || req.path.includes('.') || req.path.startsWith('/login')) return next();
  if (
    req.path.startsWith('/api/') ||
    req.path.startsWith('/tasks') ||
    req.path.startsWith('/task/') ||
    req.path.startsWith('/annotate')
  ) return requireAuth(req, res, next);
  next();
}
