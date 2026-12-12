import { ResolvedMetrics, MetricResolver } from '../meta-api/metric-resolver.js';

export interface ConditionRuleConfig {
  metricType: string; // "COST_PER_MESSAGING", "SPEND_WITHOUT_MESSAGES", "CPM", "CPC", "CTR", "TOTAL_SPEND"
  operator: string;   // "GREATER_THAN", "GREATER_THAN_OR_EQUAL", "LESS_THAN", "LESS_THAN_OR_EQUAL"
  thresholdValue: number;
  minResults: number; // e.g. at least 3 messages before evaluating cost per message
  minSpend: number;   // e.g. spent at least 200,000 VND for zero-message rule
}

export interface MatchResult {
  conditionMet: boolean;
  currentValue: number;
  thresholdValue: number;
  isSufficientData: boolean;
  reason: string;
}

export class ConditionMatcher {
  /**
   * Compares two numbers with an operator.
   */
  public static compare(left: number, op: string, right: number): boolean {
    switch (op) {
      case 'GREATER_THAN':
        return left > right;
      case 'GREATER_THAN_OR_EQUAL':
        return left >= right;
      case 'LESS_THAN':
        return left < right;
      case 'LESS_THAN_OR_EQUAL':
        return left <= right;
      default:
        return false;
    }
  }

  public static getOperatorSymbol(op: string): string {
    switch (op) {
      case 'GREATER_THAN':
        return '>';
      case 'GREATER_THAN_OR_EQUAL':
        return '>=';
      case 'LESS_THAN':
        return '<';
      case 'LESS_THAN_OR_EQUAL':
        return '<=';
      default:
        return op;
    }
  }

  /**
   * Evaluate if an entity's metrics match the rule condition.
   */
  public static evaluate(rule: ConditionRuleConfig, metrics: ResolvedMetrics): MatchResult {
    const symbol = this.getOperatorSymbol(rule.operator);

    // Global Start-of-Day / No-Data Safeguard:
    // At 00:00 (new day reset) or before an entity starts delivering, Meta returns empty insights
    // (spend = 0, impressions = 0, clicks = 0). Never trigger a violation on empty data!
    if (
      metrics.spend <= 0 &&
      metrics.impressions <= 0 &&
      metrics.clicks <= 0 &&
      metrics.messagingConversations <= 0
    ) {
      return {
        conditionMet: false,
        currentValue: 0,
        thresholdValue: rule.thresholdValue,
        isSufficientData: false,
        reason:
          'Chưa có dữ liệu chi tiêu/hiển thị trong kỳ báo cáo (đầu ngày mới hoặc chưa phân phối). Bỏ qua để tránh tắt nhầm.',
      };
    }

    // Case 1: Special rule for High Spend with Zero Messages
    if (rule.metricType === 'SPEND_WITHOUT_MESSAGES') {
      const spend = metrics.spend;
      const effectiveMinSpend = rule.minSpend > 0 ? rule.minSpend : rule.thresholdValue;

      if (metrics.messagingConversations === 0) {
        if (effectiveMinSpend > 0 && spend >= effectiveMinSpend) {
          return {
            conditionMet: true,
            currentValue: spend,
            thresholdValue: effectiveMinSpend,
            isSufficientData: true,
            reason: `Đã chi tiêu ${spend.toLocaleString('vi-VN')} đ nhưng chưa có tin nhắn nào (vượt ngưỡng chi ${effectiveMinSpend.toLocaleString('vi-VN')} đ)`,
          };
        } else {
          return {
            conditionMet: false,
            currentValue: spend,
            thresholdValue: effectiveMinSpend,
            isSufficientData: false,
            reason: `Chưa có tin nhắn nhưng chi tiêu (${spend.toLocaleString('vi-VN')} đ) chưa đạt ngưỡng tối thiểu ${effectiveMinSpend.toLocaleString('vi-VN')} đ để đánh giá`,
          };
        }
      } else {
        return {
          conditionMet: false,
          currentValue: spend,
          thresholdValue: effectiveMinSpend,
          isSufficientData: true,
          reason: `Chiến dịch đã có ${metrics.messagingConversations} tin nhắn, không áp dụng quy tắc 0 kết quả`,
        };
      }
    }

    // Case 2: Cost Per Messaging Conversation
    if (rule.metricType === 'COST_PER_MESSAGING') {
      const isUpperBoundCheck =
        rule.operator === 'GREATER_THAN' || rule.operator === 'GREATER_THAN_OR_EQUAL';

      // When there are 0 messages, check spend against minSpend (if set) or thresholdValue
      // so campaigns that burn budget with 0 messages still get auto-paused.
      // Campaigns that already have messages are evaluated strictly by costPerMessaging (CPA).
      if (metrics.messagingConversations === 0) {
        if (isUpperBoundCheck) {
          const zeroMsgSpendThreshold = rule.minSpend > 0 ? rule.minSpend : rule.thresholdValue;
          if (zeroMsgSpendThreshold > 0 && metrics.spend >= zeroMsgSpendThreshold) {
            return {
              conditionMet: true,
              currentValue: metrics.spend,
              thresholdValue: zeroMsgSpendThreshold,
              isSufficientData: true,
              reason: `Đã chi tiêu ${metrics.spend.toLocaleString('vi-VN')} đ nhưng chưa có tin nhắn nào (vượt ngưỡng ${zeroMsgSpendThreshold.toLocaleString('vi-VN')} đ)`,
            };
          }

          return {
            conditionMet: false,
            currentValue: metrics.spend,
            thresholdValue: zeroMsgSpendThreshold,
            isSufficientData: false,
            reason: `Chưa có tin nhắn nào và chi tiêu (${metrics.spend.toLocaleString('vi-VN')} đ) chưa đạt ngưỡng ${zeroMsgSpendThreshold.toLocaleString('vi-VN')} đ để tự động tắt.`,
          };
        }

        return {
          conditionMet: false,
          currentValue: 0,
          thresholdValue: rule.thresholdValue,
          isSufficientData: false,
          reason: `Chưa đủ dữ liệu tối thiểu: Chưa có tin nhắn nào (0/${rule.minResults}) để tính chi phí mỗi tin nhắn.`,
        };
      }

      // Must have at least minResults messages before evaluating average cost!
      if (metrics.messagingConversations < rule.minResults) {
        return {
          conditionMet: false,
          currentValue: metrics.costPerMessaging,
          thresholdValue: rule.thresholdValue,
          isSufficientData: false,
          reason: `Chưa đủ dữ liệu tối thiểu: Mới có ${metrics.messagingConversations}/${rule.minResults} tin nhắn. Không đánh giá sớm để tránh tắt oan.`,
        };
      }

      const isViolating = this.compare(metrics.costPerMessaging, rule.operator, rule.thresholdValue);
      return {
        conditionMet: isViolating,
        currentValue: metrics.costPerMessaging,
        thresholdValue: rule.thresholdValue,
        isSufficientData: true,
        reason: isViolating
          ? `Chi phí mỗi tin nhắn (${metrics.costPerMessaging.toLocaleString('vi-VN')} đ) ${symbol} ngưỡng ${rule.thresholdValue.toLocaleString('vi-VN')} đ (Đã có ${metrics.messagingConversations} tin nhắn)`
          : `Chi phí mỗi tin nhắn (${metrics.costPerMessaging.toLocaleString('vi-VN')} đ) nằm trong ngưỡng an toàn ${symbol} ${rule.thresholdValue.toLocaleString('vi-VN')} đ`,
      };
    }

    // Case 3: Total Spend / Target Budget Cap (triggers regardless of messages)
    if (rule.metricType === 'TOTAL_SPEND') {
      const spend = metrics.spend;
      const effectiveThreshold = rule.thresholdValue > 0 ? rule.thresholdValue : rule.minSpend;
      const isViolating =
        effectiveThreshold > 0 && this.compare(spend, rule.operator, effectiveThreshold);

      return {
        conditionMet: isViolating,
        currentValue: spend,
        thresholdValue: effectiveThreshold,
        isSufficientData: true,
        reason: isViolating
          ? `Tổng chi tiêu (${spend.toLocaleString('vi-VN')} đ) ${symbol} ngân sách đặt ra (${effectiveThreshold.toLocaleString('vi-VN')} đ) — ${metrics.messagingConversations} tin nhắn`
          : `Tổng chi tiêu (${spend.toLocaleString('vi-VN')} đ) chưa vượt ngân sách đặt ra (${effectiveThreshold.toLocaleString('vi-VN')} đ) — ${metrics.messagingConversations} tin nhắn`,
      };
    }

    // Case 4: Pancake POS Ads Cost / Revenue % (Tỷ lệ Chi phí Ads / Doanh thu)
    if (rule.metricType === 'ADS_COST_REVENUE_PERCENT') {
      if (metrics.costRevenuePercent === undefined || metrics.costRevenuePercent === null) {
        return {
          conditionMet: false,
          currentValue: 0,
          thresholdValue: rule.thresholdValue,
          isSufficientData: false,
          reason: 'Chưa có dữ liệu tỷ lệ Chi phí Ads / Doanh thu từ Pancake để đánh giá.',
        };
      }
      const costPercent = metrics.costRevenuePercent;
      const isViolating = this.compare(costPercent, rule.operator, rule.thresholdValue);
      return {
        conditionMet: isViolating,
        currentValue: costPercent,
        thresholdValue: rule.thresholdValue,
        isSufficientData: true,
        reason: isViolating
          ? `Tỷ lệ Chi phí Ads / Doanh thu (${costPercent}%) ${symbol} ngưỡng an toàn (${rule.thresholdValue}%)`
          : `Tỷ lệ Chi phí Ads / Doanh thu (${costPercent}%) nằm trong mức cho phép (${rule.thresholdValue}%)`,
      };
    }

    // Case 5: Other standard metrics (CPM, CPC, CTR)
    // Require sufficient delivery data (impressions > 50 and spend/clicks > 0) so early-morning
    // 0-click / low-impression noise (e.g. CTR = 0% at 00:05) never pauses campaigns!
    const currentValue = MetricResolver.extractValueByMetricType(metrics, rule.metricType);
    if (!metrics.hasSufficientData) {
      return {
        conditionMet: false,
        currentValue,
        thresholdValue: rule.thresholdValue,
        isSufficientData: false,
        reason: `Chưa đủ dữ liệu tối thiểu để đánh giá ${rule.metricType} (mới có ${metrics.impressions} lượt hiển thị, chi tiêu ${metrics.spend.toLocaleString('vi-VN')} đ). Bỏ qua để tránh tắt nhầm đầu ngày.`,
      };
    }

    const isViolating = this.compare(currentValue, rule.operator, rule.thresholdValue);

    return {
      conditionMet: isViolating,
      currentValue,
      thresholdValue: rule.thresholdValue,
      isSufficientData: true,
      reason: isViolating
        ? `Chỉ số ${rule.metricType} (${currentValue}) ${symbol} ngưỡng ${rule.thresholdValue}`
        : `Chỉ số ${rule.metricType} (${currentValue}) trong giới hạn an toàn`,
    };
  }
}
