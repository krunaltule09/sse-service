require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const WebSocket = require('ws');
const http = require('http');

const NATSPublisher = require('./nats-publisher');
const NATSProxy = require('./nats-proxy');

// Initialize Express app
const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 3001;

// Initialize NATS components
const natsPublisher = new NATSPublisher();
const natsProxy = new NATSProxy();

// Global middleware to handle CORS preflight requests
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.header('Access-Control-Max-Age', '86400');
  
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  
  next();
});

// Middleware
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: false
}));

app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true
}));

app.use(express.json());
app.use(morgan('dev'));

// Health check endpoint
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'nats-service',
    timestamp: new Date().toISOString()
  });
});

// NATS publish endpoint
app.post('/api/nats/publish', async (req, res) => {
  try {
    const { action, targetAppId, route, data } = req.body;
    
    if (!action || !targetAppId) {
      return res.status(400).json({
        error: 'Missing required fields: action, targetAppId'
      });
    }
    
    const event = { 
      action, 
      targetAppId, 
      route, 
      data: data || {} 
    };
    
    // Publish to NATS server
    const result = await natsPublisher.publish(event);
    
    // Also broadcast to our local WebSocket clients
    const subject = natsPublisher.buildSubject(data.sourceAppId || 'unknown', targetAppId, action);
    const broadcastMessage = {
      message: {
        title: `${action} - ${route || 'N/A'}`,
        body: {
          action,
          targetAppId,
          route,
          ...data,
          timestamp: new Date().toISOString()
        }
      },
      subject,
      timestamp: new Date().toISOString()
    };
    
    natsProxy.broadcastToClients(broadcastMessage);
    
    res.status(200).json({
      success: true,
      message: 'Event published to NATS and broadcasted to clients',
      result
    });
    
  } catch (error) {
    console.error('Publish error:', error);
    res.status(500).json({
      error: 'Failed to publish event',
      message: error.message
    });
  }
});

// Legacy navigation endpoint (backward compatibility)
app.post('/api/navigation', async (req, res) => {
  try {
    const { action, targetAppId, route, data } = req.body;
    
    if (!action || !targetAppId) {
      return res.status(400).json({
        error: 'Missing required fields: action, targetAppId'
      });
    }
    
    // Forward to NATS
    const event = { 
      action, 
      targetAppId, 
      route, 
      data: data || {} 
    };
    
    const result = await natsPublisher.publish(event);
    
    // Also broadcast to our local WebSocket clients
    const subject = natsPublisher.buildSubject(data.sourceAppId || 'unknown', targetAppId, action);
    const broadcastMessage = {
      message: {
        title: `${action} - ${route || 'N/A'}`,
        body: {
          action,
          targetAppId,
          route,
          ...data,
          timestamp: new Date().toISOString()
        }
      },
      subject,
      timestamp: new Date().toISOString()
    };
    
    natsProxy.broadcastToClients(broadcastMessage);
    
    res.status(200).json({
      success: true,
      message: 'Event published to NATS and broadcasted to clients (legacy endpoint)',
      result
    });
    
  } catch (error) {
    console.error('Publish error:', error);
    res.status(500).json({
      error: 'Failed to publish event',
      message: error.message
    });
  }
});

// Progress endpoint for scanning sync
app.post('/api/progress', async (req, res) => {
  try {
    const { pageId, progress, status, metadata } = req.body;
    
    if (pageId === undefined || progress === undefined) {
      return res.status(400).json({
        error: 'Missing required fields: pageId, progress'
      });
    }
    
    // Build progress event
    const event = {
      action: 'PROGRESS_UPDATE',
      targetAppId: 'operate-experience',
      route: null,
      data: {
        sourceAppId: 'connected-commerce',
        pageId,
        progress,
        status: status || 'scanning',
        metadata: metadata || {},
        timestamp: new Date().toISOString()
      }
    };
    
    // Publish to NATS
    const result = await natsPublisher.publish(event);
    
    // Also broadcast to WebSocket clients
    const broadcastMessage = {
      message: {
        title: `PROGRESS_UPDATE - ${pageId}`,
        body: {
          type: 'progress',
          action: 'PROGRESS_UPDATE',
          targetAppId: 'operate-experience',
          sourceAppId: 'connected-commerce',
          pageId,
          progress,
          status: status || 'scanning',
          metadata: metadata || {},
          timestamp: new Date().toISOString()
        }
      },
      subject: `cc.operate-experience.PROGRESS_UPDATE`,
      timestamp: new Date().toISOString()
    };
    
    natsProxy.broadcastToClients(broadcastMessage);
    
    res.status(200).json({
      success: true,
      message: 'Progress event published',
      event: broadcastMessage.message.body
    });
    
  } catch (error) {
    console.error('Progress publish error:', error);
    res.status(500).json({
      error: 'Failed to publish progress event',
      message: error.message
    });
  }
});

// NATS health check
app.get('/api/nats/health', async (req, res) => {
  try {
    const publisherHealth = await natsPublisher.healthCheck();
    const proxyStats = natsProxy.getStats();
    
    res.status(200).json({
      publisher: publisherHealth,
      proxy: proxyStats,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({
      error: 'Health check failed',
      message: error.message
    });
  }
});

// WebSocket server for client subscriptions
const wss = new WebSocket.Server({ 
  server, 
  path: '/api/nats/subscribe' 
});

wss.on('connection', (ws, req) => {
  natsProxy.handleClientConnection(ws, req);
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully');
  natsProxy.cleanup();
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('SIGINT received, shutting down gracefully');
  natsProxy.cleanup();
  server.close(() => {
    console.log('Server closed');
    process.exit(0);
  });
});

// Initialize NATS connection and start server
async function start() {
  try {
    console.log('========================================');
    console.log('Starting NATS Service...');
    console.log('========================================');
    
    console.log('Connecting to NATS...');
    await natsProxy.connect();
    console.log('✓ NATS connection established');
    
    server.listen(PORT, () => {
      console.log('========================================');
      console.log(`✓ NATS Service running on port ${PORT}`);
      console.log(`✓ HTTP API: http://localhost:${PORT}`);
      console.log(`✓ WebSocket: ws://localhost:${PORT}/api/nats/subscribe`);
      console.log('========================================');
      console.log('Endpoints:');
      console.log(`  POST   /api/nats/publish`);
      console.log(`  POST   /api/navigation (legacy)`);
      console.log(`  GET    /api/nats/health`);
      console.log(`  GET    /health`);
      console.log(`  WS     /api/nats/subscribe`);
      console.log('========================================');
    });
  } catch (error) {
    console.error('Failed to start service:', error);
    console.error('Retrying in 5 seconds...');
    
    // Retry connection after 5 seconds
    setTimeout(() => {
      start();
    }, 5000);
  }
}

start();
