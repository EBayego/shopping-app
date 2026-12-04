export interface PremiumStatus {
  actorId: string;
  enforcementEnabled: boolean;
  policyVersion: number;
  active: boolean;
  accountLinked: boolean;
  canUseAi: boolean;
  canUseTemplates: boolean;
  aiMonthlyLimit: number | null;
  aiRemaining: number | null;
  periodEnd: string | null;
  hasSubscription: boolean;
  verificationRequired: boolean;
}
