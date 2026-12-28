const { Alert, AlertRule, Device } = require('../db/models');
const { broadcast } = require('../websocket/wsServer');
const { dispatchNotification } = require('./notificationService');

/**
 * Check if an alert rule applies to a specific device
 */
const ruleAppliesToDevice = (rule, device) => {
  // If rule has an organization filter and it doesn't match device org
  if (rule.org_id && device.org_id && rule.org_id !== device.org_id) {
    return false;
  }

  // Check device_ids array (multiple devices)
  const deviceIds = Array.isArray(rule.device_ids) ? rule.device_ids.filter(Boolean) : [];
  if (deviceIds.length > 0) {
    return deviceIds.includes(device.id);
  }

  // Check single device_id
  if (rule.device_id) {
    return rule.device_id === device.id;
  }

  // If no device specified, applies to all devices
  return true;
};

/**
 * Evaluate structured conditions against telemetry payload
 * Supports conditionLogic: 'ALL' (AND - every condition must match) or 'ANY' (OR - at least one condition matches)
 */
const evaluateConditions = (conditions, telemetry, conditionLogic = 'ALL') => {
  if (!Array.isArray(conditions) || conditions.length === 0) return true;

  const validConditions = conditions.filter(c => c && c.field && c.operator && c.value !== undefined && c.value !== null && c.value !== '');
  if (validConditions.length === 0) return true;

  const checkSingle = cond => {
    const field = cond.field;
    const op = cond.operator;
    const targetVal = parseFloat(cond.value);
    if (isNaN(targetVal)) return true;

    const rp = (telemetry.raw_payload && typeof telemetry.raw_payload === 'object') ? telemetry.raw_payload : {};
    let actualVal = null;
    if (field === 'peak_g') actualVal = parseFloat(telemetry.peak_g ?? telemetry.peakG ?? rp.peak_g);
    else if (field === 'duration_ms') actualVal = parseFloat(telemetry.duration_ms ?? telemetry.durationMs ?? telemetry.motion_duration_ms ?? rp.motion_duration_ms);
    else if (field === 'motion_duration_ms') actualVal = parseFloat(telemetry.motion_duration_ms ?? rp.motion_duration_ms ?? telemetry.duration_ms);
    else if (field === 'peaks') actualVal = parseFloat(telemetry.peaks ?? telemetry.peak_crossings ?? rp.peak_crossings);
    else if (field === 'peak_crossings') actualVal = parseFloat(telemetry.peak_crossings ?? rp.peak_crossings ?? telemetry.peaks);
    else if (field === 'energy_g2') actualVal = parseFloat(telemetry.energy_g2 ?? telemetry.energyG2 ?? rp.energy_g2);
    else if (field === 'battery') actualVal = parseFloat(telemetry.battery ?? telemetry.voltage ?? rp.battery);
    else if (field === 'csq') actualVal = parseFloat(telemetry.csq ?? telemetry.signal);
    else if (field === 'mean_g') actualVal = parseFloat(telemetry.mean_g ?? telemetry.meanG ?? rp.mean_g);
    else if (field === 'x_g') actualVal = parseFloat(telemetry.x_g ?? rp.x_g);
    else if (field === 'y_g') actualVal = parseFloat(telemetry.y_g ?? rp.y_g);
    else if (field === 'z_g') actualVal = parseFloat(telemetry.z_g ?? rp.z_g);
    else if (field === 'roll_deg') actualVal = parseFloat(telemetry.roll_deg ?? rp.roll_deg);
    else if (field === 'pitch_deg') actualVal = parseFloat(telemetry.pitch_deg ?? rp.pitch_deg);
    else if (field === 'sample_count') actualVal = parseFloat(telemetry.sample_count ?? rp.sample_count);
    else if (field === 'event_count') actualVal = parseFloat(telemetry.event_count ?? rp.event_count);
    else if (field === 'valid_captures') actualVal = parseFloat(telemetry.valid_captures ?? rp.valid_captures);
    else if (field === 'invalid_captures') actualVal = parseFloat(telemetry.invalid_captures ?? rp.invalid_captures);
    else if (field === 'dropped_packets') actualVal = parseFloat(telemetry.dropped_packets ?? rp.dropped_packets);
    else if (field === 'rssi') actualVal = parseFloat(telemetry.rssi ?? rp.rssi);
    else if (field === 'snr') actualVal = parseFloat(telemetry.snr ?? rp.snr);
    else if (field === 'f_port') actualVal = parseFloat(telemetry.f_port ?? rp.f_port);
    else if (field === 'sequence') actualVal = parseFloat(telemetry.sequence ?? rp.sequence);
    else if (field === 'load_kn') actualVal = parseFloat(telemetry.load_kn ?? telemetry.loadKn ?? rp.load_kn);
    else if (field === 'loadCapacityPct') actualVal = parseFloat(telemetry.loadCapacityPct ?? rp.loadCapacityPct);
    else actualVal = parseFloat(telemetry[field] ?? rp[field]);

    if (actualVal === null || isNaN(actualVal)) return false;

    switch (op) {
      case '>': return actualVal > targetVal;
      case '>=': return actualVal >= targetVal;
      case '<': return actualVal < targetVal;
      case '<=': return actualVal <= targetVal;
      case '==': return actualVal === targetVal;
      case '!=': return actualVal !== targetVal;
      default: return actualVal >= targetVal;
    }
  };

  const logic = String(conditionLogic || 'ALL').toUpperCase();
  if (logic === 'ANY' || logic === 'OR') {
    return validConditions.some(checkSingle);
  }
  return validConditions.every(checkSingle);
};

/**
 * Evaluate telemetry packet against device thresholds and safety rules
 */
const evaluateTelemetryAlerts = async (telemetry, device) => {
  try {
    if (!device) {
      device = await Device.findByPk(telemetry.device_id);
    }
    if (!device) return [];

    const generatedAlerts = [];
    const eventTypeStr = String(telemetry.packet_type || telemetry.event_type || '').toUpperCase();
    const isStatusPacket = eventTypeStr === 'PERIODIC_12H' || eventTypeStr === 'BOOT_STATUS' || eventTypeStr === 'HEARTBEAT';
    const peakGVal = telemetry.peak_g !== null && telemetry.peak_g !== undefined ? Number(telemetry.peak_g) : null;

    // Check device threshold bounds (skip status/heartbeat packets unless explicitly high peak)
    const isRockfall = (!isStatusPacket && peakGVal !== null && peakGVal >= (device.rock_peak_g || 1.50)) || eventTypeStr.includes('ROCK');
    const isHumanActivity = (!isStatusPacket && peakGVal !== null && peakGVal >= (device.human_peak_max_g || 1.60)) || eventTypeStr.includes('HUMAN');

    // Retrieve all active safety rules in database
    const activeRules = await AlertRule.findAll({
      where: { enabled: true }
    });

    // Collect matching rules for this device
    const matchingDeviceRules = activeRules.filter(rule => ruleAppliesToDevice(rule, device));

    // Aggregate all recipient emails configured for rules targeting this device
    const ruleEmailsSet = new Set();
    matchingDeviceRules.forEach(rule => {
      const emails = Array.isArray(rule.recipient_emails) ? rule.recipient_emails : [];
      emails.forEach(e => {
        const clean = String(e || '').trim();
        if (clean) ruleEmailsSet.add(clean);
      });
    });
    const deviceAlertEmails = Array.from(ruleEmailsSet);

    // 1. Device Threshold Rockfall / Human Impact Alert
    if (isRockfall || isHumanActivity) {
      const severity = isRockfall ? 'CRITICAL' : 'WARNING';
      const alertId = `alt_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
      const message = `Impact event detected on device ${device.name || device.id}. Peak force: ${peakGVal ?? 'N/A'} G, Duration: ${telemetry.duration_ms ?? telemetry.motion_duration_ms ?? 'N/A'} ms.`;

      const alert = await Alert.create({
        id: alertId,
        device_id: device.id,
        org_id: device.org_id,
        severity,
        event_type: telemetry.event_type || (isRockfall ? 'ROCKFALL' : 'HUMAN'),
        message,
        trigger_data: {
          peak_g: telemetry.peak_g,
          duration_ms: telemetry.duration_ms ?? telemetry.motion_duration_ms ?? null,
          energy_g2: telemetry.energy_g2 ?? null,
          battery: telemetry.battery ?? null,
          csq: telemetry.csq ?? null,
          rssi: telemetry.rssi ?? null,
          snr: telemetry.snr ?? null,
          x_g: telemetry.x_g ?? null,
          y_g: telemetry.y_g ?? null,
          z_g: telemetry.z_g ?? null,
          roll_deg: telemetry.roll_deg ?? null,
          pitch_deg: telemetry.pitch_deg ?? null,
          dropped_packets: telemetry.dropped_packets ?? null,
          sequence: telemetry.sequence ?? null,
          source: telemetry.source
        },
        status: 'ACTIVE'
      });

      // Update Device status to ALERT
      await device.update({ status: 'ALERT' });

      // Dispatch notifications to all emails configured for this device/rules
      if (deviceAlertEmails.length > 0) {
        await dispatchNotification(alert, 'EMAIL', deviceAlertEmails, {
          device,
          ruleName: 'Automatic Rockfall Impact Threshold'
        });
      } else {
        // Fallback to admin/system notifications
        await dispatchNotification(alert, 'EMAIL', [], {
          device,
          ruleName: 'Automatic Rockfall Impact Threshold'
        });
      }

      // WebSocket broadcast alert
      broadcast({
        type: 'alert_generated',
        event: 'ALERT_TRIGGERED',
        data: alert,
        timestamp: new Date().toISOString()
      });

      generatedAlerts.push(alert);
    }

    // 2. Evaluate Specific Safety Rules
    for (const rule of matchingDeviceRules) {
      // Check event type match if rule restricts event type
      const ruleEvent = String(rule.event_type || '').toUpperCase();
      if (ruleEvent && ruleEvent !== 'ANY' && ruleEvent !== 'ALL') {
        if (!eventTypeStr.includes(ruleEvent) && !ruleEvent.includes(eventTypeStr)) {
          // If not event type match and telemetry is not an impact
          if (ruleEvent === 'ROCKFALL' && !isRockfall) continue;
        }
      }

      // Check rule conditions or min/max peak_g
      let matches = false;
      const conditionLogic = String(rule.condition_logic || rule.conditionLogic || 'ALL').toUpperCase() === 'ANY' ? 'ANY' : 'ALL';

      if (Array.isArray(rule.conditions) && rule.conditions.length > 0) {
        matches = evaluateConditions(rule.conditions, telemetry, conditionLogic);
      } else {
        const peakG = parseFloat(telemetry.peak_g || 0);
        matches = peakG >= (rule.min_peak_g || 1.50) && (!rule.max_peak_g || peakG <= rule.max_peak_g);
      }

      if (matches) {
        const condSummary = Array.isArray(rule.conditions) && rule.conditions.length > 0
          ? rule.conditions.map(c => `${c.field} ${c.operator} ${c.value}`).join(conditionLogic === 'ANY' ? ' OR ' : ' AND ')
          : `Peak >= ${rule.min_peak_g || 1.50} G`;

        const ruleAlertId = `alt_rule_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;
        const ruleAlert = await Alert.create({
          id: ruleAlertId,
          rule_id: rule.id,
          device_id: device.id,
          org_id: device.org_id,
          severity: rule.severity || 'HIGH',
          event_type: rule.event_type || telemetry.event_type || 'ROCKFALL',
          message: `Safety rule '${rule.name}' triggered on ${device.name || device.id}: [${condSummary}] (Peak: ${telemetry.peak_g || 0} G, Dur: ${telemetry.duration_ms || 0} ms).`,
          trigger_data: {
            peak_g: telemetry.peak_g,
            duration_ms: telemetry.duration_ms,
            energy_g2: telemetry.energy_g2,
            battery: telemetry.battery,
            rule_id: rule.id,
            rule_name: rule.name,
            condition_logic: conditionLogic,
            conditions: rule.conditions,
            matched_conditions: condSummary
          },
          status: 'ACTIVE'
        });

        // Dispatch notifications to the rule's specific recipient emails
        const ruleEmails = Array.isArray(rule.recipient_emails) ? rule.recipient_emails.filter(Boolean) : [];
        const actions = Array.isArray(rule.actions) ? rule.actions : ['EMAIL'];

        if (actions.includes('EMAIL')) {
          await dispatchNotification(ruleAlert, 'EMAIL', ruleEmails.length ? ruleEmails : deviceAlertEmails, {
            device,
            ruleName: rule.name
          });
        }

        broadcast({
          type: 'alert_generated',
          event: 'ALERT_RULE_TRIGGERED',
          data: ruleAlert,
          timestamp: new Date().toISOString()
        });

        generatedAlerts.push(ruleAlert);
      }
    }

    return generatedAlerts;
  } catch (error) {
    console.error('[Alert Engine Error]:', error.message);
    return [];
  }
};

module.exports = {
  evaluateTelemetryAlerts,
  ruleAppliesToDevice,
  evaluateConditions
};
