const { DataTypes } = require('sequelize');
const { sequelize } = require('../../config/database');

const DecodedPacket = sequelize.define('DecodedPacket', {
  id: {
    type: DataTypes.BIGINT,
    primaryKey: true,
    autoIncrement: true
  },
  device_id: {
    type: DataTypes.STRING(64),
    allowNull: true
  },
  raw_base64: {
    type: DataTypes.TEXT,
    allowNull: false
  },
  raw_hex: {
    type: DataTypes.STRING(64),
    allowNull: true
  },
  version: {
    type: DataTypes.INTEGER,
    allowNull: false
  },
  packet_type_code: {
    type: DataTypes.INTEGER,
    allowNull: false,
    validate: { min: 1, max: 5 }
  },
  packet_type: {
    type: DataTypes.STRING(32),
    allowNull: false,
    validate: {
      isIn: [['IMPACT', 'MOTION', 'OTHER_EVENT', 'PERIODIC_12H', 'BOOT_STATUS']]
    }
  },
  sequence: {
    type: DataTypes.INTEGER,
    allowNull: false
  },
  peak_g: {
    type: DataTypes.FLOAT,
    allowNull: false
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
    allowNull: false
  },
  fifo_full: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false
  },
  sensor_error: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false
  },
  sensor_clipped: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false
  },
  reference_or_angle_invalid: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false
  },
  auto_sleep_enabled: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false
  },
  sensor_asleep: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false
  },
  tilt_unstable: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false
  },
  extended_window: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false
  },
  // Event packet fields (packet_type_code <= 3)
  motion_duration_ms: {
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
  // Status packet fields (packet_type_code >= 4)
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
    allowNull: false,
    defaultValue: 0
  },
  f_port: {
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
  source: {
    type: DataTypes.STRING(50),
    allowNull: false,
    defaultValue: 'API',
    validate: { isIn: [['API', 'LORAWAN', 'HTTP', 'MQTT']] }
  },
  raw_metadata: {
    type: DataTypes.JSONB,
    allowNull: true
  },
  received_at: {
    type: DataTypes.DATE,
    allowNull: false,
    defaultValue: DataTypes.NOW
  }
}, {
  tableName: 'decoded_packets',
  timestamps: true,
  underscored: true,
  indexes: [
    { fields: ['device_id'] },
    { fields: ['packet_type'] },
    { fields: ['received_at'] },
    { fields: ['sequence'] }
  ]
});

module.exports = DecodedPacket;
