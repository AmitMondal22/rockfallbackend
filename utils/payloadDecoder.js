const PACKET_TYPES = {
  1: 'IMPACT',
  2: 'MOTION',
  3: 'OTHER_EVENT',
  4: 'PERIODIC_12H',
  5: 'BOOT_STATUS'
};

class PayloadDecodeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PayloadDecodeError';
    this.statusCode = 400;
  }
}

const BASE64_REGEX = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Decode a base64-encoded binary ID (e.g. ChirpStack v3 devEUI, gatewayID, devAddr) to lowercase hex.
 * If already hex, returns normalized lowercase hex.
 */
function normalizeBinaryId(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const stripped = trimmed.replace(/[:\-\s]/g, '');
  // Already 16-char (EUI-64) or 8-char (DevAddr) hex string
  if (/^[0-9a-fA-F]+$/.test(stripped) && (stripped.length === 16 || stripped.length === 8)) {
    return stripped.toLowerCase();
  }

  // ChirpStack v3 sends devEUI / gatewayID (8 bytes) and devAddr (4 bytes) as base64
  if (trimmed.length % 4 === 0 && BASE64_REGEX.test(trimmed)) {
    const buf = Buffer.from(trimmed, 'base64');
    if (buf.length === 8 || buf.length === 4) {
      return buf.toString('hex').toLowerCase();
    }
  }

  return trimmed;
}

/**
 * Decode a 21-byte or 23-byte v2 base64 sensor payload into structured fields and metadata.
 * - 21 bytes: standard v2 packet (version, type, flags, seq, peak_g, x/y/z, roll/pitch, event/status fields, dropped_packets)
 * - 23 bytes: standard v2 packet + 2-byte big-endian trailing uint16 (battery_mv / battery_v)
 * @param {string} base64Payload
 * @returns {{ decoded: object, raw_base64: string, raw_hex: string, packet_type_code: number, flags_byte: number, packet_length: number }}
 */
function decodePayloadWithMeta(base64Payload) {
  if (typeof base64Payload !== 'string') {
    throw new PayloadDecodeError('Base64 payload must be a string');
  }

  const normalized = base64Payload.trim();
  if (!normalized) {
    throw new PayloadDecodeError('Base64 payload is required and cannot be empty');
  }

  if (normalized.length % 4 !== 0 || !BASE64_REGEX.test(normalized)) {
    throw new PayloadDecodeError('Invalid base64 encoding');
  }

  const b = Buffer.from(normalized, 'base64');

  if (b.length !== 21 && b.length !== 23) {
    throw new PayloadDecodeError(`Invalid packet length: ${b.length} (expected 21 or 23 bytes)`);
  }

  const version = b[0] >> 4;
  const type = b[0] & 0x0f;
  const flags = b[1];

  if (version !== 2 || type < 1 || type > 5) {
    throw new PayloadDecodeError(`Unsupported packet version (${version}) or type (${type})`);
  }

  const angle = (offset) => {
    const value = b.readInt16BE(offset);
    return value === -32768 ? null : value / 100;
  };

  const data = {
    version,
    packet_type: PACKET_TYPES[type],
    sequence: b.readUInt16BE(2),

    peak_g: b.readUInt16BE(4) / 1000,

    x_g: b.readInt16BE(6) / 1000,
    y_g: b.readInt16BE(8) / 1000,
    z_g: b.readInt16BE(10) / 1000,

    roll_deg: angle(12),
    pitch_deg: angle(14),

    fifo_full: Boolean(flags & 0x01),
    sensor_error: Boolean(flags & 0x02),
    sensor_clipped: Boolean(flags & 0x04),
    reference_or_angle_invalid: Boolean(flags & 0x08),
    auto_sleep_enabled: Boolean(flags & 0x10),
    sensor_asleep: Boolean(flags & 0x20),
    tilt_unstable: Boolean(flags & 0x40),
    extended_window: Boolean(flags & 0x80),

    dropped_packets: b[20]
  };

  if (type <= 3) {
    // Impact / motion event packet
    data.motion_duration_ms = b.readUInt16BE(16);
    data.peak_crossings = b[18];
    data.sample_count = b[19];
  } else {
    // Boot / 12-hour periodic status packet
    data.event_count = b.readUInt16BE(16);
    data.valid_captures = b[18];
    data.invalid_captures = b[19];

    if (data.sensor_error) {
      data.x_g = null;
      data.y_g = null;
      data.z_g = null;
    }
  }

  // Optional 2-byte trailing uint16BE in 23-byte packets (battery voltage in mV)
  if (b.length === 23) {
    const batteryMv = b.readUInt16BE(21);
    data.battery_mv = batteryMv;
    data.battery_v = batteryMv / 1000;
  }

  return {
    decoded: data,
    raw_base64: normalized,
    raw_hex: b.toString('hex'),
    packet_type_code: type,
    flags_byte: flags,
    packet_length: b.length
  };
}

/**
 * Decode a 21-byte v2 base64 sensor payload and return only the decoded object.
 * @param {string} base64Payload
 * @returns {object}
 */
function decodePayload(base64Payload) {
  return decodePayloadWithMeta(base64Payload).decoded;
}

/**
 * Extract base64 payload string from direct requests, ChirpStack, or TTN webhook bodies.
 */
function extractBase64Payload(body = {}) {
  const candidates = [
    body.payload,
    body.base64Payload,
    body.base64_payload,
    body.data,
    body.frm_payload,
    body.uplink_message?.frm_payload,
    body.payload?.data,
    body.object?.data,
    body.object?.payload
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }

  return null;
}

/**
 * Extract device ID / DevEUI metadata from request body and optional query params.
 */
function extractDeviceIdentifier(body = {}, query = {}) {
  const deviceId =
    query.device_id ||
    query.deviceId ||
    query.uid ||
    body.device_id ||
    body.deviceId ||
    body.uid ||
    body.deviceInfo?.deviceId ||
    body.device_info?.device_id ||
    body.end_device_ids?.device_id ||
    body.object?.device_id ||
    body.object?.deviceId ||
    null;

  const rawDevEui =
    query.dev_eui ||
    query.devEUI ||
    query.devEui ||
    body.dev_eui ||
    body.devEUI ||
    body.devEui ||
    body.device_eui ||
    body.deviceInfo?.devEui ||
    body.deviceInfo?.devEUI ||
    body.deviceInfo?.dev_eui ||
    body.device_info?.devEui ||
    body.device_info?.devEUI ||
    body.device_info?.dev_eui ||
    body.end_device_ids?.dev_eui ||
    body.object?.devEui ||
    body.object?.dev_eui ||
    null;

  return {
    deviceId: deviceId ? String(deviceId).trim() : null,
    devEui: rawDevEui ? normalizeBinaryId(String(rawDevEui)) : null,
    rawDevEui: rawDevEui ? String(rawDevEui).trim() : null
  };
}

/**
 * Extract optional LoRaWAN radio & frame metadata from ChirpStack v3/v4, TTN, or direct bodies.
 */
function extractRadioMeta(body = {}) {
  const fPort = body.f_port ?? body.fPort ?? body.uplink_message?.f_port ?? null;
  const fCnt = body.f_cnt ?? body.fCnt ?? body.uplink_message?.f_cnt ?? null;
  const dr = body.dr ?? null;
  const frequency = body.txInfo?.frequency ?? body.uplink_message?.settings?.frequency ?? null;
  const modInfo = body.txInfo?.loRaModulationInfo || body.txInfo?.modulation?.lora || body.uplink_message?.settings?.data_rate?.lora || null;
  const spreadingFactor = modInfo?.spreadingFactor ?? modInfo?.spreading_factor ?? null;
  const bandwidth = modInfo?.bandwidth ?? null;

  const rxInfo = Array.isArray(body.rxInfo) ? body.rxInfo[0] : null;
  const rxMeta = Array.isArray(body.uplink_message?.rx_metadata)
    ? body.uplink_message.rx_metadata[0]
    : null;

  const rawRssi = body.rssi ?? rxInfo?.rssi ?? rxMeta?.rssi ?? null;
  const rawSnr = body.snr ?? rxInfo?.snr ?? rxInfo?.loRaSNR ?? rxMeta?.snr ?? null;
  const rawGatewayId = rxInfo?.gatewayID ?? rxInfo?.gatewayId ?? rxMeta?.gateway_ids?.gateway_id ?? null;
  const rawDevAddr = body.devAddr ?? body.dev_addr ?? body.end_device_ids?.dev_addr ?? null;

  const locLat = rxInfo?.location?.latitude ?? rxMeta?.location?.latitude ?? null;
  const locLng = rxInfo?.location?.longitude ?? rxMeta?.location?.longitude ?? null;
  const parsedLat = locLat !== null && !Number.isNaN(Number(locLat)) ? parseFloat(locLat) : null;
  const parsedLng = locLng !== null && !Number.isNaN(Number(locLng)) ? parseFloat(locLng) : null;
  const hasValidLoc = parsedLat !== null && parsedLng !== null && !(parsedLat === 0 && parsedLng === 0);

  const parseIntOrNull = (v) => (v !== null && v !== undefined && v !== '' && !Number.isNaN(Number(v)) ? parseInt(v, 10) : null);
  const parseFloatOrNull = (v) => (v !== null && v !== undefined && v !== '' && !Number.isNaN(Number(v)) ? parseFloat(v) : null);

  return {
    f_port: parseIntOrNull(fPort),
    f_cnt: parseIntOrNull(fCnt),
    dr: parseIntOrNull(dr),
    frequency: parseIntOrNull(frequency),
    spreading_factor: parseIntOrNull(spreadingFactor),
    bandwidth: parseIntOrNull(bandwidth),
    rssi: parseIntOrNull(rawRssi),
    snr: parseFloatOrNull(rawSnr),
    gateway_id: rawGatewayId ? normalizeBinaryId(String(rawGatewayId)) : null,
    dev_addr: rawDevAddr ? normalizeBinaryId(String(rawDevAddr)) : null,
    gateway_lat: hasValidLoc ? parsedLat : null,
    gateway_lng: hasValidLoc ? parsedLng : null
  };
}

module.exports = {
  PACKET_TYPES,
  PayloadDecodeError,
  normalizeBinaryId,
  decodePayload,
  decodePayloadWithMeta,
  extractBase64Payload,
  extractDeviceIdentifier,
  extractRadioMeta
};
