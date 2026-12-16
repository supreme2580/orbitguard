/**
 * Activity & Payments Routes
 * 
 * Audit ledger and payment evidence.
 */

import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { db } from '../db';
import * as schema from '../db/schema';
import { eq, desc, and, or, sql, like, ilike, count } from 'drizzle-orm';
import { formatUSDC } from '@orbitguard/shared';
import { lookupTransaction } from '../services/stellar';

export async function activityRoutes(app: FastifyInstance) {
  // Activity ledger with filters
  app.get('/api/activity', async (request) => {
    const page = Math.max(1, Number(request.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize) || 50));
    const missionId = request.query.missionId as string | undefined;
    const status = request.query.status as string | undefined;
    const service = request.query.service as string | undefined;
    const search = request.query.search as string | undefined;
    const fromDate = request.query.fromDate as string | undefined;
    const toDate = request.query.toDate as string | undefined;
    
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
      // Confirm settlement
      await db.update(schema.paymentAttempts)
        .set({
          status: 'SETTLED',
          chainVerified: true,
          chainLedger: evidence.ledger,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(schema.paymentAttempts.id, id));
      
      // Update mission budget
      const { confirmSettlement } = await import('../services/x402');
      await confirmSettlement(payment.missionId, payment.amountUnits, id);
      
      return { success: true, status: 'SETTLED', evidence };
    } else if (evidence && evidence.confirmed && !evidence.successful) {
      // Payment failed on chain
      await db.update(schema.paymentAttempts)
        .set({
          status: 'FAILED',
          chainVerified: true,
          chainLedger: evidence.ledger,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(schema.paymentAttempts.id, id));
      
      // Release reservation
      const { releaseReservation } = await import('../services/x402');
      await releaseReservation(payment.missionId, payment.amountUnits, id);
      
      return { success: true, status: 'FAILED', evidence };
    }
    
    return { success: false, message: 'Transaction not found or still pending', evidence };
  });
}
