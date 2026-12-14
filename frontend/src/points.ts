import { useSyncExternalStore } from 'react'
import { accountSignal, requireAccount, supabase } from './accounts.ts'

/** points is null for admins, whose balance is unlimited. */
export type Wallet = { points: number | null; owned: string[] }
export type PointAward = { kind: 'item' | 'level' | 'concept'; points: number }
/** The latest points earned in a chat turn; tier is the largest kind in it. */
export type PointGain = { id: number; amount: number; tier: PointAward['kind'] }
type WalletState = { wallet: Wallet | null; error: string; gain?: PointGain }

export function createWalletStore({ client = supabase, getAccount = requireAccount, getSignal = accountSignal } = {}) {
  let state: WalletState = { wallet: null, error: '' }
  let accountId = ''
  let latest = 0
  const listeners = new Set<() => void>()
  function publish(next: WalletState) {
    state = next
    listeners.forEach(listener => listener())
  }
  function startRequest() {
    const id = getAccount().id
    if (id !== accountId) { accountId = id; publish({ wallet: null, error: '' }) }
    return ++latest
  }

  async function refreshWallet() {
    const request = startRequest(), signal = getSignal()
    const { data, error } = await client().rpc('cosmetic_wallet').abortSignal(signal)
    if (signal.aborted || request !== latest) return
    publish(error ? { ...state, error: 'Could not load your points. Reload to try again.' } : { ...state, wallet: data as Wallet, error: '' })
  }
  async function purchaseCosmetic(item: string) {
    const request = startRequest(), signal = getSignal()
    const { data, error } = await client().rpc('purchase_cosmetic', { target_item: item }).abortSignal(signal)
    signal.throwIfAborted()
    if (error) {
      void refreshWallet()
      throw new Error(error.code === '23514' ? 'Not enough points.' : 'Could not complete the purchase. Try again.')
    }
    if (request === latest) publish({ ...state, wallet: data as Wallet, error: '' })
    else void refreshWallet()
  }
  // The server has already saved these, so add them without another request.
  function earnPoints(awards: PointAward[] = []) {
    const amount = awards.reduce((sum, award) => sum + award.points, 0)
    if (!amount) return
    const tier = (['concept', 'level', 'item'] as const).find(kind => awards.some(award => award.kind === kind)) ?? 'item'
    const wallet = state.wallet && state.wallet.points !== null ? { ...state.wallet, points: state.wallet.points + amount } : state.wallet
    publish({ ...state, wallet, gain: { id: (state.gain?.id ?? 0) + 1, amount, tier } })
  }
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  return { refreshWallet, purchaseCosmetic, earnPoints, subscribe, getState: () => state }
}

const store = createWalletStore()
export const { refreshWallet, purchaseCosmetic, earnPoints } = store
export const useWallet = () => useSyncExternalStore(store.subscribe, store.getState)
