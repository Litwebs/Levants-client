/**
 * Buying in the shop, against answers recorded from the real server: checking out signed in and as a guest,
 * store credit, sold-out items, price changes, and coming back from Stripe's payment page.
 */

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { Toaster } from "sonner";
import { api, installFakeApi, NETWORK_DOWN } from "../support/fakeApi";
import { customer, renderStore, signedInAs, signedOut } from "../support/renderStore";
import { dataOf, messageOf, milkBasket, reply, serveOrder } from "../support/orderFixtures";

installFakeApi();
afterEach(() => { cleanup(); window.localStorage.clear(); window.location.hash = ""; });

const HOME = { _id: "a1", label: "Home", line1: "1 Dairy Lane", city: "Bradford", postcode: "BD1 1AA", country: "United Kingdom", isDefault: true };
const WORK = { ...HOME, _id: "a2", label: "Work", line1: "2 Office Street", isDefault: false };
const { variantId } = dataOf("product");
// Stripe's page, as a place this test browser can go to.
const toStripe = (name: string) => { const answer = reply(name) as any; answer.body.data.checkoutUrl = "#stripe"; return answer; };
const serveShop = () => {
  api.on("POST", "/discounts/quote", reply("quote"));
  api.on("POST", "/delivery/check", reply("postcode.yes"));
};
const signedInCheckout = async (profile = {}) => {
  signedInAs(customer({ addresses: [HOME, WORK], ...profile } as any));
  serveShop();
  render(<Toaster />);
  const app = renderStore("/checkout", { basket: milkBasket(), remembered: true });
  await screen.findByRole("button", { name: "Place Order - £6.00" });
  return app;
};
const placeOrder = async (app: ReturnType<typeof renderStore>, total = "£6.00") => {
  const button = await screen.findByRole("button", { name: `Place Order - ${total}` });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  await app.user.click(button);
};
const sent = () => api.calls("POST", "/portal/orders/checkout").map((call) => call.body);
const basket = () => JSON.parse(window.localStorage.getItem("levants-dairy-cart")!).items.map((i: any) => i.quantity);

describe("signed in", () => {
  it("goes straight to payment with the default address, sends the order once, and on to Stripe with the basket kept", async () => {
    const app = await signedInCheckout();
    api.on("POST", "/portal/orders/checkout", toStripe("checkout"));
    const button = screen.getByRole("button", { name: "Place Order - £6.00" });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    await Promise.all([app.user.click(button), app.user.click(button)]);
    await waitFor(() => expect(window.location.hash).toBe("#stripe"));
    expect(sent()).toEqual([{ items: [{ variantId, quantity: 2 }], deliveryAddress: { line1: "1 Dairy Lane", city: "Bradford", postcode: "BD1 1AA", country: "UK" }, expectedTotalMinor: 600 }]);
    expect(basket()).toEqual([2]);
    // Still leaving for Stripe: the button stays locked. If they come back with the Back button, it works again.
    const leaving = screen.getByRole("button", { name: /Processing/ }) as HTMLButtonElement;
    expect(leaving.disabled).toBe(true);
    window.dispatchEvent(new Event("pageshow"));
    expect(await screen.findByRole("button", { name: "Place Order - £6.00" })).toBeTruthy();
  });

  it("another saved address is used when chosen", async () => {
    const app = await signedInCheckout();
    api.on("POST", "/portal/orders/checkout", toStripe("checkout"));
    const select = screen.getByLabelText("Saved delivery address");
    if (select.tagName === "SELECT") await app.user.selectOptions(select, "a2");
    else { await app.user.click(select); await app.user.click(await screen.findByRole("option", { name: /2 Office Street/ })); }
    await placeOrder(app);
    await waitFor(() => expect(sent()[0].deliveryAddress.line1).toBe("2 Office Street"));
  });

  it("£6 of store credit pays for it all: no card page, and the confirmation says so", async () => {
    const app = await signedInCheckout({ creditBalance: 600 });
    api.on("POST", "/portal/orders/checkout", reply("checkout.credit"));
    serveOrder("credit");
    await app.user.click(screen.getByRole("checkbox"));
    await placeOrder(app, "£0.00");
    expect(await screen.findByText("Your store credit has paid for this order.")).toBeTruthy();
    expect(sent()[0].creditToApplyMinor).toBe(600);
    await waitFor(() => expect(basket()).toEqual([]));
  });

  it("not enough left: names the product and what is left, and nothing is ordered", async () => {
    const app = await signedInCheckout();
    api.on("POST", "/portal/orders/checkout", reply("checkout.short"));
    await placeOrder(app);
    const [shortage] = dataOf("checkout.short").shortages;
    expect((await screen.findAllByText(new RegExp(`${shortage.productName}`))).length).toBeGreaterThan(0);
    expect(document.body.textContent).toContain(`only ${shortage.available} are currently available`);
    expect(window.location.hash).toBe("");
  });

  it("the price changed meanwhile: told so, not charged", async () => {
    const app = await signedInCheckout();
    api.on("POST", "/portal/orders/checkout", reply("checkout.priceChanged"));
    await placeOrder(app);
    expect(await screen.findByText(messageOf("checkout.priceChanged"))).toBeTruthy();
    expect(window.location.hash).toBe("");
  });

  it("the connection drops: can press again", async () => {
    const app = await signedInCheckout();
    api.once("POST", "/portal/orders/checkout", NETWORK_DOWN);
    await placeOrder(app);
    api.on("POST", "/portal/orders/checkout", toStripe("checkout"));
    await waitFor(() => expect(sent()).toHaveLength(1));
    await placeOrder(app);
    await waitFor(() => expect(window.location.hash).toBe("#stripe"));
  });
});

describe("a guest", () => {
  const start = async () => {
    signedOut();
    serveShop();
    render(<Toaster />);
    const app = renderStore("/checkout", { basket: milkBasket() });
    const type = async (name: string, value: string) => app.user.type(document.querySelector(`[name="${name}"]`)!, value);
    const next = async () => app.user.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByRole("button", { name: "Continue" });
    return { app, type, next };
  };

  it("details, address, then Stripe; there is no store credit to use", async () => {
    const { app, type, next } = await start();
    await next();
    expect(await screen.findByText("Please enter your first name.")).toBeTruthy();
    await type("firstName", "Alex");
    await type("lastName", "Guest");
    await type("email", "alex@");
    await next();
    expect(await screen.findByText("Please enter a valid email address.")).toBeTruthy();
    await type("email", "example.com");
    await next();
    await type("address1", "1 Dairy Lane");
    await type("city", "Bradford");
    await type("postcode", "BD1 1AA");
    api.on("POST", "/customers/guest", reply("guest"));
    api.on("POST", "/orders", toStripe("guest.checkout"));
    await next();
    await placeOrder(app);
    await waitFor(() => expect(window.location.hash).toBe("#stripe"));
    expect(screen.queryByText("Apply store credit")).toBeNull();
    const [order] = api.calls("POST", "/orders").map((call) => call.body);
    expect(order).toMatchObject({ customerId: dataOf("guest").customer._id, items: [{ variantId, quantity: 2 }], expectedTotalMinor: 600 });
  });

  it("a postcode we don't deliver to: told before giving any more details", async () => {
    const { type, next } = await start();
    for (const [name, value] of [["firstName", "Alex"], ["lastName", "Guest"], ["email", "alex@example.com"]]) await type(name, value);
    await next();
    for (const [name, value] of [["address1", "10 Downing Street"], ["city", "London"], ["postcode", "SW1A 1AA"]]) await type(name, value);
    api.on("POST", "/delivery/check", reply("postcode.no"));
    await next();
    expect(await screen.findByText(/don.t currently deliver/)).toBeTruthy();
    expect(api.calls("POST", "/customers/guest")).toHaveLength(0);
  });
});

it("an empty basket: nothing to check out", async () => {
  signedOut();
  renderStore("/checkout");
  expect(await screen.findByRole("link", { name: "Start Shopping" })).toBeTruthy();
});

describe("back from Stripe", () => {
  it("paid: thanked, with the order number, and the basket is emptied", async () => {
    signedOut();
    serveShop();
    api.on("POST", "/orders/checkout/confirm", reply("confirm.paid"));
    renderStore("/checkout/success?session_id=cs_test_1", { basket: milkBasket() });
    expect(await screen.findByText("Thank You for Your Order!")).toBeTruthy();
    expect(screen.getByText(`Order ${dataOf("confirm.paid").orderNumber}`)).toBeTruthy();
    expect(api.calls("POST", "/orders/checkout/confirm")[0].body).toEqual({ checkoutSessionId: "cs_test_1" });
    await waitFor(() => expect(basket()).toEqual([]));
  });

  it.each([["the payment isn't complete", reply("confirm.notYet") as any], ["the connection drops", NETWORK_DOWN]])("%s: not thanked, and the basket is kept", async (_why, answer) => {
    signedInAs(customer());
    serveShop();
    api.on("POST", "/orders/checkout/confirm", answer);
    renderStore("/checkout/success?session_id=cs_test_1", { basket: milkBasket() });
    expect(await screen.findByText("We're still confirming your order")).toBeTruthy();
    expect(screen.queryByText("Thank You for Your Order!")).toBeNull();
    expect(basket()).toEqual([2]);
  });

  it("they went back without paying: Back to Cart opens the basket, still full", async () => {
    signedOut();
    serveShop();
    const app = renderStore("/checkout/cancel", { basket: milkBasket() });
    await app.user.click(await screen.findByRole("link", { name: "Back to Cart" }));
    expect(await screen.findByRole("button", { name: "Close cart" })).toBeTruthy();
    expect(basket()).toEqual([2]);
  });
});
