const { Op } = require('sequelize');
const { DecodedPacket, Device, Telemetry, sequelize } = require('../db/models');
const {
  PayloadDecodeError,
  decodePayloadWithMeta,
  extractBase64Payload,
  extractDeviceIdentifier,
  extractRadioMeta
} = require('../utils/payloadDecoder');
const { evaluateTelemetryAlerts } = require('../services/alertEngine');
const { broadcast } = require('../websocket/wsServer');

const FLAG_FILTER_FIELDS = [
  'fifo_full',
  'sensor_error',
  'sensor_clipped',
  'reference_or_angle_invalid',
  'auto_sleep_enabled',
  'sensor_asleep',
  'tilt_unstable',
  'extended_window'
];

const parseReceivedAt = (body = {}) => {
  const raw =
    body.received_at ||
    body.receivedAt ||
    body.time ||
    body.publishedAt ||
    body.uplink_message?.received_at;
  if (!raw) return new Date();
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
};

const resolveSource = (body = {}) => {
  if (body.source) {
    const normalized = String(body.source).toUpperCase();
    if (['API', 'LORAWAN', 'HTTP', 'MQTT'].includes(normalized)) return normalized;
  }
  if (body.deviceInfo || body.end_device_ids || body.uplink_message || body.devEUI || body.dev_eui) {
    return 'LORAWAN';
  }
  return 'API';
};

const findOrCreateDevice = async ({ deviceId, devEui, deviceName, source }) => {
  if (!deviceId && !devEui) return null;

  let device = null;
  if (devEui) {
    device = await Device.findOne({ where: { dev_eui: devEui } });
  }
  if (!device && deviceId) {
    device = await Device.findByPk(deviceId);
  }
  if (!device && devEui) {
    device = await Device.findByPk(devEui);
  }

  if (!device) {
    const newId = deviceId || devEui;
    const commType = ['HTTP', 'LORAWAN', 'MQTT', 'HYBRID'].includes(source) ? source : 'LORAWAN';
    device = await Device.create({
      id: newId,
      name: deviceName ? String(deviceName).trim() : `Sensor Device ${newId}`,
      dev_eui: devEui || null,
      communication_type: commType,
      status: 'ONLINE'
    });
  }

  return device;
};

/**
 * POST /api/packets/decode
 * Decode a 21-byte v2 base64 payload without storing it.
 */
const decodeOnly = (req, res, next) => {
  try {
    const base64Payload = extractBase64Payload(req.body);
    if (!base64Payload) {
      return res.status(400).json({
        success: false,
        message: 'Missing base64 payload. Provide payload, base64Payload, data, or frm_payload.'
      });
    }

    const { decoded, raw_base64, raw_hex, packet_type_code, flags_byte } =
      decodePayloadWithMeta(base64Payload);

    console.log(`[Packet Decode] raw=${raw_base64} hex=${raw_hex}`);
    console.log(JSON.stringify(decoded, null, 2));

    return res.json({
      success: true,
      raw_base64,
      raw_hex,
      packet_type_code,
      flags_byte,
      decoded
    });
  } catch (error) {
    if (error instanceof PayloadDecodeError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return next(error);
  }
};

/**
 * POST /api/packets/ingest
 * Decode, destructure, and store a 21-byte v2 base64 payload in PostgreSQL.
 */
const ingestPacket = async (req, res, next) => {
  try {
    const body = req.body || {};
    const base64Payload = extractBase64Payload(body);

    if (!base64Payload) {
      return res.status(400).json({
        success: false,
        message: 'Missing base64 payload. Provide payload, base64Payload, data, or frm_payload.'
      });
    }

    const { decoded, raw_base64, raw_hex, packet_type_code, flags_byte } =
      decodePayloadWithMeta(base64Payload);

    const { deviceId, devEui } = extractDeviceIdentifier(body);
    const deviceName = body.deviceInfo?.deviceName || body.deviceName || null;
    const { f_port, rssi, snr } = extractRadioMeta(body);
    const source = resolveSource(body);
    const receivedAt = parseReceivedAt(body);

    console.log('------------------------------------------------------');
    console.log(
      `[Packet Received] ${receivedAt.toISOString()} | source=${source} | device=${deviceId || devEui || 'N/A'} | fPort=${f_port ?? 'N/A'} | rssi=${rssi ?? 'N/A'} | snr=${snr ?? 'N/A'}`
    );
    console.log(`[Packet Raw] base64=${raw_base64} | hex=${raw_hex}`);
    console.log('[Packet Decoded]', JSON.stringify(decoded, null, 2));
    console.log('------------------------------------------------------');

    const device = await findOrCreateDevice({ deviceId, devEui, deviceName, source });

    const packet = await DecodedPacket.create({
      device_id: device ? device.id : null,
      raw_base64,
      raw_hex,
      version: decoded.version,
      packet_type_code,
      packet_type: decoded.packet_type,
      sequence: decoded.sequence,
      peak_g: decoded.peak_g,
      x_g: decoded.x_g,
      y_g: decoded.y_g,
      z_g: decoded.z_g,
      roll_deg: decoded.roll_deg,
      pitch_deg: decoded.pitch_deg,
      flags_byte,
      fifo_full: decoded.fifo_full,
      sensor_error: decoded.sensor_error,
      sensor_clipped: decoded.sensor_clipped,
      reference_or_angle_invalid: decoded.reference_or_angle_invalid,
      auto_sleep_enabled: decoded.auto_sleep_enabled,
      sensor_asleep: decoded.sensor_asleep,
      tilt_unstable: decoded.tilt_unstable,
      extended_window: decoded.extended_window,
      motion_duration_ms: packet_type_code <= 3 ? decoded.motion_duration_ms : null,
      peak_crossings: packet_type_code <= 3 ? decoded.peak_crossings : null,
      sample_count: packet_type_code <= 3 ? decoded.sample_count : null,
      event_count: packet_type_code >= 4 ? decoded.event_count : null,
      valid_captures: packet_type_code >= 4 ? decoded.valid_captures : null,
      invalid_captures: packet_type_code >= 4 ? decoded.invalid_captures : null,
      dropped_packets: decoded.dropped_packets,
      f_port,
      rssi,
      snr,
      source,
      raw_metadata: body,
      received_at: receivedAt
    });

    if (device) {
      device.last_seen = receivedAt;
      if (device.status !== 'ALERT') {
        device.status = 'ONLINE';
      }
      if (rssi !== null) {
        device.csq = rssi;
      }
      device.last_event = {
        type: decoded.packet_type,
        sequence: decoded.sequence,
        peak_g: decoded.peak_g,
        roll_deg: decoded.roll_deg,
        pitch_deg: decoded.pitch_deg,
        duration_ms: packet_type_code <= 3 ? decoded.motion_duration_ms : null,
        timestamp: receivedAt
      };
      await device.save();

      // Optional opt-in mirror to legacy telemetry table & alert engine for event packets
      if (body.sync_telemetry === true && packet_type_code <= 3) {
        const telemetrySource = ['HTTP', 'LORAWAN', 'MQTT'].includes(source) ? source : 'LORAWAN';
        const telemetry = await Telemetry.create({
          device_id: device.id,
          uid: device.id,
          battery: device.battery,
          csq: rssi !== null ? rssi : device.csq,
          event_type: decoded.packet_type,
          peak_g: decoded.peak_g,
          duration_ms: decoded.motion_duration_ms || 0,
          peaks: decoded.peak_crossings || 0,
          energy_g2: 0,
          mean_g: 0,
          raw_payload: { raw_base64, raw_hex, ...decoded },
          source: telemetrySource,
          timestamp: receivedAt
        });
        await evaluateTelemetryAlerts(telemetry, device);
      }
    }

    broadcast({
      type: 'decoded_packet',
      event: 'PACKET_RECEIVED',
      source,
      deviceId: device ? device.id : null,
      data: packet,
      timestamp: new Date().toISOString()
    });

    return res.status(201).json({
      success: true,
      message: 'Packet decoded and stored successfully',
      packet,
      decoded
    });
  } catch (error) {
    if (error instanceof PayloadDecodeError) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    return next(error);
  }
};

/**
 * GET /api/packets
 * List stored decoded packets with filtering and pagination.
 */
const getDecodedPackets = async (req, res, next) => {
  try {
    const {
      device_id,
      packet_type,
      source,
      sequence,
      startDate,
      endDate,
      page = 1,
      limit = 50
    } = req.query;

    const whereClause = {};
    if (device_id) whereClause.device_id = device_id;
    if (packet_type) whereClause.packet_type = String(packet_type).toUpperCase();
    if (source) whereClause.source = String(source).toUpperCase();
    if (sequence !== undefined) whereClause.sequence = parseInt(sequence, 10);

    for (const flag of FLAG_FILTER_FIELDS) {
      if (req.query[flag] !== undefined) {
        whereClause[flag] = req.query[flag] === true || req.query[flag] === 'true';
      }
    }

    if (startDate || endDate) {
      whereClause.received_at = {};
      if (startDate) whereClause.received_at[Op.gte] = new Date(startDate);
      if (endDate) whereClause.received_at[Op.lte] = new Date(endDate);
    }

    const parsedPage = Math.max(1, parseInt(page, 10) || 1);
    const parsedLimit = Math.min(200, Math.max(1, parseInt(limit, 10) || 50));
    const offset = (parsedPage - 1) * parsedLimit;

    const { count, rows: packets } = await DecodedPacket.findAndCountAll({
      where: whereClause,
      order: [['received_at', 'DESC'], ['id', 'DESC']],
      limit: parsedLimit,
      offset,
      include: [{ model: Device, as: 'device', attributes: ['id', 'name', 'dev_eui', 'location'] }]
    });

    return res.json({
      success: true,
      total: count,
      page: parsedPage,
      limit: parsedLimit,
      totalPages: Math.ceil(count / parsedLimit),
      packets
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/packets/stats
 * Aggregated metrics across stored decoded packets.
 */
const getPacketStats = async (req, res, next) => {
  try {
    const { device_id, startDate, endDate } = req.query;
    const whereClause = {};

    if (device_id) whereClause.device_id = device_id;
    if (startDate || endDate) {
      whereClause.received_at = {};
      if (startDate) whereClause.received_at[Op.gte] = new Date(startDate);
      if (endDate) whereClause.received_at[Op.lte] = new Date(endDate);
    }

    const [byType, summaryRows, latestPacket] = await Promise.all([
      DecodedPacket.findAll({
        where: whereClause,
        attributes: [
          'packet_type',
          [sequelize.fn('COUNT', sequelize.col('id')), 'count']
        ],
        group: ['packet_type'],
        raw: true
      }),
      DecodedPacket.findAll({
        where: whereClause,
        attributes: [
          [sequelize.fn('COUNT', sequelize.col('id')), 'total_packets'],
          [sequelize.fn('MAX', sequelize.col('peak_g')), 'max_peak_g'],
          [sequelize.fn('SUM', sequelize.col('dropped_packets')), 'total_dropped_packets'],
          [sequelize.literal('COUNT(*) FILTER (WHERE sensor_error = true)'), 'sensor_error_count'],
          [sequelize.literal('COUNT(*) FILTER (WHERE fifo_full = true)'), 'fifo_full_count'],
          [sequelize.literal('COUNT(*) FILTER (WHERE sensor_clipped = true)'), 'sensor_clipped_count'],
          [sequelize.literal('COUNT(*) FILTER (WHERE tilt_unstable = true)'), 'tilt_unstable_count'],
          [sequelize.literal('COUNT(*) FILTER (WHERE sensor_asleep = true)'), 'sensor_asleep_count']
        ],
        raw: true
      }),
      DecodedPacket.findOne({
        where: whereClause,
        order: [['received_at', 'DESC'], ['id', 'DESC']],
        attributes: ['id', 'device_id', 'packet_type', 'sequence', 'peak_g', 'roll_deg', 'pitch_deg', 'received_at']
      })
    ]);

    const summary = summaryRows[0] || {};
    const countByType = {};
    for (const row of byType) {
      countByType[row.packet_type] = parseInt(row.count, 10) || 0;
    }

    return res.json({
      success: true,
      summary: {
        total_packets: parseInt(summary.total_packets, 10) || 0,
        max_peak_g: summary.max_peak_g !== null && summary.max_peak_g !== undefined ? parseFloat(summary.max_peak_g) : null,
        total_dropped_packets: parseInt(summary.total_dropped_packets, 10) || 0,
        flags: {
          sensor_error: parseInt(summary.sensor_error_count, 10) || 0,
          fifo_full: parseInt(summary.fifo_full_count, 10) || 0,
          sensor_clipped: parseInt(summary.sensor_clipped_count, 10) || 0,
          tilt_unstable: parseInt(summary.tilt_unstable_count, 10) || 0,
          sensor_asleep: parseInt(summary.sensor_asleep_count, 10) || 0
        },
        by_type: countByType,
        latest_packet: latestPacket || null
      }
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/packets/latest/:deviceId
 * Get latest decoded packet for a given device.
 */
const getLatestPacketByDevice = async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    const { packet_type } = req.query;

    const whereClause = { device_id: deviceId };
    if (packet_type) {
      whereClause.packet_type = String(packet_type).toUpperCase();
    }

    const packet = await DecodedPacket.findOne({
      where: whereClause,
      order: [['received_at', 'DESC'], ['id', 'DESC']],
      include: [{ model: Device, as: 'device', attributes: ['id', 'name', 'dev_eui', 'location'] }]
    });

    if (!packet) {
      return res.status(404).json({
        success: false,
        message: 'No decoded packets found for this device.'
      });
    }

    return res.json({ success: true, packet });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/packets/:id
 * Get a single stored decoded packet by ID.
 */
const getDecodedPacketById = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!/^\d+$/.test(String(id))) {
      return res.status(400).json({ success: false, message: 'Invalid packet ID.' });
    }

    const packet = await DecodedPacket.findByPk(id, {
      include: [{ model: Device, as: 'device', attributes: ['id', 'name', 'dev_eui', 'location'] }]
    });

    if (!packet) {
      return res.status(404).json({ success: false, message: 'Decoded packet not found.' });
    }

    return res.json({ success: true, packet });
  } catch (error) {
    return next(error);
  }
};

/**
 * DELETE /api/packets/:id
 * Delete a stored decoded packet by ID.
 */
const deleteDecodedPacket = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!/^\d+$/.test(String(id))) {
      return res.status(400).json({ success: false, message: 'Invalid packet ID.' });
    }

    const packet = await DecodedPacket.findByPk(id);
    if (!packet) {
      return res.status(404).json({ success: false, message: 'Decoded packet not found.' });
    }

    await packet.destroy();
    return res.json({ success: true, message: 'Decoded packet deleted successfully.' });
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/packets/chirpstack (alias: /api/packets/chirpstack/webhook)
 * Dedicated ChirpStack v3/v4 HTTP integration webhook.
 * ChirpStack appends ?event=up|join|status|ack|txack|log; non-uplink events return 200 safely.
 */
const handleChirpStackWebhook = async (req, res, next) => {
  const event = String(req.query.event || 'up').toLowerCase();

  if (event !== 'up') {
    console.log(`[ChirpStack Webhook] Ignored event=${event}`, JSON.stringify(req.body || {}));
    return res.status(200).json({
      success: true,
      ignored: true,
      event,
      message: `Ignored non-uplink ChirpStack event: ${event}`
    });
  }

  // Ensure source is marked as LORAWAN for ChirpStack webhooks
  req.body = {
    ...(req.body || {}),
    source: 'LORAWAN'
  };

  return ingestPacket(req, res, next);
};

module.exports = {
  decodeOnly,
  ingestPacket,
  handleChirpStackWebhook,
  getDecodedPackets,
  getPacketStats,
  getLatestPacketByDevice,
  getDecodedPacketById,
  deleteDecodedPacket
};
