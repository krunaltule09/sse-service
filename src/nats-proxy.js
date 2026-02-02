const WebSocket = require('ws');
const { v4: uuidv4 } = require('uuid');
const winston = require('winston');

/**
 * NATS Proxy - Manages WebSocket connection to NATS and broadcasts to clients
 */
class NATSProxy {
  constructor() {
    this.natsWsUrl = process.env.NATS_WEBSOCKET_URL || 'wss://experiencecenter.ey.com/nats/websocket';
    this.username = process.env.NATS_AUTH_USERNAME || 'admin';
    this.password = process.env.NATS_AUTH_PASSWORD || 'Pa55w0rd';
    this.clients = new Map();
    this.natsConnection = null;
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = 10;
    this.reconnectTimeout = null;
    this.isConnecting = false;
    
    this.logger = winston.createLogger({
      level: 'info',
      format: winston.format.combine(
        winston.format.timestamp(),
        winston.format.json()
      ),
      transports: [
        new winston.transports.Console({
          format: winston.format.combine(
            winston.format.colorize(),
            winston.format.simple()
          )
        })
      ]
    });
    
    this.logger.info('NATS Proxy initialized', { natsWsUrl: this.natsWsUrl });
  }

  /**
   * Initialize NATS WebSocket connection
   */
  async connect() {
    if (this.isConnecting) {
      this.logger.warn('Connection already in progress');
      return;
    }
    
    this.isConnecting = true;
    
    return new Promise((resolve, reject) => {
      try {
        this.logger.info('Connecting to NATS WebSocket', { url: this.natsWsUrl });
        
        // Create Basic Auth header
        const authHeader = 'Basic ' + Buffer.from(`${this.username}:${this.password}`).toString('base64');
        
        this.natsConnection = new WebSocket(this.natsWsUrl, {
          headers: {
            'Authorization': authHeader
          }
        });
        
        this.natsConnection.on('open', () => {
          this.logger.info('NATS WebSocket connected successfully');
          this.reconnectAttempts = 0;
          this.isConnecting = false;
          
          // Subscribe to navigation subjects
          this.subscribeToSubjects();
          
          // Set up ping interval to keep connection alive
          this.setupPingInterval();
          
          resolve();
        });
        
        this.natsConnection.on('message', (data) => {
          this.handleNATSMessage(data);
        });
        
        this.natsConnection.on('close', () => {
          this.logger.warn('NATS WebSocket closed');
          this.isConnecting = false;
          this.handleReconnect();
        });
        
        this.natsConnection.on('error', (error) => {
          this.logger.error('NATS WebSocket error', { error: error.message });
          this.isConnecting = false;
          
          if (this.reconnectAttempts === 0) {
            reject(error);
          }
        });
        
      } catch (error) {
        this.isConnecting = false;
        reject(error);
      }
    });
  }

  /**
   * Subscribe to NATS subjects
   */
  subscribeToSubjects() {
    const subjects = [
      'cec.navigation.>',  // All navigation events
      'cec.system.>'       // System events
    ];
    
    subjects.forEach(subject => {
      try {
        const subscribeMessage = JSON.stringify({
          action: 'subscribe',
          subject
        });
        
        if (this.natsConnection && this.natsConnection.readyState === WebSocket.OPEN) {
          this.natsConnection.send(subscribeMessage);
          this.logger.info('Subscribed to subject', { subject });
        }
      } catch (error) {
        this.logger.error('Failed to subscribe to subject', { subject, error: error.message });
      }
    });
  }

  /**
   * Set up ping interval to keep connection alive
   */
  setupPingInterval() {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
    }
    
    this.pingInterval = setInterval(() => {
      if (this.natsConnection && this.natsConnection.readyState === WebSocket.OPEN) {
        try {
          this.natsConnection.ping();
        } catch (error) {
          this.logger.error('Failed to send ping', { error: error.message });
        }
      }
    }, 30000); // Every 30 seconds
  }

  /**
   * Handle incoming NATS messages
   */
  handleNATSMessage(data) {
    try {
      const message = JSON.parse(data.toString());
      this.logger.info('Received NATS message', { 
        subject: message.subject,
        title: message.message?.title 
      });
      
      // Broadcast to all connected clients
      this.broadcastToClients(message);
      
    } catch (error) {
      this.logger.error('Failed to parse NATS message', { 
        error: error.message,
        data: data.toString().substring(0, 100) 
      });
    }
  }

  /**
   * Broadcast message to all connected clients
   */
  broadcastToClients(message) {
    const messageString = JSON.stringify(message);
    let successCount = 0;
    let failCount = 0;
    
    this.clients.forEach((client, clientId) => {
      if (client.ws.readyState === WebSocket.OPEN) {
        try {
          client.ws.send(messageString);
          successCount++;
        } catch (error) {
          this.logger.error('Failed to send to client', { 
            clientId, 
            error: error.message 
          });
          failCount++;
        }
      }
    });
    
    if (successCount > 0 || failCount > 0) {
      this.logger.info('Broadcast complete', { 
        successCount, 
        failCount, 
        totalClients: this.clients.size 
      });
    }
  }

  /**
   * Handle client connection
   */
  handleClientConnection(ws, req) {
    const clientId = uuidv4();
    
    this.clients.set(clientId, {
      ws,
      connectedAt: new Date(),
      ip: req.socket.remoteAddress
    });
    
    this.logger.info('Client connected', { 
      clientId, 
      totalClients: this.clients.size,
      ip: req.socket.remoteAddress
    });
    
    // Send connection confirmation
    try {
      ws.send(JSON.stringify({
        type: 'connection',
        clientId,
        timestamp: new Date().toISOString(),
        natsConnected: this.natsConnection?.readyState === WebSocket.OPEN
      }));
    } catch (error) {
      this.logger.error('Failed to send connection confirmation', { 
        clientId, 
        error: error.message 
      });
    }
    
    // Handle client messages
    ws.on('message', (data) => {
      this.handleClientMessage(clientId, data);
    });
    
    // Handle client disconnect
    ws.on('close', () => {
      this.clients.delete(clientId);
      this.logger.info('Client disconnected', { 
        clientId, 
        totalClients: this.clients.size 
      });
    });
    
    ws.on('error', (error) => {
      this.logger.error('Client WebSocket error', { 
        clientId, 
        error: error.message 
      });
    });
  }

  /**
   * Handle messages from clients
   */
  handleClientMessage(clientId, data) {
    try {
      const message = JSON.parse(data.toString());
      this.logger.info('Client message received', { 
        clientId, 
        type: message.type 
      });
      
      // Handle different message types
      if (message.type === 'ping') {
        const client = this.clients.get(clientId);
        if (client && client.ws.readyState === WebSocket.OPEN) {
          client.ws.send(JSON.stringify({ 
            type: 'pong', 
            timestamp: new Date().toISOString() 
          }));
        }
      }
      
    } catch (error) {
      this.logger.error('Failed to parse client message', { 
        clientId, 
        error: error.message 
      });
    }
  }

  /**
   * Handle reconnection to NATS
   */
  handleReconnect() {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
    }
    
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      this.logger.error('Max reconnect attempts reached', { 
        attempts: this.reconnectAttempts 
      });
      return;
    }
    
    this.reconnectAttempts++;
    const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 30000);
    
    this.logger.info('Scheduling reconnection to NATS', { 
      attempt: this.reconnectAttempts, 
      delay 
    });
    
    this.reconnectTimeout = setTimeout(() => {
      this.connect().catch(err => {
        this.logger.error('Reconnection failed', { error: err.message });
      });
    }, delay);
  }

  /**
   * Get proxy statistics
   */
  getStats() {
    return {
      connectedClients: this.clients.size,
      natsConnected: this.natsConnection?.readyState === WebSocket.OPEN,
      reconnectAttempts: this.reconnectAttempts,
      timestamp: new Date().toISOString()
    };
  }

  /**
   * Cleanup resources
   */
  cleanup() {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
    }
    
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
    }
    
    if (this.natsConnection) {
      this.natsConnection.close();
    }
    
    this.clients.forEach((client) => {
      client.ws.close();
    });
    
    this.clients.clear();
  }
}

module.exports = NATSProxy;
