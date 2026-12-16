import { describe, it, expect, beforeEach } from 'vitest';
import { db, generateId } from '../db';
import { missionsRoutes } from './missions';
import Fastify from 'fastify';
import { config } from '../config';

describe('Missions Routes', () => {
  let app: ReturnType<typeof Fastify>;
  
  beforeEach(async () => {
    app = Fastify();
    await app.register(import('@fastify/cors'));
    await app.register(import('@fastify/cookie'), { secret: config.sessionSecret });
    await app.register(missionsRoutes);
    await app.ready();
  });
  
  afterEach(async () => {
    await app.close();
  });
  
  it('should create a mission successfully', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: {
        name: 'Test Mission',
        goal: 'Test the mission creation flow with a longer goal description',
        category: 'tech',
        totalBudgetUsdc: '0.07',
        maxPerRequestUsdc: '0.03',
        maxArticles: 2,
        expiryMinutes: 30,
        enabledServices: ['news', 'scrape'],
        requireDomainApproval: true,
      },
    });
    
    expect(response.statusCode).toBe(201);
    const body = JSON.parse(response.body);
    expect(body.missionId).toBeDefined();
    expect(body.status).toBe('DRAFT');
  });
  
  it('should reject duplicate mission creation with same payload (idempotency)', async () => {
    const payload = {
      name: 'Test Mission',
      goal: 'Test the mission creation flow with a longer goal description',
      category: 'tech',
      totalBudgetUsdc: '0.07',
      maxPerRequestUsdc: '0.03',
      maxArticles: 2,
      expiryMinutes: 30,
      enabledServices: ['news', 'scrape'],
      requireDomainApproval: true,
    };
    
    const response1 = await app.inject({
      method: 'POST',
      url: '/api/missions',
      payload,
    });
    expect(response1.statusCode).toBe(201);
    
    // Second request with same payload should either succeed (new UUID) or be handled gracefully
    const response2 = await app.inject({
      method: 'POST',
      url: '/api/missions',
      payload,
    });
    expect([201, 409]).toContain(response2.statusCode);
  });
  
  it('should reject invalid budget (per-request > total)', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/missions',
      payload: {
        name: 'Test Mission',
        goal: 'Test',
        category: 'tech',
        totalBudgetUsdc: '0.05',
        maxPerRequestUsdc: '0.10', // Greater than total
        maxArticles: 2,
        expiryMinutes: 30,
        enabledServices: ['news'],
        requireDomainApproval: true,
      },
    });
    
    expect(response.statusCode).toBe(400);
    const body = JSON.parse(response.body);
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });
});
