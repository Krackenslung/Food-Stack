/**
 * Build-time constant: the only address the app opens. Set EXPO_PUBLIC_FOODSTACK_URL when building
 * (for example https://app.foodstack.example/staff/pos). No login and no Stripe key live here.
 */
export const FOODSTACK_URL: string =
  process.env.EXPO_PUBLIC_FOODSTACK_URL ?? 'https://foodstack.invalid/staff/pos'

export const FOODSTACK_ORIGIN: string = new URL(FOODSTACK_URL).origin
