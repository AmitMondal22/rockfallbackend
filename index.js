require('dotenv').config();
const http = require('http');
const express = require('express');
const cors = require('cors');

const { sequelize, connectDB } = require('./config/database');
const { Organization, Project, User, Location, Device, Asset } = require('./db/models');
const routes = require('./routes');
const errorHandler = require('./middleware/errorHandler');
const { initWebSocketServer } = require('./websocket/wsServer');

const app = express();
const PORT = process.env.PORT || 3000;

// Enable CORS & Body Parsers
const corsOptions = {
  origin: (origin, callback) => callback(null, true),
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'Origin']
};
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

// Request Logging
app.use((req, res, next) => {
  if (!req.url.includes('/health')) {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  }
  next();
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'UP',
    service: 'unified-service',
    timestamp: new Date().toISOString()
  });
});

// Hardware GET endpoint fallback (Direct device URL support: /api/new/4G2)
const { handleHttpGetTelemetry } = require('./controllers/telemetryController');
app.get('/api/new/4G2', handleHttpGetTelemetry);

const path = require('path');

// Ensure uploads directories exist
const fs = require('fs');
const uploadDir = path.join(__dirname, 'uploads', 'logos');
const assetUploadDir = path.join(__dirname, 'uploads', 'assets');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}
if (!fs.existsSync(assetUploadDir)) {
  fs.mkdirSync(assetUploadDir, { recursive: true });
}

// Serve static uploads
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use('/api/uploads', express.static(path.join(__dirname, 'uploads')));

// Mount Central API Routes
app.use('/api', routes);

// Global Error Handler
app.use(errorHandler);

// HTTP Server & WebSocket Attachment
const server = http.createServer(app);
initWebSocketServer(server);

const ensureSchemaColumns = async () => {
  const statements = [
    // devices columns (device role, 4G/LoRa, gateway info — all nullable/defaulted, safe for existing rows)
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS battery_mv INT',
    "ALTER TABLE devices ADD COLUMN IF NOT EXISTS device_type VARCHAR(32) DEFAULT 'SENSOR'",
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS parent_gateway_id VARCHAR(64)',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS gateway_region VARCHAR(32)',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS gateway_backhaul VARCHAR(32)',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS gateway_antenna_gain_dbi FLOAT',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS gateway_range_m FLOAT',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS gateway_info JSONB',
    'ALTER TABLE devices DROP CONSTRAINT IF EXISTS devices_communication_type_check',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS act_min_mg FLOAT',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS act_min_time_ms INT',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS last_threshold_update TIMESTAMP WITH TIME ZONE',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS rssi INT',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS snr FLOAT',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS f_port INT',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS f_cnt INT',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS frequency BIGINT',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS spreading_factor INT',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS bandwidth INT',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS dr INT',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS gateway_id VARCHAR(64)',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS dev_addr VARCHAR(32)',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS last_packet_type VARCHAR(32)',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS last_sequence INT',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS x_g FLOAT',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS y_g FLOAT',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS z_g FLOAT',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS roll_deg FLOAT',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS pitch_deg FLOAT',
    'ALTER TABLE devices ADD COLUMN IF NOT EXISTS dropped_packets INT',
    // telemetry columns
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS battery_mv INT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS version INT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS packet_type_code INT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS packet_type VARCHAR(32)',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS sequence INT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS x_g FLOAT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS y_g FLOAT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS z_g FLOAT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS roll_deg FLOAT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS pitch_deg FLOAT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS flags_byte INT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS fifo_full BOOLEAN',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS sensor_error BOOLEAN',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS sensor_clipped BOOLEAN',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS reference_or_angle_invalid BOOLEAN',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS auto_sleep_enabled BOOLEAN',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS sensor_asleep BOOLEAN',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS tilt_unstable BOOLEAN',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS extended_window BOOLEAN',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS motion_duration_ms INT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS peak_crossings INT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS sample_count INT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS event_count INT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS valid_captures INT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS invalid_captures INT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS dropped_packets INT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS f_port INT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS f_cnt INT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS frequency BIGINT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS spreading_factor INT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS bandwidth INT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS dr INT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS gateway_id VARCHAR(64)',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS dev_addr VARCHAR(32)',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS packet_length INT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS rssi INT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS snr FLOAT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS raw_base64 TEXT',
    'ALTER TABLE telemetry ADD COLUMN IF NOT EXISTS raw_hex VARCHAR(64)'
  ];

  for (const sql of statements) {
    try {
      await sequelize.query(sql);
    } catch (err) {
      console.warn(`[Schema Migration Warning] ${sql}:`, err.message);
    }
  }
  console.log('[Schema] Verified devices & telemetry v2 columns.');
};

// Start Server Function
const startServer = async () => {
  try {
    await connectDB();
    try {
      await sequelize.sync({ alter: true });
      console.log('[Sequelize] Models synchronized with PostgreSQL database.');
    } catch (syncErr) {
      console.warn('[Sequelize Sync Warning]:', syncErr.message);
      await sequelize.sync();
      console.log('[Sequelize] Basic model synchronization completed.');
    }
    await ensureSchemaColumns();

    // Create initial super admin only if specified and not already present
    const adminEmail = process.env.INITIAL_ADMIN_EMAIL;
    const adminPassword = process.env.INITIAL_ADMIN_PASSWORD;
    if (adminEmail && adminPassword) {
      const existingAdmin = await User.findOne({ where: { email: adminEmail } });
      if (!existingAdmin) {
        await User.create({
          id: `usr_admin_${Date.now()}`,
          name: 'Super Admin',
          email: adminEmail,
          password: adminPassword,
          role: 'SUPER_ADMIN'
        });
        console.log(`[Admin] Initial Super Admin account created: ${adminEmail}`);
      }
    }

    server.listen(PORT, () => {
      console.log(`======================================================`);
      console.log(`🚀 Unified Rockfall Backend Service running on port ${PORT}`);
      console.log(`📡 WebSocket server listening on ws://localhost:${PORT}/ws`);
      console.log(`📡 Hardware GET telemetry: http://localhost:${PORT}/api/new/4G2`);
      console.log(`📡 LoRaWAN Webhook: http://localhost:${PORT}/api/lorawan/webhook`);
      console.log(`📡 Packet Decode API: http://localhost:${PORT}/api/packets/decode`);
      console.log(`📡 Packet Ingest API: http://localhost:${PORT}/api/packets/ingest`);
      console.log(`📡 ChirpStack Packet Webhook: http://localhost:${PORT}/api/packets/chirpstack/webhook`);
      console.log(`======================================================`);
    });
  } catch (error) {
    console.error('[Server Startup Error]:', error.message);
    process.exit(1);
  }
};

startServer();

module.exports = { app, server };
