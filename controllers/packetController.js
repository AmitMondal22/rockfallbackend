const { Op } = require('sequelize');
const { Device, Telemetry, sequelize } = require('../db/models');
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

const resolveTelemetrySource = (body = {}) => {
  if (body.source) {
    const normalized = String(body.source).toUpperCase();
    if (['HTTP', 'LORAWAN', 'MQTT'].includes(normalized)) return normalized;
  }
  return 'LORAWAN';
};

const parseBattery = (body = {}) => {
  const raw = body.battery ?? body.bv ?? body.batteryLevel ?? body.object?.battery;
  if (raw === undefined || raw === null || raw === '') return null;
  const num = parseFloat(raw);
  return Number.isNaN(num) ? null : num;
};

const parseCsq = (body = {}) => {
  const raw = body.csq ?? body.object?.csq;
  if (raw === undefined || raw === null || raw === '') return null;
  const num = parseInt(raw, 10);
  return Number.isNaN(num) ? null : num;
};

const findOrCreateDevice = async ({ deviceId, devEui, rawDevEui, deviceName, source, orgId, projectId, locationId, lat, lng }) => {
  if (!deviceId && !devEui && !rawDevEui && !deviceName) return null;

  const cleanDevEui = devEui ? String(devEui).trim() : null;
  const cleanRawDevEui = rawDevEui ? String(rawDevEui).trim() : null;
  const cleanDeviceId = deviceId ? String(deviceId).trim() : null;
  const cleanDeviceName = deviceName ? String(deviceName).trim() : null;

  let device = null;

  // 1. Match dev_eui (normalized hex OR raw base64, case-insensitive)
  const devEuiCandidates = [...new Set([cleanDevEui, cleanRawDevEui].filter(Boolean))];
  for (const candidate of devEuiCandidates) {
    if (device) break;
    device = await Device.findOne({ where: { dev_eui: candidate } });
    if (!device) {
      device = await Device.findOne({
        where: sequelize.where(
          sequelize.fn('LOWER', sequelize.col('dev_eui')),
          candidate.toLowerCase()
        )
      });
    }
  }

  // 2. Match primary key id (exact then case-insensitive)
  if (!device && cleanDeviceId) {
    device = await Device.findByPk(cleanDeviceId);
    if (!device) {
      device = await Device.findOne({
        where: sequelize.where(
          sequelize.fn('LOWER', sequelize.col('id')),
          cleanDeviceId.toLowerCase()
        )
      });
    }
  }

  // 3. Match primary key id against devEui candidates
  for (const candidate of devEuiCandidates) {
    if (device) break;
    device = await Device.findByPk(candidate);
    if (!device) {
      device = await Device.findOne({
        where: sequelize.where(
          sequelize.fn('LOWER', sequelize.col('id')),
          candidate.toLowerCase()
        )
      });
    }
  }

  // 4. Fallback: match by deviceName (only if user registered device with same id/name without dev_eui)
  if (!device && cleanDeviceName) {
    device = await Device.findByPk(cleanDeviceName);
    if (!device) {
      device = await Device.findOne({
        where: sequelize.where(
          sequelize.fn('LOWER', sequelize.col('name')),
          cleanDeviceName.toLowerCase()
        )
      });
    }
  }

  if (device) {
    // Link normalized hex dev_eui to existing device if it doesn't have one yet
    if (cleanDevEui && !device.dev_eui) {
      device.dev_eui = cleanDevEui;
      await device.save().catch((err) => {
        console.warn(`[Packet Device Link Warning] Could not set dev_eui=${cleanDevEui} on ${device.id}:`, err.message);
      });
    }
    // Set gateway coords only if device has no coordinates yet
    if ((device.lat === null || device.lat === undefined) && lat !== null && lng !== null) {
      device.lat = lat;
      device.lng = lng;
    }
    return device;
  }

  // Create new device (attach org/project/location & gateway coords if provided)
  const newId = String(cleanDeviceId || cleanDevEui || cleanDeviceName).slice(0, 64);
  const commType = ['HTTP', 'LORAWAN', 'MQTT', 'HYBRID'].includes(source) ? source : 'LORAWAN';
  device = await Device.create({
    id: newId,
    name: cleanDeviceName || `LoRaWAN Device ${newId}`,
    dev_eui: cleanDevEui ? cleanDevEui.slice(0, 64) : null,
    org_id: orgId || null,
    project_id: projectId || null,
    location_id: locationId || null,
    lat: lat !== null ? lat : null,
    lng: lng !== null ? lng : null,
    communication_type: commType,
    status: 'ONLINE'
  });

  console.log(`[Packet Device Created] id=${device.id} dev_eui=${device.dev_eui || 'N/A'} org_id=${device.org_id || 'NULL'}`);
  return device;
};

const buildRawPayload = ({ raw_base64, raw_hex, packet_type_code, flags_byte, packet_length, radio, decoded }) => ({
  ...decoded,
  packet_type_code,
  flags_byte,
  packet_length,
  raw_base64,
  raw_hex,
  f_port: radio.f_port,
  f_cnt: radio.f_cnt,
  dr: radio.dr,
  frequency: radio.frequency,
  spreading_factor: radio.spreading_factor,
  bandwidth: radio.bandwidth,
  rssi: radio.rssi,
  snr: radio.snr,
  gateway_id: radio.gateway_id,
  dev_addr: radio.dev_addr
});

/**
 * POST /api/packets/decode
 * Decode a 21-byte v2 base64 payload and print to console without storing.
 */
const decodeOnly = (req, res, next) => {
  try {
    console.log('==================== RAW PACKET (DECODE) ====================');
    console.log('[Raw Request Body]', JSON.stringify(req.body || {}, null, 2));
    console.log('=============================================================');

    const base64Payload = extractBase64Payload(req.body);
    if (!base64Payload) {
      return res.status(400).json({
        success: false,
        message: 'Missing base64 payload. Provide payload, base64Payload, data, or frm_payload.'
      });
    }

    const { decoded, raw_base64, raw_hex, packet_type_code, flags_byte } =
      decodePayloadWithMeta(base64Payload);

    console.log(`[Packet Decode] raw_base64=${raw_base64} raw_hex=${raw_hex}`);
    console.log('[Packet Decoded]', JSON.stringify(decoded, null, 2));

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
 * Decode, destructure, and store directly into the existing Device & Telemetry tables.
 */
const ingestPacket = async (req, res, next) => {
  try {
    const body = req.body || {};
    if (!req._rawPacketLogged) {
      console.log('==================== RAW PACKET (INGEST) ====================');
      console.log(`[Raw URL] ${req.method} ${req.originalUrl}`);
      if (req.query && Object.keys(req.query).length > 0) {
        console.log('[Raw Query]', JSON.stringify(req.query));
      }
      console.log('[Raw Packet Body]', JSON.stringify(body, null, 2));
      console.log('=============================================================');
    }

    const base64Payload = extractBase64Payload(body);

    if (!base64Payload) {
      console.warn('[Raw Packet Missing Base64] Could not find payload/data/frm_payload in body.');
      return res.status(400).json({
        success: false,
        message: 'Missing base64 payload. Provide payload, base64Payload, data, or frm_payload.'
      });
    }

    const { decoded, raw_base64, raw_hex, packet_type_code, flags_byte, packet_length } =
      decodePayloadWithMeta(base64Payload);

    const { deviceId, devEui, rawDevEui } = extractDeviceIdentifier(body, req.query || {});
    const deviceName = body.deviceInfo?.deviceName || body.device_info?.deviceName || body.deviceName || null;
    const orgId = req.query?.org_id || req.query?.orgId || body.org_id || body.organizationId || null;
    const projectId = req.query?.project_id || req.query?.projectId || body.project_id || body.projectId || null;
    const locationId = req.query?.location_id || req.query?.locationId || body.location_id || body.locationId || null;
    const radio = extractRadioMeta(body);
    const { f_port, f_cnt, dr, frequency, spreading_factor, bandwidth, rssi, snr, gateway_id, dev_addr, gateway_lat, gateway_lng } = radio;
    const source = resolveTelemetrySource(body);
    const receivedAt = parseReceivedAt(body);
    const bodyBattery = parseBattery(body);
    const batteryMv = decoded.battery_mv ?? null;
    const battery = bodyBattery !== null ? bodyBattery : (decoded.battery_v ?? null);
    const csq = parseCsq(body);

    console.log('------------------------------------------------------');
    console.log(
      `[Packet Received] ${receivedAt.toISOString()} | len=${packet_length}B | source=${source} | deviceId=${deviceId || 'N/A'} | devEui=${devEui || 'N/A'} | name=${deviceName || 'N/A'} | fPort=${f_port ?? 'N/A'} | fCnt=${f_cnt ?? 'N/A'} | rssi=${rssi ?? 'N/A'} | snr=${snr ?? 'N/A'} | batt_mv=${batteryMv ?? 'N/A'}`
    );
    console.log(`[Packet Raw] base64=${raw_base64} | hex=${raw_hex}`);
    console.log('[Packet Decoded]', JSON.stringify(decoded, null, 2));
    console.log('------------------------------------------------------');

    if (!deviceId && !devEui && !rawDevEui && !deviceName) {
      console.warn('[Packet Not Stored] Missing device_id, devEui, and deviceName. Keys:', Object.keys(body));
      return res.status(400).json({
        success: false,
        message: 'Missing device_id or devEUI. Provide a device identifier to store in devices/telemetry, or use POST /api/packets/decode to decode only.'
      });
    }

    const device = await findOrCreateDevice({
      deviceId,
      devEui,
      rawDevEui,
      deviceName,
      source,
      orgId,
      projectId,
      locationId,
      lat: gateway_lat,
      lng: gateway_lng
    });

    const effectiveBattery = battery !== null ? battery : null;
    const effectiveCsq = csq !== null ? csq : null;
    const durationMs = packet_type_code <= 3 ? (decoded.motion_duration_ms ?? null) : null;
    const peaks = packet_type_code <= 3 ? (decoded.peak_crossings ?? null) : null;

    const rawPayload = buildRawPayload({
      raw_base64,
      raw_hex,
      packet_type_code,
      flags_byte,
      packet_length,
      radio,
      decoded
    });

    // Store directly in existing Telemetry table (dedicated columns + raw_payload JSONB)
    const telemetry = await Telemetry.create({
      device_id: device.id,
      uid: device.id,
      battery: effectiveBattery,
      battery_mv: batteryMv,
      csq: effectiveCsq,
      event_type: decoded.packet_type,
      version: decoded.version,
      packet_type_code,
      packet_type: decoded.packet_type,
      packet_length,
      sequence: decoded.sequence,
      peak_g: decoded.peak_g ?? null,
      x_g: decoded.x_g ?? null,
      y_g: decoded.y_g ?? null,
      z_g: decoded.z_g ?? null,
      roll_deg: decoded.roll_deg ?? null,
      pitch_deg: decoded.pitch_deg ?? null,
      flags_byte,
      fifo_full: decoded.fifo_full,
      sensor_error: decoded.sensor_error,
      sensor_clipped: decoded.sensor_clipped,
      reference_or_angle_invalid: decoded.reference_or_angle_invalid,
      auto_sleep_enabled: decoded.auto_sleep_enabled,
      sensor_asleep: decoded.sensor_asleep,
      tilt_unstable: decoded.tilt_unstable,
      extended_window: decoded.extended_window,
      duration_ms: durationMs,
      motion_duration_ms: packet_type_code <= 3 ? (decoded.motion_duration_ms ?? null) : null,
      peaks,
      peak_crossings: packet_type_code <= 3 ? (decoded.peak_crossings ?? null) : null,
      sample_count: packet_type_code <= 3 ? (decoded.sample_count ?? null) : null,
      event_count: packet_type_code >= 4 ? (decoded.event_count ?? null) : null,
      valid_captures: packet_type_code >= 4 ? (decoded.valid_captures ?? null) : null,
      invalid_captures: packet_type_code >= 4 ? (decoded.invalid_captures ?? null) : null,
      dropped_packets: decoded.dropped_packets ?? null,
      f_port,
      f_cnt,
      dr,
      frequency,
      spreading_factor,
      bandwidth,
      rssi,
      snr,
      gateway_id,
      dev_addr,
      energy_g2: null,
      mean_g: null,
      raw_base64,
      raw_hex,
      raw_payload: rawPayload,
      source,
      timestamp: receivedAt
    });

    // Update existing Device parameters (keep CSQ separate from LoRaWAN RSSI)
    device.last_seen = receivedAt;
    if (battery !== null) device.battery = battery;
    if (batteryMv !== null) device.battery_mv = batteryMv;
    if (csq !== null) device.csq = csq;
    if (rssi !== null) device.rssi = rssi;
    if (snr !== null) device.snr = snr;
    if (f_port !== null) device.f_port = f_port;
    if (f_cnt !== null) device.f_cnt = f_cnt;
    if (dr !== null) device.dr = dr;
    if (frequency !== null) device.frequency = frequency;
    if (spreading_factor !== null) device.spreading_factor = spreading_factor;
    if (bandwidth !== null) device.bandwidth = bandwidth;
    if (gateway_id !== null) device.gateway_id = gateway_id;
    if (dev_addr !== null) device.dev_addr = dev_addr;
    device.last_packet_type = decoded.packet_type;
    device.last_sequence = decoded.sequence;
    device.x_g = decoded.x_g ?? null;
    device.y_g = decoded.y_g ?? null;
    device.z_g = decoded.z_g ?? null;
    device.roll_deg = decoded.roll_deg ?? null;
    device.pitch_deg = decoded.pitch_deg ?? null;
    device.dropped_packets = decoded.dropped_packets ?? null;
    if (device.status !== 'ALERT') device.status = 'ONLINE';
    device.last_event = {
      type: decoded.packet_type,
      packet_type: decoded.packet_type,
      packet_type_code,
      packet_length,
      version: decoded.version,
      sequence: decoded.sequence,
      peak_g: decoded.peak_g,
      x_g: decoded.x_g,
      y_g: decoded.y_g,
      z_g: decoded.z_g,
      roll_deg: decoded.roll_deg,
      pitch_deg: decoded.pitch_deg,
      battery: effectiveBattery,
      battery_mv: batteryMv,
      duration_ms: packet_type_code <= 3 ? decoded.motion_duration_ms : null,
      motion_duration_ms: packet_type_code <= 3 ? decoded.motion_duration_ms : null,
      peaks: packet_type_code <= 3 ? decoded.peak_crossings : null,
      peak_crossings: packet_type_code <= 3 ? decoded.peak_crossings : null,
      sample_count: packet_type_code <= 3 ? decoded.sample_count : null,
      event_count: packet_type_code >= 4 ? decoded.event_count : null,
      valid_captures: packet_type_code >= 4 ? decoded.valid_captures : null,
      invalid_captures: packet_type_code >= 4 ? decoded.invalid_captures : null,
      dropped_packets: decoded.dropped_packets,
      flags_byte,
      f_port,
      f_cnt,
      dr,
      frequency,
      spreading_factor,
      bandwidth,
      rssi,
      snr,
      gateway_id,
      dev_addr,
      raw_hex,
      raw_base64,
      flags: {
        fifo_full: decoded.fifo_full,
        sensor_error: decoded.sensor_error,
        sensor_clipped: decoded.sensor_clipped,
        reference_or_angle_invalid: decoded.reference_or_angle_invalid,
        auto_sleep_enabled: decoded.auto_sleep_enabled,
        sensor_asleep: decoded.sensor_asleep,
        tilt_unstable: decoded.tilt_unstable,
        extended_window: decoded.extended_window
      },
      timestamp: receivedAt
    };
    await device.save();

    const telemetryJson = typeof telemetry.toJSON === 'function' ? telemetry.toJSON() : telemetry;

    console.log(
      `[Packet Stored] telemetry_id=${telemetry.id} | device_id=${device.id} | type=${decoded.packet_type} | seq=${decoded.sequence} | peak_g=${decoded.peak_g ?? 'N/A'}`
    );

    // Real-time WebSocket broadcast matching existing telemetry/LoRaWAN format
    broadcast({
      type: 'device_update',
      event: 'TELEMETRY_RECEIVED',
      source,
      deviceId: device.id,
      data: {
        ...telemetryJson,
        ts: receivedAt.toISOString(),
        flags: device.last_event.flags
      },
      timestamp: new Date().toISOString()
    });

    // Evaluate Alert Engine for event packets (IMPACT / MOTION / OTHER_EVENT)
    if (packet_type_code <= 3) {
      await evaluateTelemetryAlerts(telemetry, device);
    }

    return res.status(201).json({
      success: true,
      message: 'Packet decoded and stored in device telemetry successfully',
      device_id: device.id,
      telemetry,
      decoded
    });
  } catch (error) {
    if (error instanceof PayloadDecodeError) {
      console.warn('[Packet Decode Error]', error.message);
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    console.error('[Packet Ingest Error]', error.message, error.parent?.message || '');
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

  console.log('==================== CHIRPSTACK RAW WEBHOOK ====================');
  console.log(`[ChirpStack] ${new Date().toISOString()} | ${req.method} ${req.originalUrl} | event=${event}`);
  console.log('[ChirpStack Raw Body]', JSON.stringify(req.body || {}, null, 2));
  console.log('================================================================');
  req._rawPacketLogged = true;

  if (event !== 'up') {
    console.log(`[ChirpStack Webhook] Ignored event=${event}`);
    return res.status(200).json({
      success: true,
      ignored: true,
      event,
      message: `Ignored non-uplink ChirpStack event: ${event}`
    });
  }

  req.body = {
    ...(req.body || {}),
    source: 'LORAWAN'
  };

  return ingestPacket(req, res, next);
};

/**
 * GET /api/packets
 * List stored v2 decoded packets from the existing telemetry table.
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
    const andConditions = [
      {
        [Op.or]: [
          { version: 2 },
          sequelize.where(sequelize.literal("raw_payload->>'version'"), '2')
        ]
      }
    ];

    if (device_id) whereClause.device_id = device_id;
    if (packet_type) {
      const upperType = String(packet_type).toUpperCase();
      andConditions.push({
        [Op.or]: [
          { packet_type: upperType },
          { event_type: upperType }
        ]
      });
    }
    if (source) whereClause.source = String(source).toUpperCase();
    if (sequence !== undefined) {
      const seqNum = parseInt(sequence, 10);
      andConditions.push({
        [Op.or]: [
          { sequence: seqNum },
          sequelize.where(sequelize.literal("raw_payload->>'sequence'"), String(seqNum))
        ]
      });
    }

    for (const flag of FLAG_FILTER_FIELDS) {
      if (req.query[flag] !== undefined) {
        const expectedBool = req.query[flag] === true || req.query[flag] === 'true';
        const expectedStr = expectedBool ? 'true' : 'false';
        andConditions.push({
          [Op.or]: [
            { [flag]: expectedBool },
            sequelize.where(sequelize.literal(`raw_payload->>'${flag}'`), expectedStr)
          ]
        });
      }
    }

    if (startDate || endDate) {
      whereClause.timestamp = {};
      if (startDate) whereClause.timestamp[Op.gte] = new Date(startDate);
      if (endDate) whereClause.timestamp[Op.lte] = new Date(endDate);
    }

    if (andConditions.length > 0) {
      whereClause[Op.and] = andConditions;
    }

    const parsedPage = Math.max(1, parseInt(page, 10) || 1);
    const parsedLimit = Math.min(200, Math.max(1, parseInt(limit, 10) || 50));
    const offset = (parsedPage - 1) * parsedLimit;

    const { count, rows: packets } = await Telemetry.findAndCountAll({
      where: whereClause,
      order: [['timestamp', 'DESC'], ['id', 'DESC']],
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
 * Aggregated metrics across stored v2 decoded packets in telemetry.
 */
const getPacketStats = async (req, res, next) => {
  try {
    const { device_id, startDate, endDate } = req.query;
    const whereClause = {
      [Op.and]: [
        {
          [Op.or]: [
            { version: 2 },
            sequelize.where(sequelize.literal("raw_payload->>'version'"), '2')
          ]
        }
      ]
    };

    if (device_id) whereClause.device_id = device_id;
    if (startDate || endDate) {
      whereClause.timestamp = {};
      if (startDate) whereClause.timestamp[Op.gte] = new Date(startDate);
      if (endDate) whereClause.timestamp[Op.lte] = new Date(endDate);
    }

    const [byType, summaryRows, latestPacket] = await Promise.all([
      Telemetry.findAll({
        where: whereClause,
        attributes: [
          'event_type',
          [sequelize.fn('COUNT', sequelize.col('id')), 'count']
        ],
        group: ['event_type'],
        raw: true
      }),
      Telemetry.findAll({
        where: whereClause,
        attributes: [
          [sequelize.fn('COUNT', sequelize.col('id')), 'total_packets'],
          [sequelize.fn('MAX', sequelize.col('peak_g')), 'max_peak_g'],
          [sequelize.literal("COALESCE(SUM(COALESCE(dropped_packets, (raw_payload->>'dropped_packets')::int)), 0)"), 'total_dropped_packets'],
          [sequelize.literal("COUNT(*) FILTER (WHERE COALESCE(sensor_error, (raw_payload->>'sensor_error')::boolean) = true)"), 'sensor_error_count'],
          [sequelize.literal("COUNT(*) FILTER (WHERE COALESCE(fifo_full, (raw_payload->>'fifo_full')::boolean) = true)"), 'fifo_full_count'],
          [sequelize.literal("COUNT(*) FILTER (WHERE COALESCE(sensor_clipped, (raw_payload->>'sensor_clipped')::boolean) = true)"), 'sensor_clipped_count'],
          [sequelize.literal("COUNT(*) FILTER (WHERE COALESCE(tilt_unstable, (raw_payload->>'tilt_unstable')::boolean) = true)"), 'tilt_unstable_count'],
          [sequelize.literal("COUNT(*) FILTER (WHERE COALESCE(sensor_asleep, (raw_payload->>'sensor_asleep')::boolean) = true)"), 'sensor_asleep_count']
        ],
        raw: true
      }),
      Telemetry.findOne({
        where: whereClause,
        order: [['timestamp', 'DESC'], ['id', 'DESC']]
      })
    ]);

    const summary = summaryRows[0] || {};
    const countByType = {};
    for (const row of byType) {
      countByType[row.event_type] = parseInt(row.count, 10) || 0;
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
 * Get latest decoded packet for a device from telemetry.
 */
const getLatestPacketByDevice = async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    const { packet_type } = req.query;

    const whereClause = {
      device_id: deviceId,
      [Op.and]: [
        {
          [Op.or]: [
            { version: 2 },
            sequelize.where(sequelize.literal("raw_payload->>'version'"), '2')
          ]
        }
      ]
    };
    if (packet_type) {
      const upperType = String(packet_type).toUpperCase();
      whereClause[Op.and].push({
        [Op.or]: [
          { packet_type: upperType },
          { event_type: upperType }
        ]
      });
    }

    const packet = await Telemetry.findOne({
      where: whereClause,
      order: [['timestamp', 'DESC'], ['id', 'DESC']],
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
 * Get a single telemetry packet record by ID.
 */
const getDecodedPacketById = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!/^\d+$/.test(String(id))) {
      return res.status(400).json({ success: false, message: 'Invalid packet ID.' });
    }

    const packet = await Telemetry.findByPk(id, {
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
 * Delete a stored telemetry packet record by ID.
 */
const deleteDecodedPacket = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!/^\d+$/.test(String(id))) {
      return res.status(400).json({ success: false, message: 'Invalid packet ID.' });
    }

    const packet = await Telemetry.findByPk(id);
    if (!packet) {
      return res.status(404).json({ success: false, message: 'Decoded packet not found.' });
    }

    await packet.destroy();
    return res.json({ success: true, message: 'Decoded packet deleted successfully.' });
  } catch (error) {
    return next(error);
  }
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
