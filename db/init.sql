-- PostgreSQL Initialization Schema for Rockfall Platform

CREATE TABLE IF NOT EXISTS organizations (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  description TEXT,
  address TEXT,
  logo_url TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS locations (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  org_id VARCHAR(64) REFERENCES organizations(id) ON DELETE CASCADE,
  description TEXT,
  address TEXT,
  lat FLOAT,
  lng FLOAT,
  is_active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  password VARCHAR(255) NOT NULL,
  role VARCHAR(50) DEFAULT 'USER' CHECK (role IN ('SUPER_ADMIN', 'ORG_ADMIN', 'USER')),
  org_id VARCHAR(64) REFERENCES organizations(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS assets (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  org_id VARCHAR(64) REFERENCES organizations(id) ON DELETE CASCADE,
  asset_type VARCHAR(50) DEFAULT 'FENCE_BARRIER',
  status VARCHAR(50) DEFAULT 'OPERATIONAL',
  coordinates JSONB,
  specifications JSONB,
  metadata JSONB,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS devices (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  dev_eui VARCHAR(64) UNIQUE,
  org_id VARCHAR(64) REFERENCES organizations(id) ON DELETE CASCADE,
  location_id VARCHAR(64) REFERENCES locations(id) ON DELETE SET NULL,
  location VARCHAR(255),
  description TEXT,
  lat FLOAT,
  lng FLOAT,
  status VARCHAR(50) DEFAULT 'ONLINE' CHECK (status IN ('ONLINE', 'OFFLINE', 'ALERT')),
  battery FLOAT,
  battery_mv INT,
  csq INT,
  rated_load_kn FLOAT,
  motion_g FLOAT DEFAULT 0.05,
  peak_g FLOAT DEFAULT 0.20,
  rock_peak_g FLOAT DEFAULT 1.50,
  rock_dur_ms INT DEFAULT 200,
  human_peak_max_g FLOAT DEFAULT 1.60,
  human_dur_ms INT DEFAULT 500,
  human_peaks INT DEFAULT 3,
  act_min_mg FLOAT,
  act_min_time_ms INT,
  threshold_version INT DEFAULT 1,
  last_threshold_update TIMESTAMP WITH TIME ZONE,
  rssi INT,
  snr FLOAT,
  f_port INT,
  f_cnt INT,
  frequency BIGINT,
  spreading_factor INT,
  bandwidth INT,
  dr INT,
  gateway_id VARCHAR(64),
  dev_addr VARCHAR(32),
  last_packet_type VARCHAR(32),
  last_sequence INT,
  x_g FLOAT,
  y_g FLOAT,
  z_g FLOAT,
  roll_deg FLOAT,
  pitch_deg FLOAT,
  dropped_packets INT,
  communication_type VARCHAR(50) DEFAULT 'HYBRID' CHECK (communication_type IN ('HTTP', 'LORAWAN', 'MQTT', 'HYBRID', '4G')),
  device_type VARCHAR(32) DEFAULT 'SENSOR' CHECK (device_type IN ('SENSOR', 'GATEWAY')),
  parent_gateway_id VARCHAR(64),
  gateway_region VARCHAR(32),
  gateway_backhaul VARCHAR(32),
  gateway_antenna_gain_dbi FLOAT,
  gateway_range_m FLOAT,
  gateway_info JSONB,
  asset_id VARCHAR(64) REFERENCES assets(id) ON DELETE SET NULL,
  asset_position_pct FLOAT,
  is_active BOOLEAN DEFAULT TRUE,
  last_seen TIMESTAMP WITH TIME ZONE,
  last_event JSONB,
  last_restart_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS telemetry (
  id BIGSERIAL PRIMARY KEY,
  device_id VARCHAR(64) REFERENCES devices(id) ON DELETE CASCADE,
  uid VARCHAR(64) NOT NULL,
  battery FLOAT,
  battery_mv INT,
  csq INT,
  event_type VARCHAR(50) DEFAULT 'ROCKFALL',
  version INT,
  packet_type_code INT,
  packet_type VARCHAR(32),
  sequence INT,
  peak_g FLOAT,
  x_g FLOAT,
  y_g FLOAT,
  z_g FLOAT,
  roll_deg FLOAT,
  pitch_deg FLOAT,
  flags_byte INT,
  fifo_full BOOLEAN,
  sensor_error BOOLEAN,
  sensor_clipped BOOLEAN,
  reference_or_angle_invalid BOOLEAN,
  auto_sleep_enabled BOOLEAN,
  sensor_asleep BOOLEAN,
  tilt_unstable BOOLEAN,
  extended_window BOOLEAN,
  duration_ms INT,
  motion_duration_ms INT,
  peaks INT,
  peak_crossings INT,
  sample_count INT,
  event_count INT,
  valid_captures INT,
  invalid_captures INT,
  dropped_packets INT,
  f_port INT,
  f_cnt INT,
  frequency BIGINT,
  spreading_factor INT,
  bandwidth INT,
  dr INT,
  gateway_id VARCHAR(64),
  dev_addr VARCHAR(32),
  packet_length INT,
  rssi INT,
  snr FLOAT,
  energy_g2 FLOAT,
  mean_g FLOAT,
  raw_base64 TEXT,
  raw_hex VARCHAR(64),
  raw_payload JSONB,
  source VARCHAR(50) DEFAULT 'HTTP' CHECK (source IN ('HTTP', 'LORAWAN', 'MQTT')),
  timestamp TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS alert_rules (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  org_id VARCHAR(64) REFERENCES organizations(id) ON DELETE CASCADE,
  device_id VARCHAR(64) REFERENCES devices(id) ON DELETE CASCADE,
  device_ids JSONB DEFAULT '[]',
  recipient_emails JSONB DEFAULT '[]',
  conditions JSONB DEFAULT '[]',
  condition_logic VARCHAR(10) DEFAULT 'ALL' CHECK (condition_logic IN ('ALL', 'ANY')),
  actions JSONB DEFAULT '["EMAIL"]',
  event_type VARCHAR(50) DEFAULT 'ROCKFALL',
  min_peak_g FLOAT DEFAULT 1.50,
  max_peak_g FLOAT,
  min_dur_ms INT DEFAULT 100,
  severity VARCHAR(50) DEFAULT 'CRITICAL' CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
  enabled BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS alerts (
  id VARCHAR(64) PRIMARY KEY,
  rule_id VARCHAR(64) REFERENCES alert_rules(id) ON DELETE SET NULL,
  device_id VARCHAR(64) REFERENCES devices(id) ON DELETE CASCADE,
  org_id VARCHAR(64) REFERENCES organizations(id) ON DELETE CASCADE,
  severity VARCHAR(50) DEFAULT 'CRITICAL',
  event_type VARCHAR(50),
  message TEXT NOT NULL,
  trigger_data JSONB,
  status VARCHAR(50) DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ACKNOWLEDGED', 'RESOLVED')),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS notification_logs (
  id VARCHAR(64) PRIMARY KEY,
  alert_id VARCHAR(64) REFERENCES alerts(id) ON DELETE CASCADE,
  channel VARCHAR(50) DEFAULT 'EMAIL' CHECK (channel IN ('EMAIL', 'SMS', 'WHATSAPP')),
  recipient VARCHAR(255) NOT NULL,
  status VARCHAR(50) DEFAULT 'SENT',
  message TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Indexes for optimal querying
CREATE INDEX IF NOT EXISTS idx_telemetry_device_id ON telemetry(device_id);
CREATE INDEX IF NOT EXISTS idx_telemetry_timestamp ON telemetry(timestamp);
CREATE INDEX IF NOT EXISTS idx_alerts_device_id ON alerts(device_id);
CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts(status);
CREATE INDEX IF NOT EXISTS idx_devices_location_id ON devices(location_id);
CREATE INDEX IF NOT EXISTS idx_locations_org_id ON locations(org_id);
