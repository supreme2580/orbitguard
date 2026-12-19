/**
 * OrbitGuard API Server
 * 
 * Fastify server with all routes, middleware, and security.
 */

import Fastify from 'fastify';
import cors from '@fastify/cors';
import cookie from '@fastify/cookie';
import session from '@fastify/session';
import rateLimit from '@fastify/rate-limit';
import { config } from './config';
import { securityHeaders } from './security';
import { healthRoutes } from './routes/health';
import { servicesRoutes } from './routes/services';
import { missionsRoutes } from './routes/missions';
import { activityRoutes } from './routes/activity';
import { walletRoutes } from './routes/wallet';
import { checkConnection, closeDatabase, db } from './db';
import { migrateDatabase } from './db/migrate';

// Pretty logs are a local-development convenience; pino-pretty is a devDependency
// and must never be loaded inside a Vercel/Lambda function.
const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const prettyLogs = config.isDevelopment && !isServerless;

const app = Fastify({
  logger: prettyLogs ? {
    transport: {
      target: 'pino-pretty',
      options: { colorize: true, translateTime: 'HH:MM:ss Z' },
    },
  } : true,
});

// Security headers
app.addHook('onSend', async (_request, reply) => {
  for (const [key, value] of Object.entries(securityHeaders)) {
    reply.header(key, value);
  }
});

// Register plugins and routes
async function registerPlugins() {
  // CORS
  await app.register(cors, {
    origin: config.webOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  // Cookies
  await app.register(cookie, {
    secret: config.sessionSecret,
    hook: 'onRequest',
    parseOptions: {
      httpOnly: true,
      secure: config.isProduction,
      sameSite: 'lax',
    },
  });

  // Session (for hosted demo)
  await app.register(session, {
    secret: config.sessionSecret,
    cookie: {
      secure: config.isProduction,
      httpOnly: true,
      sameSite: 'lax',
      maxAge: 24 * 60 * 60 * 1000, // 24 hours
    },
    saveUninitialized: false,
  });

  // Rate limiting
  await app.register(rateLimit, {
    max: 100,
    timeWindow: '1 minute',
    keyGenerator: (req) => req.ip,
  });

  // Tolerate empty bodies on JSON requests (approve/run/pause send no body,
  // but clients still set Content-Type: application/json).
  app.addContentTypeParser(
    'application/json',
    { parseAs: 'string' },
    (_req, body: string, done) => {
      if (!body || body.trim() === '') {
        done(null, {});
        return;
      }
      try {
        done(null, JSON.parse(body));
      } catch (err) {
        done(err as Error, undefined);
      }
    }
  );

  // Request validation hook
  app.addHook('preHandler', async (request, reply) => {
    // Reject mainnet
    if (request.headers['x-stellar-network'] === 'stellar:pubnet') {
      return reply.code(400).send({
        error: { code: 'MAINNET_REJECTED', message: 'Mainnet not allowed', recoverable: false },
      });
    }
    
    // Only require JSON content-type when a body is actually being sent
    const hasBody = Number(request.headers['content-length'] ?? 0) > 0 ||
      request.headers['transfer-encoding'] !== undefined;
    if (hasBody && ['POST', 'PATCH', 'PUT'].includes(request.method)) {
      const contentType = request.headers['content-type'];
      if (!contentType?.includes('application/json')) {
        return reply.code(400).send({
          error: { code: 'INVALID_CONTENT_TYPE', message: 'Content-Type must be application/json', recoverable: true },
        });
      }
    }
  });

  // Register routes
  await app.register(healthRoutes);
  await app.register(servicesRoutes);
  await app.register(missionsRoutes);
  await app.register(activityRoutes);
  await app.register(walletRoutes);
}

// Global error handler
app.setErrorHandler(async (error, request, reply) => {
  request.log.error(error);
  
  // Zod validation errors (FastifyError does not type .errors; ZodError has it)
  if (error.name === 'ZodError') {
    const zodErrors = (error as { errors?: unknown }).errors;
    return reply.code(400).send({
      error: { code: 'VALIDATION_ERROR', message: 'Invalid request data', recoverable: true, details: zodErrors },
    });
  }
  
  // Policy denied - don't expose internal details
  if (error.name === 'PolicyDeniedError') {
    return reply.code(403).send({
      error: { code: error.code, message: error.message, recoverable: false },
    });
  }
  
  // Payment uncertain
  if (error.name === 'PaymentStatusUncertainError') {
    return reply.code(409).send({
      error: { code: 'PAYMENT_UNCERTAIN', message: 'Payment outcome uncertain, check activity', recoverable: true },
    });
  }
  
  // Generic error
  const statusCode = error.statusCode || 500;
  return reply.code(statusCode).send({
    error: { 
      code: 'INTERNAL_ERROR', 
      message: config.isDevelopment ? error.message : 'Internal server error', 
      recoverable: false 
    },
  });
});

// 404 handler
app.setNotFoundHandler(async (request, reply) => {
  return reply.code(404).send({
    error: { code: 'NOT_FOUND', message: 'Route not found', recoverable: false },
  });
});

// Graceful shutdown
const shutdown = async () => {
  console.log('\n🛑 Shutting down...');
  await app.close();
  await closeDatabase();
  process.exit(0);
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

// Start server
async function start() {
  try {
    await registerPlugins();
    
    // Verify database connection
    if (!(await checkConnection())) {
      throw new Error('Database connection failed');
    }

    // Bring the database to the authoritative schema using the checked-in
    // Drizzle migrations. Idempotent and tracked: applied migrations never
    // re-run. A populated database whose schema matches no known migration
    // state fails startup here rather than silently guessing.
    const migrationResult = await migrateDatabase(db);
    console.log(
      `🗄️  Migrations: ${migrationResult.appliedCount} applied, ` +
        `${migrationResult.stamped.length} adopted, ${migrationResult.totalApplied} total tracked`
    );
    
    await app.listen({ port: config.apiPort, host: '0.0.0.0' });
    
    const environmentName = config.isProduction
      ? 'production'
      : config.isDevelopment
        ? 'development'
        : 'test';
    const webOrigins = config.webOrigins.join(', ');
    const webOriginsDisplay = webOrigins.length > 40
      ? `${webOrigins.slice(0, 37)}...`
      : webOrigins.padEnd(40);

    console.log(`
╔══════════════════════════════════════════════════════════════╗
║  OrbitGuard API Server                                        ║
║  ──────────────────────────────────────────────────────────  ║
║  Network:     ${config.stellarNetwork.padEnd(40)} ║
║  API Port:    ${String(config.apiPort).padEnd(40)} ║
║  Web Origins: ${webOriginsDisplay} ║
║  Environment: ${environmentName.padEnd(40)} ║
╚══════════════════════════════════════════════════════════════╝
    `);
    
  } catch (error) {
    console.error('❌ Failed to start server:', error);
    process.exit(1);
  }
}

start();
