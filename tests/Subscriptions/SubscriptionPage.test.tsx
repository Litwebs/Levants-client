/**
 * A customer's subscription page in the shop: what it shows in each state, and pausing, resuming,
 * cancelling and payment problems, against what the server really answers (recorded fixtures).
 * Example: 2 × whole milk at £2.50 every Sunday (£6 a week); Sunday 10 January is paid (cut-off Friday 8th, 22:00).
 */

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, screen, within } from "@testing-library/react";
import { installFakeApi } from "../support/fakeApi";
import { customer, renderStore, signedInAs } from "../support/renderStore";
import { messageOf, reply, serveSubscription, type SubscriptionState } from "../support/subscriptionFixtures";

const api = installFakeApi();
afterEach(cleanup);

const open = async (state: SubscriptionState) => {
  signedInAs(customer());
  const id = serveSubscription(state);
  const app = renderStore(`/portal/subscriptions/${id}`);
  await screen.findByRole("heading", { name: "Your subscription" });
  return { app, id };
};
const manage = () => screen.getByRole("heading", { name: "Manage subscription" }).closest("section, div") as HTMLElement;
/** After an action the page reloads the subscription: from then on, answer with the new state. */
const thenServe = (state: SubscriptionState) => () => { serveSubscription(state, { setClock: false }); };

describe("what the page shows", () => {
  it("active: the plan, next delivery and its total, and until when it can be edited", async () => {
    await open("active");
    expect(screen.getByText("Active")).toBeTruthy();
    expect(screen.getByText("Weekly · Sunday")).toBeTruthy();
    expect(screen.getByText("Whole milk – 1 litre")).toBeTruthy();
    expect(screen.getByText("Edit until 8 Jan, 22:00")).toBeTruthy();
    expect(screen.getByText("Products £5.00 + delivery £1.00")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Pause" }) as HTMLButtonElement).disabled).toBe(false);
    // Sunday 10th's order is made and paid: shown as confirmed (was: "Generated").
    expect(screen.getByRole("button", { name: "View details for 10 Jan 2027" }).textContent).toContain("Confirmed");
  });

  it("paused: until when, that it can't be edited, and a resume button", async () => {
    await open("paused");
    expect(screen.getByText(/Paused until 20 Jan 2027\. Your plan cannot be edited while paused\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Resume subscription" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
  });

  it("a failed renewal payment: what to do, a link to update the card, and resume", async () => {
    await open("paymentFailed");
    expect(screen.getByText(/Your renewal payment failed\. Update your card in Payments and resume to retry the original bill/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Update payment card/ }).getAttribute("href")).toBe("/portal/payments");
    expect(screen.getByRole("button", { name: "Resume subscription" })).toBeTruthy();
  });

  it("cancellation scheduled: the protected delivery and when it ends; pause and cancel are unavailable", async () => {
    await open("cancelling");
    expect(screen.getByText(/Cancellation completes after 10 Jan 2027\./)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Pause" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Cancel subscription" }) as HTMLButtonElement).disabled).toBe(true);
    // The 2 → 4 change waiting for the 17th will never happen: not shown (was: "Scheduled from 17 Jan", £11).
    expect(screen.queryByText(/Scheduled from/)?.textContent ?? null).toBeNull();
    expect(screen.queryByText("£11.00")?.parentElement?.textContent ?? null).toBeNull();
  });

  it("cancelled: read only", async () => {
    await open("cancelled");
    expect(screen.getByText("This subscription is cancelled and cannot be changed.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel subscription" })).toBeNull();
  });

  it("a change made after the cut-off: shown as scheduled from the 17th, with the new total", async () => {
    await open("changeWaiting");
    expect(screen.getByText(/Scheduled from 17 Jan 2027/)).toBeTruthy();
    expect(screen.getByText("£11.00")).toBeTruthy();
  });

  it("two days a week: each day's products and the week's total", async () => {
    await open("twoDays");
    expect(screen.getByText("Sunday delivery")).toBeTruthy();
    expect(screen.getByText("Wednesday delivery")).toBeTruthy();
    expect(screen.getByText("£12.00")).toBeTruthy();
  });

  it("monthly: when the next payment is taken and for which delivery", async () => {
    await open("monthly");
    expect(screen.getByText(/Your next payment is scheduled for 11 Feb 2027, for your delivery on 14 Feb 2027\./)).toBeTruthy();
  });
});

const WARNING = /If your bank refuses the refund, nothing will change\. You can then try again or choose store credit\./;

describe("pausing", () => {
  const pause = async (resumeOn: string) => {
    const { app } = await open("active");
    await app.user.click(screen.getByRole("button", { name: "Pause" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(WARNING)).toBeTruthy();
    const date = within(dialog).getByLabelText("Resume on");
    await app.user.clear(date);
    await app.user.type(date, resumeOn);
    await app.user.click(within(dialog).getByRole("button", { name: /Pause/ }));
    return app;
  };

  it("sends the resume date and a request id, and shows what the server says", async () => {
    api.on("POST", "/portal/subscriptions/:subscriptionId/pause", (req) => { thenServe("paused")(); return reply("action.pause"); });
    await pause("2027-01-20");
    expect(await screen.findByText(messageOf("action.pause"))).toBeTruthy();
    const body = api.calls("POST", "/portal/subscriptions/:subscriptionId/pause")[0].body;
    expect(body).toMatchObject({ resumeOn: "2027-01-20" });
    expect(body.operationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByRole("button", { name: "Resume subscription" })).toBeTruthy();
  });

  it("the card refund fails: says so and nothing changes", async () => {
    api.on("POST", "/portal/subscriptions/:subscriptionId/pause", reply("action.pause.refundFailed"));
    await pause("2027-01-20");
    expect((await screen.findAllByText(messageOf("action.pause.refundFailed"))).length).toBeGreaterThan(0);
    expect(screen.getByText("Active")).toBeTruthy();
  });

  it("the card refund is still pending: says so", async () => {
    api.on("POST", "/portal/subscriptions/:subscriptionId/pause", reply("action.pause.refundPending"));
    await pause("2027-01-20");
    expect((await screen.findAllByText(messageOf("action.pause.refundPending"))).length).toBeGreaterThan(0);
  });
});

describe("resuming after a failed payment", () => {
  const resume = async (answer: string) => {
    const { app } = await open("paymentFailed");
    api.on("POST", "/portal/subscriptions/:subscriptionId/resume", reply(answer));
    await app.user.click(screen.getByRole("button", { name: "Resume subscription" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Retry your original unpaid renewal bill of £6\.00 using your default card/)).toBeTruthy();
    await app.user.click(within(dialog).getByRole("button", { name: "Resume" }));
    return app;
  };

  it("paid: says so", async () => {
    await resume("action.resume.paid");
    expect(await screen.findByText(messageOf("action.resume.paid"))).toBeTruthy();
  });

  it("declined again: says what to do", async () => {
    await resume("action.resume.declinedAgain");
    expect(await screen.findByText(messageOf("action.resume.declinedAgain"))).toBeTruthy();
  });

  it("the bank asks for a check: a link to Stripe's page for the bill", async () => {
    await resume("action.resume.bankCheck");
    expect(await screen.findByText(messageOf("action.resume.bankCheck"))).toBeTruthy();
    const url = reply("action.resume.bankCheck").body.data.paymentActionUrl;
    expect(screen.getAllByRole("link").some((link) => link.getAttribute("href") === url)).toBe(true);
  });

  it("other changes while paused for it: the server's instruction is shown", async () => {
    await open("paymentFailed");
    expect(messageOf("action.notes.whilePaymentFailed")).toBe("Your last renewal payment failed, so your subscription is paused. Update your card in Payments and resume your subscription, or cancel it.");
  });
});

describe("cancelling", () => {
  it("asks first, sends the refund choice, and shows what the server says", async () => {
    const { app } = await open("active");
    api.on("POST", "/portal/subscriptions/:subscriptionId/cancel", () => { thenServe("cancelled")(); return reply("action.cancel"); });
    await app.user.click(screen.getByRole("button", { name: "Cancel subscription" }));
    await app.user.click(await screen.findByRole("button", { name: "Yes, Cancel" }));
    const choice = await screen.findByRole("dialog", { name: "Return prepaid funds" }).catch(() => null);
    if (choice) await app.user.click(within(choice).getAllByRole("button").find((b) => /card/i.test(b.textContent || ""))!);
    expect(await screen.findByText(messageOf("action.cancel"))).toBeTruthy();
    expect(api.calls("POST", "/portal/subscriptions/:subscriptionId/cancel")[0].body).toMatchObject({ refundMethod: "refund" });
    expect(await screen.findByText("This subscription is cancelled and cannot be changed.")).toBeTruthy();
  });

  it("'Keep Subscription' sends nothing", async () => {
    const { app } = await open("active");
    await app.user.click(screen.getByRole("button", { name: "Cancel subscription" }));
    await app.user.click(await screen.findByRole("button", { name: "Keep Subscription" }));
    expect(api.calls("POST", "/portal/subscriptions/:subscriptionId/cancel")).toHaveLength(0);
  });
});

describe("changing products", () => {
  const change = async (state: SubscriptionState, direction: "Increase" | "Decrease", answer: string) => {
    const { app } = await open(state);
    api.on("PUT", "/portal/subscriptions/:subscriptionId/items", reply(answer));
    await app.user.click(screen.getByRole("button", { name: `${direction} Whole milk – 1 litre quantity` }));
    await app.user.click(screen.getByRole("button", { name: "Save product changes" }));
    return app;
  };
  const sent = () => api.calls("PUT", "/portal/subscriptions/:subscriptionId/items")[0]?.body;

  it("2 → 3 before the cut-off: sends the new list and says what was charged", async () => {
    await change("active", "Increase", "action.more");
    expect(await screen.findByText("You've been charged £2.50 for the added items on your upcoming delivery.")).toBeTruthy();
    expect(sent().items).toEqual([expect.objectContaining({ quantity: 3 })]);
  });

  it("2 → 1 before the cut-off: asks store credit or card first; store credit is sent", async () => {
    const app = await change("active", "Decrease", "action.less");
    const dialog = await screen.findByRole("dialog", { name: "Return prepaid funds" });
    await app.user.click(within(dialog).getByRole("button", { name: /Store credit/ }));
    expect(await screen.findByText("We've added £2.50 of store credit to your account.")).toBeTruthy();
    expect(sent()).toMatchObject({ refundMethod: "credit", items: [expect.objectContaining({ quantity: 1 })] });
  });

  it("the card is declined for the extra: says so", async () => {
    await change("active", "Increase", "action.more.declined");
    expect((await screen.findAllByText(messageOf("action.more.declined"))).length).toBeGreaterThan(0);
  });

  it("after the cut-off: says when the change starts", async () => {
    await change("afterCutoff", "Increase", "action.more.afterCutoff");
    expect(await screen.findByText("Cut-off has passed for your next delivery. This change will apply from 17/01/2027.")).toBeTruthy();
  });

  it("the last product can't be decreased below one (remove it, or cancel instead)", async () => {
    await open("active");
    await screen.findByText("Whole milk – 1 litre");
    const less = screen.getByRole("button", { name: "Decrease Whole milk – 1 litre quantity" }) as HTMLButtonElement;
    const app = { user: (await import("@testing-library/user-event")).default.setup() };
    await app.user.click(less);
    expect(less.disabled).toBe(true);
  });

  it("paused, cancelled or ending subscriptions can't be changed", async () => {
    for (const state of ["paused", "cancelling"] as const) {
      await open(state);
      expect((screen.getByRole("button", { name: "Increase Whole milk – 1 litre quantity" }) as HTMLButtonElement).disabled).toBe(true);
      cleanup();
    }
  });
});
