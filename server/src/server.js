const express = require('express');
const cors = require('cors');
const compression = require('compression');
const dotenv = require('dotenv');
const mongoose = require('mongoose');
const { connectDB } = require('./config/db');
const seedInitialData = require('./utils/seed');
const { startDirectLanPollerIfEnabled } = require('./services/k45Bridge.service');
const { notFound, errorHandler } = require('./middleware/error.middleware');

// Load Environment Variables
dotenv.config();

const app = express();

// Middlewares
app.use(compression());
app.use(cors());
app.use(express.json({
  limit: '10mb',
  verify: (req, res, buf) => {
    if (buf && buf.length > 0) {
      req.rawBody = buf.toString('utf8');
    }
  }
}));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Health Check Endpoint
const healthHandler = (req, res) => {
  res.status(200).json({
    status: 'online',
    system: 'CRM Sanmora Backend Engine',
    version: '1.0.0',
    dbConnected: mongoose.connection.readyState === 1,
    timestamp: new Date()
  });
};
app.get('/', healthHandler);
app.get('/api/health', healthHandler);
app.get('/health', healthHandler);

// Register Routes (Supports both with /api and without /api prefixes)
const authRoutes = require('./routes/auth.routes');
const roleRoutes = require('./routes/role.routes');
const userRoutes = require('./routes/user.routes');
const announcementRoutes = require('./routes/announcement.routes');
const customerRoutes = require('./routes/customer.routes');
const followupRoutes = require('./routes/followup.routes');
const taskRoutes = require('./routes/task.routes');
const ledgerRoutes = require('./routes/ledger.routes');
const aiRoutes = require('./routes/ai.routes');
const attendanceRoutes = require('./routes/attendance.routes');
const googleContactsRoutes = require('./routes/googleContacts.routes');
const backupRoutes = require('./routes/backup.routes');

// Routes mounted with /api
app.use('/api/auth', authRoutes);
app.use('/api/roles', roleRoutes);
app.use('/api/users', userRoutes);
app.use('/api/announcements', announcementRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/followups', followupRoutes);
app.use('/api/tasks', taskRoutes);
app.use('/api/ledger', ledgerRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/google-contacts', googleContactsRoutes);
app.use('/api/backup', backupRoutes);

// Fallback direct routes (in case client config omitted /api in NEXT_PUBLIC_API_URL)
app.use('/auth', authRoutes);
app.use('/roles', roleRoutes);
app.use('/users', userRoutes);
app.use('/announcements', announcementRoutes);
app.use('/customers', customerRoutes);
app.use('/followups', followupRoutes);
app.use('/tasks', taskRoutes);
app.use('/ledger', ledgerRoutes);
app.use('/ai', aiRoutes);
app.use('/attendance', attendanceRoutes);
app.use('/google-contacts', googleContactsRoutes);
app.use('/backup', backupRoutes);

// Fallback & Error Middlewares
app.use(notFound);
app.use(errorHandler);

const PORT = Number(process.env.PORT) || 5000;

let serverInstance = null;

const startServer = async (port = PORT) => {
  // Bind HTTP port immediately so cloud hosts (e.g. Render) detect the open port without timeout
  serverInstance = await new Promise((resolve, reject) => {
    const srv = app.listen(port, '0.0.0.0', () => {
      const activePort = srv.address()?.port || port;
      console.log(`=======================================================`);
      console.log(`🚀 CRM Sanmora Backend running on http://0.0.0.0:${activePort}`);
      console.log(`🔑 Super Admin Email: admin@sanmoracrm.com | Pass: Admin@123456`);
      console.log(`=======================================================`);
      resolve(srv);
    });
    srv.on('error', reject);
  });

  let seeded = false;
  const runSeedOnce = async () => {
    if (seeded) return;
    seeded = true;
    await seedInitialData();
    if (require.main === module) {
      startDirectLanPollerIfEnabled();
    }
  };

  mongoose.connection.once('connected', () => {
    runSeedOnce().catch(() => {});
  });

  try {
    const conn = await connectDB();
    if (conn) {
      await runSeedOnce();
    }
  } catch (err) {
    console.error('[Startup DB/Seed Warning]:', err.message);
  }

  return serverInstance;
};

// Auto start if executed directly
if (require.main === module) {
  startServer();
}


module.exports = { app, startServer };
