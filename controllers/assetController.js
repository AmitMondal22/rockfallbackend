const fs = require('fs');
const path = require('path');
const { Asset, Device, Telemetry, Organization, Location, Project } = require('../db/models');
const { Op } = require('sequelize');

const ASSET_UPLOAD_DIR = path.join(__dirname, '..', 'uploads', 'assets');
const ALLOWED_IMAGE_EXT = { jpeg: 'jpg', jpg: 'jpg', png: 'png', webp: 'webp', gif: 'gif' };
const MAX_ASSET_IMAGE_BYTES = 8 * 1024 * 1024;

const saveAssetImageFile = (assetId, rawDataUrl, caption = '') => {
  if (!rawDataUrl || typeof rawDataUrl !== 'string') return null;
  const trimmed = rawDataUrl.trim();
  if (!trimmed) return null;

  // Already an uploaded URL — keep metadata entry
  if (trimmed.startsWith('/uploads/') || trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return {
      id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      url: trimmed,
      caption: String(caption || '').trim().slice(0, 200),
      uploadedAt: new Date().toISOString()
    };
  }

  const matches = trimmed.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!matches) return null;
  const rawType = matches[1].toLowerCase();
  const ext = ALLOWED_IMAGE_EXT[rawType];
  if (!ext) {
    throw new Error(`Unsupported image format "${rawType}". Allowed: JPG, PNG, WEBP, GIF.`);
  }

  const buffer = Buffer.from(matches[2], 'base64');
  if (!buffer.length || buffer.length > MAX_ASSET_IMAGE_BYTES) {
    throw new Error('Image size must be between 1 byte and 8 MB.');
  }

  if (!fs.existsSync(ASSET_UPLOAD_DIR)) {
    fs.mkdirSync(ASSET_UPLOAD_DIR, { recursive: true });
  }

  const safeAssetId = String(assetId || 'asset').replace(/[^a-zA-Z0-9_-]/g, '_');
  const id = `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const filename = `${safeAssetId}_${id}.${ext}`;
  fs.writeFileSync(path.join(ASSET_UPLOAD_DIR, filename), buffer);

  return {
    id,
    url: `/uploads/assets/${filename}`,
    filename,
    caption: String(caption || '').trim().slice(0, 200),
    uploadedAt: new Date().toISOString()
  };
};

const segmentDistance = (a, b) => {
  const toRadians = (deg) => deg * Math.PI / 180;
  const lat1 = toRadians(a.lat || a.latitude);
  const lat2 = toRadians(b.lat || b.latitude);
  const dLat = lat2 - lat1;
  const dLng = toRadians((b.lng || b.longitude) - (a.lng || a.longitude));
  const haversine = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
};

const pointAlongPath = (points, positionPct) => {
  if (!points || !points.length) return null;
  if (points.length === 1) return points[0];
  const pct = Math.max(0, Math.min(100, Number(positionPct) || 0));
  const lengths = points.slice(1).map((p, i) => segmentDistance(points[i], p));
  const total = lengths.reduce((sum, l) => sum + l, 0);
  if (total === 0) return points[0];
  const target = total * pct / 100;
  let traversed = 0;
  for (let i = 0; i < lengths.length; i++) {
    const next = traversed + lengths[i];
    if (target <= next || i === lengths.length - 1) {
      const ratio = lengths[i] === 0 ? 0 : (target - traversed) / lengths[i];
      const p1 = points[i];
      const p2 = points[i + 1];
      const lat1 = Number(p1.lat || p1.latitude);
      const lng1 = Number(p1.lng || p1.longitude);
      const lat2 = Number(p2.lat || p2.latitude);
      const lng2 = Number(p2.lng || p2.longitude);
      return {
        lat: Number((lat1 + (lat2 - lat1) * ratio).toFixed(6)),
        lng: Number((lng1 + (lng2 - lng1) * ratio).toFixed(6))
      };
    }
    traversed = next;
  }
  return points[points.length - 1];
};

// Get all assets
const getInventory = async (req, res, next) => {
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
      whereClause.id = { [Op.in]: req.user.assigned_assets };
    }

    const orgId = req.query.org_id || req.query.organizationId;
    if (orgId && orgId !== 'undefined' && orgId !== 'null') {
      whereClause.org_id = orgId;
    }
    const locId = req.query.location_id || req.query.locationId;
    if (locId && locId !== 'undefined' && locId !== 'null') {
      whereClause.location_id = locId;
    }
    const prjId = req.query.project_id || req.query.projectId;
    if (prjId && prjId !== 'undefined' && prjId !== 'null') {
      whereClause.project_id = prjId;
    }

    const assets = await Asset.findAll({
      where: whereClause,
      include: [
        { model: Device, as: 'devices' },
        { model: Location, as: 'location', attributes: ['id', 'name', 'lat', 'lng'] },
        { model: Project, as: 'project', attributes: ['id', 'name'] },
        { model: Organization, as: 'organization', attributes: ['id', 'name'] }
      ],
      order: [['created_at', 'DESC']]
    });

    const normalizedAssets = assets.map(a => {
      const plain = a.toJSON ? a.toJSON() : a;
      return {
        ...plain,
        _id: plain.id,
        locationId: plain.location_id,
        organizationId: plain.org_id,
        locationName: plain.location?.name || plain.location_id
      };
    });

    return res.json({ success: true, count: normalizedAssets.length, assets: normalizedAssets });
  } catch (error) {
    next(error);
  }
};

// Get asset by ID
const getAssetById = async (req, res, next) => {
  try {
    const asset = await Asset.findByPk(req.params.id, {
      include: [
        { model: Device, as: 'devices' },
        { model: Location, as: 'location' },
        { model: Project, as: 'project' },
        { model: Organization, as: 'organization' }
      ]
    });

    if (!asset) {
      return res.status(404).json({ success: false, message: 'Asset not found.' });
    }

    return res.json({ success: true, asset });
  } catch (error) {
    next(error);
  }
};

// Create new asset
const createAsset = async (req, res, next) => {
  try {
    const { id, name, org_id, project_id, location_id, locationId, projectId, asset_type, coordinates, specifications, metadata } = req.body;

    const assetId = id || `asset_${Date.now()}`;
    const existing = await Asset.findByPk(assetId);
    if (existing) {
      return res.status(400).json({ success: false, message: `Asset with ID ${assetId} already exists.` });
    }

    const asset = await Asset.create({
      id: assetId,
      name,
      org_id: org_id || (req.user ? req.user.org_id : null),
      project_id: project_id || projectId || null,
      location_id: location_id || locationId || null,
      asset_type: asset_type || 'FENCE_BARRIER',
      coordinates: coordinates || [],
      specifications: specifications || {},
      metadata: metadata || {}
    });

    return res.status(201).json({ success: true, message: 'Asset created successfully', asset });
  } catch (error) {
    next(error);
  }
};

// Update asset
const updateAsset = async (req, res, next) => {
  try {
    const asset = await Asset.findByPk(req.params.id);
    if (!asset) {
      return res.status(404).json({ success: false, message: 'Asset not found.' });
    }

    const { name, org_id, organizationId, asset_type, status, location_id, locationId, project_id, projectId, coordinates, specifications, metadata, description } = req.body;

    if (name !== undefined) asset.name = name;
    if (org_id !== undefined || organizationId !== undefined) asset.org_id = org_id || organizationId;
    if (asset_type !== undefined) asset.asset_type = asset_type;
    if (status !== undefined) asset.status = status;
    if (location_id !== undefined || locationId !== undefined) asset.location_id = location_id || locationId;
    if (project_id !== undefined || projectId !== undefined) asset.project_id = project_id || projectId;
    if (coordinates !== undefined) asset.coordinates = coordinates;
    if (specifications !== undefined) {
      asset.specifications = {
        ...(asset.specifications || {}),
        ...specifications,
        ...(description !== undefined ? { description } : {})
      };
    } else if (description !== undefined) {
      asset.specifications = {
        ...(asset.specifications || {}),
        description
      };
    }
    if (metadata !== undefined) {
      asset.metadata = {
        ...(asset.metadata || {}),
        ...metadata
      };
    }

    await asset.save();

    return res.json({ success: true, message: 'Asset updated successfully', asset });
  } catch (error) {
    next(error);
  }
};

// Delete asset
const deleteAsset = async (req, res, next) => {
  try {
    const allowedRoles = ['SUPER_ADMIN', 'ORG_ADMIN', 'PROJECT_ADMIN', 'PROJECT_USER'];
    if (req.user && !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'Access forbidden. Site and Location users cannot delete assets. Only Project, Organization, or Super Admins can remove Assets.'
      });
    }

    const asset = await Asset.findByPk(req.params.id);
    if (!asset) {
      return res.status(404).json({ success: false, message: 'Asset not found.' });
    }

    // Detach all devices
    await Device.update({ asset_id: null, asset_position_pct: null }, { where: { asset_id: asset.id } });
    await asset.destroy();

    return res.json({ success: true, message: 'Asset deleted successfully.' });
  } catch (error) {
    next(error);
  }
};

// Get available unattached devices
const getAvailableDevices = async (req, res, next) => {
  try {
    const whereClause = { asset_id: null };
    const currentUserRole = req.user?.role;
    if (currentUserRole === 'ORG_ADMIN') {
      whereClause.org_id = req.user.org_id;
    } else if (currentUserRole === 'PROJECT_ADMIN' || currentUserRole === 'PROJECT_USER') {
      whereClause.project_id = req.user.project_id;
    } else if (currentUserRole === 'LOCATION_USER' || currentUserRole === 'SITE_USER') {
      whereClause.location_id = req.user.location_id;
    }

    const devices = await Device.findAll({ where: whereClause });
    return res.json({ success: true, count: devices.length, devices });
  } catch (error) {
    next(error);
  }
};

// Attach device to asset
const attachDevice = async (req, res, next) => {
  try {
    const { assetId, deviceId } = req.params;
    const { assetPositionPct, positionPct, lat, lng } = req.body;

    const asset = await Asset.findByPk(assetId);
    if (!asset) return res.status(404).json({ success: false, message: 'Asset not found.' });

    const device = await Device.findByPk(deviceId);
    if (!device) return res.status(404).json({ success: false, message: 'Device not found.' });

    device.asset_id = asset.id;
    if (asset.location_id) device.location_id = asset.location_id;
    if (asset.org_id) device.org_id = asset.org_id;
    if (asset.project_id) device.project_id = asset.project_id;

    const posPct = Number(assetPositionPct ?? positionPct ?? 50);
    device.asset_position_pct = posPct;

    if (lat !== undefined && lng !== undefined && lat !== null && lng !== null) {
      device.lat = Number(lat);
      device.lng = Number(lng);
    } else if (Array.isArray(asset.coordinates) && asset.coordinates.length >= 2) {
      const computedPt = pointAlongPath(asset.coordinates, posPct);
      if (computedPt) {
        device.lat = computedPt.lat;
        device.lng = computedPt.lng;
      }
    }

    await device.save();

    const updatedAsset = await Asset.findByPk(assetId, { include: [{ model: Device, as: 'devices' }] });
    return res.json({ success: true, message: 'Device attached to asset successfully', asset: updatedAsset });
  } catch (error) {
    next(error);
  }
};

// Detach device from asset
const detachDevice = async (req, res, next) => {
  try {
    const allowedRoles = ['SUPER_ADMIN', 'ORG_ADMIN', 'PROJECT_ADMIN', 'PROJECT_USER'];
    if (req.user && !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'Access forbidden. Site and Location users cannot unmount devices. Only Project Admins, Organization Admins, or Super Admins can remove devices.'
      });
    }

    const { assetId, deviceId } = req.params;

    const device = await Device.findByPk(deviceId);
    if (device) {
      device.asset_id = null;
      device.asset_position_pct = null;
      await device.save();
    }

    const updatedAsset = await Asset.findByPk(assetId, { include: [{ model: Device, as: 'devices' }] });
    return res.json({ success: true, message: 'Device detached from asset successfully', asset: updatedAsset });
  } catch (error) {
    next(error);
  }
};

// Get asset attached to a specific device
const getDeviceAsset = async (req, res, next) => {
  try {
    const device = await Device.findByPk(req.params.id, {
      include: [{ model: Asset, as: 'asset', include: [{ model: Device, as: 'devices' }] }]
    });

    if (!device) {
      return res.status(404).json({ success: false, message: 'Device not found.' });
    }

    return res.json({
      success: true,
      device,
      asset: device.asset || null
    });
  } catch (error) {
    next(error);
  }
};

// Get asset analysis & analytics
const getAssetAnalysis = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { range = '24h' } = req.query;

    const asset = await Asset.findByPk(id, {
      include: [{ model: Device, as: 'devices' }]
    });

    if (!asset) {
      return res.status(404).json({ success: false, message: 'Asset not found.' });
    }

    const deviceIds = (asset.devices || []).map(d => d.id);
    let telemetries = [];

    if (deviceIds.length > 0) {
      const num = parseInt(range) || 24;
      const unit = range.replace(/[0-9]/g, '');
      const startDate = new Date();
      if (unit === 'd') startDate.setDate(startDate.getDate() - num);
      else startDate.setHours(startDate.getHours() - num);

      telemetries = await Telemetry.findAll({
        where: {
          device_id: { [Op.in]: deviceIds },
          timestamp: { [Op.gte]: startDate }
        },
        order: [['timestamp', 'DESC']],
        limit: 500
      });
    }

    const totalEvents = telemetries.length;
    const maxPeakG = telemetries.reduce((m, t) => Math.max(m, t.peak_g || 0), 0);
    const avgPeakG = totalEvents > 0 ? (telemetries.reduce((s, t) => s + (t.peak_g || 0), 0) / totalEvents).toFixed(2) : 0;

    return res.json({
      success: true,
      asset,
      analysis: {
        totalEvents,
        maxPeakG,
        avgPeakG,
        deviceCount: deviceIds.length,
        telemetries
      }
    });
  } catch (error) {
    next(error);
  }
};

const computeAssetSpanM = (asset) => {
  const coords = Array.isArray(asset?.coordinates) ? asset.coordinates : [];
  if (coords.length >= 2) {
    let total = 0;
    for (let i = 1; i < coords.length; i++) {
      total += segmentDistance(coords[i - 1], coords[i]);
    }
    if (total >= 2) return Math.round(total * 10) / 10;
  }
  const specLen = Number(asset?.specifications?.lengthM ?? asset?.specifications?.length_m ?? asset?.specifications?.spanM);
  return Number.isFinite(specLen) && specLen > 0 ? specLen : 40;
};

const rmcLayoutForHeight = (h) => {
  if (h >= 5.75) return { dmM: 6.0, dvM: 2.0, dlM: 6.0 };
  if (h >= 5.25) return { dmM: 5.5, dvM: 2.0, dlM: 5.5 };
  return { dmM: 5.0, dvM: 1.5, dlM: 5.0 };
};

const defaultScene3D = (asset) => {
  const specs = asset?.specifications || {};
  const lengthM = computeAssetSpanM(asset);
  const rawHeight = Number(specs.heightM ?? specs.height_m ?? 5.0);
  const heightM = Number.isFinite(rawHeight) && rawHeight > 0 ? rawHeight : 5.0;
  const spanM = Number(specs.spanM) > 0 ? Number(specs.spanM) : 10;
  const rawPillars = Number(specs.pillarCount ?? specs.postCount ?? Math.max(2, Math.round(lengthM / spanM) + 1));
  const pillarCount = Number.isFinite(rawPillars) && rawPillars >= 2 ? Math.round(rawPillars) : 4;
  const layout = rmcLayoutForHeight(heightM);
  const assetType = String(asset?.asset_type || 'FENCE_BARRIER').toUpperCase();
  const modelType = assetType.includes('SHED') ? 'ROCK_SHED'
    : assetType.includes('EMBANK') ? 'EMBANKMENT'
    : assetType.includes('DRAPERY') ? 'DRAPERY_NET'
    : assetType.includes('ATTEN') ? 'ATTENUATOR'
    : assetType.includes('RMC') || assetType.includes('BARRIER') ? 'RMC_300A'
    : 'FENCING';

  return {
    modelType,
    modelName: specs.modelName || 'RMC 300/A',
    capacityKj: Number(specs.capacityKj) > 0 ? Number(specs.capacityKj) : null,
    lengthM: Number(specs.lengthM) > 0 ? Number(specs.lengthM) : lengthM,
    heightM,
    spanM,
    pillarCount,
    startLat: specs.startLat ?? null,
    startLng: specs.startLng ?? null,
    endLat: specs.endLat ?? null,
    endLng: specs.endLng ?? null,
    bearingDeg: specs.bearingDeg !== undefined && specs.bearingDeg !== null && specs.bearingDeg !== '' ? Number(specs.bearingDeg) : null,
    facingDeg: specs.facingDeg !== undefined && specs.facingDeg !== null && specs.facingDeg !== '' ? Number(specs.facingDeg) : null,
    dmM: Number(specs.dmM) > 0 ? Number(specs.dmM) : layout.dmM,
    dvM: Number(specs.dvM) > 0 ? Number(specs.dvM) : layout.dvM,
    dlM: Number(specs.dlM) > 0 ? Number(specs.dlM) : layout.dlM,
    maxDropM: Number.isFinite(Number(specs.maxDropM)) ? Number(specs.maxDropM) : 0.5,
    slopeAngleDeg: Number(specs.slopeAngleDeg ?? 0) || 0,
    wireRows: Number(specs.wireRows ?? 4) || 4,
    meshStyle: specs.meshStyle || 'RING',
    foundationStyle: specs.foundationStyle || 'SOLID_ROCK',
    postProfile: specs.postProfile || 'HEA160 (S275JR)',
    basePlateSpec: specs.basePlateSpec || '400×550×15 mm (S235JR)',
    cableDiameterMm: Number(specs.cableDiameterMm ?? 20) || 20,
    dissipatorCableMm: Number(specs.dissipatorCableMm ?? 22) || 22,
    dissipatorModel: specs.dissipatorModel || 'A.A./700/04/X',
    mainNetType: specs.mainNetType || 'ASM 3-4-350/300 (Ø350mm)',
    secondaryNetType: specs.secondaryNetType || 'Hex 8×10 Ø2.20mm',
    showSecondaryNet: specs.showSecondaryNet !== false,
    showEnergyDissipators: specs.showEnergyDissipators !== false,
    showDownslopeAnchor: Boolean(specs.showDownslopeAnchor),
    offsetAngleDeg: Number(specs.offsetAngleDeg ?? 0) || 0,
    shackleSpec: specs.shackleSpec || 'M20 U-Shackle',
    clampSpec: specs.clampSpec || 'U-Bolt EN 13411-5',
    postDrops: Array.isArray(specs.postDrops) ? specs.postDrops : [],
    terrainDepthM: 22,
    deviceMounts: {},
    gateways: []
  };
};

// GET /api/assets/:id/scene3d
const getAssetScene3D = async (req, res, next) => {
  try {
    const asset = await Asset.findByPk(req.params.id, {
      include: [
        { model: Device, as: 'devices' },
        { model: Location, as: 'location' },
        { model: Project, as: 'project' },
        { model: Organization, as: 'organization' }
      ]
    });

    if (!asset) {
      return res.status(404).json({ success: false, message: 'Asset not found.' });
    }

    const rawDevices = asset.devices || [];
    const deviceIds = rawDevices.map(d => d.id);
    const latestTelemetryMap = new Map();

    if (deviceIds.length > 0) {
      const telemetries = await Telemetry.findAll({
        where: { device_id: { [Op.in]: deviceIds } },
        order: [['timestamp', 'DESC']],
        limit: 1000,
        raw: true
      }).catch(() => []);

      for (const t of telemetries) {
        if (!latestTelemetryMap.has(t.device_id)) {
          latestTelemetryMap.set(t.device_id, t);
        }
      }
    }

    const baseScene = defaultScene3D(asset);
    const savedScene = (asset.metadata && typeof asset.metadata === 'object' && asset.metadata.scene3d)
      ? asset.metadata.scene3d
      : {};
    const scene3d = {
      ...baseScene,
      ...savedScene,
      deviceMounts: savedScene.deviceMounts && typeof savedScene.deviceMounts === 'object' ? savedScene.deviceMounts : {},
      gateways: Array.isArray(savedScene.gateways) ? savedScene.gateways : []
    };

    const pillarCount = Math.max(2, Math.round(Number(scene3d.pillarCount) || 6));

    // Merge manual gateways + auto-detected gateways from devices' real gateway_id
    const gatewayMap = new Map();
    scene3d.gateways.forEach((gw, idx) => {
      if (!gw) return;
      const gwKey = String(gw.gateway_id || gw.id || `gw_${idx + 1}`);
      gatewayMap.set(gwKey.toLowerCase(), {
        id: gw.id || gwKey,
        gateway_id: gw.gateway_id || gw.id || gwKey,
        name: gw.name || `LoRaWAN Gateway ${idx + 1}`,
        x: Number.isFinite(Number(gw.x)) ? Number(gw.x) : 0,
        y: Number.isFinite(Number(gw.y)) ? Number(gw.y) : 6.5,
        z: Number.isFinite(Number(gw.z)) ? Number(gw.z) : -9,
        lat: gw.lat !== undefined && gw.lat !== null ? Number(gw.lat) : null,
        lng: gw.lng !== undefined && gw.lng !== null ? Number(gw.lng) : null,
        rangeM: Number(gw.rangeM) > 0 ? Number(gw.rangeM) : 120,
        connectedDeviceIds: Array.isArray(gw.connectedDeviceIds) ? gw.connectedDeviceIds : [],
        autoDetected: Boolean(gw.autoDetected)
      });
    });

    // Also load real GATEWAY-type devices registered in the Devices table
    const gwWhere = { device_type: 'GATEWAY' };
    if (asset.org_id) gwWhere.org_id = asset.org_id;
    const dbGateways = await Device.findAll({ where: gwWhere, raw: true }).catch(() => []);
    dbGateways.forEach((dgw, idx) => {
      const gwKey = String(dgw.gateway_id || dgw.dev_eui || dgw.id);
      if (!gatewayMap.has(gwKey.toLowerCase())) {
        gatewayMap.set(gwKey.toLowerCase(), {
          id: dgw.id,
          gateway_id: gwKey,
          name: dgw.name || `Gateway ${gwKey.slice(-6).toUpperCase()}`,
          x: (idx - Math.floor(dbGateways.length / 2)) * 12,
          y: Math.max(7.5, Number(scene3d.heightM || 5) + 3),
          z: -12 - idx * 3,
          lat: dgw.lat !== null ? Number(dgw.lat) : null,
          lng: dgw.lng !== null ? Number(dgw.lng) : null,
          rangeM: Number(dgw.gateway_range_m) > 0 ? Number(dgw.gateway_range_m) : 150,
          region: dgw.gateway_region || null,
          backhaul: dgw.gateway_backhaul || null,
          antennaGainDbi: dgw.gateway_antenna_gain_dbi ?? null,
          status: dgw.status || 'ONLINE',
          connectedDeviceIds: [],
          fromDeviceRegistry: true,
          autoDetected: false
        });
      }
    });

    // Enrich attached devices with latest telemetry, pillar mount, and gateway link
    const devices = rawDevices.filter(d => (d.device_type || 'SENSOR') !== 'GATEWAY').map((dev, idx) => {
      const plain = dev.toJSON ? dev.toJSON() : dev;
      const lt = latestTelemetryMap.get(plain.id) || null;
      const ltRaw = (lt && lt.raw_payload && typeof lt.raw_payload === 'object') ? lt.raw_payload : {};
      const storedMount = scene3d.deviceMounts[plain.id] || {};
      const pct = plain.asset_position_pct !== null && plain.asset_position_pct !== undefined
        ? Number(plain.asset_position_pct)
        : (rawDevices.length > 1 ? Math.round((idx / (rawDevices.length - 1)) * 100) : 50);
      const inferredPillar = Math.max(0, Math.min(pillarCount - 1, Math.round((pct / 100) * (pillarCount - 1))));
      const pillarIndex = storedMount.pillarIndex !== undefined && storedMount.pillarIndex !== null
        ? Math.max(0, Math.min(pillarCount - 1, Number(storedMount.pillarIndex)))
        : inferredPillar;
      const heightM = storedMount.heightM !== undefined && storedMount.heightM !== null
        ? Number(storedMount.heightM)
        : Number(scene3d.heightM || 4.5) * 0.65;
      const sideOffsetM = storedMount.sideOffsetM !== undefined && storedMount.sideOffsetM !== null
        ? Number(storedMount.sideOffsetM)
        : 0.28;

      const realGatewayId = plain.parent_gateway_id || plain.gateway_id || lt?.gateway_id || ltRaw.gateway_id || storedMount.gatewayId || null;

      // Auto-register real gateway if not yet present in scene3d.gateways
      let linkedGatewayKey = null;
      if (realGatewayId) {
        const key = String(realGatewayId).toLowerCase();
        if (!gatewayMap.has(key)) {
          const autoIdx = gatewayMap.size;
          gatewayMap.set(key, {
            id: realGatewayId,
            gateway_id: realGatewayId,
            name: `Gateway ${String(realGatewayId).slice(-6).toUpperCase()}`,
            x: (autoIdx - 0) * 14,
            y: Math.max(7, Number(scene3d.heightM || 4.5) + 3),
            z: -10 - (autoIdx * 4),
            lat: null,
            lng: null,
            rangeM: 150,
            connectedDeviceIds: [],
            autoDetected: true
          });
        }
        const gwEntry = gatewayMap.get(key);
        if (!gwEntry.connectedDeviceIds.includes(plain.id)) {
          gwEntry.connectedDeviceIds.push(plain.id);
        }
        linkedGatewayKey = gwEntry.gateway_id;
      } else {
        // Check if manually listed in any gateway's connectedDeviceIds
        for (const gwEntry of gatewayMap.values()) {
          if (gwEntry.connectedDeviceIds.includes(plain.id)) {
            linkedGatewayKey = gwEntry.gateway_id;
            break;
          }
        }
      }

      return {
        ...plain,
        _id: plain.id,
        battery: plain.battery ?? lt?.battery ?? ltRaw.battery_v ?? null,
        battery_mv: plain.battery_mv ?? lt?.battery_mv ?? ltRaw.battery_mv ?? null,
        csq: plain.csq ?? lt?.csq ?? null,
        rssi: plain.rssi ?? lt?.rssi ?? ltRaw.rssi ?? null,
        snr: plain.snr ?? lt?.snr ?? ltRaw.snr ?? null,
        f_port: plain.f_port ?? lt?.f_port ?? ltRaw.f_port ?? null,
        f_cnt: plain.f_cnt ?? lt?.f_cnt ?? ltRaw.f_cnt ?? null,
        frequency: plain.frequency ?? lt?.frequency ?? ltRaw.frequency ?? null,
        spreading_factor: plain.spreading_factor ?? lt?.spreading_factor ?? ltRaw.spreading_factor ?? null,
        bandwidth: plain.bandwidth ?? lt?.bandwidth ?? ltRaw.bandwidth ?? null,
        dr: plain.dr ?? lt?.dr ?? ltRaw.dr ?? null,
        gateway_id: realGatewayId,
        dev_addr: plain.dev_addr ?? lt?.dev_addr ?? ltRaw.dev_addr ?? null,
        x_g: plain.x_g ?? lt?.x_g ?? ltRaw.x_g ?? null,
        y_g: plain.y_g ?? lt?.y_g ?? ltRaw.y_g ?? null,
        z_g: plain.z_g ?? lt?.z_g ?? ltRaw.z_g ?? null,
        roll_deg: plain.roll_deg ?? lt?.roll_deg ?? ltRaw.roll_deg ?? null,
        pitch_deg: plain.pitch_deg ?? lt?.pitch_deg ?? ltRaw.pitch_deg ?? null,
        dropped_packets: plain.dropped_packets ?? lt?.dropped_packets ?? ltRaw.dropped_packets ?? null,
        lastPacketType: plain.last_packet_type ?? lt?.packet_type ?? lt?.event_type ?? null,
        lastSequence: plain.last_sequence ?? lt?.sequence ?? null,
        peak_g: lt?.peak_g ?? ltRaw.peak_g ?? null,
        energy_g2: lt?.energy_g2 ?? ltRaw.energy_g2 ?? null,
        lastSeen: plain.last_seen ?? lt?.timestamp ?? null,
        latestTelemetry: lt || null,
        mount: {
          pillarIndex,
          heightM,
          sideOffsetM,
          positionPct: pct
        },
        connectedGatewayId: linkedGatewayKey,
        hasGateway: Boolean(linkedGatewayKey)
      };
    });

    const gateways = Array.from(gatewayMap.values());
    const unlinkedDevices = devices.filter(d => !d.hasGateway);

    return res.json({
      success: true,
      asset,
      scene3d: {
        ...scene3d,
        gateways
      },
      devices,
      gateways,
      unlinkedDevices
    });
  } catch (error) {
    next(error);
  }
};

// PUT /api/assets/:id/scene3d
const saveAssetScene3D = async (req, res, next) => {
  try {
    const asset = await Asset.findByPk(req.params.id);
    if (!asset) {
      return res.status(404).json({ success: false, message: 'Asset not found.' });
    }

    const incoming = req.body || {};
    const existingMeta = (asset.metadata && typeof asset.metadata === 'object') ? asset.metadata : {};
    const existingScene = existingMeta.scene3d && typeof existingMeta.scene3d === 'object' ? existingMeta.scene3d : defaultScene3D(asset);

    const nextScene = {
      ...existingScene,
      ...incoming,
      lengthM: incoming.lengthM !== undefined ? (Number(incoming.lengthM) || 30) : existingScene.lengthM,
      heightM: incoming.heightM !== undefined ? (Number(incoming.heightM) || 5.0) : existingScene.heightM,
      pillarCount: incoming.pillarCount !== undefined ? Math.max(2, Math.min(40, Math.round(Number(incoming.pillarCount) || 4))) : existingScene.pillarCount,
      slopeAngleDeg: incoming.slopeAngleDeg !== undefined ? (Number(incoming.slopeAngleDeg) || 0) : existingScene.slopeAngleDeg,
      wireRows: incoming.wireRows !== undefined ? Math.max(1, Math.min(12, Math.round(Number(incoming.wireRows) || 4))) : existingScene.wireRows,
      terrainDepthM: incoming.terrainDepthM !== undefined ? (Number(incoming.terrainDepthM) || 22) : existingScene.terrainDepthM,
      deviceMounts: incoming.deviceMounts !== undefined ? incoming.deviceMounts : (existingScene.deviceMounts || {}),
      gateways: Array.isArray(incoming.gateways) ? incoming.gateways : (existingScene.gateways || [])
    };
    delete nextScene.syncSpecifications;

    asset.metadata = {
      ...existingMeta,
      scene3d: nextScene
    };
    asset.changed('metadata', true);

    // Optionally sync specs length/height/type if provided
    if (incoming.syncSpecifications) {
      asset.specifications = {
        ...(asset.specifications || {}),
        lengthM: nextScene.lengthM,
        heightM: nextScene.heightM,
        pillarCount: nextScene.pillarCount,
        slopeAngleDeg: nextScene.slopeAngleDeg,
        wireRows: nextScene.wireRows
      };
      asset.changed('specifications', true);
    }

    await asset.save();

    // Sync device asset_position_pct & optional gateway_id from deviceMounts
    const pillarCount = Math.max(2, nextScene.pillarCount || 6);
    const mounts = nextScene.deviceMounts || {};
    for (const [deviceId, mount] of Object.entries(mounts)) {
      if (!mount || typeof mount !== 'object') continue;
      const dev = await Device.findByPk(deviceId);
      if (!dev) continue;
      if (mount.pillarIndex !== undefined && mount.pillarIndex !== null) {
        const idx = Math.max(0, Math.min(pillarCount - 1, Number(mount.pillarIndex)));
        const pct = Math.round((idx / (pillarCount - 1)) * 100);
        dev.asset_position_pct = pct;
        if (Array.isArray(asset.coordinates) && asset.coordinates.length >= 2) {
          const pt = pointAlongPath(asset.coordinates, pct);
          if (pt) {
            dev.lat = pt.lat;
            dev.lng = pt.lng;
          }
        }
      }
      if (mount.gatewayId !== undefined) {
        dev.gateway_id = mount.gatewayId ? String(mount.gatewayId).trim() : null;
      }
      await dev.save().catch(() => null);
    }

    return res.json({
      success: true,
      message: '3D scene configuration saved successfully',
      scene3d: nextScene
    });
  } catch (error) {
    next(error);
  }
};

// POST /api/assets/:id/images — Upload one or more images for an asset
const uploadAssetImages = async (req, res, next) => {
  try {
    const asset = await Asset.findByPk(req.params.id);
    if (!asset) {
      return res.status(404).json({ success: false, message: 'Asset not found.' });
    }

    const incoming = Array.isArray(req.body?.images)
      ? req.body.images
      : (req.body?.image || req.body?.dataUrl ? [{ dataUrl: req.body.image || req.body.dataUrl, caption: req.body.caption }] : []);

    if (incoming.length === 0) {
      return res.status(400).json({ success: false, message: 'No images provided. Send { images: [{ dataUrl, caption }] }.' });
    }
    if (incoming.length > 20) {
      return res.status(400).json({ success: false, message: 'Maximum 20 images can be uploaded at once.' });
    }

    const added = [];
    for (const item of incoming) {
      const dataUrl = typeof item === 'string' ? item : (item?.dataUrl || item?.data || item?.url);
      const caption = typeof item === 'object' ? (item?.caption || '') : '';
      const saved = saveAssetImageFile(asset.id, dataUrl, caption);
      if (saved) added.push(saved);
    }

    if (added.length === 0) {
      return res.status(400).json({ success: false, message: 'No valid images found (JPG, PNG, WEBP, or GIF).' });
    }

    const existingMeta = asset.metadata && typeof asset.metadata === 'object' ? asset.metadata : {};
    const existingImages = Array.isArray(existingMeta.images) ? existingMeta.images : [];
    const nextImages = [...existingImages, ...added];

    asset.metadata = {
      ...existingMeta,
      images: nextImages
    };
    await asset.save();

    return res.status(201).json({
      success: true,
      message: `${added.length} image(s) uploaded successfully.`,
      added,
      images: nextImages
    });
  } catch (error) {
    if (error.message && /Unsupported image format|Image size must/.test(error.message)) {
      return res.status(400).json({ success: false, message: error.message });
    }
    return next(error);
  }
};

// DELETE /api/assets/:id/images/:imageId — Remove an image from an asset
const deleteAssetImage = async (req, res, next) => {
  try {
    const asset = await Asset.findByPk(req.params.id);
    if (!asset) {
      return res.status(404).json({ success: false, message: 'Asset not found.' });
    }

    const existingMeta = asset.metadata && typeof asset.metadata === 'object' ? asset.metadata : {};
    const existingImages = Array.isArray(existingMeta.images) ? existingMeta.images : [];
    const target = existingImages.find(img => img && img.id === req.params.imageId);
    if (!target) {
      return res.status(404).json({ success: false, message: 'Image not found on this asset.' });
    }

    const nextImages = existingImages.filter(img => img && img.id !== req.params.imageId);
    asset.metadata = {
      ...existingMeta,
      images: nextImages
    };
    await asset.save();

    // Remove disk file safely (ignore if external URL or already gone)
    if (target.url && String(target.url).startsWith('/uploads/assets/')) {
      const safeName = path.basename(String(target.url));
      const fullPath = path.join(ASSET_UPLOAD_DIR, safeName);
      if (fs.existsSync(fullPath)) {
        try { fs.unlinkSync(fullPath); } catch (_) {}
      }
    }

    return res.json({
      success: true,
      message: 'Image removed successfully.',
      images: nextImages
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  getInventory,
  getAssetById,
  createAsset,
  updateAsset,
  deleteAsset,
  getAvailableDevices,
  attachDevice,
  detachDevice,
  getDeviceAsset,
  getAssetAnalysis,
  getAssetScene3D,
  saveAssetScene3D,
  uploadAssetImages,
  deleteAssetImage
};
