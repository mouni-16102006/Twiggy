import { EventEmitter } from "node:events";
import { config } from "../config.js";
import { ORDER_LIFECYCLE, type OrderRecord, type OrderStatus } from "../types.js";
import { getAllActiveOrdersForSimulator, updateOrderStatusInternal } from "./commerce.js";

class OrderEventBus extends EventEmitter {}

export const orderEvents = new OrderEventBus();
orderEvents.setMaxListeners(100);

let timer: NodeJS.Timeout | null = null;

export function emitOrderUpdate(order: OrderRecord): void {
  orderEvents.emit(`order:${order.id}`, order);
  orderEvents.emit(`user:${order.user_id}`, order);
}

export function advanceOrderStatus(orderId: string): OrderRecord | null {
  const active = getAllActiveOrdersForSimulator().find((o) => o.id === orderId);
  if (!active) return null;
  const idx = ORDER_LIFECYCLE.indexOf(active.status);
  if (idx === -1 || idx >= ORDER_LIFECYCLE.length - 1) return active;
  const nextStatus: OrderStatus = ORDER_LIFECYCLE[idx + 1];
  const updated = updateOrderStatusInternal(orderId, nextStatus);
  if (updated) {
    emitOrderUpdate(updated);
  }
  return updated;
}

export function startOrderSimulator(intervalMs = config.orderSimIntervalMs): void {
  if (timer) return;
  timer = setInterval(() => {
    try {
      const activeOrders = getAllActiveOrdersForSimulator();
      const now = Date.now();
      for (const order of activeOrders) {
        const elapsed = now - new Date(order.updated_at).getTime();
        if (elapsed >= intervalMs) {
          advanceOrderStatus(order.id);
        }
      }
    } catch (err) {
      console.error("[OrderSimulator] tick error:", err);
    }
  }, Math.max(2000, Math.min(intervalMs, 5000)));
  timer.unref();
}

export function stopOrderSimulator(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
