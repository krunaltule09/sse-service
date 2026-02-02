const axios = require('axios');
const winston = require('winston');

/**
 * NATS Publisher - Handles publishing messages to NATS server
 */
class NATSPublisher {
  constructor() {
    this.publishUrl = process.env.NATS_PUBLISH_URL || 'https://experiencecenter.ey.com/nats/publish';
    this.username = process.env.NATS_AUTH_USERNAME || 'admin';
    this.password = process.env.NATS_AUTH_PASSWORD || 'Pa55w0rd';
    this.subjectPrefix = process.env.NATS_SUBJECT_PREFIX || 'cec.navigation';
    
    // Create Basic Auth header
    this.authHeader = 'Basic ' + Buffer.from(`${this.username}:${this.password}`).toString('base64');
    
    // Configure logger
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
    
    this.logger.info('NATS Publisher initialized', {
      publishUrl: this.publishUrl,
      username: this.username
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
      this.logger.info('Publishing to NATS', { 
        subject, 
        targetAppId, 
        route,
        action 
      });
      
      const response = await axios.post(this.publishUrl, natsMessage, {
        headers: {
          'Content-Type': 'application/json',
          'Authorization': this.authHeader
        },
        timeout: 5000
      });
      
      this.logger.info('NATS publish successful', { 
        subject, 
        status: response.status,
        data: response.data 
      });
      
      return { success: true, data: response.data, subject };
      
    } catch (error) {
      this.logger.error('NATS publish failed', {
        subject,
        error: error.message,
        status: error.response?.status,
        data: error.response?.data
      });
      
      throw new Error(`NATS publish failed: ${error.message}`);
    }
  }

  /**
   * Build NATS subject from components
   * Format: cec.navigation.<source>.<target>.<action>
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
          body: { 
            type: 'health-check', 
            timestamp: new Date().toISOString() 
          }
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
      
      return { 
        status: 'healthy', 
        timestamp: new Date().toISOString(),
        endpoint: this.publishUrl
      };
    } catch (error) {
      return {
        status: 'unhealthy',
        error: error.message,
        timestamp: new Date().toISOString(),
        endpoint: this.publishUrl
      };
    }
  }
}

module.exports = NATSPublisher;
