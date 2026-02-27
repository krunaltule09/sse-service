const { v4: uuidv4 } = require('uuid');

/**
 * Creates an SSE handler for the Express app
 * @param {Object} app - Express app instance
 * @returns {Object} - SSE handler methods
 */
function createSSEHandler(app) {
  // Store connected clients
  const clients = new Map();
  
  // Store recent events for late joiners (simple in-memory cache)
  const recentEvents = [];
  const MAX_EVENTS_CACHE = 10;

  /**
   * Add a new event to the recent events cache
   * @param {Object} event - Event to add to cache
   */
  function addToRecentEvents(event) {
    recentEvents.unshift(event);
    if (recentEvents.length > MAX_EVENTS_CACHE) {
      recentEvents.pop();
    }
  }

  /**
   * Send event to all connected clients
   * @param {Object} event - Event to broadcast
   */
  function broadcastEvent(event) {
    const eventString = `data: ${JSON.stringify(event)}\n\n`;
    
    clients.forEach((client) => {
      client.res.write(eventString);
    });
    
    // Add to recent events cache
    addToRecentEvents(event);
  }

  // SSE endpoint for clients to connect
  app.get('/api/sse', (req, res) => {
    // Set headers for SSE
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    
    // Set CORS headers
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    
    res.flushHeaders();
    
    // Generate client ID
    const clientId = uuidv4();
    
    // Store client connection
    clients.set(clientId, {
      res,
      connectedAt: new Date()
    });
    
    console.log(`Client connected: ${clientId}`);
    
    // Send connection confirmation
    res.write(`data: ${JSON.stringify({ type: 'connection', clientId })}\n\n`);
    
    // Send recent events to new client
    if (recentEvents.length > 0) {
      res.write(`data: ${JSON.stringify({ type: 'history', events: recentEvents })}\n\n`);
    }
    
    // Handle client disconnect
    req.on('close', () => {
      clients.delete(clientId);
      console.log(`Client disconnected: ${clientId}`);
    });
  });
  
  // Endpoint to publish navigation events
  app.post('/api/navigation', (req, res) => {
    // Set CORS headers
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    const { action, targetAppId, route, data } = req.body;
    
    if (!action || !targetAppId) {
      return res.status(400).json({ error: 'Missing required fields: action, targetAppId' });
    }
    
    const event = {
      id: uuidv4(),
      type: 'navigation',
      timestamp: new Date().toISOString(),
      action,
      targetAppId,
      route,
      data
    };
    
    // Broadcast to all clients
    broadcastEvent(event);
    
    res.status(200).json({ success: true, event });
  });
  
  // Endpoint to publish progress events
  app.post('/api/progress', (req, res) => {
    // Set CORS headers
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    
    const { pageId, progress, status, metadata } = req.body;
    
    if (pageId === undefined || progress === undefined) {
      return res.status(400).json({ error: 'Missing required fields: pageId, progress' });
    }
    
    const event = {
      id: uuidv4(),
      type: 'progress',
      timestamp: new Date().toISOString(),
      pageId,
      progress,
      status: status || 'scanning',
      metadata: metadata || {}
    };
    
    // Broadcast to all clients
    broadcastEvent(event);
    
    res.status(200).json({ success: true, event });
  });

  // SSE health check endpoint
  app.get('/api/sse/health', (req, res) => {
    // Set CORS headers
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.status(200).json({
      status: 'ok',
      clients: clients.size,
      timestamp: new Date().toISOString()
    });
  });
  
  return {
    broadcastEvent,
    getClients: () => clients.size
  };
}

module.exports = { createSSEHandler };
