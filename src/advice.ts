// Reminds of safety steps not done yet. Each reminder stops once its step is done.
import { t } from './words.ts'

export interface Safety {
  twoStep: boolean // Telegram two-step verification is on
  spareAdmin: boolean // another account is also an admin of the store
}

export function advice({ twoStep, spareAdmin }: Safety): string[] {
  const lines: string[] = []
  if (!twoStep) lines.push(t.twoStep)
  if (!spareAdmin) lines.push(t.spareAdmin)
  return lines.length > 0 ? ['', t.safer, ...lines.map((line) => '  - ' + line)] : []
}
