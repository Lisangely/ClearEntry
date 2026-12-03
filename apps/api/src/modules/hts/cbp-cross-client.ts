import {
  CBP_CROSS_AUTOMATED_RETRIEVAL_ENABLED,
  CBP_CROSS_SEARCH_URL,
} from "@clearentry/shared";

export interface CrossAutomatedSearchResult {
  enabled: false;
  reason: string;
  officialSearchUrl: string;
  probedStatus?: number | null;
}

/**
 * Mode B adapter — automated CROSS retrieval.
 * Kept disabled: official https://rulings.cbp.gov/api returned HTTP 403 from this
 * environment, and unsupported scraping is not permitted.
 */
export async function searchCrossAutomated(_query: string): Promise<CrossAutomatedSearchResult> {
  if (!CBP_CROSS_AUTOMATED_RETRIEVAL_ENABLED) {
    return {
      enabled: false,
      reason:
        "Automated CROSS retrieval is disabled. Use manual ruling research/import (Mode A) with verified official URLs.",
      officialSearchUrl: CBP_CROSS_SEARCH_URL,
      probedStatus: null,
    };
  }

  return {
    enabled: false,
    reason: "Automated mode flag is set but no permitted client implementation is active.",
    officialSearchUrl: CBP_CROSS_SEARCH_URL,
    probedStatus: null,
  };
}

export function getCrossAutomationStatus() {
  return {
    automatedRetrievalEnabled: CBP_CROSS_AUTOMATED_RETRIEVAL_ENABLED,
    officialSearchUrl: CBP_CROSS_SEARCH_URL,
    mode: "manual_research_required" as const,
    note:
      "Register verified rulings manually after researching on rulings.cbp.gov. Automated API access is not enabled.",
  };
}
