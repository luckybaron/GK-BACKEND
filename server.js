require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');

const { globalLimiter } = require('./src/middleware/rateLimit');
const signupRoutes = require('./src/routes/otp'); // agar file ka naam signup.js hai toh './src/routes/signup' kar dena
const eventsRoutes = require('./src/routes/events');
const fetchRoutes = require('./src/routes/fetch');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// 1. Security headers & payload size cap
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);
app.use(express.json({ limit: '10kb' }));

// 2. Strict CORS allowlist (env-driven only)
const normalizeOrigin = (val) => String(val || '').trim().replace(/\/+$/, '');

const envOrigins = [process.env.FRONTEND_URL, process.env.ALLOWED_ORIGINS]
  .filter(Boolean)
  .flatMap((raw) => raw.split(','))
  .map(normalizeOrigin)
  .filter(Boolean);

const allowedOriginSet = new Set(envOrigins);

const corsOptions = {
  origin(origin, callback) {
    // Allow non-browser / curl / server-to-server requests without Origin
    if (!origin) {
      return callback(null, true);
    }
    const cleanOrigin = normalizeOrigin(origin);
    if (allowedOriginSet.has(cleanOrigin)) {
      return callback(null, true);
    }
    const corsErr = new Error('Not allowed by CORS');
    corsErr.statusCode = 403;
    return callback(corsErr);
  },
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'x-admin-secret', 'x-requested-with'],
  maxAge: 86400,
  optionsSuccessStatus: 204,
};

app.use(cors(corsOptions));

// 3. Global rate limiter
app.use(globalLimiter);

// 4. Health & API routes
app.get('/health', (req, res) => {
  res.json({ ok: true, service: 'garage-kitchen-api' });
});

app.use('/api', signupRoutes);
app.use('/api/events', eventsRoutes);
app.use('/api/fetch', fetchRoutes);

// 5. Error handler
app.use((err, req, res, next) => {
  if (err?.message === 'Not allowed by CORS') {
    return res.status(403).json({ error: 'Origin not allowed.' });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request payload too large.' });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON payload.' });
  }
  console.error('Server error:', err?.message || err);
  return res.status(500).json({ error: 'Internal server error.' });
});

const PORT = Number(process.env.PORT) || 5013;
const PING_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

function getPingUrl() {
  const baseUrl =
    process.env.RENDER_EXTERNAL_URL ||
    process.env.PUBLIC_API_URL ||
    process.env.API_URL ||
    `http://127.0.0.1:${PORT}`;
  return `${String(baseUrl).replace(/\/+$/, '')}/health`;
}

function startKeepAlivePing() {
  if (process.env.DISABLE_KEEPALIVE === 'true') return null;

  const pingUrl = getPingUrl();

  const pingOnce = async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(pingUrl, {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!res.ok) {
        console.warn(`[keep-alive] Ping ${pingUrl} returned status ${res.status}`);
      }
    } catch (err) {
      console.warn(`[keep-alive] Ping ${pingUrl} failed:`, err?.message || err);
    } finally {
      clearTimeout(timeout);
    }
  };

  const timer = setInterval(pingOnce, PING_INTERVAL_MS);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  return timer;
}

const server = app.listen(PORT, () => {
  console.log(`Garage Kitchen backend running on port ${PORT}`);
  startKeepAlivePing();
});

server.on('error', (err) => {
  console.error('Failed to start server:', err.message);
});