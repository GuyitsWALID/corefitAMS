export type Translate = (en: string, am: string) => string

export const tr = (am: boolean): Translate => (en, amharic) => am ? amharic : en

export function roleLabel(role: string, am: boolean) {
  if (!am) return role.replaceAll('_', ' ')
  return ({
    organization_administrator: 'የድርጅት አስተዳዳሪ',
    branch_manager: 'የቅርንጫፍ ሥራ አስኪያጅ',
    head_coach: 'ዋና አሰልጣኝ',
    performance_coach: 'የአፈጻጸም አሰልጣኝ',
    system_administrator: 'የሲስተም አስተዳዳሪ',
    programme_lead: 'የፕሮግራም መሪ',
  } as Record<string, string>)[role] ?? role.replaceAll('_', ' ')
}

export function actionLabel(action: string, am: boolean) {
  if (!am) return action.replaceAll('_', ' ')
  return ({
    entry: 'ሙከራዎችን መዝግብ',
    finalize: 'ውጤቶችን አጠናቅቅ',
    register_athletes: 'አትሌቶችን መዝግብ',
    manage_invitations: 'ግብዣዎችን አስተዳድር',
  } as Record<string, string>)[action] ?? action.replaceAll('_', ' ')
}
