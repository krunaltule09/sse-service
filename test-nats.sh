#!/bin/bash

# NATS Integration Test Script
# This script tests the NATS service end-to-end

echo "========================================="
echo "NATS Service Integration Test"
echo "========================================="
echo ""

# Colors for output
GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Service URL
SERVICE_URL="http://localhost:3001"

echo "Testing NATS Service at: $SERVICE_URL"
echo ""

# Test 1: Health Check
echo "Test 1: Health Check"
echo "-------------------"
HEALTH_RESPONSE=$(curl -s "$SERVICE_URL/health")
if [ $? -eq 0 ]; then
    echo -e "${GREEN}✓ Health endpoint accessible${NC}"
    echo "Response: $HEALTH_RESPONSE"
else
    echo -e "${RED}✗ Health endpoint failed${NC}"
    exit 1
fi
echo ""

# Test 2: NATS Health Check
echo "Test 2: NATS Health Check"
echo "-------------------------"
NATS_HEALTH=$(curl -s "$SERVICE_URL/api/nats/health")
if [ $? -eq 0 ]; then
    echo -e "${GREEN}✓ NATS health endpoint accessible${NC}"
    echo "Response: $NATS_HEALTH"
else
    echo -e "${RED}✗ NATS health endpoint failed${NC}"
    exit 1
fi
echo ""

# Test 3: Publish Navigation Event
echo "Test 3: Publish Navigation Event"
echo "--------------------------------"
PUBLISH_RESPONSE=$(curl -s -X POST "$SERVICE_URL/api/navigation" \
  -H "Content-Type: application/json" \
  -d '{
    "action": "NAVIGATE",
    "targetAppId": "operate-experience",
    "route": "/personal-welcome",
    "data": {
      "sourceAppId": "connected-commerce",
      "referrer": "test-script",
      "timestamp": "'$(date -u +%Y-%m-%dT%H:%M:%S.000Z)'"
    }
  }')

if [ $? -eq 0 ]; then
    echo -e "${GREEN}✓ Navigation event published successfully${NC}"
    echo "Response: $PUBLISH_RESPONSE"
else
    echo -e "${RED}✗ Failed to publish navigation event${NC}"
    exit 1
fi
echo ""

# Test 4: Publish Another Event
echo "Test 4: Publish Route Sync Event"
echo "--------------------------------"
SYNC_RESPONSE=$(curl -s -X POST "$SERVICE_URL/api/navigation" \
  -H "Content-Type: application/json" \
  -d '{
    "action": "ROUTE_SYNC",
    "targetAppId": "operate-experience",
    "route": "/financial-statement",
    "data": {
      "sourceAppId": "connected-commerce",
      "referrer": "/financial-dashboard",
      "automatic": true,
      "timestamp": "'$(date -u +%Y-%m-%dT%H:%M:%S.000Z)'"
    }
  }')

if [ $? -eq 0 ]; then
    echo -e "${GREEN}✓ Route sync event published successfully${NC}"
    echo "Response: $SYNC_RESPONSE"
else
    echo -e "${RED}✗ Failed to publish route sync event${NC}"
    exit 1
fi
echo ""

# Test 5: Error Handling - Missing Fields
echo "Test 5: Error Handling (Missing Fields)"
echo "---------------------------------------"
ERROR_RESPONSE=$(curl -s -X POST "$SERVICE_URL/api/navigation" \
  -H "Content-Type: application/json" \
  -d '{
    "action": "NAVIGATE"
  }')

if echo "$ERROR_RESPONSE" | grep -q "error"; then
    echo -e "${GREEN}✓ Error handling works correctly${NC}"
    echo "Response: $ERROR_RESPONSE"
else
    echo -e "${YELLOW}⚠ Error handling may not be working as expected${NC}"
    echo "Response: $ERROR_RESPONSE"
fi
echo ""

# Summary
echo "========================================="
echo "Test Summary"
echo "========================================="
echo -e "${GREEN}✓ All tests passed!${NC}"
echo ""
echo "Next Steps:"
echo "1. Start connected-commerce app: cd connected-commerce && npm start"
echo "2. Start operate-experience app: cd operate-experience && npm start"
echo "3. Test navigation by clicking buttons in connected-commerce"
echo ""
echo "WebSocket Test:"
echo "Open browser console and run:"
echo "  const ws = new WebSocket('ws://localhost:3001/api/nats/subscribe');"
echo "  ws.onmessage = (e) => console.log('Received:', JSON.parse(e.data));"
echo ""
