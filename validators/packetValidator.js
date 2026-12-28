const Joi = require('joi');

const decodePacketSchema = Joi.object({
  payload: Joi.alternatives().try(Joi.string(), Joi.object()).optional(),
  base64Payload: Joi.string().optional(),
  base64_payload: Joi.string().optional(),
  data: Joi.string().optional(),
  frm_payload: Joi.string().optional(),
  device_id: Joi.string().max(64).optional(),
  deviceId: Joi.string().max(64).optional(),
  uid: Joi.string().max(64).optional(),
  dev_eui: Joi.string().max(64).optional(),
  devEUI: Joi.string().max(64).optional(),
  devEui: Joi.string().max(64).optional(),
  source: Joi.string().valid('API', 'LORAWAN', 'HTTP', 'MQTT').insensitive().optional(),
  f_port: Joi.number().integer().optional(),
  fPort: Joi.number().integer().optional(),
  rssi: Joi.number().optional(),
  snr: Joi.number().optional(),
  received_at: Joi.date().iso().optional(),
  receivedAt: Joi.date().iso().optional(),
  sync_telemetry: Joi.boolean().optional(),
  uplink_message: Joi.object().optional(),
  deviceInfo: Joi.object().optional(),
  end_device_ids: Joi.object().optional(),
  rxInfo: Joi.array().optional()
}).unknown(true);

const queryPacketsSchema = Joi.object({
  device_id: Joi.string().max(64).optional(),
  packet_type: Joi.string()
    .valid('IMPACT', 'MOTION', 'OTHER_EVENT', 'PERIODIC_12H', 'BOOT_STATUS')
    .insensitive()
    .optional(),
  source: Joi.string().valid('API', 'LORAWAN', 'HTTP', 'MQTT').insensitive().optional(),
  sequence: Joi.number().integer().min(0).max(65535).optional(),
  fifo_full: Joi.boolean().optional(),
  sensor_error: Joi.boolean().optional(),
  sensor_clipped: Joi.boolean().optional(),
  reference_or_angle_invalid: Joi.boolean().optional(),
  auto_sleep_enabled: Joi.boolean().optional(),
  sensor_asleep: Joi.boolean().optional(),
  tilt_unstable: Joi.boolean().optional(),
  extended_window: Joi.boolean().optional(),
  startDate: Joi.date().iso().optional(),
  endDate: Joi.date().iso().optional(),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(200).default(50)
});

module.exports = {
  decodePacketSchema,
  queryPacketsSchema
};
