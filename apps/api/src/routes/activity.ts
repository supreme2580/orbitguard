/**
 * Activity & Payments Routes
 * 
 * Audit ledger and payment evidence.
 */

import type { FastifyInstance } from 'fastify';
import { db } from '../db';
import * as schema from '../db/schema';
import { eq, desc, and, or, sql, ilike, count } from 'drizzle-orm';
import { formatUSDC } from '@orbitguard/shared';
import { lookupTransaction } from '../services/stellar';
import { confirmSettlement, releaseReservation } from '../services/x402';

interface ActivityQuery {
  page?: string;
  pageSize?: string;
  missionId?: string;
  status?: string;
  service?: string;
  search?: string;
  fromDate?: string;
  toDate?: string;
}

export async function activityRoutes(app: FastifyInstance) {
  // Activity ledger with filters
  app.get('/api/activity', async (request) => {
    const query = request.query as ActivityQuery;
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 50));
    const missionId = query.missionId;
    const status = query.status;
    const service = query.service;
    const search = query.search;
    const fromDate = query.fromDate;
    const toDate = query.toDate;
    
    // Build where conditions
    const conditions = [];
    
    if (missionId) conditions.push(eq(schema.runEvents.missionId, missionId));
    if (status) conditions.push(eq(schema.runEvents.status, status));
    
    // For service filter, need to join payment_attempts
    // Simplified: filter by event type
    if (service) {
      conditions.push(
        or(
          ilike(schema.runEvents.eventType, `%${service}%`),
          ilike(schema.runEvents.message, `%${service}%`)
        )
      );
    }
    
    if (search) {
      conditions.push(
        or(
          ilike(schema.runEvents.message, `%${search}%`),
          ilike(schema.runEvents.eventType, `%${search}%`),
          // Search by transaction hash would need join
        )
      );
    }
    
    if (fromDate) {
      conditions.push(sql`${schema.runEvents.createdAt} >= ${fromDate}`);
    }
    
    if (toDate) {
      conditions.push(sql`${schema.runEvents.createdAt} <= ${toDate}`);
    }
    
    const where = conditions.length > 0 ? and(...conditions) : undefined;
    
    const [events, totalResult] = await Promise.all([
      db.query.runEvents.findMany({
        where,
        orderBy: [desc(schema.runEvents.createdAt)],
        limit: pageSize,
        offset: (page - 1) * pageSize,
        with: {
          mission: { columns: { name: true } },
          paymentAttempt: true,
        },
      }),
      db.select({ count: count() }).from(schema.runEvents).where(where),
    ]);
    
    const total = totalResult[0]?.count || 0;
    
    return {
      items: events.map(e => ({
        ...e,
        missionName: e.mission?.name,
        paymentAmountUsdc: e.paymentAttempt ? formatUSDC(e.paymentAttempt.amountUnits) : null,
        transactionHash: e.paymentAttempt?.transactionHash,
      })),
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };
  });
  
  // Payment attempt details
  app.get('/api/payments/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    
    const payment = await db.query.paymentAttempts.findFirst({
      where: eq(schema.paymentAttempts.id, id),
      with: {
        mission: true,
      },
    });
    
    if (!payment) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Payment not found', recoverable: false } });
    }
    
    // Verify transaction on chain if hash exists
    let chainEvidence = null;
    if (payment.transactionHash) {
      chainEvidence = await lookupTransaction(payment.transactionHash);
    }
    
    return {
      ...payment,
      amountUsdc: formatUSDC(payment.amountUnits),
      chainEvidence,
    };
  });
  
  // Reconcile uncertain payments (manual trigger)
  app.post('/api/payments/:id/reconcile', async (request, reply) => {
    const { id } = request.params as { id: string };
    
    const payment = await db.query.paymentAttempts.findFirst({
      where: eq(schema.paymentAttempts.id, id),
    });
    
    if (!payment) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Payment not found', recoverable: false } });
    }
    
    if (payment.status !== 'UNCERTAIN') {
      return reply.code(400).send({ error: { code: 'INVALID_STATE', message: 'Only uncertain payments can be reconciled', recoverable: false } });
    }
    
    if (!payment.transactionHash) {
      return reply.code(400).send({ error: { code: 'MISSING_HASH', message: 'No transaction hash to reconcile', recoverable: false } });
    }
    
    const evidence = await lookupTransaction(payment.transactionHash);
    
    if (evidence && evidence.confirmed && evidence.successful) {
      // Conclusive on-chain success: consume the retained reservation exactly once.
      await confirmSettlement(
        id,
        payment.missionId,
        payment.amountUnits,
        payment.transactionHash,
        { confirmed: evidence.confirmed, successful: evidence.successful, ledger: evidence.ledger }
      );
      
      return { success: true, status: 'SETTLED', evidence };
    } else if (evidence && evidence.confirmed && !evidence.successful) {
      // Conclusive on-chain failure: release the retained reservation, mark FAILED.
      await releaseReservation(id, payment.missionId);
      
      return { success: true, status: 'FAILED', evidence };
    }
    
    return { success: false, message: 'Transaction not found or still pending', evidence };
  });
}
