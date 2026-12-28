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
 * Decode a 21-byte v2 base64 sensor payload into structured fields and metadata.
 * @param {string} base64Payload
 * @returns {{ decoded: object, raw_base64: string, raw_hex: string, packet_type_code: number, flags_byte: number }}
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

  if (b.length !== 21) {
    throw new PayloadDecodeError(`Invalid packet length: ${b.length} (expected 21 bytes)`);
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

  return {
    decoded: data,
    raw_base64: normalized,
    raw_hex: b.toString('hex'),
    packet_type_code: type,
    flags_byte: flags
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

  const devEui =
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
    devEui: devEui ? String(devEui).trim() : null
  };
}

/**
 * Extract optional LoRaWAN radio metadata from request body.
 */
function extractRadioMeta(body = {}) {
  const fPort = body.f_port ?? body.fPort ?? body.uplink_message?.f_port ?? null;
  const rxInfo = Array.isArray(body.rxInfo) ? body.rxInfo[0] : null;
  const rxMeta = Array.isArray(body.uplink_message?.rx_metadata)
    ? body.uplink_message.rx_metadata[0]
    : null;

  const rawRssi = body.rssi ?? rxInfo?.rssi ?? rxMeta?.rssi ?? null;
  const rawSnr = body.snr ?? rxInfo?.snr ?? rxInfo?.loRaSNR ?? rxMeta?.snr ?? null;

  const parsedFPort = fPort !== null && !Number.isNaN(Number(fPort)) ? parseInt(fPort, 10) : null;
  const parsedRssi = rawRssi !== null && !Number.isNaN(Number(rawRssi)) ? parseInt(rawRssi, 10) : null;
  const parsedSnr = rawSnr !== null && !Number.isNaN(Number(rawSnr)) ? parseFloat(rawSnr) : null;

  return {
    f_port: parsedFPort,
    rssi: parsedRssi,
    snr: parsedSnr
  };
}

module.exports = {
  PACKET_TYPES,
  PayloadDecodeError,
  decodePayload,
  decodePayloadWithMeta,
  extractBase64Payload,
  extractDeviceIdentifier,
  extractRadioMeta
};
