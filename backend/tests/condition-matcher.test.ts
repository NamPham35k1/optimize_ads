import { describe, it, expect } from 'vitest';
import { ConditionMatcher } from '../src/services/rule-engine/condition-matcher.js';
import { ResolvedMetrics } from '../src/services/meta-api/metric-resolver.js';

describe('ConditionMatcher Unit Tests', () => {
  const baseMetrics: ResolvedMetrics = {
    spend: 450000,
    impressions: 15000,
    clicks: 300,
    cpm: 30000,
    cpc: 1500,
    ctr: 2,
    messagingConversations: 3,
    costPerMessaging: 150000,
    leads: 0,
    purchases: 0,
    isZeroResults: false,
    hasSufficientData: true,
  };

  it('triggers violation when cost per message exceeds threshold with sufficient results', () => {
    const result = ConditionMatcher.evaluate(
      {
        metricType: 'COST_PER_MESSAGING',
        operator: 'GREATER_THAN',
        thresholdValue: 100000,
        minResults: 3,
        minSpend: 0,
      },
      baseMetrics
    );

    expect(result.conditionMet).toBe(true);
    expect(result.currentValue).toBe(150000);
    expect(result.isSufficientData).toBe(true);
  });

  it('does NOT trigger violation when messaging conversations are below minResults', () => {
    // Only 2 messages (minResults = 3)
    const lowSampleMetrics: ResolvedMetrics = {
      ...baseMetrics,
      messagingConversations: 2,
      costPerMessaging: 225000,
    };

    const result = ConditionMatcher.evaluate(
      {
        metricType: 'COST_PER_MESSAGING',
        operator: 'GREATER_THAN',
        thresholdValue: 100000,
        minResults: 3,
        minSpend: 0,
      },
      lowSampleMetrics
    );

    // Must not evaluate/trigger to protect campaign from premature shutdown
    expect(result.conditionMet).toBe(false);
    expect(result.isSufficientData).toBe(false);
    expect(result.reason).toContain('Chưa đủ dữ liệu tối thiểu');
  });

  it('triggers SPEND_WITHOUT_MESSAGES violation when spend exceeds threshold with 0 messages', () => {
    const zeroMsgMetrics: ResolvedMetrics = {
      ...baseMetrics,
      messagingConversations: 0,
      costPerMessaging: 0,
      spend: 250000,
      isZeroResults: true,
    };

    const result = ConditionMatcher.evaluate(
      {
        metricType: 'SPEND_WITHOUT_MESSAGES',
        operator: 'GREATER_THAN_OR_EQUAL',
        thresholdValue: 200000,
        minResults: 0,
        minSpend: 200000,
      },
      zeroMsgMetrics
    );

    expect(result.conditionMet).toBe(true);
    expect(result.currentValue).toBe(250000);
  });

  it('does NOT trigger SPEND_WITHOUT_MESSAGES if spend is below threshold', () => {
    const lowSpendZeroMsg: ResolvedMetrics = {
      ...baseMetrics,
      messagingConversations: 0,
      costPerMessaging: 0,
      spend: 50000,
      isZeroResults: true,
    };

    const result = ConditionMatcher.evaluate(
      {
        metricType: 'SPEND_WITHOUT_MESSAGES',
        operator: 'GREATER_THAN_OR_EQUAL',
        thresholdValue: 200000,
        minResults: 0,
        minSpend: 200000,
      },
      lowSpendZeroMsg
    );

    expect(result.conditionMet).toBe(false);
    expect(result.isSufficientData).toBe(false);
  });

  it('triggers COST_PER_MESSAGING violation when 0 messages and spend >= thresholdValue', () => {
    const zeroMsgHighSpend: ResolvedMetrics = {
      ...baseMetrics,
      messagingConversations: 0,
      costPerMessaging: 0,
      spend: 100000,
      isZeroResults: true,
    };

    const result = ConditionMatcher.evaluate(
      {
        metricType: 'COST_PER_MESSAGING',
        operator: 'GREATER_THAN',
        thresholdValue: 100000,
        minResults: 3,
        minSpend: 0,
      },
      zeroMsgHighSpend
    );

    expect(result.conditionMet).toBe(true);
    expect(result.currentValue).toBe(100000);
    expect(result.thresholdValue).toBe(100000);
    expect(result.isSufficientData).toBe(true);
    expect(result.reason).toContain('chưa có tin nhắn nào');
  });

  it('respects minSpend for COST_PER_MESSAGING when 0 messages and minSpend is explicitly set', () => {
    const zeroMsgSpend: ResolvedMetrics = {
      ...baseMetrics,
      messagingConversations: 0,
      costPerMessaging: 0,
      spend: 80000,
      isZeroResults: true,
    };

    const belowMinSpend = ConditionMatcher.evaluate(
      {
        metricType: 'COST_PER_MESSAGING',
        operator: 'GREATER_THAN',
        thresholdValue: 50000,
        minResults: 3,
        minSpend: 100000,
      },
      zeroMsgSpend
    );

    expect(belowMinSpend.conditionMet).toBe(false);
    expect(belowMinSpend.isSufficientData).toBe(false);

    const aboveMinSpend = ConditionMatcher.evaluate(
      {
        metricType: 'COST_PER_MESSAGING',
        operator: 'GREATER_THAN',
        thresholdValue: 50000,
        minResults: 3,
        minSpend: 100000,
      },
      { ...zeroMsgSpend, spend: 120000 }
    );

    expect(aboveMinSpend.conditionMet).toBe(true);
    expect(aboveMinSpend.currentValue).toBe(120000);
    expect(aboveMinSpend.thresholdValue).toBe(100000);
  });

  it('does NOT trigger COST_PER_MESSAGING for 0 messages when operator is LESS_THAN', () => {
    const zeroMsgHighSpend: ResolvedMetrics = {
      ...baseMetrics,
      messagingConversations: 0,
      costPerMessaging: 0,
      spend: 150000,
      isZeroResults: true,
    };

    const result = ConditionMatcher.evaluate(
      {
        metricType: 'COST_PER_MESSAGING',
        operator: 'LESS_THAN',
        thresholdValue: 50000,
        minResults: 0,
        minSpend: 0,
      },
      zeroMsgHighSpend
    );

    expect(result.conditionMet).toBe(false);
    expect(result.isSufficientData).toBe(false);
  });

  it('does NOT pause COST_PER_MESSAGING campaign with good CPA even when spend exceeds minSpend', () => {
    // Campaign has 5 messages with low CPA (24k <= 50k), total spend (120k) >= minSpend (100k)
    // Must NOT be paused because minSpend only applies to 0-message safeguard on CPA rules
    const goodCpaHighSpend: ResolvedMetrics = {
      ...baseMetrics,
      messagingConversations: 5,
      costPerMessaging: 24000,
      spend: 120000,
      isZeroResults: false,
    };

    const result = ConditionMatcher.evaluate(
      {
        metricType: 'COST_PER_MESSAGING',
        operator: 'GREATER_THAN',
        thresholdValue: 50000,
        minResults: 3,
        minSpend: 100000,
      },
      goodCpaHighSpend
    );

    expect(result.conditionMet).toBe(false);
    expect(result.currentValue).toBe(24000);
    expect(result.isSufficientData).toBe(true);
  });

  it('triggers TOTAL_SPEND violation regardless of whether campaign has messages or not', () => {
    const zeroMsgOverBudget: ResolvedMetrics = {
      ...baseMetrics,
      messagingConversations: 0,
      costPerMessaging: 0,
      spend: 105000,
      impressions: 20,
      hasSufficientData: false,
      isZeroResults: true,
    };

    const withMsgOverBudget: ResolvedMetrics = {
      ...baseMetrics,
      messagingConversations: 4,
      costPerMessaging: 26250,
      spend: 105000,
      isZeroResults: false,
    };

    const rule = {
      metricType: 'TOTAL_SPEND',
      operator: 'GREATER_THAN_OR_EQUAL',
      thresholdValue: 100000,
      minResults: 0,
      minSpend: 0,
    };

    const resZero = ConditionMatcher.evaluate(rule, zeroMsgOverBudget);
    expect(resZero.conditionMet).toBe(true);
    expect(resZero.isSufficientData).toBe(true);

    const resWithMsg = ConditionMatcher.evaluate(rule, withMsgOverBudget);
    expect(resWithMsg.conditionMet).toBe(true);
    expect(resWithMsg.isSufficientData).toBe(true);
  });

  it('never triggers on empty start-of-day data (0 spend, 0 impressions) even for LESS_THAN rules like CTR < 1', () => {
    const emptyDayMetrics: ResolvedMetrics = {
      spend: 0,
      impressions: 0,
      clicks: 0,
      cpm: 0,
      cpc: 0,
      ctr: 0,
      messagingConversations: 0,
      costPerMessaging: 0,
      leads: 0,
      purchases: 0,
      isZeroResults: true,
      hasSufficientData: false,
    };

    const ctrRes = ConditionMatcher.evaluate(
      {
        metricType: 'CTR',
        operator: 'LESS_THAN',
        thresholdValue: 1,
        minResults: 0,
        minSpend: 0,
      },
      emptyDayMetrics
    );
    expect(ctrRes.conditionMet).toBe(false);
    expect(ctrRes.isSufficientData).toBe(false);

    const spendRes = ConditionMatcher.evaluate(
      {
        metricType: 'TOTAL_SPEND',
        operator: 'LESS_THAN',
        thresholdValue: 100000,
        minResults: 0,
        minSpend: 0,
      },
      emptyDayMetrics
    );
    expect(spendRes.conditionMet).toBe(false);
    expect(spendRes.isSufficientData).toBe(false);
  });

  it('does NOT trigger CTR/CPM/CPC rules when impressions are too low (hasSufficientData = false)', () => {
    const earlyMorningMetrics: ResolvedMetrics = {
      ...baseMetrics,
      spend: 1200,
      impressions: 20,
      clicks: 0,
      ctr: 0,
      cpm: 60000,
      hasSufficientData: false,
    };

    const ctrRes = ConditionMatcher.evaluate(
      {
        metricType: 'CTR',
        operator: 'LESS_THAN',
        thresholdValue: 1,
        minResults: 0,
        minSpend: 0,
      },
      earlyMorningMetrics
    );
    expect(ctrRes.conditionMet).toBe(false);
    expect(ctrRes.isSufficientData).toBe(false);

    const cpmRes = ConditionMatcher.evaluate(
      {
        metricType: 'CPM',
        operator: 'GREATER_THAN',
        thresholdValue: 50000,
        minResults: 0,
        minSpend: 0,
      },
      earlyMorningMetrics
    );
    expect(cpmRes.conditionMet).toBe(false);
    expect(cpmRes.isSufficientData).toBe(false);
  });
});
