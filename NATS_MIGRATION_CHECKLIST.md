# NATS Migration Checklist

## Pre-Migration Setup

### Information Gathering
- [ ] Obtain NATS Basic Auth username from CEC team
- [ ] Obtain NATS Basic Auth password from CEC team
- [ ] Confirm subject naming convention: `cec.navigation.<source>.<target>.<action>`
- [ ] Verify rate limits and quotas
- [ ] Confirm production deployment window
- [ ] Set up monitoring and alerting

### Environment Setup
- [ ] Create `.env.nats` file with credentials
- [ ] Test NATS publish endpoint with credentials
- [ ] Test NATS WebSocket endpoint
- [ ] Set up staging environment
- [ ] Configure logging infrastructure

---

## Backend Implementation (sse-service → nats-service)

### Code Development
- [ ] Create `src/nats-publisher.js`
  - [ ] Implement publish method with Basic Auth
  - [ ] Add error handling and retry logic
  - [ ] Add health check method
  - [ ] Add logging

- [ ] Create `src/nats-proxy.js`
  - [ ] Implement WebSocket connection to NATS
  - [ ] Add client connection handling
  - [ ] Add message broadcasting
  - [ ] Add reconnection logic
  - [ ] Add statistics tracking

- [ ] Update `src/index.js`
  - [ ] Initialize NATS components
  - [ ] Add `/api/nats/publish` endpoint
  - [ ] Add `/api/nats/subscribe` WebSocket endpoint
  - [ ] Add `/api/nats/health` endpoint
  - [ ] Keep `/api/navigation` for backward compatibility
  - [ ] Add WebSocket server setup

- [ ] Update `package.json`
  - [ ] Add `ws` dependency
  - [ ] Add `axios` dependency (if not present)
  - [ ] Update scripts if needed

- [ ] Create `.env` configuration
  - [ ] Add NATS_PUBLISH_URL
  - [ ] Add NATS_WEBSOCKET_URL
  - [ ] Add NATS_AUTH_USERNAME
  - [ ] Add NATS_AUTH_PASSWORD
  - [ ] Add NATS_SUBJECT_PREFIX

### Testing
- [ ] Unit tests for NATS publisher
- [ ] Unit tests for NATS proxy
- [ ] Integration test: Publish → Subscribe flow
- [ ] Test reconnection scenarios
- [ ] Test error handling
- [ ] Load testing (100+ concurrent connections)
- [ ] Latency testing (< 100ms target)

### Documentation
- [ ] Update README.md
- [ ] Document API endpoints
- [ ] Document environment variables
- [ ] Create deployment guide

---

## Connected Commerce Updates

### Code Changes
- [ ] Update `src/services/NavigationService.js`
  - [ ] Change endpoint to `/api/nats/publish`
  - [ ] Keep same method signatures
  - [ ] Update error messages
  - [ ] Add NATS-specific logging

- [ ] Update `.env`
  - [ ] Verify REACT_APP_NATS_SERVICE_URL

### Testing
- [ ] Test manual navigation (LandingPage)
- [ ] Test automatic sync (route changes)
- [ ] Test FinancialDashboard navigation
- [ ] Test AnomalyDetection navigation
- [ ] Test all navigation buttons
- [ ] Verify error handling
- [ ] Check console logs

### Verification
- [ ] No component changes needed ✓
- [ ] No hook changes needed ✓
- [ ] No context changes needed ✓
- [ ] No UI changes needed ✓

---

## Operate Experience Updates

### Code Changes
- [ ] Create `src/context/NATSContext.js`
  - [ ] Implement WebSocket connection
  - [ ] Add message parsing for NATS format
  - [ ] Keep navigation logic same
  - [ ] Add reconnection handling
  - [ ] Add ping/pong for keep-alive
  - [ ] Export useNATS hook

- [ ] Create `src/components/NATSNavigationListener.js`
  - [ ] Update event listener to `nats-navigation`
  - [ ] Keep alert system
  - [ ] Keep navigation logic
  - [ ] Update logging messages

- [ ] Update `src/App.js`
  - [ ] Import NATSProvider instead of SSEProvider
  - [ ] Import NATSNavigationListener
  - [ ] Update JSX

- [ ] Update `.env`
  - [ ] Verify REACT_APP_NATS_SERVICE_URL

- [ ] Delete old files (after testing)
  - [ ] `src/context/SSEContext.js`
  - [ ] `src/components/SSENavigationListener.js`

### Testing
- [ ] Test connection establishment
- [ ] Test receiving navigation events
- [ ] Test automatic route sync
- [ ] Test manual navigation
- [ ] Test reconnection after disconnect
- [ ] Test all routes: /welcome, /personal-welcome, /loan-service, etc.
- [ ] Test alert notifications
- [ ] Verify no duplicate navigations
- [ ] Check console logs

### Verification
- [ ] All pages work correctly ✓
- [ ] Navigation logic unchanged ✓
- [ ] Alert system working ✓
- [ ] No UI changes ✓

---

## Integration Testing

### End-to-End Tests
- [ ] Start all 3 services (nats-service, connected-commerce, operate-experience)
- [ ] Test: Click "Start Journey" in connected-commerce
  - [ ] Verify navigate to /personal-welcome in operate-experience
  - [ ] Verify alert shown
  - [ ] Check latency < 100ms
- [ ] Test: Navigate to /financial-dashboard in connected-commerce
  - [ ] Verify automatic sync to /financial-statement
  - [ ] Verify no alert for automatic sync
- [ ] Test: Click "Next Step" in FinancialDashboard
  - [ ] Verify navigate to /dscr-trend
  - [ ] Verify alert shown
- [ ] Test: Disconnect NATS service
  - [ ] Verify reconnection attempts
  - [ ] Verify connection restored
  - [ ] Verify events work after reconnection

### Performance Tests
- [ ] Measure message latency (target: < 100ms)
- [ ] Test with 10 concurrent clients
- [ ] Test with 50 concurrent clients
- [ ] Test with 100 concurrent clients
- [ ] Monitor memory usage
- [ ] Monitor CPU usage
- [ ] Check for memory leaks

### Error Scenarios
- [ ] Test with invalid credentials
- [ ] Test with NATS service down
- [ ] Test with network interruption
- [ ] Test with malformed messages
- [ ] Test with rapid navigation events
- [ ] Verify error messages are user-friendly

---

## Deployment

### Staging Deployment
- [ ] Deploy nats-service to staging
- [ ] Verify health endpoint
- [ ] Deploy connected-commerce to staging
- [ ] Deploy operate-experience to staging
- [ ] Run full test suite
- [ ] Monitor for 24 hours

### Production Deployment
- [ ] Schedule deployment window
- [ ] Notify stakeholders
- [ ] Deploy nats-service (with SSE fallback enabled)
- [ ] Verify health checks
- [ ] Deploy connected-commerce
- [ ] Verify navigation works
- [ ] Deploy operate-experience
- [ ] Verify end-to-end flow
- [ ] Monitor for 1 hour
- [ ] Monitor for 24 hours
- [ ] Monitor for 1 week

### Rollback Plan (if needed)
- [ ] Revert operate-experience to SSE version
- [ ] Revert connected-commerce to SSE version
- [ ] Verify SSE endpoints still working
- [ ] Investigate issues
- [ ] Document lessons learned

---

## Post-Migration

### Monitoring (First Week)
- [ ] Monitor connection stability
- [ ] Monitor message delivery rate
- [ ] Monitor latency
- [ ] Monitor error rates
- [ ] Check user feedback
- [ ] Review logs daily

### Optimization
- [ ] Tune reconnection intervals
- [ ] Optimize message size
- [ ] Add caching if needed
- [ ] Improve error messages
- [ ] Add metrics dashboard

### Cleanup (After 2 Weeks)
- [ ] Remove SSE fallback code
- [ ] Delete `src/sse.js` from backend
- [ ] Remove SSE endpoints
- [ ] Archive SSE documentation
- [ ] Update all documentation

### Documentation
- [ ] Update architecture diagrams
- [ ] Document NATS integration
- [ ] Create troubleshooting guide
- [ ] Update onboarding docs
- [ ] Share learnings with team

---

## Sign-off

### Technical Review
- [ ] Code review completed
- [ ] Security review completed
- [ ] Performance review completed
- [ ] Documentation review completed

### Stakeholder Approval
- [ ] Development team approval
- [ ] QA team approval
- [ ] DevOps team approval
- [ ] Product owner approval

### Go-Live Checklist
- [ ] All tests passing
- [ ] Monitoring configured
- [ ] Alerts configured
- [ ] Rollback plan ready
- [ ] Support team notified
- [ ] Documentation updated

---

## Success Criteria

### Technical Metrics
- [ ] Message delivery latency < 100ms ✓
- [ ] Connection uptime > 99.9% ✓
- [ ] Zero message loss ✓
- [ ] Reconnection time < 5 seconds ✓
- [ ] No memory leaks ✓
- [ ] No CPU spikes ✓

### Functional Metrics
- [ ] All navigation events working ✓
- [ ] Automatic route sync working ✓
- [ ] Manual navigation working ✓
- [ ] Alert system working ✓
- [ ] Error handling working ✓
- [ ] Reconnection working ✓

### Business Metrics
- [ ] Zero user-facing errors ✓
- [ ] No performance degradation ✓
- [ ] No downtime ✓
- [ ] Positive user feedback ✓

---

## Issue Tracking

### Known Issues
| Issue | Severity | Status | Owner | Notes |
|-------|----------|--------|-------|-------|
| - | - | - | - | - |

### Blockers
| Blocker | Impact | Resolution | ETA |
|---------|--------|------------|-----|
| NATS credentials | HIGH | Waiting for CEC team | TBD |

---

## Notes

### Lessons Learned
- Document here after migration

### Improvements for Next Time
- Document here after migration

### Questions & Answers
- Q: Do we need to change the route mapping?
  - A: No, route mapping stays the same
- Q: Will there be downtime?
  - A: No, we'll run both SSE and NATS during migration
- Q: What if NATS is down?
  - A: Automatic reconnection with exponential backoff

---

**Migration Status:** 🟡 Planning Phase

**Last Updated:** February 2, 2026

**Next Review:** After obtaining NATS credentials
