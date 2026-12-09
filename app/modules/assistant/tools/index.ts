import { createActivityTools } from './activity-tools';
import { createBillingTools } from './billing-tools';
import { createClusterTools } from './cluster-tools';
import { createContactTools } from './contact-tools';
import { createCustomerTools } from './customer-tools';
import { createFraudTools } from './fraud-tools';
import { createMetricsTools } from './metrics-tools';
import { createResourceTools } from './resource-tools';
import { createSentryTools } from './sentry-tools';
import { createSpendTools } from './spend-tools';
import { createUtilityTools } from './utility-tools';
import { createWikiTools } from './wiki-tools';

interface ToolDeps {
  accessToken: string;
}

export function createAssistantTools({ accessToken }: ToolDeps) {
  return {
    ...createCustomerTools({ accessToken }),
    ...createContactTools({ accessToken }),
    ...createBillingTools({ accessToken }),
    ...createResourceTools({ accessToken }),
    ...createActivityTools({ accessToken }),
    ...createFraudTools({ accessToken }),
    ...createMetricsTools({ accessToken }),
    ...createSentryTools(),
    ...createClusterTools(),
    ...createSpendTools(),
    ...createUtilityTools(),
    ...createWikiTools(),
  };
}
