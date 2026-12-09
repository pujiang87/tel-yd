import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const COOKIE_NAME = 'tyd_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_MAX_FAILS = 5;

const base64url = (value) => Buffer.from(value).toString('base64url');

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function readAuth(file) {
  try {
    const data = JSON.parse(await fs.readFile(file, 'utf8'));
    if (data && data.user && data.salt && data.hash) return data;
  } catch { /* 首次运行没有文件 */ }
  return null;
}

export async function setPassword(dataDirectory, user, password) {
  if (!password || password.length < 6) throw new Error('密码至少 6 位');
  const salt = crypto.randomBytes(16).toString('hex');
  const record = {
    user: user || 'admin',
    salt,
    hash: hashPassword(password, salt),
    updatedAt: new Date().toISOString()
  };
  await fs.writeFile(path.join(dataDirectory, 'auth.json'), `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  return record;
}

export async function createAuth({ app, publicDir, dataDirectory }) {
  const keyFile = path.join(dataDirectory, 'session.key');
  let secret = '';
  try { secret = (await fs.readFile(keyFile, 'utf8')).trim(); } catch { /* 首次运行 */ }
  if (secret.length < 32) {
    secret = crypto.randomBytes(32).toString('hex');
    await fs.writeFile(keyFile, `${secret}\n`, { mode: 0o600 });
  }

  const authFile = path.join(dataDirectory, 'auth.json');
  let auth = await readAuth(authFile);
  if (!auth) {
    const initial = process.env.AUTH_INITIAL_PASSWORD && process.env.AUTH_INITIAL_PASSWORD.length >= 6
      ? process.env.AUTH_INITIAL_PASSWORD
      : crypto.randomBytes(9).toString('base64url').slice(0, 10);
    auth = await setPassword(dataDirectory, process.env.AUTH_USER || 'admin', initial);
    console.log(`[auth] 已生成登录账号 ${auth.user}，初始密码：${initial}（可用 node tools/set-password.js 修改）`);
  }

  const failures = new Map();

  function issueToken() {
    const payload = base64url(JSON.stringify({ u: auth.user, exp: Date.now() + SESSION_TTL_MS }));
    const signature = base64url(crypto.createHmac('sha256', secret).update(payload).digest());
    return `${payload}.${signature}`;
  }

  function verifyToken(token) {
    if (!token || !token.includes('.')) return null;
    const index = token.lastIndexOf('.');
    const payload = token.slice(0, index);
    const signature = token.slice(index + 1);
    const expected = base64url(crypto.createHmac('sha256', secret).update(payload).digest());
    if (!safeEqual(signature, expected)) return null;
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      return data && typeof data.exp === 'number' && data.exp > Date.now() ? data : null;
    } catch {
      return null;
    }
  }

  function readCookie(header) {
    if (!header) return null;
    for (const part of header.split(';')) {
      const index = part.indexOf('=');
      if (index < 0) continue;
      if (part.slice(0, index).trim() === COOKIE_NAME) {
        return decodeURIComponent(part.slice(index + 1).trim());
      }
    }
    return null;
  }

  app.get('/login', (_request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.sendFile(path.join(publicDir, 'login.html'));
  });

  app.post('/api/auth/login', (request, response) => {
    const { username, password } = request.body || {};
    const ip = request.ip || 'unknown';
    const now = Date.now();
    const record = failures.get(ip);
    if (record && record.resetAt > now && record.count >= LOGIN_MAX_FAILS) {
      return response.status(429).json({ message: '尝试次数过多，请 10 分钟后再试' });
    }
    const ok = typeof username === 'string' && typeof password === 'string'
      && safeEqual(username, auth.user)
      && safeEqual(hashPassword(password, auth.salt), auth.hash);
    if (!ok) {
      failures.set(ip, record && record.resetAt > now
        ? { count: record.count + 1, resetAt: record.resetAt }
        : { count: 1, resetAt: now + LOGIN_WINDOW_MS });
      return response.status(401).json({ message: '用户名或密码不正确' });
    }
    failures.delete(ip);
    response.cookie(COOKIE_NAME, issueToken(), {
      httpOnly: true, sameSite: 'lax', maxAge: SESSION_TTL_MS, path: '/'
    });
    response.json({ user: auth.user });
  });

  app.use((request, response, next) => {
    const requestPath = request.path;
    if (requestPath === '/login' || requestPath === '/login.html' || requestPath === '/api/auth/login' || requestPath === '/api/health' || requestPath === '/favicon.ico') {
      return next();
    }
    const session = verifyToken(readCookie(request.headers.cookie));
    if (session) {
      request.user = session.u;
      return next();
    }
    if (requestPath.startsWith('/api/')) {
      return response.status(401).json({ message: '登录已失效，请重新登录' });
    }
    return response.redirect(302, '/login');
  });

  app.get('/api/auth/me', (request, response) => response.json({ user: request.user }));
  app.post('/api/auth/logout', (_request, response) => {
    response.clearCookie(COOKIE_NAME, { path: '/' });
    response.json({ ok: true });
  });

  return { user: auth.user };
}
