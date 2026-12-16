/**
 * OrbitGuard Agent Service
 * 
 * Implements the mission-scoped research agent workflow.
 * The agent has NO direct access to payments, secrets, or arbitrary HTTP.
 * All paid requests go through the guarded payment client.
 */

import { db, generateId, nowISO } from '../../db';
import * as schema from '../../db/schema';
import { eq, and, desc } from 'drizzle-orm';
import { xlm402Provider } from '../xlm402';
import { executeGuardedPayment, PolicyDeniedError } from '../x402';
import { createMissionPolicy, approveDomain, getMissionBudget } from '../policy';
import { NewsHeadline, ArticleCandidate, ScrapedArticle, NewsCategory, AgentMode, MissionStatus } from '@orbitguard/shared';
import { formatUSDC, parseUSDC } from '@orbitguard/shared';

// ============================================================================
// Types
// ============================================================================

export interface MissionContext {
  id: string;
  name: string;
  goal: string;
  category: NewsCategory;
  maxArticles: number;
  requireDomainApproval: boolean;
  status: MissionStatus;
}

export interface AgentRunResult {
  success: boolean;
  reportId?: string;
  error?: string;
  paymentAttemptIds: string[];
}

export interface ArticleSelection {
  url: string;
  title: string;
  sourceDomain: string;
  publishedAt?: string;
  excerpt?: string;
  selectionReason: string;
  estimatedCostUsdc: string;
}

// ============================================================================
// Agent Workflow
// ============================================================================

/**
 * Execute the full research mission workflow
 * This is the main entry point called from the API route
 */
export async function executeMission(missionId: string): Promise<AgentRunResult> {
  const paymentAttemptIds: string[] = [];
  const runId = generateId();
  
  // Create agent run record
  await db.insert(schema.agentRuns).values({
    id: runId,
    missionId,
    status: 'RUNNING',
    startedAt: nowISO(),
    agentMode: 'extractive', // Default, can be overridden if LLM configured
    errorCode: null,
  });
  
  try {
    // Step 1: Get mission context
    const mission = await getMissionContext(missionId);
    if (!mission) throw new Error('Mission not found');
    
    // Step 2: Fetch technology headlines (PAID)
    const { headlines, paymentAttemptId: newsPaymentId } = await xlm402Provider.fetchHeadlines(
      missionId,
      mission.category
    );
    paymentAttemptIds.push(newsPaymentId);
    
    if (headlines.length === 0) {
      throw new Error('No headlines returned from news service');
    }
    
    // Log headlines received
    await logEvent(missionId, runId, 'HEADLINES_RECEIVED', 'SUCCESS', 
      `Received ${headlines.length} headlines`, { count: headlines.length });
    
    // Step 3: Select articles for extraction
    const candidates = selectArticleCandidates(headlines, mission.goal, mission.maxArticles);
    
    // Step 4: If domain approval required, pause for owner approval
    if (mission.requireDomainApproval) {
      await db.update(schema.missions)
        .set({ status: 'AWAITING_SOURCE_APPROVAL' })
        .where(eq(schema.missions.id, missionId));
      
      // The agent pauses here - the frontend will call approveSources
      // This function returns and the mission waits for approval
      await logEvent(missionId, runId, 'AWAITING_SOURCE_APPROVAL', 'PENDING',
        'Waiting for owner to approve article sources', { candidates: candidates.length });
      
      return {
        success: true,
        paymentAttemptIds,
      };
    }
    
    // Step 5: Extract approved articles (PAID)
    const approvedArticles = await extractApprovedArticles(missionId, candidates);
    paymentAttemptIds.push(...approvedArticles.map(a => a.paymentAttemptId));
    
    // Step 6: Generate research brief
    const reportId = await generateReport(missionId, runId, mission, headlines, approvedArticles);
    
    // Step 7: Complete mission
    await db.update(schema.missions)
      .set({
        status: 'COMPLETED',
        completedAt: nowISO(),
        reportId,
      })
      .where(eq(schema.missions.id, missionId));
    
    await db.update(schema.agentRuns)
      .set({
        status: 'COMPLETED',
        endedAt: nowISO(),
      })
      .where(eq(schema.agentRuns.id, runId));
    
    await logEvent(missionId, runId, 'MISSION_COMPLETED', 'SUCCESS',
      'Research mission completed successfully', { reportId });
    
    return { success: true, reportId, paymentAttemptIds };
    
  } catch (error) {
    await db.update(schema.agentRuns)
      .set({
        status: 'FAILED',
        endedAt: nowISO(),
        errorCode: error instanceof Error ? error.message : 'UNKNOWN_ERROR',
      })
      .where(eq(schema.agentRuns.id, runId));
    
    await logEvent(missionId, runId, 'MISSION_FAILED', 'ERROR',
      `Mission failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error', paymentAttemptIds };
  }
}

/**
 * Resume mission after source approval
 */
export async function resumeMissionAfterApproval(missionId: string, runId: string): Promise<AgentRunResult> {
  const paymentAttemptIds: string[] = [];
  
  try {
    const mission = await getMissionContext(missionId);
    if (!mission) throw new Error('Mission not found');
    
    // Get approved domains
    const approvedDomains = await db.query.approvedDomains.findMany({
      where: and(
        eq(schema.approvedDomains.missionId, missionId),
        eq(schema.approvedDomains.active, true)
      ),
    });
    
    // Fetch headlines again (or use cached)
    const { headlines } = await xlm402Provider.fetchHeadlines(missionId, mission.category);
    
    // Select candidates from approved domains
    const candidates = selectArticleCandidates(headlines, mission.goal, mission.maxArticles)
      .filter(c => approvedDomains.some(d => c.sourceDomain === d.hostname || c.url.startsWith(`https://${d.hostname}`)));
    
    // Extract approved articles
    const approvedArticles = await extractApprovedArticles(missionId, candidates);
    paymentAttemptIds.push(...approvedArticles.map(a => a.paymentAttemptId));
    
    // Generate report
    const reportId = await generateReport(missionId, runId, mission, headlines, approvedArticles);
    
    // Complete mission
    await db.update(schema.missions)
      .set({
        status: 'COMPLETED',
        completedAt: nowISO(),
        reportId,
      })
      .where(eq(schema.missions.id, missionId));
    
    await db.update(schema.agentRuns)
      .set({
        status: 'COMPLETED',
        endedAt: nowISO(),
      })
      .where(eq(schema.agentRuns.id, runId));
    
    await logEvent(missionId, runId, 'MISSION_COMPLETED', 'SUCCESS',
      'Research mission completed after source approval', { reportId });
    
    return { success: true, reportId, paymentAttemptIds };
    
  } catch (error) {
    await db.update(schema.agentRuns)
      .set({
        status: 'FAILED',
        endedAt: nowISO(),
        errorCode: error instanceof Error ? error.message : 'UNKNOWN_ERROR',
      })
      .where(eq(schema.agentRuns.id, runId));
    
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error', paymentAttemptIds };
  }
}

/**
 * Get mission context for agent
 */
async function getMissionContext(missionId: string): Promise<MissionContext | null> {
  const mission = await db.query.missions.findFirst({
    where: eq(schema.missions.id, missionId),
  });
  
  if (!mission) return null;
  
  return {
    id: mission.id,
    name: mission.name,
    goal: mission.goal,
    category: mission.category as NewsCategory,
    maxArticles: mission.maxArticles,
    requireDomainApproval: true, // Default for MVP
    status: mission.status as MissionStatus,
  };
}

/**
 * Select article candidates using deterministic scoring
 * Can be enhanced with LLM later
 */
function selectArticleCandidates(
  headlines: NewsHeadline[],
  goal: string,
  maxArticles: number
): ArticleSelection[] {
  const goalLower = goal.toLowerCase();
  const keywords = extractKeywords(goalLower);
  
  const scored = headlines.map(h => {
    let score = 0;
    const titleLower = h.title.toLowerCase();
    const excerptLower = (h.excerpt || '').toLowerCase();
    const sourceLower = h.source.toLowerCase();
    
    // Score based on keyword matches
    for (const kw of keywords) {
      if (titleLower.includes(kw)) score += 3;
      if (excerptLower.includes(kw)) score += 2;
      if (sourceLower.includes(kw)) score += 1;
    }
    
    // Boost for recent articles (if date available)
    if (h.publishedAt) {
      const hoursAgo = (Date.now() - new Date(h.publishedAt).getTime()) / (1000 * 60 * 60);
      if (hoursAgo < 24) score += 2;
      else if (hoursAgo < 168) score += 1; // within a week
    }
    
    // Extract domain
    let sourceDomain = '';
    try {
      sourceDomain = new URL(h.url).hostname;
    } catch {
      sourceDomain = h.source;
    }
    
    return {
      url: h.url,
      title: h.title,
      sourceDomain,
      publishedAt: h.publishedAt,
      excerpt: h.excerpt,
      selectionReason: `Relevance score: ${score} (keywords: ${keywords.join(', ')})`,
      estimatedCostUsdc: '0.03',
      score,
    };
  });
  
  // Sort by score descending, take top N
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, maxArticles);
}

function extractKeywords(text: string): string[] {
  // Simple keyword extraction - remove common words
  const stopWords = new Set(['the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from', 'about', 'into', 'through', 'during', 'before', 'after', 'above', 'below', 'between', 'among', 'find', 'latest', 'important', 'developments', 'inspect', 'relevant', 'original', 'articles', 'prepare', 'concise', 'evidence', 'based', 'briefing', 'highlight', 'key', 'why', 'they', 'matter', 'include', 'source', 'links']);
  
  return text
    .split(/\s+/)
    .map(w => w.replace(/[^a-z]/g, ''))
    .filter(w => w.length > 2 && !stopWords.has(w))
    .slice(0, 10);
}

/**
 * Extract approved articles (paid scrape calls)
 */
async function extractApprovedArticles(
  missionId: string,
  candidates: ArticleSelection[]
): Promise<Array<{ article: ScrapedArticle; paymentAttemptId: string }>> {
  const results = [];
  
  for (const candidate of candidates) {
    try {
      const { article, paymentAttemptId } = await xlm402Provider.scrapeArticle(
        missionId,
        candidate.url
      );
      
      results.push({ article, paymentAttemptId });
      
      await logEvent(missionId, null, 'ARTICLE_EXTRACTED', 'SUCCESS',
        `Extracted: ${candidate.title}`, { url: candidate.url, domain: candidate.sourceDomain });
      
    } catch (error) {
      // If policy denied, it's a PolicyDeniedError - don't retry
      if (error instanceof PolicyDeniedError) {
        await logEvent(missionId, null, 'ARTICLE_EXTRACTION_DENIED', 'DENIED',
          `Extraction denied: ${error.message}`, { url: candidate.url });
        continue;
      }
      
      // Other errors - log but continue
      await logEvent(missionId, null, 'ARTICLE_EXTRACTION_FAILED', 'ERROR',
        `Extraction failed: ${error instanceof Error ? error.message : 'Unknown'}`, { url: candidate.url });
    }
  }
  
  return results;
}

/**
 * Generate research brief from purchased content
 */
async function generateReport(
  missionId: string,
  runId: string,
  mission: MissionContext,
  headlines: NewsHeadline[],
  articles: Array<{ article: ScrapedArticle; paymentAttemptId: string }>
): Promise<string> {
  const reportId = generateId();
  const now = new Date().toISOString();
  
  // Build report content
  const executiveSummary = generateExecutiveSummary(mission.goal, headlines, articles);
  const keyDevelopments = generateKeyDevelopments(articles);
  const whyItMatters = generateWhyItMatters(mission.goal, articles);
  const sources = generateSources(headlines, articles);
  const bodyMarkdown = buildReportMarkdown(executiveSummary, keyDevelopments, whyItMatters, sources);
  
  // Save report
  await db.insert(schema.reports).values({
    id: reportId,
    missionId,
    title: mission.name,
    summary: executiveSummary,
    bodyMarkdown,
    sources: JSON.stringify(sources),
    agentMode: 'extractive',
    createdAt: now,
  });
  
  // Update mission with report ID
  await db.update(schema.missions)
    .set({ reportId })
    .where(eq(schema.missions.id, missionId));
  
  await logEvent(missionId, runId, 'REPORT_GENERATED', 'SUCCESS',
    'Research report generated', { reportId, articleCount: articles.length });
  
  return reportId;
}

function generateExecutiveSummary(goal: string, headlines: NewsHeadline[], articles: Array<{ article: ScrapedArticle }>): string {
  const count = articles.length;
  const sources = new Set(articles.map(a => a.article.metadata?.['source'] || 'Unknown')).size;
  
  return `This brief analyzes ${count} technology articles from ${sources} sources to address: "${goal}". 
  Key developments were identified from paid API extractions, each verified with auditable Stellar Testnet payments.`;
}

function generateKeyDevelopments(articles: Array<{ article: ScrapedArticle }>): string[] {
  const developments: string[] = [];
  
  for (const { article } of articles) {
    // Extract first few sentences as key development
    const sentences = article.content.split(/[.!?]+/).filter(s => s.trim().length > 20);
    if (sentences.length > 0) {
      developments.push(`${article.title}: ${sentences.slice(0, 2).join('. ').trim()}.`);
    }
  }
  
  return developments.length > 0 ? developments : ['No significant developments extracted.'];
}

function generateWhyItMatters(goal: string, articles: Array<{ article: ScrapedArticle }>): string[] {
  const matters: string[] = [];
  
  for (const { article } of articles) {
    matters.push(`${article.title}: This development relates to the research goal by providing direct evidence from the original source.`);
  }
  
  return matters.length > 0 ? matters : ['Analysis pending.'];
}

function generateSources(headlines: NewsHeadline[], articles: Array<{ article: ScrapedArticle }>) {
  const sources = [];
  let citationId = 1;
  
  // Map articles to sources with citation IDs
  for (const { article } of articles) {
    sources.push({
      id: `src-${citationId}`,
      title: article.title,
      url: article.url,
      sourceDomain: new URL(article.url).hostname,
      citationIds: [`src-${citationId}`],
    });
    citationId++;
  }
  
  return sources;
}

function buildReportMarkdown(
  executiveSummary: string,
  keyDevelopments: string[],
  whyItMatters: string[],
  sources: Array<{ id: string; title: string; url: string; sourceDomain: string }>
): string {
  let md = `# Research Brief\n\n`;
  md += `## Executive Summary\n\n${executiveSummary}\n\n`;
  
  md += `## Key Developments\n\n`;
  keyDevelopments.forEach((dev, i) => {
    md += `${i + 1}. ${dev} [^src-${i + 1}]\n\n`;
  });
  
  md += `## Why It Matters\n\n`;
  whyItMatters.forEach((matter, i) => {
    md += `${i + 1}. ${matter}\n\n`;
  });
  
  md += `## Sources\n\n`;
  sources.forEach((src, i) => {
    md += `[^src-${i + 1}]: **${src.title}** (${src.sourceDomain}) - ${src.url}\n`;
  });
  
  return md;
}

// ============================================================================
// Event Logging (import from x402 service)
// ============================================================================

import { db as dbInstance } from '../../db';
import * as schema from '../../db/schema';

async function logEvent(
  missionId: string,
  runId: string | null,
  eventType: string,
  status: string,
  message: string,
  metadata?: Record<string, unknown>
): Promise<void> {
  await dbInstance.insert(schema.runEvents).values({
    id: generateId(),
    missionId,
    runId,
    paymentAttemptId: null,
    eventType,
    status,
    message,
    metadata: metadata ? JSON.stringify(metadata) : null,
    createdAt: nowISO(),
  });
}
