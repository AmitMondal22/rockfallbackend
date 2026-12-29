const { DataTypes } = require('sequelize');
const { sequelize } = require('../../config/database');

const Telemetry = sequelize.define('Telemetry', {
  id: {
    type: DataTypes.BIGINT,
    primaryKey: true,
    autoIncrement: true
  },
  device_id: {
    type: DataTypes.STRING(64),
    allowNull: false
  },
  uid: {
    type: DataTypes.STRING(64),
    allowNull: false
  },
  battery: {
    type: DataTypes.FLOAT,
    allowNull: true
  },
  battery_mv: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  csq: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  event_type: {
    type: DataTypes.STRING(50),
    defaultValue: 'ROCKFALL'
  },
  version: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  packet_type_code: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  packet_type: {
    type: DataTypes.STRING(32),
    allowNull: true
  },
  sequence: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  peak_g: {
    type: DataTypes.FLOAT,
    allowNull: true
  },
  x_g: {
    type: DataTypes.FLOAT,
    allowNull: true
  },
  y_g: {
    type: DataTypes.FLOAT,
    allowNull: true
  },
  z_g: {
    type: DataTypes.FLOAT,
    allowNull: true
  },
  roll_deg: {
    type: DataTypes.FLOAT,
    allowNull: true
  },
  pitch_deg: {
    type: DataTypes.FLOAT,
    allowNull: true
  },
  flags_byte: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  fifo_full: {
    type: DataTypes.BOOLEAN,
    allowNull: true
  },
  sensor_error: {
    type: DataTypes.BOOLEAN,
    allowNull: true
  },
  sensor_clipped: {
    type: DataTypes.BOOLEAN,
    allowNull: true
  },
  reference_or_angle_invalid: {
    type: DataTypes.BOOLEAN,
    allowNull: true
  },
  auto_sleep_enabled: {
    type: DataTypes.BOOLEAN,
    allowNull: true
  },
  sensor_asleep: {
    type: DataTypes.BOOLEAN,
    allowNull: true
  },
  tilt_unstable: {
    type: DataTypes.BOOLEAN,
    allowNull: true
  },
  extended_window: {
    type: DataTypes.BOOLEAN,
    allowNull: true
  },
  duration_ms: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  motion_duration_ms: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  peaks: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  peak_crossings: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  sample_count: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  event_count: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  valid_captures: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  invalid_captures: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  dropped_packets: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  f_port: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  f_cnt: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  frequency: {
    type: DataTypes.BIGINT,
    allowNull: true
  },
  spreading_factor: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  bandwidth: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  dr: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  gateway_id: {
    type: DataTypes.STRING(64),
    allowNull: true
  },
  dev_addr: {
    type: DataTypes.STRING(32),
    allowNull: true
  },
  packet_length: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  rssi: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  snr: {
    type: DataTypes.FLOAT,
    allowNull: true
  },
  energy_g2: {
    type: DataTypes.FLOAT,
    allowNull: true
  },
  mean_g: {
    type: DataTypes.FLOAT,
    allowNull: true
  },
  raw_base64: {
    type: DataTypes.TEXT,
    allowNull: true
  },
  raw_hex: {
    type: DataTypes.STRING(64),
    allowNull: true
  },
  raw_payload: {
    type: DataTypes.JSONB,
    allowNull: true
  },
  source: {
    type: DataTypes.STRING(50),
    defaultValue: 'HTTP',
    validate: { isIn: [['HTTP', 'LORAWAN', 'MQTT']] }
  },
  timestamp: {
    type: DataTypes.DATE,
    defaultValue: DataTypes.NOW
  }
}, {
  tableName: 'telemetry',
  timestamps: true,
  underscored: true
});

module.exports = Telemetry;
