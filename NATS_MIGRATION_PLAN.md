# NATS Migration Plan - SSE to NATS Integration

## Executive Summary

This document outlines the migration plan from the current SSE (Server-Sent Events) implementation to NATS (Neural Autonomic Transport System) for cross-application communication between `connected-commerce` and `operate-experience` applications.

---

## 1. Current SSE Implementation Analysis

### Current Architecture
```
connected-commerce (Publisher)
    ↓ HTTP POST
sse-service (Broker)
    ↓ SSE Stream
operate-experience (Subscriber)
```

### Current Components
- **sse-service**: Express server with SSE endpoints
- **connected-commerce**: Uses `NavigationService` to publish events
- **operate-experience**: Uses `SSEContext` with EventSource to consume events

---

## 2. NATS Endpoint Verification

### ✅ Endpoint Status: **WORKING**

**Publish Endpoint:**
- URL: `https://experiencecenter.ey.com/nats/publish`
- Method: `POST`
- Auth: **Basic Authentication Required** (401 response received)
- Status: Endpoint is live and responding

**Subscribe Endpoint:**
- URL: `wss://experiencecenter.ey.com/nats/websocket`
- Protocol: WebSocket
- Status: Not tested yet (requires WebSocket client)

### Required Information
- [ ] Basic Auth credentials for `/nats/publish` endpoint
- [ ] WebSocket authentication mechanism
- [ ] Subject naming conventions for CEC
- [ ] Rate limits and quotas

---

## 3. NATS vs SSE Comparison

| Feature | SSE (Current) | NATS (Proposed) |
|---------|---------------|-----------------|
| **Protocol** | HTTP (unidirectional) | WebSocket (bidirectional) |
| **Scalability** | Limited by HTTP connections | Highly scalable |
| **Message Delivery** | Best effort | At-least-once with JetStream |
| **Load Balancing** | Manual | Automatic |
| **Persistence** | In-memory (10 events) | JetStream persistence |
| **Subject-based routing** | Client-side filtering | Server-side routing |
| **Reconnection** | Browser EventSource | Built-in with backoff |
| **Security** | CORS only | Basic Auth + Subject ACLs |

---

## 4. Proposed NATS Architecture

```
connected-commerce (Publisher)
    ↓ HTTPS POST (Basic Auth)
NATS API Service (experiencecenter.ey.com)
    ↓ NATS Protocol
NATS Server
    ↓ WebSocket Stream
operate-experience (Subscriber)
```

### Subject Naming Convention
Based on CEC patterns, propose:
```
cec.navigation.<source>.<target>.<action>

Examples:
- cec.navigation.connected-commerce.operate-experience.route-sync
- cec.navigation.connected-commerce.operate-experience.manual-nav
- cec.navigation.connected-commerce.all.broadcast
```

---

## 5. Migration Action Plan

### Phase 1: Backend Service Revamp (sse-service → nats-service)

#### Step 1.1: Update Dependencies
```json
{
  "dependencies": {
    "express": "^4.19.2",
    "axios": "^1.6.0",           // For NATS publish API
    "ws": "^8.16.0",              // WebSocket client
    "dotenv": "^16.4.5",
    "helmet": "^7.1.0",
    "morgan": "^1.10.0",
    "uuid": "^9.0.1",
    "winston": "^3.13.0"
  }
}
```

#### Step 1.2: Create NATS Client Module
**File: `src/nats-client.js`**
- WebSocket connection to `wss://experiencecenter.ey.com/nats/websocket`
- Automatic reconnection with exponential backoff
- Subject subscription management
- Message parsing and routing

#### Step 1.3: Create NATS Publisher Module
**File: `src/nats-publisher.js`**
- HTTP client for `https://experiencecenter.ey.com/nats/publish`
- Basic Auth header management
- Message formatting per NATS spec
- Error handling and retry logic

#### Step 1.4: Update API Endpoints
**Keep backward compatibility during migration:**

**New Endpoints:**
- `POST /api/nats/publish` - Publish to NATS
- `GET /api/nats/subscribe` - WebSocket proxy to NATS
- `GET /api/nats/health` - NATS connection health

**Legacy Endpoints (maintain during migration):**
- `POST /api/navigation` - Forward to NATS
- `GET /api/sse` - Deprecated, redirect to WebSocket

#### Step 1.5: Environment Configuration
```env
# NATS Configuration
NATS_PUBLISH_URL=https://experiencecenter.ey.com/nats/publish
NATS_WEBSOCKET_URL=wss://experiencecenter.ey.com/nats/websocket
NATS_AUTH_USERNAME=<to_be_provided>
NATS_AUTH_PASSWORD=<to_be_provided>

# Subject Configuration
NATS_SUBJECT_PREFIX=cec.navigation

# Legacy SSE (for backward compatibility)
ENABLE_SSE_FALLBACK=true
```

---

### Phase 2: Client Application Updates

#### 2.1 Connected Commerce Changes

**✅ MINIMAL CHANGES REQUIRED**

The `connected-commerce` app only needs to update the `NavigationService`:

**Current:**
```javascript
// services/NavigationService.js
async sendNavigationEvent(action, targetAppId, route, data = {}) {
  const response = await axios.post(`${this.baseUrl}/api/navigation`, {
    action, targetAppId, route, data
  });
}
```

**Updated:**
```javascript
// services/NavigationService.js
async sendNavigationEvent(action, targetAppId, route, data = {}) {
  // New NATS format
  const message = {
    message: {
      title: `${action} - ${route}`,
      body: {
        action,
        targetAppId,
        route,
        ...data,
        sourceAppId: this.appId,
        timestamp: new Date().toISOString()
      }
    },
    target_device: [targetAppId],
    subject: `cec.navigation.${this.appId}.${targetAppId}.${action.toLowerCase()}`
  };
  
  const response = await axios.post(`${this.baseUrl}/api/nats/publish`, message);
}
```

**Changes Required:**
1. Update `NavigationService.js` - Message format transformation
2. Update `.env` - Point to new endpoint (optional, can use same service)
3. **No changes to components** - They use NavigationService abstraction
4. **No changes to hooks** - `useSyncRoute` remains unchanged
5. **No changes to context** - `SyncRouteContext` remains unchanged

**Impact: LOW** - Only service layer changes

---

#### 2.2 Operate Experience Changes

**⚠️ MODERATE CHANGES REQUIRED**

The `operate-experience` app needs to replace EventSource with WebSocket:

**Current:**
```javascript
// context/SSEContext.js
const eventSource = new EventSource(`${sseUrl}/api/sse`);
eventSource.onmessage = (event) => {
  const data = JSON.parse(event.data);
  handleNavigationEvent(data);
};
```

**Updated:**
```javascript
// context/NATSContext.js (new file)
const ws = new WebSocket(`${natsUrl}/api/nats/subscribe`);
ws.onmessage = (event) => {
  const data = JSON.parse(event.data);
  // NATS message format: { message: { title, body }, subject, ... }
  if (data.message?.body?.targetAppId === 'operate-experience') {
    handleNavigationEvent(data.message.body);
  }
};
```

**Changes Required:**
1. **Create** `context/NATSContext.js` - Replace SSEContext
2. **Update** `App.js` - Replace SSEProvider with NATSProvider
3. **Update** `components/SSENavigationListener.js` - Rename to NATSNavigationListener
4. **Update** message parsing logic - Handle NATS message structure
5. **Keep** navigation logic - Same `navigate()` calls
6. **Keep** alert system - Same UI feedback

**Files to Modify:**
- `src/context/SSEContext.js` → `src/context/NATSContext.js`
- `src/components/SSENavigationListener.js` → `src/components/NATSNavigationListener.js`
- `src/App.js` - Provider swap

**Impact: MODERATE** - Context and connection layer changes, but navigation logic remains same

---

### Phase 3: Testing Strategy

#### 3.1 Unit Tests
- [ ] NATS client connection/reconnection
- [ ] Message publishing with auth
- [ ] Message subscription and parsing
- [ ] Subject routing logic
- [ ] Error handling and fallbacks

#### 3.2 Integration Tests
- [ ] End-to-end message flow
- [ ] Cross-app navigation
- [ ] Automatic route sync
- [ ] Manual navigation events
- [ ] Connection resilience (disconnect/reconnect)

#### 3.3 Load Tests
- [ ] Multiple concurrent publishers
- [ ] Multiple subscribers
- [ ] Message throughput
- [ ] Latency measurements

---

## 6. Implementation Timeline

### Week 1: Backend Foundation
- [ ] Day 1-2: Set up NATS client and publisher modules
- [ ] Day 3-4: Implement new API endpoints
- [ ] Day 5: Testing and documentation

### Week 2: Client Integration
- [ ] Day 1-2: Update connected-commerce NavigationService
- [ ] Day 3-4: Create NATSContext for operate-experience
- [ ] Day 5: Integration testing

### Week 3: Migration & Deployment
- [ ] Day 1-2: Deploy backend with dual support (SSE + NATS)
- [ ] Day 3: Deploy connected-commerce updates
- [ ] Day 4: Deploy operate-experience updates
- [ ] Day 5: Monitoring and deprecate SSE

---

## 7. Rollback Plan

### Dual-Mode Operation
During migration, maintain both SSE and NATS:

```javascript
// Backend: Support both protocols
if (req.path === '/api/navigation') {
  // Legacy SSE
  broadcastSSE(event);
  // Also forward to NATS
  publishToNATS(event);
}
```

### Feature Flags
```javascript
// connected-commerce
const USE_NATS = process.env.REACT_APP_USE_NATS === 'true';
const service = USE_NATS ? natsService : navigationService;
```

### Rollback Steps
1. Set `REACT_APP_USE_NATS=false` in both apps
2. Restart applications
3. Verify SSE endpoints still working
4. Investigate NATS issues

---

## 8. Risk Assessment

| Risk | Impact | Probability | Mitigation |
|------|--------|-------------|------------|
| NATS auth credentials unavailable | HIGH | LOW | Use test environment first |
| WebSocket connection issues | HIGH | MEDIUM | Implement robust reconnection |
| Message format incompatibility | MEDIUM | LOW | Thorough testing phase |
| Performance degradation | MEDIUM | LOW | Load testing before production |
| Breaking existing functionality | HIGH | LOW | Dual-mode operation |

---

## 9. Success Criteria

- [ ] All navigation events successfully routed through NATS
- [ ] Automatic route sync working
- [ ] Manual navigation working
- [ ] Reconnection handling stable
- [ ] No increase in latency (< 100ms)
- [ ] Zero downtime migration
- [ ] All existing features working
- [ ] Monitoring and alerting in place

---

## 10. Post-Migration Tasks

- [ ] Remove SSE code after 2 weeks of stable NATS operation
- [ ] Update documentation
- [ ] Archive SSE implementation
- [ ] Performance optimization
- [ ] Add NATS-specific features (persistence, replay, etc.)

---

## 11. Required Information Checklist

Before starting implementation, obtain:

- [ ] NATS Basic Auth credentials
- [ ] Subject naming conventions approval
- [ ] Rate limits and quotas
- [ ] WebSocket authentication details
- [ ] Production deployment timeline
- [ ] Monitoring/logging requirements
- [ ] Security review approval

---

## Appendix A: NATS Message Format

### Publish Request
```json
{
  "message": {
    "title": "NAVIGATE - /personal-welcome",
    "body": {
      "action": "NAVIGATE",
      "targetAppId": "operate-experience",
      "route": "/personal-welcome",
      "sourceAppId": "connected-commerce",
      "timestamp": "2026-02-02T18:14:38.000Z",
      "referrer": "landing-page",
      "automatic": false
    }
  },
  "target_device": ["operate-experience"],
  "subject": "cec.navigation.connected-commerce.operate-experience.navigate"
}
```

### Subscribe Response
```json
{
  "message": {
    "title": "NAVIGATE - /personal-welcome",
    "body": {
      "action": "NAVIGATE",
      "targetAppId": "operate-experience",
      "route": "/personal-welcome",
      "sourceAppId": "connected-commerce",
      "timestamp": "2026-02-02T18:14:38.000Z"
    }
  },
  "subject": "cec.navigation.connected-commerce.operate-experience.navigate",
  "timestamp": "2026-02-02T18:14:38.500Z"
}
```

---

## Appendix B: Code Structure

### New Backend Structure
```
sse-service/ (rename to nats-service)
├── src/
│   ├── index.js              # Express app entry
│   ├── nats-client.js        # WebSocket client to NATS
│   ├── nats-publisher.js     # HTTP client for publish
│   ├── nats-proxy.js         # WebSocket proxy for clients
│   ├── legacy-sse.js         # SSE fallback (temporary)
│   └── utils/
│       ├── auth.js           # Basic auth helpers
│       ├── subjects.js       # Subject naming utilities
│       └── reconnect.js      # Reconnection logic
├── .env
├── package.json
└── README.md
```

---

## Contact & Support

For questions or issues during migration:
- Backend: [Team Lead]
- Frontend: [Team Lead]
- NATS Infrastructure: CEC Team
