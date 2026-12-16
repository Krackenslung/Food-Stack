/** What a menu-board TV reads (F-04). Role `menu_board`; the admin page may read the menu too. */
import { request } from '../api-client'
import type { ContentKey, Orientation } from './devices'

export type BoardProduct = {
  id: number
  name: string
  description: string
  image: string
  price: string
  category: string
  soldOut: boolean
}
export type BoardMenu = {
  categories: { category: { id: number; slug: string; name: string }; products: BoardProduct[] }[]
}
export type BoardConfig = {
  published: boolean
  screenCount: number
  orientation: Orientation
  publishedAt: string | null
  screens: {
    screenNumber: number
    inUse: boolean
    contentKey: ContentKey | null
    productId: number | null
  }[]
}
/** Order numbers only: never a name, a total or an item. */
export type BoardOrders = { preparing: string[]; ready: string[] }

export const boardApi = {
  config: () => request<BoardConfig>('/board/config'),
  menu: (lang: string) => request<BoardMenu>(`/board/menu?lang=${lang}`),
  orders: () => request<BoardOrders>('/board/orders'),
  heartbeat: (screenNumber: number, clientId: string) =>
    request<{ duplicate: boolean }>('/board/heartbeat', {
      method: 'POST',
      body: { screenNumber, clientId },
    }),
}
