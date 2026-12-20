import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma, ReportTargetType } from '../../generated/prisma/client';
import { PrismaService } from '../../database';
import { ApiException } from '../../common/errors';
import { CaseCoreService } from './case-core.service';
import { EnforcementService } from './enforcement.service';
import type { ScreeningContext } from './moderation.constants';
import {
  TEXT_MODERATION_PROVIDER,
  type TextModerationProvider,
} from './providers/moderation-providers';
import { RulesService } from './rules/rules.service';
import {
  evaluateRules,
  strictestAction,
  type EngineRuleAction,
  type RuleMatch,
} from './rules/rules-engine';

export interface ScreeningVerdict {
  matches: RuleMatch[];
  /** Strictest configured action among the matches (`null` = clean). */
  action: EngineRuleAction | null;
}

export interface ScreenTarget {
  type: ReportTargetType;
  id: string;
  /** Owner of the content (case `targetUserId`); optional – resolved from the target when omitted. */
  ownerId?: string | null;
  context: ScreeningContext;
}

const MAX_FLAGS_PER_CALL = 5;

/**
 * Hook for the content-producing modules (captions, comments, bios, usernames, project text).
 *
 *  1. `check()` / `assertAllowed()` – call **before** persisting: pure rule evaluation, nothing stored.
 *     A matching `BLOCK` rule rejects the write with a generic `400` (the rule is never revealed).
 *  2. `screen()` – call **after** persisting: stores one deduplicated `AutoFlag` per match on the target's
 *     single open case (creating it), raises the case priority and – for `HOLD_FOR_REVIEW` (and `BLOCK`
 *     reaching this point) – moves non-user content to `PENDING_REVIEW` for a human. It never throws.
 *
 * Flags are **advisory**: nothing here removes content or punishes a user. Text/spam providers are
 * optional (`Noop` by default) and can only FLAG/HOLD.
 */
@Injectable()
export class ContentScreeningService {
  private readonly logger = new Logger(ContentScreeningService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rules: RulesService,
    private readonly core: CaseCoreService,
    private readonly enforcement: EnforcementService,
    @Optional()
    @Inject(TEXT_MODERATION_PROVIDER)
    private readonly textProvider?: TextModerationProvider,
  ) {}

  async check(
    context: ScreeningContext,
    text: string | null | undefined,
  ): Promise<ScreeningVerdict> {
    if (!text) return { matches: [], action: null };
    const rules = await this.rules.activeRules();
    const matches = evaluateRules(rules, context, text, {
      onSkipped: (rule, reason) =>
        this.logger.warn(`moderation rule "${rule.name}" (${rule.id}) skipped: ${reason}`),
    });
    return { matches, action: strictestAction(matches) };
  }

  /** Throws `400 VALIDATION_FAILED` (`details[field]`) when a BLOCK rule matches. */
  async assertAllowed(
    context: ScreeningContext,
    text: string | null | undefined,
    field = 'text',
  ): Promise<ScreeningVerdict> {
    const verdict = await this.check(context, text);
    if (verdict.action === 'BLOCK') {
      throw ApiException.validation([{ field, message: 'This content is not allowed' }]);
    }
    return verdict;
  }

  async screen(target: ScreenTarget, text: string | null | undefined): Promise<ScreeningVerdict> {
    const verdict = await this.check(target.context, text).catch(
      () => ({ matches: [], action: null }) as ScreeningVerdict,
    );
    try {
      const providerVerdict = text
        ? await this.textProvider?.analyze({ context: target.context, text })
        : null;
      if (verdict.matches.length === 0 && !providerVerdict) return verdict;
      await this.persist(target, verdict, providerVerdict ?? null);
    } catch (err) {
      this.logger.error(
        `screening of ${target.type} ${target.id} failed: ${(err as Error).message}`,
      );
    }
    return verdict;
  }

  private async persist(
    target: ScreenTarget,
    verdict: ScreeningVerdict,
    provider: Awaited<ReturnType<TextModerationProvider['analyze']>>,
  ): Promise<void> {
    const hold =
      verdict.action === 'HOLD_FOR_REVIEW' ||
      verdict.action === 'BLOCK' ||
      provider?.suggestion === 'HOLD';
    await this.prisma.$transaction(async (tx) => {
      const ownerId =
        target.ownerId ?? (await this.enforcement.contentOwner(tx, target.type, target.id));
      if (!ownerId) return; // the target vanished
      const found = await this.core.ensureOpenCase(tx, target.type, target.id, ownerId);
      if (!(await this.core.lockOpen(tx, found.id))) return;
      const existing = await tx.autoFlag.findMany({
        where: { caseId: found.id },
        select: { ruleId: true, provider: true, excerpt: true },
      });
      const seenRules = new Set(existing.filter((f) => f.ruleId).map((f) => f.ruleId));
      const seenExcerpts = new Set(existing.filter((f) => f.provider).map((f) => f.excerpt));
      const data: Prisma.AutoFlagCreateManyInput[] = verdict.matches
        .filter((m) => !seenRules.has(m.ruleId))
        .slice(0, MAX_FLAGS_PER_CALL)
        .map((m) => ({
          caseId: found.id,
          source: 'RULE' as const,
          ruleId: m.ruleId,
          labels: [{ label: `${m.type}:${m.name}`, score: null }] as Prisma.InputJsonValue,
          excerpt: m.excerpt,
        }));
      if (provider && !seenExcerpts.has(provider.excerpt ?? null)) {
        data.push({
          caseId: found.id,
          source: 'PROVIDER',
          provider: provider.provider,
          labels: provider.labels as unknown as Prisma.InputJsonValue,
          excerpt: provider.excerpt?.slice(0, 200) ?? null,
        });
      }
      if (data.length > 0) await tx.autoFlag.createMany({ data });
      await this.core.refreshPriority(tx, found.id);
      if (hold && target.type !== 'USER') await this.enforcement.hold(tx, target.type, target.id);
    });
  }
}
