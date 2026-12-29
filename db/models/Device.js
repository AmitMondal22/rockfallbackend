const { DataTypes } = require('sequelize');
const { sequelize } = require('../../config/database');

const Device = sequelize.define('Device', {
  id: {
    type: DataTypes.STRING(64),
    primaryKey: true
  },
  name: {
    type: DataTypes.STRING(255),
    allowNull: false
  },
  dev_eui: {
    type: DataTypes.STRING(64),
    allowNull: true,
    unique: true
  },
  org_id: {
    type: DataTypes.STRING(64),
    allowNull: true
  },
  project_id: {
    type: DataTypes.STRING(64),
    allowNull: true
  },
  location_id: {
    type: DataTypes.STRING(64),
    allowNull: true
  },
  location: {
    type: DataTypes.STRING(255),
    allowNull: true
  },
  description: {
    type: DataTypes.TEXT,
    allowNull: true
  },
  lat: {
    type: DataTypes.FLOAT,
    allowNull: true
  },
  lng: {
    type: DataTypes.FLOAT,
    allowNull: true
  },
  status: {
    type: DataTypes.STRING(50),
    defaultValue: 'ONLINE',
    validate: { isIn: [['ONLINE', 'OFFLINE', 'ALERT']] }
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
  rated_load_kn: {
    type: DataTypes.FLOAT,
    allowNull: true
  },
  motion_g: {
    type: DataTypes.FLOAT,
    defaultValue: 0.05
  },
  peak_g: {
    type: DataTypes.FLOAT,
    defaultValue: 0.20
  },
  rock_peak_g: {
    type: DataTypes.FLOAT,
    defaultValue: 1.50
  },
  rock_dur_ms: {
    type: DataTypes.INTEGER,
    defaultValue: 200
  },
  human_peak_max_g: {
    type: DataTypes.FLOAT,
    defaultValue: 1.60
  },
  human_dur_ms: {
    type: DataTypes.INTEGER,
    defaultValue: 500
  },
  human_peaks: {
    type: DataTypes.INTEGER,
    defaultValue: 3
  },
  act_min_mg: {
    type: DataTypes.FLOAT,
    allowNull: true
  },
  act_min_time_ms: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  threshold_version: {
    type: DataTypes.INTEGER,
    defaultValue: 1
  },
  last_threshold_update: {
    type: DataTypes.DATE,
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
  last_packet_type: {
    type: DataTypes.STRING(32),
    allowNull: true
  },
  last_sequence: {
    type: DataTypes.INTEGER,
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
  dropped_packets: {
    type: DataTypes.INTEGER,
    allowNull: true
  },
  communication_type: {
    type: DataTypes.STRING(50),
    defaultValue: 'HYBRID',
    validate: { isIn: [['HTTP', 'LORAWAN', 'MQTT', 'HYBRID', '4G']] }
  },
  device_type: {
    type: DataTypes.STRING(32),
    defaultValue: 'SENSOR',
    allowNull: true,
    validate: { isIn: [['SENSOR', 'GATEWAY']] }
  },
  parent_gateway_id: {
    type: DataTypes.STRING(64),
    allowNull: true
  },
  gateway_region: {
    type: DataTypes.STRING(32),
    allowNull: true
  },
  gateway_backhaul: {
    type: DataTypes.STRING(32),
    allowNull: true
  },
  gateway_antenna_gain_dbi: {
    type: DataTypes.FLOAT,
    allowNull: true
  },
  gateway_range_m: {
    type: DataTypes.FLOAT,
    allowNull: true
  },
  gateway_info: {
    type: DataTypes.JSONB,
    allowNull: true
  },
  asset_id: {
    type: DataTypes.STRING(64),
    allowNull: true
  },
  asset_position_pct: {
    type: DataTypes.FLOAT,
    allowNull: true
  },
  is_active: {
    type: DataTypes.BOOLEAN,
    defaultValue: true
  },
  last_seen: {
    type: DataTypes.DATE,
    allowNull: true
  },
  last_event: {
    type: DataTypes.JSONB,
    allowNull: true
  },
  last_restart_at: {
    type: DataTypes.DATE,
    allowNull: true
  }
}, {
  tableName: 'devices',
  timestamps: true,
  underscored: true
});

module.exports = Device;
