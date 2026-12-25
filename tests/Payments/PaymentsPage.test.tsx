/** The customer's Payments page: their payments against answers recorded from the real server, and saved cards. */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { api, fail, installFakeApi, NETWORK_DOWN, ok } from "../support/fakeApi";
import { customer, renderStore, signedInAs } from "../support/renderStore";
import { dataOf, orderOf, reply, serveOrder, type OrderState } from "../support/orderFixtures";

// Stripe's own card boxes can't run in a test browser: this stands in for them. What the page does with their answer is real.
const bank = vi.hoisted(() => ({ confirmCardSetup: null as any }));
vi.mock("@/lib/stripe", () => ({ loadStorefrontStripe: async () => ({}) }));
vi.mock("@stripe/react-stripe-js", () => ({
  Elements: ({ children }: any) => children,
  CardNumberElement: () => null, CardExpiryElement: () => null, CardCvcElement: () => null,
  useStripe: () => ({ confirmCardSetup: (...args: unknown[]) => bank.confirmCardSetup(...args) }),
  useElements: () => ({ getElement: () => ({ clear() {} }) }),
}));

installFakeApi();
const card = (id: string, lastFour: string, isDefault = false) => ({ _id: id, type: "card", cardBrand: "visa", lastFour, expiryMonth: 4, expiryYear: 2030, isDefault });
const cards = (...list: unknown[]) => api.on("GET", "/portal/payments/payment-methods", ok({ paymentMethods: list }));
beforeEach(() => {
  signedInAs(customer());
  bank.confirmCardSetup = vi.fn(async () => ({ setupIntent: { payment_method: "pm_new" } }));
  api.on("GET", "/portal/payments", ok({ payments: [], meta: { page: 1, pageSize: 10, total: 0 } }));
  api.on("POST", "/portal/payments/payment-methods/setup-intent", ok({ clientSecret: "seti_1_secret", publishableKey: "pk_test_x" }));
  cards();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const open = async () => { const app = renderStore("/portal/payments"); await screen.findByRole("button", { name: "Add Card" }); return app; };
const record = async (state: OrderState) => (await screen.findByText(orderOf(state).orderId)).closest(".py-3")!.textContent!;
const cardRow = (lastFour: string) => within(screen.getByText(new RegExp(lastFour)).closest("div.p-3") as HTMLElement);

describe("payment history", () => {
  it.each([
    ["paid", ["Paid", "Remaining paid £6.00", "Order total £6.00"], ["Refunded", "Store credit"]],
    ["credit", ["Paid", "Remaining paid £6.00"], ["Refunded", "Store credit"]],
    ["mixedRefunded", ["Refunded £4.00 · Store credit £2.00 · Collected £6.00 · Remaining £0.00"], []],
    ["creditRefunded", ["Refunded £0.00 · Store credit £6.00 · Collected £6.00 · Remaining £0.00"], []],
  ] as [OrderState, string[], string[]][])("%s", async (state, shown, absent) => {
    api.on("GET", "/portal/payments", reply(`${state}.payments`));
    await open();
    const text = await record(state);
    for (const part of shown) expect(text).toContain(part);
    for (const part of [...absent, "need reconciliation"]) expect(text).not.toContain(part);
  });

  it("opens the order", async () => {
    api.on("GET", "/portal/payments", reply("paid.payments"));
    const app = await open();
    serveOrder("paid");
    await app.user.click(await screen.findByRole("link", { name: "View Order" }));
    await app.waitForPath(`/portal/orders/${orderOf("paid")._id}`);
  });

  it("goes through the pages", async () => {
    const { payments } = dataOf("paid.payments");
    api.on("GET", "/portal/payments", ({ query }) => ok({ payments, meta: { page: Number(query.page), pageSize: 10, total: 11 } }));
    const app = await open();
    expect(await screen.findByText("Showing page 1 of 2 (11 records)")).toBeTruthy();
    await app.user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Showing page 2 of 2 (11 records)")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled).toBe(true);
    expect(api.calls("GET", "/portal/payments").at(-1)!.query).toMatchObject({ page: "2", pageSize: "10" });
  });

  it("a failed payment asks for a new card, and 'Review history' goes to the list", async () => {
    const [payment] = structuredClone(dataOf("paid.payments").payments);
    api.on("GET", "/portal/payments", ok({ payments: [{ ...payment, status: "failed" }], meta: { page: 1, pageSize: 10, total: 1 } }));
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    const app = await open();
    expect(await screen.findByText(/You have 1 failed payment\. Please update your payment/)).toBeTruthy();
    await app.user.click(screen.getByRole("button", { name: "Review history" }));
    expect((scrolled.mock.instances[0] as unknown as Element).textContent).toBe("Payment History");
  });

  it("nothing yet; and when it can't be loaded, says so", async () => {
    await open();
    expect(await screen.findByText("No payment history")).toBeTruthy();
    cleanup();
    api.on("GET", "/portal/payments", NETWORK_DOWN);
    await open();
    expect(await screen.findByText("Failed to load payment records. Please try again.")).toBeTruthy();
  });
});

describe("saved cards", () => {
  const add = async () => { const app = await open(); await app.user.type(screen.getByPlaceholderText("Cardholder name"), "Casey Customer"); await app.user.click(screen.getByRole("button", { name: "Add Card" })); return app; };
  const attach = "/portal/payments/payment-methods/attach";

  it("the first card added becomes the default; a second doesn't", async () => {
    for (const saved of [[], [card("a", "4242", true)]]) {
      cards(...saved);
      api.on("POST", attach, () => { cards(...saved, card("b", "1111", !saved.length)); return ok({ paymentMethod: card("b", "1111", !saved.length) }, "Payment method saved"); });
      await add();
      expect(await screen.findByText(/1111/)).toBeTruthy();
      expect(api.calls("POST", attach).at(-1)!.body).toEqual({ stripePaymentMethodId: "pm_new", setDefault: !saved.length });
      expect(bank.confirmCardSetup.mock.calls.at(-1)[1].payment_method.billing_details.name).toBe("Casey Customer");
      cleanup();
    }
  });

  it("saved but not made the default: they're asked to choose it (was: nothing said)", async () => {
    const message = "Your card is saved, but we couldn't make it your default yet. Please choose it as your default to use it for payments.";
    api.on("POST", attach, () => { cards(card("b", "1111")); return ok({ paymentMethod: card("b", "1111") }, message); });
    await add();
    expect(await screen.findByText(message)).toBeTruthy();
    expect(cardRow("1111").getByRole("button", { name: "Set default" })).toBeTruthy();
  });

  it("the server refuses the card: its reason is shown (was: only 'Failed to save card')", async () => {
    api.on("POST", attach, fail("PAYMENT_CARD_BELONGS_TO_ANOTHER"));
    await add();
    expect(await screen.findByText("This payment method belongs to a different customer")).toBeTruthy();
  });

  it.each([
    ["the bank declines it", { error: { message: "Your card was declined." } }, "Your card was declined."],
    ["the form is too old", { error: { code: "resource_missing" } }, "Your card setup session expired. Please try adding the card again."],
  ])("%s: says so, and nothing is saved", async (_when, answer, message) => {
    bank.confirmCardSetup = vi.fn(async () => answer);
    await add();
    expect(await screen.findByText(message)).toBeTruthy();
    expect(api.calls("POST", attach)).toHaveLength(0);
  });

  it("choose another default; remove one; a refusal is shown and the card stays", async () => {
    cards(card("a", "4242", true), card("b", "1111"));
    const app = await open();
    await screen.findByText(/1111/);
    expect(cardRow("4242").getByText("Default")).toBeTruthy();
    api.on("DELETE", "/portal/payments/payment-methods/:paymentMethodId", fail("PAYMENT_CARD_IN_USE"));
    await app.user.click(cardRow("4242").getByRole("button"));
    expect(await screen.findByText("This card is used by an active or paused subscription. Set another default card first.")).toBeTruthy();
    expect(screen.getByText(/4242/)).toBeTruthy();
    api.on("POST", "/portal/payments/payment-methods/:paymentMethodId/default", () => { cards(card("a", "4242"), card("b", "1111", true)); return ok({}); });
    await app.user.click(cardRow("1111").getByRole("button", { name: "Set default" }));
    await waitFor(() => expect(cardRow("1111").getByText("Default")).toBeTruthy());
    api.on("DELETE", "/portal/payments/payment-methods/:paymentMethodId", () => { cards(card("b", "1111", true)); return ok(); });
    await app.user.click(cardRow("4242").getAllByRole("button").at(-1)!);
    await waitFor(() => expect(screen.queryByText(/4242/)).toBeNull());
  });

  it("card payments aren't set up: the history still shows, with no card form", async () => {
    api.on("POST", "/portal/payments/payment-methods/setup-intent", fail("PAYMENT_CARD_SETUP_FAILED"));
    api.on("GET", "/portal/payments", reply("paid.payments"));
    renderStore("/portal/payments");
    expect(await screen.findByText("We couldn't start adding a card. Please try again.")).toBeTruthy();
    expect(await record("paid")).toContain("£6.00");
    expect(screen.queryByRole("button", { name: "Add Card" })).toBeNull();
  });
});
