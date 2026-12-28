const { Telemetry, Device } = require('../db/models');
const { evaluateTelemetryAlerts } = require('../services/alertEngine');
const { broadcast } = require('../websocket/wsServer');

const parseNum = (val) => {
  if (val === undefined || val === null || val === '') return null;
  const n = parseFloat(val);
  return Number.isNaN(n) ? null : n;
};

const parseIntNum = (val) => {
  if (val === undefined || val === null || val === '') return null;
  const n = parseInt(val, 10);
  return Number.isNaN(n) ? null : n;
};

const parseBool = (val) => {
  if (val === undefined || val === null || val === '') return null;
  if (typeof val === 'boolean') return val;
  if (val === 'true' || val === 1 || val === '1') return true;
  if (val === 'false' || val === 0 || val === '0') return false;
  return null;
};

const handleLoRaWANWebhook = async (req, res, next) => {
  try {
    const body = req.body || {};

    // Extract DevEUI / device_id from various LoRaWAN formats (ChirpStack v3/v4, TTN v3, Milesight, etc.)
    const devEUI = body.devEUI || body.dev_eui || body.deviceId || body.device_id ||
      (body.deviceInfo && body.deviceInfo.devEui) ||
      (body.end_device_ids && body.end_device_ids.dev_eui);

    if (!devEUI) {
      return res.status(400).json({ success: false, message: 'Missing devEUI or deviceId in LoRaWAN webhook payload' });
    }

    // Extract payload object or decoded parameters
    const decodedPayload = body.object || (body.payload && typeof body.payload === 'object' ? body.payload : null) ||
      body.objectJSON || body.uplink_message?.decoded_payload || {};
    const rxInfo = Array.isArray(body.rxInfo) ? body.rxInfo[0] : null;
    const rxMeta = Array.isArray(body.uplink_message?.rx_metadata) ? body.uplink_message.rx_metadata[0] : null;

    // Parse sensor metrics without fabricating defaults for missing parameters
    const peak_g = parseNum(decodedPayload.peak_g ?? decodedPayload.peakG ?? decodedPayload.peak);
    const motion_duration_ms = parseIntNum(decodedPayload.motion_duration_ms);
    const duration_ms = parseIntNum(decodedPayload.dur_ms ?? decodedPayload.durationMs ?? decodedPayload.duration) ?? motion_duration_ms;
    const battery = parseNum(decodedPayload.battery ?? decodedPayload.bv ?? body.batteryLevel);
    const csq = parseIntNum(decodedPayload.csq);
    const rssi = parseIntNum(body.rssi ?? rxInfo?.rssi ?? rxMeta?.rssi ?? decodedPayload.rssi);
    const snr = parseNum(body.snr ?? rxInfo?.snr ?? rxInfo?.loRaSNR ?? rxMeta?.snr ?? decodedPayload.snr);
    const f_port = parseIntNum(body.f_port ?? body.fPort ?? body.uplink_message?.f_port ?? decodedPayload.f_port);
    const peak_crossings = parseIntNum(decodedPayload.peak_crossings);
    const peaks = parseIntNum(decodedPayload.peaks) ?? peak_crossings;
    const energy_g2 = parseNum(decodedPayload.energy_g2 ?? decodedPayload.energy);
    const mean_g = parseNum(decodedPayload.mean_g);
    const x_g = parseNum(decodedPayload.x_g);
    const y_g = parseNum(decodedPayload.y_g);
    const z_g = parseNum(decodedPayload.z_g);
    const roll_deg = parseNum(decodedPayload.roll_deg);
    const pitch_deg = parseNum(decodedPayload.pitch_deg);
    const version = parseIntNum(decodedPayload.version);
    const sequence = parseIntNum(decodedPayload.sequence);
    const sample_count = parseIntNum(decodedPayload.sample_count);
    const event_count = parseIntNum(decodedPayload.event_count);
    const valid_captures = parseIntNum(decodedPayload.valid_captures);
    const invalid_captures = parseIntNum(decodedPayload.invalid_captures);
    const dropped_packets = parseIntNum(decodedPayload.dropped_packets);
    const packet_type = decodedPayload.packet_type || null;
    const packet_type_code = parseIntNum(decodedPayload.packet_type_code);
    const flags_byte = parseIntNum(decodedPayload.flags_byte);
    const flags = {
      fifo_full: parseBool(decodedPayload.fifo_full ?? decodedPayload.flags?.fifo_full),
      sensor_error: parseBool(decodedPayload.sensor_error ?? decodedPayload.flags?.sensor_error),
      sensor_clipped: parseBool(decodedPayload.sensor_clipped ?? decodedPayload.flags?.sensor_clipped),
      reference_or_angle_invalid: parseBool(decodedPayload.reference_or_angle_invalid ?? decodedPayload.flags?.reference_or_angle_invalid),
      auto_sleep_enabled: parseBool(decodedPayload.auto_sleep_enabled ?? decodedPayload.flags?.auto_sleep_enabled),
      sensor_asleep: parseBool(decodedPayload.sensor_asleep ?? decodedPayload.flags?.sensor_asleep),
      tilt_unstable: parseBool(decodedPayload.tilt_unstable ?? decodedPayload.flags?.tilt_unstable),
      extended_window: parseBool(decodedPayload.extended_window ?? decodedPayload.flags?.extended_window)
    };
    const hasAnyFlag = Object.values(flags).some(v => v !== null);
    const event_type = decodedPayload.event_type || decodedPayload.type || packet_type ||
      (peak_g !== null ? (peak_g >= 1.5 ? 'ROCKFALL' : 'MOTION') : 'TELEMETRY');

    // Find or create device record in PostgreSQL
    let device = await Device.findOne({ where: { dev_eui: devEUI } });
    if (!device) {
      device = await Device.findByPk(devEUI);
    }

    if (!device) {
      device = await Device.create({
        id: devEUI,
        name: body.deviceInfo?.deviceName || `LoRaWAN Device ${devEUI}`,
        dev_eui: devEUI,
        communication_type: 'LORAWAN',
        status: 'ONLINE'
      });
    } else if (device.status !== 'ALERT') {
      device.status = 'ONLINE';
    }

    const now = new Date();

    // Save Telemetry into PostgreSQL
    const telemetry = await Telemetry.create({
      device_id: device.id,
      uid: device.id,
      battery,
      csq,
      event_type,
      version,
      packet_type_code,
      packet_type,
      sequence,
      peak_g,
      x_g,
      y_g,
      z_g,
      roll_deg,
      pitch_deg,
      flags_byte,
      fifo_full: flags.fifo_full,
      sensor_error: flags.sensor_error,
      sensor_clipped: flags.sensor_clipped,
      reference_or_angle_invalid: flags.reference_or_angle_invalid,
      auto_sleep_enabled: flags.auto_sleep_enabled,
      sensor_asleep: flags.sensor_asleep,
      tilt_unstable: flags.tilt_unstable,
      extended_window: flags.extended_window,
      duration_ms,
      motion_duration_ms,
      peaks,
      peak_crossings,
      sample_count,
      event_count,
      valid_captures,
      invalid_captures,
      dropped_packets,
      f_port,
      rssi,
      snr,
      energy_g2,
      mean_g,
      raw_payload: body,
      source: 'LORAWAN',
      timestamp: now
    });

    // Update Device record in database (only update parameters that are actually present)
    device.last_seen = telemetry.timestamp;
    if (battery !== null) device.battery = battery;
    if (csq !== null) device.csq = csq;
    if (rssi !== null) device.rssi = rssi;
    if (snr !== null) device.snr = snr;
    if (f_port !== null) device.f_port = f_port;
    if (packet_type !== null) device.last_packet_type = packet_type;
    if (sequence !== null) device.last_sequence = sequence;
    if (x_g !== null) device.x_g = x_g;
    if (y_g !== null) device.y_g = y_g;
    if (z_g !== null) device.z_g = z_g;
    if (roll_deg !== null) device.roll_deg = roll_deg;
    if (pitch_deg !== null) device.pitch_deg = pitch_deg;
    if (dropped_packets !== null) device.dropped_packets = dropped_packets;
    device.last_event = {
      type: event_type,
      packet_type,
      packet_type_code,
      version,
      sequence,
      peak_g,
      x_g,
      y_g,
      z_g,
      roll_deg,
      pitch_deg,
      duration_ms,
      motion_duration_ms,
      peaks,
      peak_crossings,
      sample_count,
      event_count,
      valid_captures,
      invalid_captures,
      dropped_packets,
      energy_g2,
      mean_g,
      f_port,
      rssi,
      snr,
      flags_byte,
      ...(hasAnyFlag ? { flags } : {}),
      timestamp: telemetry.timestamp
    };
    await device.save();

    // Real-time WebSocket Broadcast
    broadcast({
      type: 'device_update',
      event: 'TELEMETRY_RECEIVED',
      source: 'LORAWAN',
      deviceId: device.id,
      data: telemetry,
      timestamp: new Date().toISOString()
    });

    // Evaluate Alert Engine
    await evaluateTelemetryAlerts(telemetry, device);

    // 2-Way Downlink Webhook Response (Returning Downlink Command Payload for LNS Network Server)
    return res.status(200).json({
      status: 'OK',
      message: 'LoRaWAN Telemetry processed successfully',
      devEUI: device.dev_eui || device.id,
      downlinkPayload: {
        confirmed: false,
        fPort: 2,
        data: Buffer.from(JSON.stringify({
          th_v: device.threshold_version || 1,
          peak_g: device.rock_peak_g,
          dur_ms: device.rock_dur_ms
        })).toString('base64'),
        thresholdConfig: {
          MOTION_G: device.motion_g,
          PEAK_G: device.peak_g,
          ROCK_PEAK_G: device.rock_peak_g,
          ROCK_DUR_MS: device.rock_dur_ms,
          HUMAN_PEAK_MAX_G: device.human_peak_max_g,
          HUMAN_DUR_MS: device.human_dur_ms,
          HUMAN_PEAKS: device.human_peaks,
          ...(device.act_min_mg != null ? { ACT_MIN_MG: device.act_min_mg } : {}),
          ...(device.act_min_time_ms != null ? { ACT_MIN_TIME_MS: device.act_min_time_ms } : {})
        }
      }
    });
  } catch (error) {
    next(error);
  }
};

module.exports = { handleLoRaWANWebhook };
