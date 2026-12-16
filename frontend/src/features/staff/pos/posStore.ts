import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type { StateStorage } from 'zustand/middleware'
import type { FulfillmentType } from '../../../lib/api/types'
import type { PeyAttempt } from '../../../lib/api/pos'
import { cartItemKey } from '../../cart/cartStore'
import type { CartItem, NewCartItem } from '../../cart/cartStore'

export type PosStep = 'products' | 'order' | 'waiting' | 'pay'
export type PosMethod = 'cash' | 'codi'

/** The order that was created on the server and is waiting for money. */
export type PosPending = {
  orderId: number
  orderNumber: string
  total: string
  /** How the server expects it to be paid. It is fixed when the order is created. */
  paymentMethod: 'counter' | 'codi'
  /** True for the basket on this screen; false for an order taken from the waiting list. */
  own: boolean
  itemCount: number
}

export type PosDone = {
  orderId: number
  /** ISO time the register showed the payment as received. */
  paidAt: string
  orderNumber: string
  total: string
  method: PosMethod
  received?: string
  change?: string
}

export type PosState = {
  items: CartItem[]
  fulfillmentType: FulfillmentType
  customerName: string
  promoCode: string
  step: PosStep
  method: PosMethod | null
  /** Idempotency-Key of the current charge attempt; reused on a retry, dropped on success. */
  attemptKey: string | null
  attemptFor: string | null
  pending: PosPending | null
  /** Digits keyed on the cash keypad, as cents ("5000" = 50.00). */
  cashDigits: string
  /** Open pey charge. The customer's phone is never stored, only the last 4 digits. */
  pey: PeyAttempt | null
  done: PosDone | null
  registerId: number | null
}

type Actions = {
  addProduct: (product: Pick<NewCartItem, 'productId' | 'name' | 'image'>) => void
  setQuantity: (key: string, quantity: number) => void
  replaceItem: (key: string, item: NewCartItem) => void
  setFulfillment: (value: FulfillmentType) => void
  setCustomerName: (value: string) => void
  setPromoCode: (value: string) => void
  setStep: (step: PosStep) => void
  setMethod: (method: PosMethod | null) => void
  setAttempt: (key: string | null, forBasket: string | null) => void
  setPending: (pending: PosPending | null) => void
  setCashDigits: (digits: string) => void
  setPey: (pey: PeyAttempt | null) => void
  setDone: (done: PosDone | null) => void
  setRegister: (id: number) => void
  /** Give a waiting order back to the list, or leave a cancelled one: the basket stays. */
  release: () => void
  /** After a payment: a fresh register, unless the order came from the waiting list, in which
   * case the basket that was being rung up is still there. */
  nextSale: () => void
  /** Back to an empty register for the next customer. */
  reset: () => void
}

const MAX_QTY = 99

const INITIAL: PosState = {
  items: [],
  fulfillmentType: 'pickup',
  customerName: '',
  promoCode: '',
  step: 'products',
  method: null,
  attemptKey: null,
  attemptFor: null,
  pending: null,
  cashDigits: '',
  pey: null,
  done: null,
  registerId: null,
}

/** The part of the state that belongs to one charge. */
const PAYMENT = {
  method: null,
  attemptKey: null,
  attemptFor: null,
  pending: null,
  cashDigits: '',
  pey: null,
  done: null,
} satisfies Partial<PosState>

function storage(): StateStorage {
  try {
    if (window.sessionStorage) return window.sessionStorage
  } catch {
    /* fall through */
  }
  const memory = new Map<string, string>()
  return {
    getItem: (name) => memory.get(name) ?? null,
    setItem: (name, value) => void memory.set(name, value),
    removeItem: (name) => void memory.delete(name),
  }
}

export const usePosStore = create<PosState & Actions>()(
  persist(
    (set) => ({
      ...INITIAL,
      addProduct: (product) =>
        set((state) => {
          if (state.pending) return state
          const base = { ...product, quantity: 1, ingredients: [], notes: '' }
          const key = cartItemKey(base)
          const found = state.items.find((item) => item.key === key)
          return {
            items: found
              ? state.items.map((item) =>
                  item.key === key
                    ? { ...item, quantity: Math.min(MAX_QTY, item.quantity + 1) }
                    : item,
                )
              : [...state.items, { ...base, key }],
          }
        }),
      setQuantity: (key, quantity) =>
        set((state) =>
          state.pending
            ? state
            : {
                items:
                  quantity <= 0
                    ? state.items.filter((item) => item.key !== key)
                    : state.items.map((item) =>
                        item.key === key
                          ? { ...item, quantity: Math.min(MAX_QTY, quantity) }
                          : item,
                      ),
              },
        ),
      replaceItem: (key, item) =>
        set((state) => {
          if (state.pending) return state
          const newKey = cartItemKey(item)
          const index = state.items.findIndex((row) => row.key === key)
          const others = state.items.filter((row) => row.key !== key)
          const clash = others.find((row) => row.key === newKey)
          if (clash) {
            return {
              items: others.map((row) =>
                row.key === newKey
                  ? { ...row, quantity: Math.min(MAX_QTY, row.quantity + item.quantity) }
                  : row,
              ),
            }
          }
          const next = [...others]
          next.splice(Math.max(0, index), 0, { ...item, key: newKey })
          return { items: next }
        }),
      setFulfillment: (fulfillmentType) => set({ fulfillmentType }),
      setCustomerName: (customerName) => set({ customerName }),
      setPromoCode: (promoCode) => set({ promoCode }),
      setStep: (step) => set({ step }),
      setMethod: (method) => set({ method }),
      setAttempt: (attemptKey, attemptFor) => set({ attemptKey, attemptFor }),
      setPending: (pending) => set({ pending }),
      setCashDigits: (cashDigits) => set({ cashDigits }),
      setPey: (pey) => set({ pey }),
      setDone: (done) => set({ done }),
      setRegister: (registerId) => set({ registerId }),
      release: () =>
        set((state) => ({
          ...PAYMENT,
          step: state.items.length > 0 ? 'order' : 'products',
        })),
      nextSale: () =>
        set((state) =>
          state.pending && !state.pending.own
            ? { ...PAYMENT, step: state.items.length > 0 ? 'order' : 'products' }
            : { ...INITIAL, registerId: state.registerId },
        ),
      reset: () => set((state) => ({ ...INITIAL, registerId: state.registerId })),
    }),
    {
      name: 'foodstack-pos',
      storage: createJSONStorage(storage),
      version: 2, // 2: PosPending and PosDone carry the order id, its method and its origin
    },
  ),
)

/**
 * The whole cashier state (order, step, open charge). The customer display (F-02) mirrors it
 * through this hook, so keep it free of anything the customer must not see.
 */
export const usePosState = () => usePosStore()

/** Stable key of a basket: same lines, fulfillment and promo give the same key. */
export const basketKey = (state: Pick<PosState, 'items' | 'fulfillmentType' | 'promoCode'>) =>
  JSON.stringify([
    state.fulfillmentType,
    state.promoCode.trim().toUpperCase(),
    state.items.map((item) => [item.key, item.quantity]),
  ])

/** "50.00" from keypad cents. */
export function digitsToAmount(digits: string): string {
  const cents = digits.replace(/^0+/, '') || '0'
  const padded = cents.padStart(3, '0')
  return `${padded.slice(0, -2)}.${padded.slice(-2)}`
}

/** Compare two decimal strings ("50.00" >= "48.00") without floating point. */
export const amountAtLeast = (a: string, b: string) =>
  Math.round(Number(a) * 100) >= Math.round(Number(b) * 100)

export const newAttemptKey = () =>
  `pos-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`.slice(
    0,
    64,
  )

export type WidthClass = 'phone' | 'stack' | 'wide'

/** Phone: one step at a time. Stack (tablets and monitors held upright): the order is pinned under
 * the products. Wide: the order is a column on the right. */
export const widthClassOf = (width: number, height = 0): WidthClass =>
  width < 768 ? 'phone' : width < 1024 || height > width ? 'stack' : 'wide'

export type Viewport = {
  layout: WidthClass
  /** Tablets: the waiting list folds into one line so the products keep the space. */
  compact: boolean
}

const readViewport = (): Viewport => {
  const { innerWidth: width, innerHeight: height } = window
  return {
    layout: widthClassOf(width, height),
    compact: width >= 768 && Math.max(width, height) <= 1366,
  }
}

/** Layout from the viewport; follows rotation and resizing. */
export function useViewport(): Viewport {
  const [viewport, setViewport] = useState(readViewport)
  useEffect(() => {
    const onResize = () =>
      setViewport((old) => {
        const next = readViewport()
        return old.layout === next.layout && old.compact === next.compact ? old : next
      })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return viewport
}
