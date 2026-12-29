// Reminds of safety steps not done yet. Each reminder stops once its step is done.
export interface Safety {
  twoStep: boolean // Telegram two-step verification is on
  spareAdmin: boolean // another account is also an admin of the store
}

export function advice({ twoStep, spareAdmin }: Safety): string[] {
  const lines: string[] = []
  if (!twoStep) lines.push('Turn on two-step verification: Telegram > Settings > Privacy and Security > Two-Step Verification.')
  if (!spareAdmin) lines.push('Make another Telegram account of your own an admin of the store channel. If this account is ever blocked, that one still gets in.')
  return lines.length > 0 ? ['', 'To keep your store safer (see "Keep your store safe" in README.md):', ...lines.map((line) => '  - ' + line)] : []
}
