/**
 * What the server really answers the shop's subscription screens, recorded by the server repo's
 * tests/subscriptions/integration/StorefrontFixtures.test.js (see that file to re-record).
 *
 * The example throughout: 2 × whole milk at £2.50 every Sunday (£6 a week with delivery), signed up on
 * Tuesday 5 January 2027; Sunday 10th is paid and its cut-off is Friday 8th at 22:00.
 */

import recorded from "./recorded.json";
import { afterEach, vi } from "vitest";
import { api, type FakeReply } from "../fakeApi";

type Recorded = Record<string, { status: number; body: { success: boolean; message?: string; data?: any } }>;
const all = recorded as Recorded;

export type SubscriptionState = "active" | "paused" | "cancelled" | "afterCutoff" | "changeWaiting" | "cancelling"
  | "paymentFailed" | "twoDays" | "monthly" | "withAddOn";

/** A recorded answer as the fake server's reply (a fresh copy each time). */
export const reply = (name: string): FakeReply => {
  const recordedReply = all[name];
  if (!recordedReply) throw new Error(`subscriptionFixtures: nothing recorded as "${name}"`);
  return JSON.parse(JSON.stringify(recordedReply));
};

/** The server's message in a recorded answer. */
export const messageOf = (name: string) => all[name].body.message as string;

export const subscriptionOf = (state: SubscriptionState) => all[`${state}.subscription`].body.data.subscription;

// When each state was recorded: the shop's clock is set to the same moment, so its dates and limits match.
const RECORDED_AT: Record<SubscriptionState, string> = {
  active: "2027-01-05T10:00:00Z", paused: "2027-01-05T10:00:00Z", cancelled: "2027-01-05T10:00:00Z",
  afterCutoff: "2027-01-09T10:00:00Z", changeWaiting: "2027-01-09T10:00:00Z", cancelling: "2027-01-09T10:00:00Z",
  paymentFailed: "2027-01-13T10:00:00Z", twoDays: "2027-01-05T10:00:00Z", monthly: "2027-01-05T10:00:00Z",
  withAddOn: "2027-01-05T10:00:00Z",
};
afterEach(() => { vi.useRealTimers(); });

/** The server answers the subscription screens as it would for a subscription in this state. */
export const serveSubscription = (state: SubscriptionState, { setClock = true } = {}) => {
  if (setClock) {
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    vi.setSystemTime(new Date(RECORDED_AT[state]));
  }
  const id = subscriptionOf(state)._id;
  api.on("GET", "/portal/subscriptions", reply(`${state}.list`));
  api.on("GET", "/portal/subscriptions/settings", reply("settings"));
  api.on("GET", "/portal/subscriptions/:subscriptionId", reply(`${state}.subscription`));
  api.on("GET", "/portal/subscriptions/:subscriptionId/deliveries", reply(`${state}.deliveries`));
  api.on("GET", "/portal/addresses", { status: 200, body: { success: true, data: { addresses: [] } } });
  return id as string;
};
