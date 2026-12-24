/**
 * What the server really answers the shop's checkout and order screens, recorded by the server repo's
 * tests/orders/integration/StorefrontOrderFixtures.test.js (see that file to re-record).
 *
 * The example throughout: 2 × milk at £2.50 and £1 delivery: £6, bought on Tuesday 5 January 2027.
 */

import recorded from "./recorded.json";
import { api, type FakeReply } from "../fakeApi";

type Recorded = Record<string, { status: number; body: { success?: boolean; message?: string; data?: any } }>;
const all = recorded as Recorded;

export type OrderState = "paid" | "mixedRefunded" | "credit" | "creditRefunded";

/** A recorded answer as the fake server's reply (a fresh copy each time). */
export const reply = (name: string): FakeReply => {
  if (!all[name]) throw new Error(`orderFixtures: nothing recorded as "${name}"`);
  return JSON.parse(JSON.stringify(all[name]));
};
export const messageOf = (name: string) => all[name].body.message as string;
export const dataOf = (name: string) => all[name].body.data;
export const orderOf = (state: OrderState) => dataOf(`${state}.order`).order;

/** The server answers the order screens as it would for an order in this state. */
export const serveOrder = (state: OrderState) => {
  api.on("GET", "/portal/orders", reply(`${state}.list`));
  api.on("GET", "/portal/orders/:orderId", reply(`${state}.order`));
  api.on("GET", "/portal/addresses", reply("addresses"));
  return orderOf(state)._id as string;
};

/** A basket with 2 × milk, as the shop saves it. */
export const milkBasket = (quantity = 2) => {
  const { productId, variantId } = dataOf("product");
  const variant = { id: variantId, name: "1 litre", price: 2.5, stockQuantity: 20 };
  return { items: [{ product: { id: productId, name: "Milk", price: 2.5, images: ["/milk.png"], variants: [variant] }, variant, quantity }], deals: [] };
};
