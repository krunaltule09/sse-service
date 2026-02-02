# NATS Implementation Guide - Code Examples

## Backend Implementation (nats-service)

### 1. NATS Publisher Module

**File: `src/nats-publisher.js`**

```javascript
const axios = require('axios');
const winston = require('winston');

class NATSPublisher {
  constructor() {
    this.publishUrl = process.env.NATS_PUBLISH_URL || 'https://experiencecenter.ey.com/nats/publish';
    this.username = process.env.NATS_AUTH_USERNAME;
    this.password = process.env.NATS_AUTH_PASSWORD;
    this.subjectPrefix = process.env.NATS_SUBJECT_PREFIX || 'cec.navigation';
    
    // Create Basic Auth header
    this.authHeader = 'Basic ' + Buffer.from(`${this.username}:${this.password}`).toString('base64');
    
    // Configure logger
    this.logger = winston.createLogger({
      level: 'info',
      format: winston.format.json(),
      transports: [new winston.transports.Console()]
    });
  }

  /**
   * Publish a navigation event to NATS
   * @param {Object} event - Navigation event
   * @returns {Promise<Object>} - Response from NATS
   */
  async publish(event) {
    const { action, targetAppId, route, data } = event;
    
    // Build NATS subject
    const subject = this.buildSubject(data.sourceAppId, targetAppId, action);
    
    // Format message for NATS
    const natsMessage = {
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
      target_device: [targetAppId],
      subject
    };
    
    try {
      this.logger.info('Publishing to NATS', { subject, targetAppId });
      
      const response = await axios.post(this.publishUrl, natsMessage, {
        headers: {
          'Content-Type': 'application/json',
          'Authorization': this.authHeader
        },
        timeout: 5000
      });
      
      this.logger.info('NATS publish successful', { subject, status: response.status });
      return { success: true, data: response.data };
      
    } catch (error) {
      this.logger.error('NATS publish failed', {
        subject,
        error: error.message,
        status: error.response?.status
      });
      
      throw new Error(`NATS publish failed: ${error.message}`);
    }
  }

  /**
   * Build NATS subject from components
   */
  buildSubject(sourceAppId, targetAppId, action) {
    const actionSlug = action.toLowerCase().replace(/_/g, '-');
    return `${this.subjectPrefix}.${sourceAppId}.${targetAppId}.${actionSlug}`;
  }

  /**
   * Health check for NATS publisher
   */
  async healthCheck() {
    try {
      // Try to publish a health check message
      const testMessage = {
        message: {
          title: 'Health Check',
          body: { type: 'health-check', timestamp: new Date().toISOString() }
        },
        target_device: ['system'],
        subject: `${this.subjectPrefix}.system.health-check`
      };
      
      await axios.post(this.publishUrl, testMessage, {
        headers: {
          'Content-Type': 'application/json',
          'Authorization': this.authHeader
        },
        timeout: 3000
      });
      
      return { status: 'healthy', timestamp: new Date().toISOString() };
    } catch (error) {
      return {
        status: 'unhealthy',
        error: error.message,
        timestamp: new Date().toISOString()
      };
    }
  }
}

module.exports = NATSPublisher;
```

---

### 2. NATS WebSocket Proxy

**File: `src/nats-proxy.js`**

```javascript
const WebSocket = require('ws');
const { v4: uuidv4 } = require('uuid');
const winston = require('winston');

class NATSProxy {
  constructor() {
    this.natsWsUrl = process.env.NATS_WEBSOCKET_URL || 'wss://experiencecenter.ey.com/nats/websocket';
    this.clients = new Map();
    this.natsConnection = null;
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = 10;
    
    this.logger = winston.createLogger({
      level: 'info',
      format: winston.format.json(),
      transports: [new winston.transports.Console()]
    });
  }

  /**
   * Initialize NATS WebSocket connection
   */
  async connect() {
    return new Promise((resolve, reject) => {
      try {
        this.logger.info('Connecting to NATS WebSocket', { url: this.natsWsUrl });
        
        this.natsConnection = new WebSocket(this.natsWsUrl);
        
        this.natsConnection.on('open', () => {
          this.logger.info('NATS WebSocket connected');
          this.reconnectAttempts = 0;
          
          // Subscribe to navigation subjects
          this.subscribeToSubjects();
          resolve();
        });
        
        this.natsConnection.on('message', (data) => {
          this.handleNATSMessage(data);
        });
        
        this.natsConnection.on('close', () => {
          this.logger.warn('NATS WebSocket closed');
          this.handleReconnect();
        });
        
        this.natsConnection.on('error', (error) => {
          this.logger.error('NATS WebSocket error', { error: error.message });
          reject(error);
        });
        
      } catch (error) {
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
      const subscribeMessage = JSON.stringify({
        action: 'subscribe',
        subject
      });
      
      this.natsConnection.send(subscribeMessage);
      this.logger.info('Subscribed to subject', { subject });
    });
  }

  /**
   * Handle incoming NATS messages
   */
  handleNATSMessage(data) {
    try {
      const message = JSON.parse(data.toString());
      this.logger.info('Received NATS message', { subject: message.subject });
      
      // Broadcast to all connected clients
      this.broadcastToClients(message);
      
    } catch (error) {
      this.logger.error('Failed to parse NATS message', { error: error.message });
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
          this.logger.error('Failed to send to client', { clientId, error: error.message });
          failCount++;
        }
      }
    });
    
    this.logger.info('Broadcast complete', { successCount, failCount, totalClients: this.clients.size });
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
    
    this.logger.info('Client connected', { clientId, totalClients: this.clients.size });
    
    // Send connection confirmation
    ws.send(JSON.stringify({
      type: 'connection',
      clientId,
      timestamp: new Date().toISOString()
    }));
    
    // Handle client messages
    ws.on('message', (data) => {
      this.handleClientMessage(clientId, data);
    });
    
    // Handle client disconnect
    ws.on('close', () => {
      this.clients.delete(clientId);
      this.logger.info('Client disconnected', { clientId, totalClients: this.clients.size });
    });
    
    ws.on('error', (error) => {
      this.logger.error('Client WebSocket error', { clientId, error: error.message });
    });
  }

  /**
   * Handle messages from clients
   */
  handleClientMessage(clientId, data) {
    try {
      const message = JSON.parse(data.toString());
      this.logger.info('Client message received', { clientId, type: message.type });
      
      // Handle different message types
      if (message.type === 'ping') {
        const client = this.clients.get(clientId);
        if (client) {
          client.ws.send(JSON.stringify({ type: 'pong', timestamp: new Date().toISOString() }));
        }
      }
      
    } catch (error) {
      this.logger.error('Failed to parse client message', { clientId, error: error.message });
    }
  }

  /**
   * Handle reconnection to NATS
   */
  handleReconnect() {
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      this.logger.error('Max reconnect attempts reached');
      return;
    }
    
    this.reconnectAttempts++;
    const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 30000);
    
    this.logger.info('Reconnecting to NATS', { attempt: this.reconnectAttempts, delay });
    
    setTimeout(() => {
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
}

module.exports = NATSProxy;
```

---

### 3. Updated Express Server

**File: `src/index.js`**

```javascript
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
    
    const event = { action, targetAppId, route, data: data || {} };
    const result = await natsPublisher.publish(event);
    
    res.status(200).json({
      success: true,
      message: 'Event published to NATS',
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
    const event = { action, targetAppId, route, data: data || {} };
    const result = await natsPublisher.publish(event);
    
    res.status(200).json({
      success: true,
      message: 'Event published to NATS (legacy endpoint)',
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
const wss = new WebSocket.Server({ server, path: '/api/nats/subscribe' });

wss.on('connection', (ws, req) => {
  natsProxy.handleClientConnection(ws, req);
});

// Initialize NATS connection and start server
async function start() {
  try {
    console.log('Connecting to NATS...');
    await natsProxy.connect();
    console.log('NATS connection established');
    
    server.listen(PORT, () => {
      console.log(`NATS Service running on port ${PORT}`);
      console.log(`WebSocket endpoint: ws://localhost:${PORT}/api/nats/subscribe`);
    });
  } catch (error) {
    console.error('Failed to start service:', error);
    process.exit(1);
  }
}

start();
```

---

## Frontend Implementation

### 1. Connected Commerce - NavigationService Update

**File: `src/services/NavigationService.js`**

```javascript
import axios from 'axios';

/**
 * Service for cross-application navigation using NATS
 */
class NavigationService {
  constructor() {
    this.baseUrl = process.env.REACT_APP_NATS_SERVICE_URL || 'http://localhost:3001';
    this.appId = 'connected-commerce';
  }

  /**
   * Send a navigation event via NATS
   * @param {string} action - The action type
   * @param {string} targetAppId - Target application ID
   * @param {string} route - Target route to navigate to
   * @param {Object} data - Additional data to send
   * @returns {Promise} - Promise resolving to the response
   */
  async sendNavigationEvent(action, targetAppId, route, data = {}) {
    try {
      const response = await axios.post(`${this.baseUrl}/api/nats/publish`, {
        action,
        targetAppId,
        route,
        data: {
          ...data,
          sourceAppId: this.appId,
          timestamp: new Date().toISOString()
        }
      });
      
      console.log('Navigation event sent via NATS:', response.data);
      return response.data;
    } catch (error) {
      console.error('Failed to send navigation event:', error);
      throw error;
    }
  }

  /**
   * Navigate to a route in the operate-experience app
   * @param {string} route - Target route
   * @param {Object} data - Additional data to send
   * @returns {Promise} - Promise resolving to the response
   */
  navigateToOperateExperience(route, data = {}) {
    return this.sendNavigationEvent('NAVIGATE', 'operate-experience', route, data);
  }
}

// Create a singleton instance
const navigationService = new NavigationService();

export default navigationService;
```

**No other changes needed in connected-commerce!**

---

### 2. Operate Experience - NATS Context

**File: `src/context/NATSContext.js`**

```javascript
import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';

// Create context
const NATSContext = createContext();

/**
 * Provider component for NATS WebSocket connection
 */
export const NATSProvider = ({ children }) => {
  const navigate = useNavigate();
  const [ws, setWs] = useState(null);
  const [connected, setConnected] = useState(false);
  const [clientId, setClientId] = useState(null);
  const [events, setEvents] = useState([]);
  const [error, setError] = useState(null);

  // Handle navigation events
  const handleNavigationEvent = useCallback((message) => {
    console.log('NATS Navigation event received:', message);
    
    const eventBody = message.message?.body;
    
    if (!eventBody) {
      console.warn('Invalid message format:', message);
      return;
    }
    
    // Check if this event is targeted for this app
    if (eventBody.targetAppId === 'operate-experience') {
      // Add to events history
      setEvents(prevEvents => [message, ...prevEvents].slice(0, 10));
      
      // Handle navigation
      if (eventBody.action === 'NAVIGATE' && eventBody.route) {
        console.log(`Navigating to: ${eventBody.route}`);
        
        // Check if this is an automatic route sync
        const isAutoSync = eventBody.automatic === true;
        
        // Create a custom event that components can listen to
        const navigationEvent = new CustomEvent('nats-navigation', { 
          detail: {
            route: eventBody.route,
            sourceAppId: eventBody.sourceAppId,
            timestamp: eventBody.timestamp,
            data: eventBody,
            isAutoSync
          }
        });
        
        // Dispatch the event
        window.dispatchEvent(navigationEvent);
        
        // Navigate to the specified route
        if (isAutoSync) {
          navigate(eventBody.route, { replace: true });
        } else {
          navigate(eventBody.route);
        }
      }
    }
  }, [navigate]);

  // Connect to NATS WebSocket
  const connectToNATS = useCallback(() => {
    const natsUrl = process.env.REACT_APP_NATS_SERVICE_URL || 'http://localhost:3001';
    const wsUrl = natsUrl.replace('http', 'ws') + '/api/nats/subscribe';
    
    // Close existing connection if any
    if (ws) {
      ws.close();
    }
    
    try {
      console.log('Connecting to NATS WebSocket:', wsUrl);
      const newWs = new WebSocket(wsUrl);
      
      newWs.onopen = () => {
        console.log('NATS WebSocket connected');
        setConnected(true);
        setError(null);
      };
      
      newWs.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          
          // Handle connection confirmation
          if (data.type === 'connection') {
            setClientId(data.clientId);
            console.log(`Connected with client ID: ${data.clientId}`);
          }
          // Handle navigation events
          else if (data.message) {
            handleNavigationEvent(data);
          }
        } catch (err) {
          console.error('Failed to parse message:', err);
        }
      };
      
      newWs.onerror = (err) => {
        console.error('NATS WebSocket error:', err);
        setError('Connection error. Reconnecting...');
        setConnected(false);
      };
      
      newWs.onclose = () => {
        console.log('NATS WebSocket closed');
        setConnected(false);
        
        // Reconnect after 5 seconds
        setTimeout(() => {
          console.log('Attempting to reconnect...');
          connectToNATS();
        }, 5000);
      };
      
      setWs(newWs);
      
    } catch (err) {
      console.error('Failed to connect to NATS:', err);
      setError(`Failed to connect: ${err.message}`);
      setConnected(false);
      
      // Retry after 5 seconds
      setTimeout(connectToNATS, 5000);
    }
  }, [handleNavigationEvent, ws]);
  
  // Connect on component mount
  useEffect(() => {
    connectToNATS();
    
    // Cleanup function
    return () => {
      if (ws) {
        ws.close();
      }
    };
  }, []);
  
  // Send ping to keep connection alive
  useEffect(() => {
    if (!connected || !ws) return;
    
    const pingInterval = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ping' }));
      }
    }, 30000); // Every 30 seconds
    
    return () => clearInterval(pingInterval);
  }, [connected, ws]);
  
  // Context value
  const contextValue = {
    connected,
    clientId,
    events,
    error,
    reconnect: connectToNATS
  };
  
  return (
    <NATSContext.Provider value={contextValue}>
      {children}
    </NATSContext.Provider>
  );
};

// Custom hook to use the NATS context
export const useNATS = () => {
  const context = useContext(NATSContext);
  if (!context) {
    throw new Error('useNATS must be used within a NATSProvider');
  }
  return context;
};

export default NATSContext;
```

---

### 3. Operate Experience - Navigation Listener

**File: `src/components/NATSNavigationListener.js`**

```javascript
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Alert, Snackbar, Stack } from '@mui/material';
import { useNATS } from '../context/NATSContext';

/**
 * Component that listens for NATS navigation events with alerts
 */
const NATSNavigationListener = () => {
  const navigate = useNavigate();
  const { connected, clientId } = useNATS();
  const lastNavigationRef = useRef({ route: null, timestamp: 0 });
  
  // Alert states
  const [alerts, setAlerts] = useState([]);
  
  // Add a new alert
  const addAlert = (message, severity = 'info', autoHideDuration = 6000) => {
    const id = Date.now();
    setAlerts(prev => [...prev, { id, message, severity, autoHideDuration }]);
    return id;
  };
  
  // Remove an alert
  const removeAlert = (id) => {
    setAlerts(prev => prev.filter(alert => alert.id !== id));
  };
  
  // Show connection status alerts
  useEffect(() => {
    if (connected) {
      addAlert(`NATS Connected! Client ID: ${clientId}`, 'success');
    } else {
      addAlert('NATS Disconnected. Waiting for connection...', 'warning', 10000);
    }
  }, [connected, clientId]);
  
  useEffect(() => {
    // Event listener for NATS navigation events
    const handleNATSNavigation = (event) => {
      const { sourceAppId, route, timestamp, isAutoSync, data } = event.detail;
      const time = new Date(timestamp).toLocaleTimeString();
      
      console.log('NATS Navigation:', { sourceAppId, route, timestamp, isAutoSync, data });
      
      // Alert for received event
      addAlert(`Received: ${route} from ${sourceAppId || 'unknown'} at ${time}`, 'info');
      
      // Prevent duplicate navigations
      const now = Date.now();
      const lastNav = lastNavigationRef.current;
      
      if (route && (route !== lastNav.route || now - lastNav.timestamp > 1000)) {
        const navigationAlertId = addAlert(`Navigating to: ${route}`, 'success');
        
        lastNavigationRef.current = { route, timestamp: now };
        
        try {
          if (isAutoSync) {
            navigate(route, { replace: true });
          } else {
            navigate(route);
          }
          
          setTimeout(() => {
            addAlert(`Successfully navigated to ${route}`, 'success');
          }, 1000);
        } catch (error) {
          console.error('Navigation failed:', error);
          addAlert(`Navigation failed: ${error.message}`, 'error', 10000);
          removeAlert(navigationAlertId);
        }
      } else {
        addAlert(`Skipped duplicate navigation to ${route}`, 'info');
      }
    };
    
    // Add event listener
    window.addEventListener('nats-navigation', handleNATSNavigation);
    addAlert('NATS Navigation listener initialized', 'info');
    
    // Cleanup
    return () => {
      window.removeEventListener('nats-navigation', handleNATSNavigation);
    };
  }, [navigate]);
  
  return (
    <Stack spacing={1} sx={{ width: '100%', position: 'fixed', top: 20, zIndex: 9999 }}>
      {alerts.map((alert) => (
        <Snackbar 
          key={alert.id}
          open={true}
          autoHideDuration={alert.autoHideDuration}
          onClose={() => removeAlert(alert.id)}
          anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
        >
          <Alert 
            onClose={() => removeAlert(alert.id)} 
            severity={alert.severity} 
            sx={{ width: '100%', boxShadow: 3 }}
            variant="filled"
          >
            {alert.message}
          </Alert>
        </Snackbar>
      ))}
    </Stack>
  );
};

export default NATSNavigationListener;
```

---

### 4. Operate Experience - App.js Update

**File: `src/App.js`**

```javascript
import React from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import { ScanningProvider } from './context/ScanningContext';
import { NATSProvider } from './context/NATSContext';  // Changed from SSEProvider
import NATSNavigationListener from './components/NATSNavigationListener';  // Changed from SSENavigationListener
import routes from './routes';
import './App.css';

function App() {
  return (
    <ScanningProvider>
      <Router>
        <NATSProvider>
          {/* Navigation listener for cross-app navigation */}
          <NATSNavigationListener />
          
          <Routes>
          {routes.map((route, index) => (
            <Route key={index} path={route.path} element={route.element} />
          ))}
          </Routes>
        </NATSProvider>
      </Router>
    </ScanningProvider>
  );
}

export default App;
```

---

## Environment Variables

### Backend (.env)
```env
# Server Configuration
PORT=3001
NODE_ENV=development

# NATS Configuration
NATS_PUBLISH_URL=https://experiencecenter.ey.com/nats/publish
NATS_WEBSOCKET_URL=wss://experiencecenter.ey.com/nats/websocket
NATS_AUTH_USERNAME=your_username_here
NATS_AUTH_PASSWORD=your_password_here
NATS_SUBJECT_PREFIX=cec.navigation
```

### Connected Commerce (.env)
```env
REACT_APP_NATS_SERVICE_URL=http://localhost:3001
```

### Operate Experience (.env)
```env
REACT_APP_NATS_SERVICE_URL=http://localhost:3001
```

---

## Testing

### Test Backend
```bash
# Start the service
cd sse-service
npm install
npm start

# Test publish endpoint (in another terminal)
curl -X POST http://localhost:3001/api/nats/publish \
  -H "Content-Type: application/json" \
  -d '{
    "action": "NAVIGATE",
    "targetAppId": "operate-experience",
    "route": "/personal-welcome",
    "data": {
      "sourceAppId": "connected-commerce",
      "referrer": "test"
    }
  }'

# Test health endpoint
curl http://localhost:3001/api/nats/health
```

### Test WebSocket Connection
```javascript
// In browser console
const ws = new WebSocket('ws://localhost:3001/api/nats/subscribe');
ws.onmessage = (event) => console.log('Received:', JSON.parse(event.data));
ws.onopen = () => console.log('Connected');
```

---

This implementation provides a complete, production-ready migration from SSE to NATS with minimal changes to the client applications.
