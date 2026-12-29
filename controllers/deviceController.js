const { Device, Telemetry, Organization, Location, Asset, Project } = require('../db/models');
const { Op } = require('sequelize');

const pickDefined = (...values) => {
  for (const v of values) {
    if (v !== undefined && v !== null) return v;
  }
  return null;
};

const toNumOrNull = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isNaN(n) ? null : n;
};

const FLAG_KEYS = [
  'fifo_full',
  'sensor_error',
  'sensor_clipped',
  'reference_or_angle_invalid',
  'auto_sleep_enabled',
  'sensor_asleep',
  'tilt_unstable',
  'extended_window'
];

const extractFlags = (src = {}, rawPayload = {}) => {
  const nestedFlags = src.flags && typeof src.flags === 'object' ? src.flags : {};
  const flags = {};
  let hasAny = false;
  for (const key of FLAG_KEYS) {
    const val = pickDefined(src[key], nestedFlags[key], rawPayload[key]);
    if (typeof val === 'boolean') {
      flags[key] = val;
      hasAny = true;
    }
  }
  return hasAny ? flags : null;
};

const formatDevice = (device, latestTelemetry) => {
  if (!device) return null;
  const plain = typeof device.toJSON === 'function' ? device.toJSON() : device;
  const lt = latestTelemetry || null;
  const ltRaw = (lt && lt.raw_payload && typeof lt.raw_payload === 'object') ? lt.raw_payload : {};
  const storedEvent = (plain.last_event && typeof plain.last_event === 'object') ? plain.last_event : {};

  const rawLastSeen = plain.last_seen || (lt && lt.timestamp) || null;
  const rawBattery = toNumOrNull(pickDefined(plain.battery, lt?.battery, ltRaw.battery_v, storedEvent.battery));
  const rawBatteryMv = toNumOrNull(pickDefined(plain.battery_mv, lt?.battery_mv, ltRaw.battery_mv, storedEvent.battery_mv));
  const rawCsq = toNumOrNull(pickDefined(plain.csq, lt?.csq));
  const rawRssi = toNumOrNull(pickDefined(plain.rssi, lt?.rssi, ltRaw.rssi, storedEvent.rssi));
  const rawSnr = toNumOrNull(pickDefined(plain.snr, lt?.snr, ltRaw.snr, storedEvent.snr));
  const rawFPort = toNumOrNull(pickDefined(plain.f_port, lt?.f_port, ltRaw.f_port, storedEvent.f_port));
  const rawFCnt = toNumOrNull(pickDefined(plain.f_cnt, lt?.f_cnt, ltRaw.f_cnt, storedEvent.f_cnt));
  const rawFrequency = toNumOrNull(pickDefined(plain.frequency, lt?.frequency, ltRaw.frequency, storedEvent.frequency));
  const rawSF = toNumOrNull(pickDefined(plain.spreading_factor, lt?.spreading_factor, ltRaw.spreading_factor, storedEvent.spreading_factor));
  const rawBandwidth = toNumOrNull(pickDefined(plain.bandwidth, lt?.bandwidth, ltRaw.bandwidth, storedEvent.bandwidth));
  const rawDr = toNumOrNull(pickDefined(plain.dr, lt?.dr, ltRaw.dr, storedEvent.dr));
  const rawGatewayId = pickDefined(plain.gateway_id, lt?.gateway_id, ltRaw.gateway_id, storedEvent.gateway_id);
  const rawDevAddr = pickDefined(plain.dev_addr, lt?.dev_addr, ltRaw.dev_addr, storedEvent.dev_addr);
  const rawPacketLength = toNumOrNull(pickDefined(lt?.packet_length, ltRaw.packet_length, storedEvent.packet_length));
  const rawPacketType = pickDefined(plain.last_packet_type, lt?.packet_type, ltRaw.packet_type, storedEvent.packet_type, lt?.event_type, storedEvent.type);
  const rawSequence = toNumOrNull(pickDefined(plain.last_sequence, lt?.sequence, ltRaw.sequence, storedEvent.sequence));
  const rawXG = toNumOrNull(pickDefined(plain.x_g, lt?.x_g, ltRaw.x_g, storedEvent.x_g));
  const rawYG = toNumOrNull(pickDefined(plain.y_g, lt?.y_g, ltRaw.y_g, storedEvent.y_g));
  const rawZG = toNumOrNull(pickDefined(plain.z_g, lt?.z_g, ltRaw.z_g, storedEvent.z_g));
  const rawRollDeg = toNumOrNull(pickDefined(plain.roll_deg, lt?.roll_deg, ltRaw.roll_deg, storedEvent.roll_deg));
  const rawPitchDeg = toNumOrNull(pickDefined(plain.pitch_deg, lt?.pitch_deg, ltRaw.pitch_deg, storedEvent.pitch_deg));
  const rawDropped = toNumOrNull(pickDefined(plain.dropped_packets, lt?.dropped_packets, ltRaw.dropped_packets, storedEvent.dropped_packets));
  const flags = extractFlags(lt || {}, ltRaw) || extractFlags(storedEvent, {});

  const hasEventSource = Boolean(lt || (storedEvent && Object.keys(storedEvent).length > 0));
  const rawLastEvent = hasEventSource ? {
    ...storedEvent,
    type: pickDefined(storedEvent.type, storedEvent.packet_type, lt?.packet_type, lt?.event_type),
    packet_type: pickDefined(storedEvent.packet_type, lt?.packet_type, ltRaw.packet_type),
    packet_type_code: toNumOrNull(pickDefined(storedEvent.packet_type_code, lt?.packet_type_code, ltRaw.packet_type_code)),
    version: toNumOrNull(pickDefined(storedEvent.version, lt?.version, ltRaw.version)),
    sequence: rawSequence,
    peak_g: toNumOrNull(pickDefined(storedEvent.peak_g, lt?.peak_g, ltRaw.peak_g)),
    x_g: rawXG,
    y_g: rawYG,
    z_g: rawZG,
    roll_deg: rawRollDeg,
    pitch_deg: rawPitchDeg,
    duration_ms: toNumOrNull(pickDefined(storedEvent.duration_ms, lt?.duration_ms, lt?.motion_duration_ms, ltRaw.motion_duration_ms)),
    motion_duration_ms: toNumOrNull(pickDefined(storedEvent.motion_duration_ms, lt?.motion_duration_ms, ltRaw.motion_duration_ms)),
    peaks: toNumOrNull(pickDefined(storedEvent.peaks, lt?.peaks, lt?.peak_crossings, ltRaw.peak_crossings)),
    peak_crossings: toNumOrNull(pickDefined(storedEvent.peak_crossings, lt?.peak_crossings, ltRaw.peak_crossings)),
    sample_count: toNumOrNull(pickDefined(storedEvent.sample_count, lt?.sample_count, ltRaw.sample_count)),
    event_count: toNumOrNull(pickDefined(storedEvent.event_count, lt?.event_count, ltRaw.event_count)),
    valid_captures: toNumOrNull(pickDefined(storedEvent.valid_captures, lt?.valid_captures, ltRaw.valid_captures)),
    invalid_captures: toNumOrNull(pickDefined(storedEvent.invalid_captures, lt?.invalid_captures, ltRaw.invalid_captures)),
    dropped_packets: rawDropped,
    energy_g2: toNumOrNull(pickDefined(storedEvent.energy_g2, lt?.energy_g2)),
    mean_g: toNumOrNull(pickDefined(storedEvent.mean_g, lt?.mean_g)),
    f_port: rawFPort,
    f_cnt: rawFCnt,
    frequency: rawFrequency,
    spreading_factor: rawSF,
    bandwidth: rawBandwidth,
    dr: rawDr,
    gateway_id: rawGatewayId,
    dev_addr: rawDevAddr,
    packet_length: rawPacketLength,
    battery: rawBattery,
    battery_mv: rawBatteryMv,
    rssi: rawRssi,
    snr: rawSnr,
    flags_byte: toNumOrNull(pickDefined(storedEvent.flags_byte, lt?.flags_byte, ltRaw.flags_byte)),
    raw_hex: pickDefined(storedEvent.raw_hex, lt?.raw_hex, ltRaw.raw_hex),
    raw_base64: pickDefined(storedEvent.raw_base64, lt?.raw_base64, ltRaw.raw_base64),
    source: pickDefined(storedEvent.source, lt?.source),
    ...(flags ? { flags } : {}),
    timestamp: pickDefined(storedEvent.timestamp, lt?.timestamp)
  } : null;

  return {
    ...plain,
    _id: plain.id,
    id: plain.id,
    devEui: plain.dev_eui || null,
    dev_eui: plain.dev_eui || null,
    deviceType: plain.device_type || 'SENSOR',
    device_type: plain.device_type || 'SENSOR',
    parentGatewayId: plain.parent_gateway_id || plain.gateway_id || null,
    parent_gateway_id: plain.parent_gateway_id || null,
    gatewayRegion: plain.gateway_region || null,
    gateway_region: plain.gateway_region || null,
    gatewayBackhaul: plain.gateway_backhaul || null,
    gateway_backhaul: plain.gateway_backhaul || null,
    gatewayAntennaGainDbi: toNumOrNull(plain.gateway_antenna_gain_dbi),
    gateway_antenna_gain_dbi: toNumOrNull(plain.gateway_antenna_gain_dbi),
    gatewayRangeM: toNumOrNull(plain.gateway_range_m),
    gateway_range_m: toNumOrNull(plain.gateway_range_m),
    gatewayInfo: plain.gateway_info || null,
    gateway_info: plain.gateway_info || null,
    communicationType: plain.communication_type || null,
    communication_type: plain.communication_type || null,
    organizationId: plain.org_id,
    locationId: plain.location_id,
    projectId: plain.project_id,
    assetId: plain.asset_id,
    assetPositionPct: toNumOrNull(plain.asset_position_pct),
    asset: plain.asset || null,
    project: plain.project || null,
    lat: plain.lat !== null && plain.lat !== undefined ? Number(plain.lat) : null,
    lng: plain.lng !== null && plain.lng !== undefined ? Number(plain.lng) : null,
    battery: rawBattery,
    battery_mv: rawBatteryMv,
    csq: rawCsq,
    rssi: rawRssi,
    snr: rawSnr,
    f_port: rawFPort,
    f_cnt: rawFCnt,
    frequency: rawFrequency,
    spreading_factor: rawSF,
    bandwidth: rawBandwidth,
    dr: rawDr,
    gateway_id: rawGatewayId,
    dev_addr: rawDevAddr,
    packet_length: rawPacketLength,
    lastPacketType: rawPacketType,
    last_packet_type: rawPacketType,
    lastSequence: rawSequence,
    last_sequence: rawSequence,
    x_g: rawXG,
    y_g: rawYG,
    z_g: rawZG,
    roll_deg: rawRollDeg,
    pitch_deg: rawPitchDeg,
    dropped_packets: rawDropped,
    ratedLoadKn: plain.rated_load_kn !== null && plain.rated_load_kn !== undefined ? Number(plain.rated_load_kn) : null,
    isActive: plain.is_active !== undefined ? plain.is_active : true,
    lastSeen: rawLastSeen,
    last_seen: rawLastSeen,
    lastEvent: rawLastEvent,
    last_event: rawLastEvent,
    lastRestartAt: plain.last_restart_at || null,
    lastThresholdUpdate: plain.last_threshold_update || null,
    last_threshold_update: plain.last_threshold_update || null,
    thresholdConfig: {
      MOTION_G: plain.motion_g,
      PEAK_G: plain.peak_g,
      ROCK_PEAK_G: plain.rock_peak_g,
      ROCK_DUR_MS: plain.rock_dur_ms,
      HUMAN_PEAK_MAX_G: plain.human_peak_max_g,
      HUMAN_DUR_MS: plain.human_dur_ms,
      HUMAN_PEAKS: plain.human_peaks,
      ...(plain.act_min_mg != null ? { ACT_MIN_MG: plain.act_min_mg } : {}),
      ...(plain.act_min_time_ms != null ? { ACT_MIN_TIME_MS: plain.act_min_time_ms } : {})
    },
    thresholdVersion: plain.threshold_version || 1
  };
};

const getAllDevices = async (req, res, next) => {
  try {
    const whereClause = {};
    const currentUserRole = req.user?.role;

    if (currentUserRole === 'ORG_ADMIN') {
      whereClause.org_id = req.user.org_id;
    } else if (currentUserRole === 'PROJECT_ADMIN' || currentUserRole === 'PROJECT_USER') {
      whereClause.project_id = req.user.project_id;
    } else if (currentUserRole === 'LOCATION_USER' || currentUserRole === 'SITE_USER') {
      whereClause.location_id = req.user.location_id;
    } else if (currentUserRole === 'ASSET_USER' && Array.isArray(req.user.assigned_assets) && req.user.assigned_assets.length > 0) {
      whereClause.asset_id = { [Op.in]: req.user.assigned_assets };
    }

    if (req.query.asset_id || req.query.assetId) {
      whereClause.asset_id = req.query.asset_id || req.query.assetId;
    }
    if (req.query.location_id || req.query.locationId) {
      whereClause.location_id = req.query.location_id || req.query.locationId;
    }
    if (req.query.project_id || req.query.projectId) {
      whereClause.project_id = req.query.project_id || req.query.projectId;
    }
    if (req.query.device_type || req.query.deviceType) {
      const dt = String(req.query.device_type || req.query.deviceType).toUpperCase();
      if (dt === 'GATEWAY') {
        whereClause.device_type = 'GATEWAY';
      } else if (dt === 'SENSOR') {
        whereClause[Op.or] = [{ device_type: 'SENSOR' }, { device_type: null }];
      }
    }

    const devices = await Device.findAll({
      where: whereClause,
      include: [
        { model: Organization, as: 'organization', attributes: ['id', 'name'] },
        { model: Location, as: 'locationRef', attributes: ['id', 'name', 'address', 'lat', 'lng'] },
        { model: Asset, as: 'asset', attributes: ['id', 'name', 'asset_type', 'status'] },
        { model: Project, as: 'project', attributes: ['id', 'name'] }
      ],
      order: [['created_at', 'DESC']]
    });

    const deviceIds = devices.map(d => d.id);
    const latestTelemetryMap = new Map();
    if (deviceIds.length > 0) {
      const latestTelemetries = await Telemetry.findAll({
        where: { device_id: { [Op.in]: deviceIds } },
        order: [['timestamp', 'DESC']],
        limit: 5000,
        raw: true
      }).catch(() => []);

      latestTelemetries.forEach(t => {
        if (!latestTelemetryMap.has(t.device_id)) {
          latestTelemetryMap.set(t.device_id, t);
        }
      });
    }

    const formatted = devices.map(d => {
      const fd = formatDevice(d, latestTelemetryMap.get(d.id));
      if (fd.device_type === 'GATEWAY') {
        const gwIds = [String(fd.id).toLowerCase(), fd.gateway_id ? String(fd.gateway_id).toLowerCase() : null, fd.dev_eui ? String(fd.dev_eui).toLowerCase() : null].filter(Boolean);
        const connected = devices.filter(other => {
          if (other.id === fd.id || other.device_type === 'GATEWAY') return false;
          const p = other.parent_gateway_id ? String(other.parent_gateway_id).toLowerCase() : null;
          const g = other.gateway_id ? String(other.gateway_id).toLowerCase() : null;
          return (p && gwIds.includes(p)) || (g && gwIds.includes(g));
        });
        fd.connectedDeviceCount = connected.length;
        fd.connectedDeviceIds = connected.map(c => c.id);
      }
      return fd;
    });
    return res.json({ success: true, count: formatted.length, devices: formatted });
  } catch (error) {
    next(error);
  }
};

const getDeviceById = async (req, res, next) => {
  try {
    const device = await Device.findByPk(req.params.id, {
      include: [
        { model: Organization, as: 'organization' },
        { model: Location, as: 'locationRef' },
        { model: Asset, as: 'asset' },
        { model: Project, as: 'project' }
      ]
    });

    if (!device) {
      return res.status(404).json({ success: false, message: 'Device not found.' });
    }

    const latestTelemetry = await Telemetry.findOne({
      where: { device_id: device.id },
      order: [['timestamp', 'DESC']],
      raw: true
    }).catch(() => null);

    return res.json({ success: true, device: formatDevice(device, latestTelemetry) });
  } catch (error) {
    next(error);
  }
};

const createDevice = async (req, res, next) => {
  try {
    const {
      id, _id, name, dev_eui, org_id, organizationId, location_id, locationId, location,
      asset_id, assetId, project_id, projectId, description,
      lat, lng, battery, csq, ratedLoadKn, rated_load_kn, communication_type,
      device_type, deviceType, parent_gateway_id, parentGatewayId, gateway_id,
      gateway_region, gatewayRegion, gateway_backhaul, gatewayBackhaul,
      gateway_antenna_gain_dbi, gatewayAntennaGainDbi, gateway_range_m, gatewayRangeM,
      gateway_info, gatewayInfo,
      motion_g, peak_g, rock_peak_g, rock_dur_ms, human_peak_max_g, human_dur_ms, human_peaks,
      act_min_mg, act_min_time_ms
    } = req.body;

    const deviceId = (id || _id || '').trim();
    if (!deviceId) {
      return res.status(400).json({ success: false, message: 'Hardware / Device ID is required. Please manually enter a unique ID (e.g. TECHA101).' });
    }

    const existing = await Device.findByPk(deviceId);
    if (existing) {
      return res.status(400).json({ success: false, message: `Device with ID ${deviceId} already exists. Please choose another unique hardware ID.` });
    }

    const cleanFk = (val) => {
      if (val === undefined || val === null) return null;
      const s = String(val).trim();
      return s === '' ? null : s;
    };

    let finalOrgId = cleanFk(org_id ?? organizationId) || (req.user ? req.user.org_id : null);
    let finalLocationId = cleanFk(location_id ?? locationId);
    let finalProjectId = cleanFk(project_id ?? projectId);
    const finalAssetId = cleanFk(asset_id ?? assetId);
    const finalDevEui = cleanFk(dev_eui);

    // If attached to an Asset, auto-resolve location and project if not provided
    if (finalAssetId) {
      const asset = await Asset.findByPk(finalAssetId);
      if (asset) {
        if (!finalLocationId && asset.location_id) finalLocationId = asset.location_id;
        if (!finalProjectId && asset.project_id) finalProjectId = asset.project_id;
        if (!finalOrgId && asset.org_id) finalOrgId = asset.org_id;
      }
    }

    if (finalLocationId) {
      const locExists = await Location.findByPk(finalLocationId);
      if (!locExists) {
        return res.status(400).json({ success: false, message: `Selected location (${finalLocationId}) does not exist.` });
      }
    }

    const finalDeviceType = String(device_type || deviceType || 'SENSOR').toUpperCase() === 'GATEWAY' ? 'GATEWAY' : 'SENSOR';
    const finalParentGwId = finalDeviceType === 'SENSOR' ? cleanFk(parent_gateway_id ?? parentGatewayId) : null;
    const finalGatewayId = finalDeviceType === 'GATEWAY'
      ? (cleanFk(gateway_id) || finalDevEui || deviceId)
      : (cleanFk(gateway_id) || finalParentGwId);

    const device = await Device.create({
      id: deviceId,
      name: name || (finalDeviceType === 'GATEWAY' ? `Gateway ${deviceId}` : `Sensor ${deviceId}`),
      dev_eui: finalDevEui,
      device_type: finalDeviceType,
      parent_gateway_id: finalParentGwId,
      gateway_id: finalGatewayId,
      gateway_region: cleanFk(gateway_region ?? gatewayRegion),
      gateway_backhaul: cleanFk(gateway_backhaul ?? gatewayBackhaul),
      gateway_antenna_gain_dbi: toNumOrNull(gateway_antenna_gain_dbi ?? gatewayAntennaGainDbi),
      gateway_range_m: toNumOrNull(gateway_range_m ?? gatewayRangeM),
      gateway_info: gateway_info ?? gatewayInfo ?? null,
      org_id: finalOrgId,
      project_id: finalProjectId,
      location_id: finalLocationId,
      asset_id: finalAssetId,
      location: location || '',
      description: description || '',
      lat: lat !== undefined && lat !== null && lat !== '' ? parseFloat(lat) : null,
      lng: lng !== undefined && lng !== null && lng !== '' ? parseFloat(lng) : null,
      battery: battery !== undefined && battery !== null && battery !== '' ? parseFloat(battery) : null,
      csq: csq !== undefined && csq !== null && csq !== '' ? parseInt(csq, 10) : null,
      rated_load_kn: rated_load_kn !== undefined && rated_load_kn !== '' ? rated_load_kn : (ratedLoadKn !== undefined && ratedLoadKn !== '' ? ratedLoadKn : null),
      communication_type: communication_type || 'HYBRID',
      motion_g: motion_g !== undefined ? motion_g : 0.05,
      peak_g: peak_g !== undefined ? peak_g : 0.20,
      rock_peak_g: rock_peak_g !== undefined ? rock_peak_g : 1.50,
      rock_dur_ms: rock_dur_ms !== undefined ? rock_dur_ms : 200,
      human_peak_max_g: human_peak_max_g !== undefined ? human_peak_max_g : 1.60,
      human_dur_ms: human_dur_ms !== undefined ? human_dur_ms : 500,
      human_peaks: human_peaks !== undefined ? human_peaks : 3,
      act_min_mg: act_min_mg !== undefined && act_min_mg !== '' ? act_min_mg : null,
      act_min_time_ms: act_min_time_ms !== undefined && act_min_time_ms !== '' ? act_min_time_ms : null,
      threshold_version: 1,
      status: 'ONLINE'
    });

    const refreshed = await Device.findByPk(deviceId, {
      include: [
        { model: Organization, as: 'organization' },
        { model: Location, as: 'locationRef' },
        { model: Asset, as: 'asset' },
        { model: Project, as: 'project' }
      ]
    });

    return res.status(201).json({
      success: true,
      message: 'Device created and registered successfully',
      device: formatDevice(refreshed)
    });
  } catch (error) {
    next(error);
  }
};

const updateDeviceThreshold = async (req, res, next) => {
  try {
    const device = await Device.findByPk(req.params.id);
    if (!device) {
      return res.status(404).json({ success: false, message: 'Device not found.' });
    }

    const nested = req.body.thresholdConfig && typeof req.body.thresholdConfig === 'object'
      ? req.body.thresholdConfig
      : {};

    const fieldMap = [
      ['motion_g', 'MOTION_G'],
      ['peak_g', 'PEAK_G'],
      ['rock_peak_g', 'ROCK_PEAK_G'],
      ['rock_dur_ms', 'ROCK_DUR_MS'],
      ['human_peak_max_g', 'HUMAN_PEAK_MAX_G'],
      ['human_dur_ms', 'HUMAN_DUR_MS'],
      ['human_peaks', 'HUMAN_PEAKS'],
      ['act_min_mg', 'ACT_MIN_MG'],
      ['act_min_time_ms', 'ACT_MIN_TIME_MS']
    ];

    let updated = false;
    fieldMap.forEach(([snakeKey, upperKey]) => {
      const value = req.body[snakeKey] !== undefined
        ? req.body[snakeKey]
        : (req.body[upperKey] !== undefined
          ? req.body[upperKey]
          : (nested[snakeKey] !== undefined ? nested[snakeKey] : nested[upperKey]));

      if (value !== undefined && value !== '') {
        device[snakeKey] = value === null ? null : Number(value);
        updated = true;
      }
    });

    if (req.body.communication_type !== undefined) {
      device.communication_type = req.body.communication_type;
      updated = true;
    }

    if (updated) {
      device.threshold_version = (device.threshold_version || 1) + 1;
      device.last_threshold_update = new Date();
      await device.save();
    }

    const latestTelemetry = await Telemetry.findOne({
      where: { device_id: device.id },
      order: [['timestamp', 'DESC']],
      raw: true
    }).catch(() => null);

    const refreshed = await Device.findByPk(device.id, {
      include: [
        { model: Organization, as: 'organization' },
        { model: Location, as: 'locationRef' },
        { model: Asset, as: 'asset' },
        { model: Project, as: 'project' }
      ]
    });

    return res.json({
      success: true,
      message: 'Device thresholds updated successfully',
      device: formatDevice(refreshed || device, latestTelemetry)
    });
  } catch (error) {
    next(error);
  }
};

const getDeviceThreshold = async (req, res, next) => {
  try {
    const device = await Device.findByPk(req.params.id);
    if (!device) {
      return res.status(404).json({ success: false, message: 'Device not found.' });
    }

    return res.json({
      status: 'OK',
      uid: device.id,
      thresholdVersion: device.threshold_version,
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

const updateDevice = async (req, res, next) => {
  try {
    const device = await Device.findByPk(req.params.id);
    if (!device) {
      return res.status(404).json({ success: false, message: 'Device not found.' });
    }

    const {
      name, location, location_id, locationId, asset_id, assetId, project_id, projectId,
      communication_type, status, dev_eui, org_id, organizationId,
      device_type, deviceType, parent_gateway_id, parentGatewayId, gateway_id,
      gateway_region, gatewayRegion, gateway_backhaul, gatewayBackhaul,
      gateway_antenna_gain_dbi, gatewayAntennaGainDbi, gateway_range_m, gatewayRangeM,
      gateway_info, gatewayInfo,
      description, lat, lng, battery, csq, ratedLoadKn, rated_load_kn
    } = req.body;

    const cleanFk = (val) => {
      if (val === undefined || val === null) return null;
      const s = String(val).trim();
      return s === '' ? null : s;
    };

    if (name !== undefined) device.name = name;
    if (location !== undefined) device.location = location;
    if (location_id !== undefined || locationId !== undefined) {
      const nextLocId = cleanFk(location_id !== undefined ? location_id : locationId);
      if (nextLocId) {
        const locExists = await Location.findByPk(nextLocId);
        if (!locExists) {
          return res.status(400).json({ success: false, message: `Selected location (${nextLocId}) does not exist.` });
        }
      }
      device.location_id = nextLocId;
    }
    if (asset_id !== undefined || assetId !== undefined) {
      device.asset_id = cleanFk(asset_id !== undefined ? asset_id : assetId);
    }
    if (project_id !== undefined || projectId !== undefined) {
      device.project_id = cleanFk(project_id !== undefined ? project_id : projectId);
    }
    if (description !== undefined) device.description = description;
    if (lat !== undefined) device.lat = lat !== '' && lat !== null ? parseFloat(lat) : null;
    if (lng !== undefined) device.lng = lng !== '' && lng !== null ? parseFloat(lng) : null;
    if (battery !== undefined) device.battery = battery !== null && battery !== '' ? parseFloat(battery) : null;
    if (csq !== undefined) device.csq = csq !== null && csq !== '' ? parseInt(csq, 10) : null;
    if (rated_load_kn !== undefined || ratedLoadKn !== undefined) {
      const rawLoad = rated_load_kn !== undefined ? rated_load_kn : ratedLoadKn;
      device.rated_load_kn = rawLoad !== '' && rawLoad !== null ? Number(rawLoad) : null;
    }
    if (communication_type !== undefined) device.communication_type = communication_type;
    if (device_type !== undefined || deviceType !== undefined) {
      device.device_type = String(device_type || deviceType || 'SENSOR').toUpperCase() === 'GATEWAY' ? 'GATEWAY' : 'SENSOR';
    }
    if (parent_gateway_id !== undefined || parentGatewayId !== undefined) {
      const nextParent = cleanFk(parent_gateway_id !== undefined ? parent_gateway_id : parentGatewayId);
      device.parent_gateway_id = device.device_type === 'GATEWAY' ? null : nextParent;
      if (device.device_type === 'SENSOR') {
        device.gateway_id = nextParent;
      }
    }
    if (gateway_id !== undefined) {
      device.gateway_id = cleanFk(gateway_id);
    }
    if (gateway_region !== undefined || gatewayRegion !== undefined) {
      device.gateway_region = cleanFk(gateway_region !== undefined ? gateway_region : gatewayRegion);
    }
    if (gateway_backhaul !== undefined || gatewayBackhaul !== undefined) {
      device.gateway_backhaul = cleanFk(gateway_backhaul !== undefined ? gateway_backhaul : gatewayBackhaul);
    }
    if (gateway_antenna_gain_dbi !== undefined || gatewayAntennaGainDbi !== undefined) {
      device.gateway_antenna_gain_dbi = toNumOrNull(gateway_antenna_gain_dbi !== undefined ? gateway_antenna_gain_dbi : gatewayAntennaGainDbi);
    }
    if (gateway_range_m !== undefined || gatewayRangeM !== undefined) {
      device.gateway_range_m = toNumOrNull(gateway_range_m !== undefined ? gateway_range_m : gatewayRangeM);
    }
    if (gateway_info !== undefined || gatewayInfo !== undefined) {
      device.gateway_info = gateway_info !== undefined ? gateway_info : gatewayInfo;
    }
    if (status !== undefined) device.status = status;
    if (dev_eui !== undefined) device.dev_eui = cleanFk(dev_eui);
    if ((org_id !== undefined || organizationId !== undefined) && req.user?.role === 'SUPER_ADMIN') {
      device.org_id = cleanFk(org_id !== undefined ? org_id : organizationId);
    }

    await device.save();

    const latestTelemetry = await Telemetry.findOne({
      where: { device_id: device.id },
      order: [['timestamp', 'DESC']],
      raw: true
    }).catch(() => null);

    const refreshed = await Device.findByPk(device.id, {
      include: [
        { model: Organization, as: 'organization' },
        { model: Location, as: 'locationRef' },
        { model: Asset, as: 'asset' },
        { model: Project, as: 'project' }
      ]
    });

    return res.json({ success: true, message: 'Device updated successfully', device: formatDevice(refreshed, latestTelemetry) });
  } catch (error) {
    next(error);
  }
};

const deleteDevice = async (req, res, next) => {
  try {
    if (!req.user || req.user.role !== 'SUPER_ADMIN') {
      return res.status(403).json({
        success: false,
        message: 'Access forbidden. Only Super Admin can delete devices.'
      });
    }

    const device = await Device.findByPk(req.params.id);
    if (!device) {
      return res.status(404).json({ success: false, message: 'Device not found.' });
    }

    await device.destroy();
    return res.json({ success: true, message: 'Device deleted successfully.' });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getAllDevices,
  getDeviceById,
  createDevice,
  updateDeviceThreshold,
  getDeviceThreshold,
  updateDevice,
  deleteDevice
};
