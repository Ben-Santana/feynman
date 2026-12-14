// Which first-visit introductions an account has already seen on this browser.
export type OnboardingStep = 'welcome' | 'chat'
export type OnboardingSeen = Record<OnboardingStep, boolean>

const key = (accountId: string) => `feynman:${accountId}:onboarding`

export function loadOnboarding(accountId: string): OnboardingSeen {
  try {
    const saved = JSON.parse(localStorage.getItem(key(accountId)) || '{}')
    return { welcome: saved?.welcome === true, chat: saved?.chat === true }
  } catch { return { welcome: false, chat: false } }
}

export function saveOnboarding(accountId: string, seen: OnboardingSeen) {
  try { localStorage.setItem(key(accountId), JSON.stringify(seen)) } catch { /* Without storage the introduction shows again next visit. */ }
}
