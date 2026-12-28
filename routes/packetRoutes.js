const express = require('express');
const router = express.Router();
const packetController = require('../controllers/packetController');
const validate = require('../middleware/validateMiddleware');
const { authenticate, authorize } = require('../middleware/authMiddleware');
const { decodePacketSchema, queryPacketsSchema } = require('../validators/packetValidator');

// Public decode & ingestion endpoints (supports direct API calls, ChirpStack, and TTN webhooks)
router.post('/decode', validate(decodePacketSchema), packetController.decodeOnly);
router.post('/ingest', validate(decodePacketSchema), packetController.ingestPacket);
router.post('/decode-and-store', validate(decodePacketSchema), packetController.ingestPacket);
router.post('/chirpstack', validate(decodePacketSchema), packetController.handleChirpStackWebhook);
router.post('/chirpstack/webhook', validate(decodePacketSchema), packetController.handleChirpStackWebhook);
router.post('/', validate(decodePacketSchema), packetController.ingestPacket);

// Authenticated read & management endpoints
router.use(authenticate);
router.get('/stats', packetController.getPacketStats);
router.get('/latest/:deviceId', packetController.getLatestPacketByDevice);
router.get('/', validate(queryPacketsSchema, 'query'), packetController.getDecodedPackets);
router.get('/:id', packetController.getDecodedPacketById);
router.delete('/:id', authorize('SUPER_ADMIN', 'ORG_ADMIN'), packetController.deleteDecodedPacket);

module.exports = router;
