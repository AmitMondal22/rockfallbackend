const { Telemetry, Device } = require('../db/models');
const { evaluateTelemetryAlerts } = require('../services/alertEngine');
const { broadcast } = require('../websocket/wsServer');
const { Op } = require('sequelize');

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

const handleHttpGetTelemetry = async (req, res, next) => {
  try {
    const {
      uid, bv, csq, peak_g, dur_ms, peaks, energy_g2, mean_g, type,
      x_g, y_g, z_g, roll_deg, pitch_deg, rssi, snr, f_port,
      sequence, motion_duration_ms, peak_crossings, sample_count,
      event_count, valid_captures, invalid_captures, dropped_packets
    } = req.query;

    if (!uid) {
      return res.status(400).json({ status: 'ERROR', message: 'Missing device uid parameter' });
    }

    // Find or auto-register device
    let device = await Device.findByPk(uid);
    if (!device) {
      device = await Device.create({
        id: uid,
        name: `HTTP Device ${uid}`,
        communication_type: 'HTTP',
        status: 'ONLINE'
      });
    } else if (device.status !== 'ALERT') {
      device.status = 'ONLINE';
    }

    const parsedBattery = parseNum(bv);
    const parsedCsq = parseIntNum(csq);
    const parsedPeakG = parseNum(peak_g);
    const parsedDurMs = parseIntNum(dur_ms);
    const parsedMotionDurMs = parseIntNum(motion_duration_ms);
    const parsedPeaks = parseIntNum(peaks);
    const parsedPeakCrossings = parseIntNum(peak_crossings);
    const parsedEnergyG2 = parseNum(energy_g2);
    const parsedMeanG = parseNum(mean_g);
    const parsedXG = parseNum(x_g);
    const parsedYG = parseNum(y_g);
    const parsedZG = parseNum(z_g);
    const parsedRollDeg = parseNum(roll_deg);
    const parsedPitchDeg = parseNum(pitch_deg);
    const parsedRssi = parseIntNum(rssi);
    const parsedSnr = parseNum(snr);
    const parsedFPort = parseIntNum(f_port);
    const parsedSequence = parseIntNum(sequence);
    const parsedSampleCount = parseIntNum(sample_count);
    const parsedEventCount = parseIntNum(event_count);
    const parsedValidCaptures = parseIntNum(valid_captures);
    const parsedInvalidCaptures = parseIntNum(invalid_captures);
    const parsedDroppedPackets = parseIntNum(dropped_packets);
    const eventType = type || (parsedPeakG !== null ? (parsedPeakG >= 1.5 ? 'ROCKFALL' : 'MOTION') : 'HEARTBEAT');

    // Save telemetry to PostgreSQL database
    const telemetry = await Telemetry.create({
      device_id: device.id,
      uid: device.id,
      battery: parsedBattery,
      csq: parsedCsq,
      event_type: eventType,
      packet_type: type || null,
      sequence: parsedSequence,
      peak_g: parsedPeakG,
      x_g: parsedXG,
      y_g: parsedYG,
      z_g: parsedZG,
      roll_deg: parsedRollDeg,
      pitch_deg: parsedPitchDeg,
      duration_ms: parsedDurMs ?? parsedMotionDurMs,
      motion_duration_ms: parsedMotionDurMs,
      peaks: parsedPeaks ?? parsedPeakCrossings,
      peak_crossings: parsedPeakCrossings,
      sample_count: parsedSampleCount,
      event_count: parsedEventCount,
      valid_captures: parsedValidCaptures,
      invalid_captures: parsedInvalidCaptures,
      dropped_packets: parsedDroppedPackets,
      f_port: parsedFPort,
      rssi: parsedRssi,
      snr: parsedSnr,
      energy_g2: parsedEnergyG2,
      mean_g: parsedMeanG,
      raw_payload: req.query,
      source: 'HTTP',
      timestamp: new Date()
    });

    // Update Device record in database (only fields that were actually sent)
    device.last_seen = telemetry.timestamp;
    if (parsedBattery !== null) device.battery = parsedBattery;
    if (parsedCsq !== null) device.csq = parsedCsq;
    if (parsedRssi !== null) device.rssi = parsedRssi;
    if (parsedSnr !== null) device.snr = parsedSnr;
    if (parsedFPort !== null) device.f_port = parsedFPort;
    if (parsedSequence !== null) device.last_sequence = parsedSequence;
    if (parsedXG !== null) device.x_g = parsedXG;
    if (parsedYG !== null) device.y_g = parsedYG;
    if (parsedZG !== null) device.z_g = parsedZG;
    if (parsedRollDeg !== null) device.roll_deg = parsedRollDeg;
    if (parsedPitchDeg !== null) device.pitch_deg = parsedPitchDeg;
    if (parsedDroppedPackets !== null) device.dropped_packets = parsedDroppedPackets;
    device.last_packet_type = eventType;
    device.last_event = {
      type: eventType,
      peak_g: parsedPeakG,
      duration_ms: parsedDurMs ?? parsedMotionDurMs,
      motion_duration_ms: parsedMotionDurMs,
      peaks: parsedPeaks ?? parsedPeakCrossings,
      peak_crossings: parsedPeakCrossings,
      energy_g2: parsedEnergyG2,
      mean_g: parsedMeanG,
      x_g: parsedXG,
      y_g: parsedYG,
      z_g: parsedZG,
      roll_deg: parsedRollDeg,
      pitch_deg: parsedPitchDeg,
      rssi: parsedRssi,
      snr: parsedSnr,
      f_port: parsedFPort,
      sequence: parsedSequence,
      sample_count: parsedSampleCount,
      event_count: parsedEventCount,
      valid_captures: parsedValidCaptures,
      invalid_captures: parsedInvalidCaptures,
      dropped_packets: parsedDroppedPackets,
      timestamp: telemetry.timestamp
    };
    await device.save();

    // Real-time WebSocket Push
    broadcast({
      type: 'device_update',
      event: 'TELEMETRY_RECEIVED',
      source: 'HTTP',
      deviceId: device.id,
      data: telemetry,
      timestamp: new Date().toISOString()
    });

    // Evaluate Alert Engine
    await evaluateTelemetryAlerts(telemetry, device);

    // 2-Way Hardware Response: Send threshold configuration JSON back to device
    return res.json({
      status: 'OK',
      uid: device.id,
      thresholdVersion: device.threshold_version || 1,
      MOTION_G: device.motion_g,
      PEAK_G: device.peak_g,
      ROCK_PEAK_G: device.rock_peak_g,
      ROCK_DUR_MS: device.rock_dur_ms,
      HUMAN_PEAK_MAX_G: device.human_peak_max_g,
      HUMAN_DUR_MS: device.human_dur_ms,
      HUMAN_PEAKS: device.human_peaks,
      ...(device.act_min_mg != null ? { ACT_MIN_MG: device.act_min_mg } : {}),
      ...(device.act_min_time_ms != null ? { ACT_MIN_TIME_MS: device.act_min_time_ms } : {})
    });
  } catch (error) {
    next(error);
  }
};

const getTelemetryHistory = async (req, res, next) => {
  try {
    const { device_id, source, event_type, startDate, endDate, page = 1, limit = 50 } = req.query;

    const whereClause = {};
    if (device_id) whereClause.device_id = device_id;
    if (source) whereClause.source = source;
    if (event_type) whereClause.event_type = event_type;

    if (startDate || endDate) {
      whereClause.timestamp = {};
      if (startDate) whereClause.timestamp[Op.gte] = new Date(startDate);
      if (endDate) whereClause.timestamp[Op.lte] = new Date(endDate);
    }

    const offset = (parseInt(page) - 1) * parseInt(limit);

    const { count, rows: telemetries } = await Telemetry.findAndCountAll({
      where: whereClause,
      order: [['timestamp', 'DESC']],
      limit: parseInt(limit),
      offset,
      include: [{ model: Device, as: 'device', attributes: ['id', 'name', 'location'] }]
    });

    return res.json({
      success: true,
      total: count,
      page: parseInt(page),
      limit: parseInt(limit),
      totalPages: Math.ceil(count / parseInt(limit)),
      telemetries
    });
  } catch (error) {
    next(error);
  }
};

const getLatestDeviceTelemetry = async (req, res, next) => {
  try {
    const { deviceId } = req.params;

    const telemetry = await Telemetry.findOne({
      where: { device_id: deviceId },
      order: [['timestamp', 'DESC']]
    });

    if (!telemetry) {
      return res.status(404).json({ success: false, message: 'No telemetry found for this device.' });
    }

    return res.json({ success: true, telemetry });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  handleHttpGetTelemetry,
  getTelemetryHistory,
  getLatestDeviceTelemetry
};
